"use client";

import Link from "next/link";
import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from "@headlessui/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslations } from "next-intl";
import type { CSSProperties, ReactNode } from "react";
import { FaArrowUpRightFromSquare, FaVolumeHigh } from "react-icons/fa6";
import { LuRotate3D } from "react-icons/lu";
import type { CcgArtVariant, CcgCard, CcgFinish } from "@/types";
import { useAuth } from "@/context/AuthContext";
import { bestOwnedFinish, CCG_RARITY_KEYS, compareCcgFinish } from "@/lib/ccg";
import { playCcgInspectSound, playCcgQuip } from "@/lib/ccg-audio";
import { formatRealmName } from "@/lib/utils";
import { useHydrated } from "@/lib/use-hydrated";
import { usePrefersReducedMotion } from "@/lib/use-prefers-reduced-motion";
import CollectibleCard, { applyCardMaterial, resetCardMaterial } from "./CollectibleCard";
import CcgShareButton from "./CcgShareButton";
import CcgShowcaseButton from "./CcgShowcaseButton";
import styles from "./ccg.module.css";

type ViewerPhase = "entering" | "open" | "closing";
type MotionTiltState = "hidden" | "available" | "requesting" | "enabled" | "denied" | "unavailable";

/** Tilt by device motion is offered on touch devices that allow it and when motion is welcome. */
function detectMotionTilt(): MotionTiltState {
  const coarsePointer = window.matchMedia("(pointer: coarse)").matches;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!coarsePointer || reducedMotion) return "hidden";
  const supported = window.isSecureContext
    && "DeviceOrientationEvent" in window
    && "ondeviceorientation" in window;
  return supported ? "available" : "hidden";
}
type ViewTransitionHandle = { finished: Promise<void> };
type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => ViewTransitionHandle;
};
type DeviceOrientationEventConstructorWithPermission = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<PermissionState>;
};

const CARD_VIEW_TRANSITION_NAME = "ccg-card-inspect";
const MOTION_TILT_RANGE = 18;
const MOTION_TILT_SMOOTHING = 0.18;
const MOTION_TILT_READING_TIMEOUT_MS = 3000;
const SNAPSHOT_DATE_FORMATTER = new Intl.DateTimeFormat("fi-FI", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
export type CardViewerOriginBounds = Pick<DOMRect, "left" | "top" | "width" | "height"> & {
  activationPoint?: Pick<MouseEvent, "clientX" | "clientY">;
};
type CardViewerActivationPoint = Pick<MouseEvent, "clientX" | "clientY" | "detail">;

function screenOrientationAngle(): number {
  const legacyOrientation = (window as Window & { orientation?: number }).orientation;
  return ((window.screen.orientation?.angle ?? legacyOrientation ?? 0) + 360) % 360;
}

function screenRelativeOrientationDelta(beta: number, gamma: number, angle: number) {
  if (angle === 90) return { x: beta, y: -gamma };
  if (angle === 180) return { x: -gamma, y: -beta };
  if (angle === 270) return { x: -beta, y: gamma };
  return { x: gamma, y: beta };
}

function sourceCardElement(originElement: HTMLElement | null): HTMLElement | null {
  return originElement?.querySelector<HTMLElement>("[data-ccg-card]")
    ?? originElement?.querySelector<HTMLElement>("[data-card-surface]")
    ?? originElement;
}

function canUseCardViewTransition(): boolean {
  if (typeof document === "undefined" || typeof window === "undefined") return false;
  // Firefox <=153 can crash its GPU process when an invisible picture is revisited
  // during a view-transition snapshot. Firefox 154 contains the verified fix:
  // https://bugzilla.mozilla.org/show_bug.cgi?id=2052609
  const firefoxVersion = navigator.userAgent.match(/\bFirefox\/(\d+)/);
  if (firefoxVersion && Number.parseInt(firefoxVersion[1], 10) < 154) return false;
  return typeof (document as ViewTransitionDocument).startViewTransition === "function"
    && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function clearCardViewTransition(element: HTMLElement | null) {
  element?.style.removeProperty("view-transition-name");
  delete document.documentElement.dataset.ccgCardTransition;
}

export function openCardViewer(
  originElement: HTMLElement | null,
  update: (sharedTransition: boolean, originBounds: CardViewerOriginBounds | null) => void,
  activationPoint?: CardViewerActivationPoint | null,
) {
  playCcgInspectSound();
  const source = sourceCardElement(originElement);
  const viewTransitionDocument = document as ViewTransitionDocument;
  if (!source?.isConnected) {
    update(false, null);
    return;
  }
  const { left, top, width, height } = source.getBoundingClientRect();
  const originBounds = {
    left,
    top,
    width,
    height,
    activationPoint: activationPoint?.detail && window.matchMedia("(hover: hover) and (pointer: fine)").matches
      ? { clientX: activationPoint.clientX, clientY: activationPoint.clientY }
      : undefined,
  };
  if (!canUseCardViewTransition() || !viewTransitionDocument.startViewTransition) {
    update(false, originBounds);
    return;
  }

  source.style.setProperty("view-transition-name", CARD_VIEW_TRANSITION_NAME);
  document.documentElement.dataset.ccgCardTransition = "opening";

  try {
    const transition = viewTransitionDocument.startViewTransition(() => {
      source.style.removeProperty("view-transition-name");
      flushSync(() => update(true, originBounds));
    });
    void transition.finished.finally(() => clearCardViewTransition(source));
  } catch {
    clearCardViewTransition(source);
    update(false, originBounds);
  }
}

export default function CardViewer({
  card,
  initialFinish = "standard",
  initialArtVariant = "standard",
  originElement = null,
  originBounds = null,
  sharedTransition = false,
  missing = false,
  canShare = true,
  footerAction,
  showFinishControls = true,
  showCollectionControls = true,
  showOwnershipStatus = true,
  onClose,
}: {
  card: CcgCard;
  initialFinish?: CcgFinish;
  initialArtVariant?: CcgArtVariant;
  originElement?: HTMLElement | null;
  originBounds?: CardViewerOriginBounds | null;
  sharedTransition?: boolean;
  missing?: boolean;
  canShare?: boolean;
  footerAction?: ReactNode;
  showFinishControls?: boolean;
  showCollectionControls?: boolean;
  showOwnershipStatus?: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("ccg");
  const { user } = useAuth();
  const variants = card.variants?.length ? card.variants : [{ card, ownership: card.ownership ?? [], totalQuantity: card.totalQuantity ?? 0 }];
  const clickedVariantIndex = Math.max(0, variants.findIndex((variant) => variant.card.id === card.id));
  const [finish, setFinish] = useState<CcgFinish>(initialFinish);
  const [artVariant, setArtVariant] = useState<CcgArtVariant>(initialArtVariant);
  const [variantIndex, setVariantIndex] = useState(clickedVariantIndex);
  const prefersReducedMotion = usePrefersReducedMotion();
  const [phase, setPhase] = useState<ViewerPhase>(sharedTransition || prefersReducedMotion ? "open" : "entering");
  const [forcedPointer, setForcedPointer] = useState<{ x: number; y: number }>();
  const hydrated = useHydrated();
  const detectedMotionTilt = useMemo(() => (hydrated ? detectMotionTilt() : "hidden"), [hydrated]);
  const [chosenMotionTilt, setMotionTiltState] = useState<MotionTiltState | null>(null);
  const motionTiltState = chosenMotionTilt ?? detectedMotionTilt;
  const viewerRef = useRef<HTMLDivElement>(null);
  const cardMotionRef = useRef<HTMLDivElement>(null);
  const forcedPointerBoundsRef = useRef<Pick<DOMRect, "left" | "top" | "right" | "bottom" | "width" | "height"> | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const enterFrameRef = useRef<number | null>(null);
  const closingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const selectedVariant = variants[Math.min(variantIndex, variants.length - 1)];
  const displayedCard = selectedVariant.card;
  const ownership = selectedVariant.ownership;
  const ownedArtVariants = (["standard", "alternative"] as const).filter((value) => ownership.some((row) => row.artVariant === value));
  const ownedFinishes = ownership
    .filter((row) => row.artVariant === artVariant)
    .sort((left, right) => compareCcgFinish(left.finish, right.finish, displayedCard.set.kind, displayedCard.set.kind === "supporter" ? displayedCard.creatorFinish : displayedCard.set.customFinish?.key));
  const isOwned = ownership.length > 0;
  const isDisplayedFinishOwned = ownership.some((row) => row.finish === finish && row.artVariant === artVariant);
  const showsDefaultActions = footerAction === undefined || footerAction === null;
  const characterHref = `/characters/${encodeURIComponent(displayedCard.realm)}/${encodeURIComponent(displayedCard.name)}?class=${encodeURIComponent(String(displayedCard.classID))}`;
  const selectVariant = (index: number) => {
    const variant = variants[index];
    if (!variant) return;
    const best = bestOwnedFinish({ ...variant.card, ownership: variant.ownership });
    setVariantIndex(index);
    setFinish(best?.finish ?? "standard");
    setArtVariant(best?.artVariant ?? "standard");
  };

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (motionTiltState !== "enabled") return;
    const motionRoot = cardMotionRef.current;
    let origin: { beta: number; gamma: number; angle: number } | null = null;
    let smoothedX = 0.5;
    let smoothedY = 0.5;
    let pending: { x: number; y: number } | null = null;
    let frame: number | null = null;
    let receivedReading = false;

    const unavailableTimer = window.setTimeout(() => {
      if (!receivedReading) setMotionTiltState("unavailable");
    }, MOTION_TILT_READING_TIMEOUT_MS);

    const handleOrientation = (event: DeviceOrientationEvent) => {
      if (event.beta === null || event.gamma === null) return;
      receivedReading = true;
      window.clearTimeout(unavailableTimer);
      const angle = screenOrientationAngle();
      if (!origin || origin.angle !== angle) {
        origin = { beta: event.beta, gamma: event.gamma, angle };
        return;
      }

      const delta = screenRelativeOrientationDelta(
        event.beta - origin.beta,
        event.gamma - origin.gamma,
        angle,
      );
      const targetX = Math.max(0, Math.min(1, 0.5 + delta.x / (MOTION_TILT_RANGE * 2)));
      const targetY = Math.max(0, Math.min(1, 0.5 + delta.y / (MOTION_TILT_RANGE * 2)));
      smoothedX += (targetX - smoothedX) * MOTION_TILT_SMOOTHING;
      smoothedY += (targetY - smoothedY) * MOTION_TILT_SMOOTHING;
      pending = { x: smoothedX, y: smoothedY };
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        const element = motionRoot?.querySelector<HTMLElement>("[data-ccg-card]");
        if (!element || !pending) return;
        element.dataset.pointerActive = "true";
        applyCardMaterial(element, pending.x, pending.y);
        pending = null;
      });
    };

    window.addEventListener("deviceorientation", handleOrientation);
    return () => {
      window.clearTimeout(unavailableTimer);
      window.removeEventListener("deviceorientation", handleOrientation);
      if (frame !== null) window.cancelAnimationFrame(frame);
      const element = motionRoot?.querySelector<HTMLElement>("[data-ccg-card]");
      if (!element) return;
      delete element.dataset.pointerActive;
      resetCardMaterial(element);
    };
  }, [motionTiltState]);

  const toggleMotionTilt = async () => {
    if (motionTiltState === "enabled") {
      setMotionTiltState("available");
      return;
    }
    if (motionTiltState === "requesting" || motionTiltState === "unavailable") return;
    setMotionTiltState("requesting");
    try {
      const orientationEvent = DeviceOrientationEvent as DeviceOrientationEventConstructorWithPermission;
      const permission = typeof orientationEvent.requestPermission === "function"
        ? await orientationEvent.requestPermission()
        : "granted";
      setMotionTiltState(permission === "granted" ? "enabled" : "denied");
    } catch {
      setMotionTiltState("denied");
    }
  };

  useEffect(() => {
    if (!card.quip?.audioPath) return;
    const timer = window.setTimeout(() => playCcgQuip(card.quip?.audioPath), sharedTransition ? 240 : 360);
    return () => window.clearTimeout(timer);
  }, [card.quip?.audioPath, sharedTransition]);

  const setOriginTransform = useCallback(() => {
    const motionElement = cardMotionRef.current;
    const targetElement = motionElement?.querySelector<HTMLElement>("[data-ccg-card]");
    const origin = sourceCardElement(originElement);
    if (!motionElement || !targetElement) return;

    const sourceBounds = originBounds ?? (origin?.isConnected ? origin.getBoundingClientRect() : null);
    const targetBounds = targetElement.getBoundingClientRect();
    if (!sourceBounds?.width || !targetBounds.width) return;

    const sourceX = sourceBounds.left + sourceBounds.width / 2;
    const sourceY = sourceBounds.top + sourceBounds.height / 2;
    const targetX = targetBounds.left + targetBounds.width / 2;
    const targetY = targetBounds.top + targetBounds.height / 2;
    const scale = Math.min(1, sourceBounds.width / targetBounds.width);

    motionElement.style.setProperty("--viewer-origin-x", `${sourceX - targetX}px`);
    motionElement.style.setProperty("--viewer-origin-y", `${sourceY - targetY}px`);
    motionElement.style.setProperty("--viewer-origin-scale", String(scale));
  }, [originBounds, originElement]);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    playCcgInspectSound();

    const origin = sourceCardElement(originElement);
    const target = cardMotionRef.current?.querySelector<HTMLElement>("[data-ccg-card]");
    const viewTransitionDocument = document as ViewTransitionDocument;
    if (
      sharedTransition
      && origin?.isConnected
      && target
      && canUseCardViewTransition()
      && viewTransitionDocument.startViewTransition
    ) {
      document.documentElement.dataset.ccgCardTransition = "closing";
      try {
        const transition = viewTransitionDocument.startViewTransition(() => {
          origin.style.setProperty("view-transition-name", CARD_VIEW_TRANSITION_NAME);
          flushSync(() => onCloseRef.current());
        });
        void transition.finished.finally(() => clearCardViewTransition(origin));
        return;
      } catch {
        clearCardViewTransition(origin);
      }
    }

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onCloseRef.current();
      return;
    }

    setOriginTransform();
    setPhase("closing");
    closeTimerRef.current = window.setTimeout(() => onCloseRef.current(), 340);
  }, [originElement, setOriginTransform, sharedTransition]);

  useLayoutEffect(() => {
    const source = sourceCardElement(originElement);
    const hiddenOrigin = source?.closest<HTMLElement>("button") ?? source;
    const originVisibility = hiddenOrigin?.style.visibility ?? "";
    if (hiddenOrigin?.isConnected) {
      hiddenOrigin.style.visibility = "hidden";
    }

    if (!sharedTransition) {
      setOriginTransform();
      // With reduced motion the viewer starts open.
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        enterFrameRef.current = window.requestAnimationFrame(() => {
          enterFrameRef.current = window.requestAnimationFrame(() => setPhase("open"));
        });
      }
    }

    return () => {
      if (hiddenOrigin?.isConnected) hiddenOrigin.style.visibility = originVisibility;
    };
  }, [originElement, setOriginTransform, sharedTransition]);

  useLayoutEffect(() => {
    const activationPoint = originBounds?.activationPoint;
    const motionElement = cardMotionRef.current;
    const targetElement = motionElement?.querySelector<HTMLElement>("[data-ccg-card]");
    forcedPointerBoundsRef.current = null;
    if (!activationPoint || !motionElement || !targetElement) return;

    const previousTransform = motionElement.style.transform;
    const previousTransition = motionElement.style.transition;
    motionElement.style.transition = "none";
    motionElement.style.transform = "none";
    const bounds = targetElement.getBoundingClientRect();
    if (previousTransform) motionElement.style.transform = previousTransform;
    else motionElement.style.removeProperty("transform");
    void motionElement.offsetWidth;
    if (previousTransition) motionElement.style.transition = previousTransition;
    else motionElement.style.removeProperty("transition");
    forcedPointerBoundsRef.current = bounds;

    if (
      activationPoint.clientX < bounds.left
      || activationPoint.clientX > bounds.right
      || activationPoint.clientY < bounds.top
      || activationPoint.clientY > bounds.bottom
    ) return;

    setForcedPointer({
      x: (activationPoint.clientX - bounds.left) / bounds.width,
      y: (activationPoint.clientY - bounds.top) / bounds.height,
    });
  }, [originBounds]);

  const hasForcedPointer = forcedPointer !== undefined;
  useLayoutEffect(() => {
    if (!hasForcedPointer) return;
    const targetElement = cardMotionRef.current?.querySelector<HTMLElement>("[data-ccg-card]");
    const bounds = forcedPointerBoundsRef.current;
    if (!targetElement || !bounds) return;

    const clearForcedPointer = () => {
      delete targetElement.dataset.pointerActive;
      resetCardMaterial(targetElement);
      setForcedPointer(undefined);
    };

    const trackForcedPointer = (event: PointerEvent) => {
      if (!event.isPrimary || event.pointerType === "touch") return;
      if (
        event.clientX < bounds.left
        || event.clientX > bounds.right
        || event.clientY < bounds.top
        || event.clientY > bounds.bottom
      ) {
        clearForcedPointer();
        return;
      }

      if (event.target instanceof Node && targetElement.contains(event.target)) return;
      targetElement.dataset.pointerActive = "true";
      applyCardMaterial(
        targetElement,
        (event.clientX - bounds.left) / bounds.width,
        (event.clientY - bounds.top) / bounds.height,
      );
    };

    window.addEventListener("pointermove", trackForcedPointer, { passive: true });
    window.addEventListener("blur", clearForcedPointer);
    return () => {
      window.removeEventListener("pointermove", trackForcedPointer);
      window.removeEventListener("blur", clearForcedPointer);
    };
  }, [hasForcedPointer]);

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    viewerRef.current?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        requestClose();
        return;
      }
      if (event.key !== "Tab" || !viewerRef.current) return;
      const focusable = Array.from(
        viewerRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'),
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!viewerRef.current.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (enterFrameRef.current !== null) window.cancelAnimationFrame(enterFrameRef.current);
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
      if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
    };
  }, [requestClose]);

  const phaseClass = phase === "open" ? styles.viewerBackdropOpen : phase === "closing" ? styles.viewerBackdropClosing : "";
  const motionTiltLabel = t(
    motionTiltState === "enabled"
      ? "motionTiltDisable"
      : motionTiltState === "requesting"
        ? "motionTiltRequesting"
        : motionTiltState === "denied"
          ? "motionTiltDenied"
          : motionTiltState === "unavailable"
            ? "motionTiltUnavailable"
            : "motionTiltEnable",
  );
  const motionStyle = {
    "--viewer-origin-x": "0px",
    "--viewer-origin-y": "1.25rem",
    "--viewer-origin-scale": 0.82,
  } as CSSProperties;

  return (
    <div
      className={`${styles.viewerBackdrop} ${phaseClass}`}
      onClick={(event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (
          cardMotionRef.current?.contains(target)
          || target.closest(`.${styles.viewerControls}`)
          || target.closest(
            "button, a[href], input, select, textarea, summary, label, [contenteditable='true'], [role='button'], [role='link'], [role='option'], [role^='menuitem'], [role='checkbox'], [role='radio'], [role='switch'], [role='slider'], [role='spinbutton'], [role='textbox'], [role='combobox'], [role='listbox'], [tabindex]:not([tabindex='-1'])",
          )
        ) return;
        requestClose();
      }}
    >
      <div
        ref={viewerRef}
        className={styles.viewerInspect}
        role="dialog"
        aria-modal="true"
        aria-label={displayedCard.name}
        aria-describedby="ccg-card-viewer-hint"
        tabIndex={-1}
      >
        <p id="ccg-card-viewer-hint" className="sr-only">{t("inspectCloseHint")}</p>
        <div
          ref={cardMotionRef}
          className={styles.viewerCardMotion}
          style={motionStyle}
          onPointerLeave={() => setForcedPointer(undefined)}
        >
          <CollectibleCard
            card={displayedCard}
            finish={finish}
            artVariant={artVariant}
            width={520}
            className={`${styles.viewerCard} ${missing && !isOwned ? styles.viewerMissingCard : ""}`}
            forcedPointer={forcedPointer}
            viewTransitionName={sharedTransition ? CARD_VIEW_TRANSITION_NAME : undefined}
          />
          {motionTiltState !== "hidden" ? (
            <button
              type="button"
              className={styles.viewerMotionTiltButton}
              data-state={motionTiltState}
              aria-label={motionTiltLabel}
              aria-pressed={motionTiltState === "enabled"}
              disabled={motionTiltState === "requesting" || motionTiltState === "unavailable"}
              title={motionTiltLabel}
              onClick={() => void toggleMotionTilt()}
            >
              <LuRotate3D aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className={styles.viewerInfo}>
          <div className={styles.viewerSetRow}>
            <div className={styles.viewerSet} style={{ color: displayedCard.set.theme.accent }}>{displayedCard.set.raidName}</div>
            {showCollectionControls && showsDefaultActions && isDisplayedFinishOwned ? (
              <CcgShowcaseButton
                cardId={displayedCard.id}
                snapshotCardIds={variants.map((variant) => variant.card.id)}
                finish={finish}
                artVariant={artVariant}
              />
            ) : null}
          </div>
          <h2>{displayedCard.name}</h2>
          {displayedCard.guildName ? <p className={styles.viewerIdentity}>{`<${displayedCard.guildName}>`}</p> : null}

          {displayedCard.quip ? (
            <div className={styles.viewerQuip}>
              {displayedCard.quip.audioPath ? (
                <button
                  type="button"
                  className={styles.viewerQuipButton}
                  onClick={() => playCcgQuip(displayedCard.quip?.audioPath)}
                  aria-label={t("playQuip", { name: displayedCard.name })}
                  title={t("playQuip", { name: displayedCard.name })}
                >
                  <FaVolumeHigh aria-hidden="true" />
                </button>
              ) : null}
              {displayedCard.quip.text ? <blockquote>{displayedCard.quip.text}</blockquote> : null}
            </div>
          ) : null}

          {showCollectionControls && ownedArtVariants.length > 1 ? (
            <section className={styles.viewerControls} aria-labelledby="ccg-viewer-artwork">
              <h3 id="ccg-viewer-artwork">{t("artwork.label")}</h3>
              <div>
                {ownedArtVariants.map((value) => (
                  <button
                    type="button"
                    aria-pressed={artVariant === value}
                    key={value}
                    onClick={() => {
                      const sameFinish = ownership.find((row) => row.artVariant === value && row.finish === finish);
                      const best = bestOwnedFinish({ ...displayedCard, ownership }, value);
                      setArtVariant(value);
                      setFinish(sameFinish?.finish ?? best?.finish ?? "standard");
                    }}
                    className={artVariant === value ? styles.primaryButton : styles.secondaryButton}
                  >
                    {t(`artwork.${value}`)}
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {showCollectionControls && showFinishControls && isOwned ? (
            <section className={styles.viewerControls} aria-labelledby="ccg-viewer-finishes">
              <h3 id="ccg-viewer-finishes">{t("finish.label")}</h3>
              <div>
                {ownedFinishes.map((row) => (
                  <button
                    type="button"
                    aria-pressed={finish === row.finish}
                    key={row.finish}
                    onClick={() => setFinish(row.finish)}
                    className={finish === row.finish ? styles.primaryButton : styles.secondaryButton}
                  >
                    {t(`finish.${row.finish}`)}
                  </button>
                ))}
              </div>
            </section>
          ) : !isOwned && showOwnershipStatus ? (
            <p className={styles.viewerNotCollected}>
              {t(displayedCard.seriesOwned ? "collection.snapshotNotCollected" : "collection.notCollected")}
            </p>
          ) : null}

          <dl className={`${styles.viewerFacts} ${styles.viewerFactsWithoutTopBorder}`}>
            <div><dt>{t("collection.quality")}</dt><dd>{t(`finish.${finish}`)}</dd></div>
            <div><dt>{t("collection.rarity")}</dt><dd>{t(`rarity.${CCG_RARITY_KEYS[displayedCard.tierGrade]}`)}</dd></div>
            <div><dt>{t("realm")}</dt><dd>{formatRealmName(displayedCard.realm)}</dd></div>
            <div>
              <dt>{t("snapshot")}</dt>
              <dd>
                {showCollectionControls && variants.length > 1 ? (
                  <Listbox
                    value={displayedCard.id}
                    onChange={(cardId) => selectVariant(variants.findIndex((variant) => variant.card.id === cardId))}
                  >
                    <ListboxButton
                      aria-label={t("collection.ownedSnapshots")}
                      className={styles.viewerSnapshotButton}
                    >
                      <span>{SNAPSHOT_DATE_FORMATTER.format(new Date(displayedCard.performanceSnapshotAt))}</span>
                      <span className={styles.viewerSnapshotChevron} aria-hidden="true" />
                    </ListboxButton>
                    <ListboxOptions
                      anchor={{ to: "bottom end", gap: 6, padding: 12 }}
                      portal
                      modal={false}
                      className={styles.viewerSnapshotOptions}
                    >
                      {variants.map((variant) => (
                        <ListboxOption
                          key={variant.card.id}
                          value={variant.card.id}
                          className={({ focus, selected }) => [
                            styles.viewerSnapshotOption,
                            focus ? styles.viewerSnapshotOptionFocused : "",
                            selected ? styles.viewerSnapshotOptionSelected : "",
                          ].filter(Boolean).join(" ")}
                        >
                          {SNAPSHOT_DATE_FORMATTER.format(new Date(variant.card.performanceSnapshotAt))}
                        </ListboxOption>
                      ))}
                    </ListboxOptions>
                  </Listbox>
                ) : SNAPSHOT_DATE_FORMATTER.format(new Date(displayedCard.performanceSnapshotAt))}
              </dd>
            </div>
          </dl>
          <div className={styles.viewerActions}>
            <div>
              <Link
                href={characterHref}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.viewerCharacterLink}
                aria-label={t("viewCharacterLabel", { name: displayedCard.name })}
              >
                <span>{t("viewCharacter")}</span>
                <FaArrowUpRightFromSquare aria-hidden="true" />
              </Link>
            </div>
            <div>
              {footerAction ?? (showCollectionControls && isDisplayedFinishOwned ? (
                canShare ? (
                  <div className={styles.viewerActionButtons}>
                    <CcgShareButton
                      key={`${displayedCard.id}:${finish}:${artVariant}`}
                      target={{ kind: "card", cardId: displayedCard.id, finish, artVariant }}
                      loginRequired={!user}
                    />
                  </div>
                ) : null
              ) : null)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
