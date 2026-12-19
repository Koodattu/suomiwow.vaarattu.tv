"use client";

import { useJourney } from "@/components/ProductAnalytics";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import type { CcgBaseFinish, CcgSession, CcgOpening, CcgSet } from "@/types";
import { useAuth } from "@/context/AuthContext";
import { api, ApiError } from "@/lib/api";
import { updateCcgSessionAfterOpening, updateCcgSetsAfterOpening } from "@/lib/ccg-opening-cache";
import { CCG_BASE_FINISH_ORDER, CCG_FINISH_PITY_LIMITS, CCG_RARITY_KEYS, combineCcgOpenings, compareCcgPullQuality } from "@/lib/ccg";
import {
  getCcgAnnouncerSoundSequences,
  getCcgPlaybackVolume,
  playCcgSound,
  playCcgSoundSequence,
  preloadCcgSounds,
  resumeCcgAudio,
  type CcgAudioChannel,
} from "@/lib/ccg-audio";
import { CCG_CARD_SLIDE_SOUNDS, getCcgQualityRevealSoundFile, hasCcgQualityRevealSound } from "@/lib/ccg-reveal-audio";
import { applyPackPointerMotion, resetPackMotion } from "@/lib/ccg-pack-motion";
import { getMultiFanLayout } from "@/lib/ccg-pack-fan";
import { queryKeys, useCcgOpening, useCcgOpeningBatch, useCcgSession, useCcgSets, usePickemCcgOpportunity } from "@/lib/queries";
import { useHydrated } from "@/lib/use-hydrated";
import { usePrefersReducedMotion } from "@/lib/use-prefers-reduced-motion";
import IconImage from "@/components/IconImage";
import CcgShell from "@/components/ccg/CcgShell";
import PackBalance from "@/components/ccg/PackBalance";
import CollectibleCard from "@/components/ccg/CollectibleCard";
import CardViewer, { openCardViewer } from "@/components/ccg/LazyCardViewer";
import type { CardViewerOriginBounds } from "@/components/ccg/CardViewer";
import CcgLoadError from "@/components/ccg/CcgLoadError";
import { CcgOpenContentSkeleton } from "@/components/ccg/CcgPageSkeletons";
import CcgShareButton from "@/components/ccg/CcgShareButton";
import PackBoosterVisual, { getPackTheme } from "@/components/ccg/PackBoosterVisual";
import styles from "@/components/ccg/ccg.module.css";
import packStyles from "@/components/ccg/pack-opening.module.css";

const CcgPackSetPicker = dynamic(() => import("@/components/ccg/CcgPackSetPicker"));

type RevealPhase = "idle" | "holding" | "tearing" | "dealing" | "ready";
type PackSelection = { type?: "supporter"; setId?: string; setIds?: string[] };
// exitMs: how long the result waits, counted from the request start, before it replaces the cards on screen.
type PackRequest = PackSelection & { idempotencyKey: string; count: number; exitMs: number };

const MULTI_PACK_COUNT = 5;
// Lets the previous cards finish floating away (revealStageCycling) before the next pack replaces them.
const PACK_EXIT_MS = 470;
const MULTI_FAN_DEAL_STAGGER_MS = 32;
const MULTI_REVEAL_STAGGER_MS = 45;
// Each cascading card plays its own flip sound, scaled down so 25 of them stay pleasant.
const MULTI_REVEAL_FLIP_VOLUME_MULTIPLIER = 0.5;
const REVEAL_FLIP_VOLUME = 0.32;
const fanAngles = [-5.5, -2.5, 0, 2.5, 5.5];
const fanOffsets = [24, 5, 0, 5, 24];
const dealOffsets = [
  "calc(200% + var(--card-fan-gap) + var(--card-fan-gap))",
  "calc(100% + var(--card-fan-gap))",
  "0%",
  "calc(-100% - var(--card-fan-gap))",
  "calc(-200% - var(--card-fan-gap) - var(--card-fan-gap))",
];
const ALL_RAIDS = "all";
const CUSTOM_SET_IDS_STORAGE_KEY = "ccg-pack-set-selection";
const PACK_SELECTOR_MOBILE_QUERY = "(max-width: 760px)";
const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

/** The opened pack that the address asks to show again, and whether its link points at nothing usable. */
function readRecoveryRequest(params: Pick<URLSearchParams, "get">) {
  const batch = params.get("batch");
  const opening = params.get("opening");
  const batchId = batch && OBJECT_ID_PATTERN.test(batch) ? batch : "";
  const openingId = !batchId && opening && OBJECT_ID_PATTERN.test(opening) ? opening : "";
  return {
    batchId,
    openingId,
    revealedId: openingId && params.get("revealed") === "true" ? openingId : null,
    invalid: !batchId && !openingId && Boolean(opening || batch),
  };
}

function readStoredCustomSetIds(): string[] | null {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(CUSTOM_SET_IDS_STORAGE_KEY) ?? "null");
    return Array.isArray(stored) && stored.length > 0 && stored.every((id) => typeof id === "string" && OBJECT_ID_PATTERN.test(id)) ? stored : null;
  } catch {
    // Keep the default selection when saved preferences cannot be read.
    return null;
  }
}
const MOBILE_REVEAL_BREAKPOINT = "(max-width: 760px)";
const DESKTOP_REVEAL_BREAKPOINT = "(min-width: 1251px)";
const MOBILE_SUMMARY_DELAY_MS = 300;
const DESKTOP_ACTION_READY_DELAY_MS = 780;
const HOVER_SOUND = "/ccg/audio/hover.mp3";
const FADE_OUT_SOUND = "/ccg/audio/fade_out.mp3";
const SHUFFLE_SOUND = "/ccg/audio/shuffle.mp3";
const DRAW_SOUND = "/ccg/audio/draw.mp3";
const protectedFinishes = CCG_BASE_FINISH_ORDER.filter(
  (finish): finish is Exclude<CcgBaseFinish, "standard"> => finish !== "standard",
);
const tearParticles = [
  { x: -132, y: -74, rotate: -34, delay: 90 },
  { x: -98, y: -126, rotate: -18, delay: 120 },
  { x: -48, y: -146, rotate: 12, delay: 145 },
  { x: 24, y: -154, rotate: 28, delay: 110 },
  { x: 86, y: -118, rotate: 46, delay: 135 },
  { x: 138, y: -62, rotate: 65, delay: 95 },
  { x: -142, y: 30, rotate: -58, delay: 150 },
  { x: -82, y: 82, rotate: -26, delay: 170 },
  { x: 88, y: 76, rotate: 34, delay: 160 },
  { x: 146, y: 24, rotate: 62, delay: 130 },
];

function makeIdempotencyKey(): string {
  return `pack_${window.crypto.randomUUID()}`;
}

function randomIndex(length: number): number {
  if (length <= 1) return 0;
  const value = new Uint32Array(1);
  window.crypto.getRandomValues(value);
  return value[0] % length;
}

// Sealed packs in a multi-pack opening reuse the single-pack card fan, centered when fewer packs opened.
function getMultiPackFan(index: number, count: number) {
  const fanIndex = index + Math.floor((fanAngles.length - count) / 2);
  return { offset: index - (count - 1) / 2, angle: fanAngles[fanIndex] ?? 0, y: fanOffsets[fanIndex] ?? 0 };
}

function getPullStatusKey(result: CcgOpening["results"][number]):
  | "open.duplicateBonusPack"
  | "open.completedBonusPack"
  | "open.newCard"
  | "open.newFinish"
  | "open.newSnapshot"
  | "open.duplicate"
  | "open.newPull" {
  if (result.duplicateMilestonePacks) return "open.duplicateBonusPack";
  if (result.bonusPackReward) return "open.completedBonusPack";
  if (result.isNewCard) return "open.newCard";
  if (result.isNewFinish) return "open.newFinish";
  if (result.isNewSnapshot) return "open.newSnapshot";
  return result.isDuplicate ? "open.duplicate" : "open.newPull";
}

function PackSetIcon({ set, size = 40, className }: { set?: CcgSet; size?: number; className?: string }) {
  return (
    <IconImage
      iconFilename={set?.kind === "supporter"
        ? "inv_misc_ticket_tarot_madness.jpg"
        : set?.iconUrl ?? "inv_inscription_tarot_6ohealerdeck.jpg"}
      alt=""
      width={size}
      height={size}
      className={className}
    />
  );
}

function playSound(source: string | null | undefined, channel: CcgAudioChannel, volume: number, playbackRate = 1): void {
  playCcgSound(source, channel, volume, { playbackRate });
}

function playPackSound(source: string | null | undefined, volume: number, playbackRate = 1): void {
  playSound(source, "effects", volume, playbackRate);
}

function playRandomPackSound(sources: readonly string[], volume: number): void {
  playPackSound(sources[randomIndex(sources.length)], volume);
}

export default function CcgOpenPage() {
  const t = useTranslations("ccg");
  const locale = useLocale() === "fi" ? "fi" : "en";
  const router = useRouter();
  const { login, user, isLoading: authLoading } = useAuth();
  const queryClient = useQueryClient();
  const sessionQuery = useCcgSession(!authLoading);
  const setsQuery = useCcgSets(!authLoading);
  const searchParams = useSearchParams();
  const hydrated = useHydrated();
  const prefersReducedMotion = usePrefersReducedMotion();
  const [recoveryRequest] = useState(() => readRecoveryRequest(searchParams));
  const [selectedSetId, setSelectedSetId] = useState(() => searchParams.get("set") || ALL_RAIDS);
  // Undefined until raids are picked on this page; the address, then the saved choice, applies until then.
  const [chosenCustomSetIds, setCustomSetIds] = useState<string[] | null | undefined>(() => {
    const requested = searchParams.get("sets");
    return requested ? requested.split(",").filter((id) => OBJECT_ID_PATTERN.test(id)) : undefined;
  });
  const storedCustomSetIds = useMemo(() => (hydrated ? readStoredCustomSetIds() : null), [hydrated]);
  const customSetIds = chosenCustomSetIds === undefined ? storedCustomSetIds : chosenCustomSetIds;
  const [customizeSetsOpen, setCustomizeSetsOpen] = useState(false);
  const [opening, setOpening] = useState<CcgOpening | null>(null);
  const [openingPackCount, setOpeningPackCount] = useState(1);
  const [multiPackEnabled, setMultiPackEnabled] = useState(false);
  const [recoveryId, setRecoveryId] = useState(recoveryRequest.openingId);
  const [recoveryBatchId, setRecoveryBatchId] = useState(recoveryRequest.batchId);
  const [revealedRecoveryId, setRevealedRecoveryId] = useState(recoveryRequest.revealedId);
  const [revealPlan, setRevealPlan] = useState<{ openingId: string; immediate: boolean; shuffle: boolean } | null>(null);
  const [revealPhase, setRevealPhase] = useState<RevealPhase>("idle");
  const [dealtCards, setDealtCards] = useState(0);
  const [revealedCards, setRevealedCards] = useState<Set<number>>(() => new Set());
  const [mobileAdvancedCards, setMobileAdvancedCards] = useState<Set<number>>(() => new Set());
  const [mobileSummaryVisible, setMobileSummaryVisible] = useState(false);
  const [isMobileRevealViewport, setIsMobileRevealViewport] = useState(false);
  const [isDesktopRevealViewport, setIsDesktopRevealViewport] = useState(false);
  const [openAnotherReadyFor, setOpenAnotherReadyFor] = useState<string | null>(null);
  const [isMobileRevealAllHolding, setIsMobileRevealAllHolding] = useState(false);
  const [isMobileAutoRevealing, setIsMobileAutoRevealing] = useState(false);
  const [isRevealCascading, setIsRevealCascading] = useState(false);
  const [activeReveal, setActiveReveal] = useState<{ index: number; x: number; y: number } | null>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [viewerOriginElement, setViewerOriginElement] = useState<HTMLElement | null>(null);
  const [viewerOriginBounds, setViewerOriginBounds] = useState<CardViewerOriginBounds | null>(null);
  const [viewerSharedTransition, setViewerSharedTransition] = useState(false);
  const [packSelectorOpen, setPackSelectorOpen] = useState(false);
  const [isPackCycling, setIsPackCycling] = useState(false);
  const [rechargeNow, setRechargeNow] = useState(() => Date.now());
  const cardFanScrollerRef = useRef<HTMLDivElement | null>(null);
  const packSelectorDialogRef = useRef<HTMLDivElement | null>(null);
  const packSelectorToggleRef = useRef<HTMLButtonElement | null>(null);
  const cardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const qualitySoundTimersRef = useRef<number[]>([]);
  const quipSoundTimersRef = useRef<number[]>([]);
  const announcerSoundTimersRef = useRef<number[]>([]);
  const packDragRef = useRef({ pointerId: -1, startX: 0, startY: 0, dragging: false, suppressClick: false });
  const sealedMotionFrame = useRef<number | null>(null);
  const pendingSealedMotion = useRef<{ element: HTMLButtonElement; x: number; y: number } | null>(null);
  const packRequestStartedAtRef = useRef<number | null>(null);
  const mobileSummaryTimerRef = useRef<number | null>(null);
  const mobileRevealAllHoldTimerRef = useRef<number | null>(null);
  const mobileAutoRevealTimersRef = useRef<number[]>([]);
  const revealCascadeRef = useRef<{ timers: number[]; pending: Set<number> } | null>(null);
  const mobileRevealAllPointerActiveRef = useRef(false);
  const desktopPackActionRef = useRef<HTMLButtonElement | null>(null);
  const skipNextDesktopCardAutofocusRef = useRef(false);
  const packRequestPendingRef = useRef(false);
  const mobileCardGestureRef = useRef({
    pointerId: -1,
    index: -1,
    startX: 0,
    startY: 0,
    dragging: false,
    suppressClick: false,
  });
  const recoveryQuery = useCcgOpening(recoveryId, !authLoading && sessionQuery.isSuccess);
  const recoveryBatchQuery = useCcgOpeningBatch(recoveryBatchId, !authLoading && sessionQuery.isSuccess);
  const session = sessionQuery.data;
  const noPacks = session ? session.packs.totalRemaining <= 0 : false;
  const pickemOpportunityQuery = usePickemCcgOpportunity(Boolean(user) && session?.ownerType === "user" && Boolean(opening) && noPacks);
  const sets = setsQuery.data?.sets;
  const raidSets = useMemo(
    () => (sets ?? [])
      .filter((set) => set.kind === "raid" && (set.state === "current" || set.state === "legacy") && set.cardCount > 0)
      .sort((left, right) => Number(right.state === "current") - Number(left.state === "current") || right.zoneId - left.zoneId),
    [sets],
  );
  const currentSets = useMemo(() => raidSets.filter((set) => set.state === "current"), [raidSets]);
  const currentSet = currentSets[0];
  const supporterSet = useMemo(() => sets?.find((set) => set.kind === "supporter"), [sets]);
  const latestRaidSet = raidSets[0];
  const pinnedSets = [supporterSet, latestRaidSet].filter((set): set is CcgSet => Boolean(set));
  const remainingRaidSets = raidSets.filter((set) => set.id !== latestRaidSet?.id);
  const selectableSets = useMemo(() => [...raidSets, ...(supporterSet ? [supporterSet] : [])], [raidSets, supporterSet]);
  const selectedSet = useMemo(() => selectableSets.find((set) => set.id === selectedSetId), [selectableSets, selectedSetId]);
  const allRaids = !selectedSet;
  const featuredPackSet = selectedSet ?? currentSet;
  const selectedPackSets = selectedSet ? [selectedSet] : raidSets.filter((set) => customSetIds === null || customSetIds.includes(set.id));
  const hasCustomQualityRow = Boolean(selectedSet?.kind === "raid" && selectedSet.customFinish);
  const qualityRows = useMemo(() => [
    ...protectedFinishes.map((finish) => ({
      key: finish,
      finish,
      counter: session?.qualityProtection[finish] ?? 0,
      hardPity: CCG_FINISH_PITY_LIMITS[finish],
    })),
    ...[selectedSet].flatMap((set) => {
      if (set?.kind !== "raid" || !set.customFinish) return [];
      const progress = session?.customQualityProtection?.find((row) => row.setSlug === set.slug);
      return [{
        key: `${set.slug}:${set.customFinish.key}`,
        finish: set.customFinish.key,
        counter: progress?.counter ?? 0,
        hardPity: set.customFinish.hardPity,
      }];
    }),
  ], [selectedSet, session]);
  const oddsFormat = useMemo(
    () => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }),
    [locale],
  );
  const selectedPackCardCount = selectedPackSets.reduce((total, set) => total + set.cardCount, 0);
  const selectedPackOwnedCount = selectedPackSets.reduce((total, set) => total + set.ownedCards, 0);
  const selectedPackProgress = selectedPackCardCount > 0 ? Math.min(1, selectedPackOwnedCount / selectedPackCardCount) : 0;
  const poolTitle = selectedSet?.raidName ?? t("open.allRaids");

  useEffect(() => {
    const mobileViewport = window.matchMedia(MOBILE_REVEAL_BREAKPOINT);
    const desktopViewport = window.matchMedia(DESKTOP_REVEAL_BREAKPOINT);
    const updateRevealViewports = () => {
      setIsMobileRevealViewport(mobileViewport.matches);
      setIsDesktopRevealViewport(desktopViewport.matches);
    };
    updateRevealViewports();
    mobileViewport.addEventListener("change", updateRevealViewports);
    desktopViewport.addEventListener("change", updateRevealViewports);
    return () => {
      mobileViewport.removeEventListener("change", updateRevealViewports);
      desktopViewport.removeEventListener("change", updateRevealViewports);
    };
  }, []);

  useEffect(() => {
    const handleDesktopPackShortcut = (event: KeyboardEvent) => {
      if (
        (event.code !== "Space" && event.key !== " ")
        || event.isComposing
        || event.altKey
        || event.ctrlKey
        || event.metaKey
        || event.shiftKey
        || !window.matchMedia(DESKTOP_REVEAL_BREAKPOINT).matches
      ) return;

      const target = event.target;
      if (!(target instanceof Element)) return;

      const focusedControl = target.closest("a, button, input, select, textarea, [contenteditable='true'], [role='button'], [role='link']");
      const actionButton = desktopPackActionRef.current;
      const isRevealCard = focusedControl?.classList.contains(packStyles.revealSlot) ?? false;
      if (focusedControl && focusedControl !== actionButton && !isRevealCard) return;

      event.preventDefault();
      if (event.repeat || !actionButton || actionButton.disabled) return;
      if (actionButton.dataset.packAction === "open-another") skipNextDesktopCardAutofocusRef.current = true;
      actionButton.click();
    };

    window.addEventListener("keydown", handleDesktopPackShortcut);
    return () => window.removeEventListener("keydown", handleDesktopPackShortcut);
  }, []);

  const clearMobileRevealAllTimers = () => {
    if (mobileRevealAllHoldTimerRef.current !== null) {
      window.clearTimeout(mobileRevealAllHoldTimerRef.current);
      mobileRevealAllHoldTimerRef.current = null;
    }
    mobileAutoRevealTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    mobileAutoRevealTimersRef.current = [];
  };

  const closePackSelector = () => {
    setPackSelectorOpen(false);
    window.requestAnimationFrame(() => packSelectorToggleRef.current?.focus({ preventScroll: true }));
  };

  useEffect(() => {
    preloadCcgSounds([HOVER_SOUND, FADE_OUT_SOUND, SHUFFLE_SOUND, DRAW_SOUND, ...CCG_CARD_SLIDE_SOUNDS]);
  }, []);

  useEffect(() => {
    if (!packSelectorOpen) return;

    const mobileViewport = window.matchMedia(PACK_SELECTOR_MOBILE_QUERY);

    const root = document.documentElement;
    const previousRootOverflow = root.style.overflow;
    const previousRootOverscroll = root.style.overscrollBehavior;
    const previousBodyOverflow = document.body.style.overflow;
    const previousBodyOverscroll = document.body.style.overscrollBehavior;
    root.style.overflow = "hidden";
    root.style.overscrollBehavior = "none";
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "none";

    const focusFrame = window.requestAnimationFrame(() => {
      const selectedChoice = packSelectorDialogRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
      selectedChoice?.focus({ preventScroll: true });
      selectedChoice?.scrollIntoView({ block: "center" });
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setPackSelectorOpen(false);
        window.requestAnimationFrame(() => packSelectorToggleRef.current?.focus({ preventScroll: true }));
        return;
      }
      if (event.key !== "Tab") return;

      const dialog = packSelectorDialogRef.current;
      const focusable = dialog
        ? Array.from(dialog.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")).filter((button) => button.offsetParent !== null)
        : [];
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const handleViewportChange = (event: MediaQueryListEvent) => {
      if (!event.matches) setPackSelectorOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    mobileViewport.addEventListener("change", handleViewportChange);

    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleKeyDown);
      mobileViewport.removeEventListener("change", handleViewportChange);
      root.style.overflow = previousRootOverflow;
      root.style.overscrollBehavior = previousRootOverscroll;
      document.body.style.overflow = previousBodyOverflow;
      document.body.style.overscrollBehavior = previousBodyOverscroll;
    };
  }, [packSelectorOpen]);

  useEffect(() => {
    if (!opening) return;
    preloadCcgSounds(opening.results.flatMap((result) => {
      const qualitySound = getCcgQualityRevealSoundFile(result.finish, result.artVariant);
      const qualitySource = qualitySound && hasCcgQualityRevealSound(result.finish, result.card.tierGrade, result.artVariant)
        ? `/ccg/audio/quality/${qualitySound}`
        : null;
      return [
        qualitySource,
        result.card.quip?.audioPath,
        ...getCcgAnnouncerSoundSequences(locale, result.finish, result.card.tierGrade, result.artVariant).flat(),
      ];
    }));
  }, [locale, opening]);

  useEffect(() => {
    if (!recoveryRequest.invalid) return;
    const params = new URLSearchParams(window.location.search);
    params.delete("opening");
    params.delete("batch");
    params.delete("revealed");
    const search = params.toString();
    router.replace(`${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`, { scroll: false });
  }, [recoveryRequest, router]);

  useEffect(
    () => () => {
      if (sealedMotionFrame.current !== null) cancelAnimationFrame(sealedMotionFrame.current);
      if (mobileSummaryTimerRef.current !== null) window.clearTimeout(mobileSummaryTimerRef.current);
      if (mobileRevealAllHoldTimerRef.current !== null) window.clearTimeout(mobileRevealAllHoldTimerRef.current);
      mobileAutoRevealTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      revealCascadeRef.current?.timers.forEach((timer) => window.clearTimeout(timer));
      qualitySoundTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      quipSoundTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      announcerSoundTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    },
    [],
  );

  // A recovered pack is shown in the render where its data arrives.
  const recoveredOpenings = recoveryBatchQuery.data?.openings ?? (recoveryQuery.data ? [recoveryQuery.data] : null);
  const recovered = recoveredOpenings?.length ? combineCcgOpenings(recoveredOpenings) : null;
  if (recoveredOpenings && recovered && opening?.id !== recovered.id) {
    setSelectedSetId(recovered.selection.type === "supporter" ? supporterSet?.id ?? ALL_RAIDS : recovered.selection.type === "raid" ? recovered.selection.setId : ALL_RAIDS);
    if (recovered.selection.type === "all") setCustomSetIds(recovered.selection.setIds ?? null);
    setOpeningPackCount(recoveredOpenings.length);
    setOpening(recovered);
  }

  // Each new pack starts its reveal from a clean state in the render that shows it.
  if (opening && opening.id !== revealPlan?.openingId) {
    const revealImmediately = opening.id === revealedRecoveryId;
    const immediate = prefersReducedMotion || revealImmediately;
    const allCards = () => new Set(opening.results.map((_, index) => index));
    setRevealPlan({ openingId: opening.id, immediate, shuffle: prefersReducedMotion && !revealImmediately });
    setIsRevealCascading(false);
    setViewerIndex(null);
    setViewerOriginElement(null);
    setViewerOriginBounds(null);
    setActiveReveal(null);
    setIsMobileRevealAllHolding(false);
    setIsMobileAutoRevealing(false);
    setRevealPhase(immediate ? "ready" : "holding");
    setDealtCards(immediate ? opening.results.length : 0);
    setRevealedCards(immediate ? allCards() : new Set());
    setMobileAdvancedCards(immediate ? allCards() : new Set());
    setMobileSummaryVisible(immediate);
  }

  useEffect(() => {
    if (!opening || revealPlan?.openingId !== opening.id) return;
    cardFanScrollerRef.current?.scrollTo({ left: 0 });
    const total = opening.results.length;
    revealCascadeRef.current?.timers.forEach((timer) => window.clearTimeout(timer));
    revealCascadeRef.current = null;
    qualitySoundTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    qualitySoundTimersRef.current = [];
    quipSoundTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    quipSoundTimersRef.current = [];
    announcerSoundTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    announcerSoundTimersRef.current = [];
    if (revealPlan.immediate) {
      if (revealPlan.shuffle) playPackSound(SHUFFLE_SOUND, 0.42);
      return;
    }

    let tearTimer: number | undefined;
    let readyTimer: number | undefined;
    const drawSoundTimers: number[] = [];
    const mobileOpening = window.matchMedia(MOBILE_REVEAL_BREAKPOINT).matches;
    const multiPack = openingPackCount > 1;
    // The sealed batch already entered while the request was running.
    const holdMs = multiPack && packRequestStartedAtRef.current !== null
      ? Math.max(0, 700 - (performance.now() - packRequestStartedAtRef.current))
      : multiPack ? 700 : 240;
    packRequestStartedAtRef.current = null;
    const drawSoundCount = Math.min(total, 5);
    const drawSoundSpacing = multiPack ? (total * MULTI_FAN_DEAL_STAGGER_MS) / drawSoundCount : 58;
    const holdTimer = window.setTimeout(() => {
      if (multiPack) {
        Array.from({ length: openingPackCount }).forEach((_, index) => {
          drawSoundTimers.push(window.setTimeout(() => playPackSound(SHUFFLE_SOUND, 0.3, 0.94 + index * 0.04), index * 95));
        });
      } else {
        playPackSound(SHUFFLE_SOUND, 0.42);
      }
      setRevealPhase("tearing");
      tearTimer = window.setTimeout(() => {
        setDealtCards(total);
        Array.from({ length: drawSoundCount }).forEach((_, index) => {
          drawSoundTimers.push(window.setTimeout(() => playPackSound(DRAW_SOUND, 0.32, [0.96, 1.02, 0.99, 1.04, 0.97][index] ?? 1), index * drawSoundSpacing));
        });
        if (mobileOpening) {
          setRevealPhase("ready");
        } else {
          setRevealPhase("dealing");
          readyTimer = window.setTimeout(() => setRevealPhase("ready"), multiPack ? 620 + total * MULTI_FAN_DEAL_STAGGER_MS : 780);
        }
      }, multiPack ? 760 : 640);
    }, holdMs);

    return () => {
      window.clearTimeout(holdTimer);
      if (tearTimer) window.clearTimeout(tearTimer);
      if (readyTimer) window.clearTimeout(readyTimer);
      drawSoundTimers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [opening, openingPackCount, revealPlan]);

  useEffect(() => {
    if (revealPhase !== "ready" || revealedCards.size > 0) return;
    if (skipNextDesktopCardAutofocusRef.current) {
      skipNextDesktopCardAutofocusRef.current = false;
      return;
    }
    cardRefs.current[0]?.focus({ preventScroll: true });
  }, [revealPhase, revealedCards.size]);

  const showMobileSummaryAfterFinalCard = () => {
    if (mobileSummaryTimerRef.current !== null) window.clearTimeout(mobileSummaryTimerRef.current);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      mobileSummaryTimerRef.current = null;
      setMobileSummaryVisible(true);
      return;
    }
    mobileSummaryTimerRef.current = window.setTimeout(() => {
      mobileSummaryTimerRef.current = null;
      setMobileSummaryVisible(true);
    }, MOBILE_SUMMARY_DELAY_MS);
  };

  const journey = useJourney();
  const mutation = useMutation({
    onMutate: () => journey?.startTask("ccg_pack"),
    mutationFn: async (request: PackRequest) => {
      const showAfter = performance.now() + request.exitMs;
      packRequestStartedAtRef.current = request.count > 1 ? performance.now() : null;
      const packRequest = { idempotencyKey: request.idempotencyKey, type: request.type, setId: request.setId, setIds: request.setIds };
      let openings: CcgOpening[];
      if (request.count > 1) {
        // The server opens every pack in one transaction, so a batch either fully opens or not at all.
        const batch = await api.openCcgPackBatch({ ...packRequest, count: request.count });
        queryClient.setQueryData(queryKeys.ccg.openingBatch(batch.batchId), batch);
        openings = batch.openings;
      } else {
        openings = [await api.openCcgPack(packRequest)];
      }
      const exitRemainingMs = showAfter - performance.now();
      if (exitRemainingMs > 0) await new Promise((resolve) => window.setTimeout(resolve, exitRemainingMs));
      for (const opened of openings) queryClient.setQueryData(queryKeys.ccg.opening(opened.id), opened);
      const result = combineCcgOpenings(openings);
      const url = new URL(window.location.href);
      url.searchParams.delete("mode");
      if (result.selection.type === "supporter") url.searchParams.set("set", supporterSet?.id ?? "");
      else if (result.selection.type === "raid") url.searchParams.set("set", result.selection.setId);
      else url.searchParams.delete("set");
      if (result.selection.type === "all" && result.selection.setIds) url.searchParams.set("sets", result.selection.setIds.join(","));
      else url.searchParams.delete("sets");
      if (result.batchId) {
        url.searchParams.set("batch", result.batchId);
        url.searchParams.delete("opening");
      } else {
        url.searchParams.set("opening", result.id);
        url.searchParams.delete("batch");
      }
      url.searchParams.delete("revealed");
      router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
      return { result, packCount: openings.length };
    },
    onSuccess: ({ result, packCount }, _request, finish) => {
      finish?.("success");
      setRevealedRecoveryId(null);
      setRechargeNow(Date.now());
      setIsPackCycling(false);
      setOpeningPackCount(packCount);
      setRevealPhase("holding");
      setDealtCards(0);
      setRevealedCards(new Set());
      setActiveReveal(null);
      setSelectedSetId(result.selection.type === "supporter" ? supporterSet?.id ?? ALL_RAIDS : result.selection.type === "raid" ? result.selection.setId : ALL_RAIDS);
      if (result.selection.type === "all") setCustomSetIds(result.selection.setIds ?? null);
      setOpening(result);
      const updates = result.cacheUpdates;
      if (updates) {
        queryClient.setQueryData<CcgSession>(queryKeys.ccg.session, (session) => session && updateCcgSessionAfterOpening(session, updates));
        queryClient.setQueryData<{ sets: CcgSet[] }>(queryKeys.ccg.sets, (data) => data && ({
          sets: updateCcgSetsAfterOpening(data.sets, updates),
        }));
      } else {
        queryClient.invalidateQueries({ queryKey: queryKeys.ccg.session });
        queryClient.invalidateQueries({ queryKey: queryKeys.ccg.sets });
      }
      queryClient.invalidateQueries({ queryKey: ["ccg", "catalog"] });
      queryClient.invalidateQueries({ queryKey: ["ccg", "collection"] });
      queryClient.invalidateQueries({ queryKey: ["ccg", "featured"] });
    },
    onError: (_error, _request, finish) => {
      finish?.("failure");
      packRequestStartedAtRef.current = null;
      skipNextDesktopCardAutofocusRef.current = false;
      setIsPackCycling(false);
    },
    onSettled: () => {
      packRequestPendingRef.current = false;
    },
  });

  const submitPackOpening = (selection: PackSelection, packCount = 1, exitMs = 0): boolean => {
    if (packRequestPendingRef.current) return false;
    packRequestPendingRef.current = true;
    const request: PackRequest = { ...selection, idempotencyKey: makeIdempotencyKey(), count: packCount, exitMs };
    mutation.mutate(request);
    return true;
  };

  const queryFailed = sessionQuery.isError || setsQuery.isError;
  const packError = mutation.error instanceof ApiError && mutation.error.code === "selected_sets_unavailable"
    ? t("open.selectedSetsUnavailable")
    : mutation.error instanceof ApiError && mutation.error.code === "invalid_pack_sets"
      ? t("open.selectAtLeastOneSet")
      : mutation.error?.message;
  const bootstrapLoading = authLoading
    || sessionQuery.isPending
    || setsQuery.isPending
    || !hydrated
    || (Boolean(recoveryId) && recoveryQuery.isPending)
    || (Boolean(recoveryBatchId) && recoveryBatchQuery.isPending);
  const clearSavedOpening = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
    clearMobileRevealAllTimers();
    cancelRevealCascade();
    qualitySoundTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    qualitySoundTimersRef.current = [];
    quipSoundTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    quipSoundTimersRef.current = [];
    announcerSoundTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    announcerSoundTimersRef.current = [];
    setOpening(null);
    setOpeningPackCount(1);
    setMultiPackEnabled(false);
    setRevealPhase("idle");
    setDealtCards(0);
    setRevealedCards(new Set());
    setMobileAdvancedCards(new Set());
    setMobileSummaryVisible(false);
    setIsMobileRevealAllHolding(false);
    setIsMobileAutoRevealing(false);
    setActiveReveal(null);
    setViewerIndex(null);
    setViewerOriginElement(null);
    setViewerOriginBounds(null);
    setRecoveryId("");
    setRecoveryBatchId("");
    setRevealedRecoveryId(null);
    setRevealPlan(null);
  };

  const allRevealed = Boolean(opening) && revealedCards.size >= (opening?.results.length ?? 0);
  const packComplete = allRevealed && (!isMobileRevealViewport || mobileSummaryVisible);

  const openingId = opening?.id;
  useEffect(() => {
    if (!packComplete || !isDesktopRevealViewport || !openingId) return;
    const readyTimer = window.setTimeout(() => setOpenAnotherReadyFor(openingId), DESKTOP_ACTION_READY_DELAY_MS);
    return () => window.clearTimeout(readyTimer);
  }, [isDesktopRevealViewport, openingId, packComplete]);
  const isDesktopOpenAnotherReady = packComplete && isDesktopRevealViewport && openAnotherReadyFor === openingId;

  const mobileActiveCardIndex = opening
    ? opening.results.findIndex((_, index) => !mobileAdvancedCards.has(index))
    : -1;
  const mobileActiveCardRevealed = mobileActiveCardIndex >= 0 && revealedCards.has(mobileActiveCardIndex);
  const summaryRankByIndex = useMemo(() => {
    if (!opening) return new Map<number, number>();
    const ranked = opening.results
      .map((result, index) => ({ result, index }))
      .sort((left, right) => compareCcgPullQuality(left.result, right.result) || left.index - right.index);
    return new Map(ranked.map(({ index }, rank) => [index, rank]));
  }, [opening]);

  useEffect(() => {
    if (!isMobileRevealViewport || mobileActiveCardIndex < 0 || revealPhase !== "ready") return;
    const focusFrame = window.requestAnimationFrame(() => cardRefs.current[mobileActiveCardIndex]?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(focusFrame);
  }, [isMobileRevealViewport, mobileActiveCardIndex, revealPhase]);

  const advanceMobileCard = (index: number) => {
    if (!opening || index !== mobileActiveCardIndex || !revealedCards.has(index) || mobileSummaryVisible) return;
    setMobileAdvancedCards((current) => new Set(current).add(index));
    if (mobileAdvancedCards.size >= opening.results.length - 1) {
      showMobileSummaryAfterFinalCard();
    }
  };

  const playQualitySoundAfterFlip = (index: number) => {
    const result = opening?.results[index];
    if (!result || !hasCcgQualityRevealSound(result.finish, result.card.tierGrade, result.artVariant)) return;
    const soundFile = getCcgQualityRevealSoundFile(result.finish, result.artVariant);
    if (!soundFile) return;
    const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 200;
    const timer = window.setTimeout(() => playPackSound(`/ccg/audio/quality/${soundFile}`, 0.4), delay);
    qualitySoundTimersRef.current.push(timer);
  };

  const playQuipAfterFlip = (index: number) => {
    const result = opening?.results[index];
    const source = result?.card.quip?.audioPath;
    if (!source || getCcgPlaybackVolume("quips", 0.9) <= 0) return;
    const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 220;
    const timer = window.setTimeout(() => playSound(source, "quips", 0.9), delay);
    quipSoundTimersRef.current.push(timer);
  };

  const playAnnouncerAfterFlip = (index: number) => {
    const result = opening?.results[index];
    const available = result
      ? getCcgAnnouncerSoundSequences(locale, result.finish, result.card.tierGrade, result.artVariant)
      : [];
    if (available.length === 0) return;
    const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 360;
    const timer = window.setTimeout(
      () => playCcgSoundSequence(available[randomIndex(available.length)], "announcer", 0.78),
      delay,
    );
    announcerSoundTimersRef.current.push(timer);
  };

  const revealCard = (index: number, event?: ReactMouseEvent<HTMLButtonElement>) => {
    if (revealPhase !== "ready" || index >= dealtCards) return;
    if (isMobileRevealViewport && mobileCardGestureRef.current.suppressClick) {
      mobileCardGestureRef.current.suppressClick = false;
      return;
    }
    if (isMobileRevealViewport && !packComplete && index !== mobileActiveCardIndex) return;
    if (revealedCards.has(index)) {
      if (isMobileRevealViewport && !packComplete) {
        advanceMobileCard(index);
        return;
      }
      const originElement = event?.currentTarget ?? cardRefs.current[index];
      void openCardViewer(originElement, (sharedTransition, originBounds) => {
        setViewerOriginElement(originElement);
        setViewerOriginBounds(originBounds);
        setViewerSharedTransition(sharedTransition);
        setViewerIndex(index);
      }, event);
      return;
    }
    if (event && event.detail > 0 && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      const surface = event.currentTarget.querySelector<HTMLElement>("[data-card-surface]");
      const bounds = (surface ?? event.currentTarget).getBoundingClientRect();
      setActiveReveal({
        index,
        x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
        y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)),
      });
    }
    playRandomPackSound(CCG_CARD_SLIDE_SOUNDS, 0.36);
    playQualitySoundAfterFlip(index);
    playQuipAfterFlip(index);
    if (!opening?.results[index]?.card.quip?.audioPath) playAnnouncerAfterFlip(index);
    setRevealedCards((current) => new Set(current).add(index));
  };

  const finishRevealAll = () => {
    if (!opening) return;
    setRevealedCards(new Set(opening.results.map((_, index) => index)));
    setMobileAdvancedCards(new Set(opening.results.map((_, index) => index)));
    setMobileSummaryVisible(true);
  };

  const cancelRevealCascade = () => {
    revealCascadeRef.current?.timers.forEach((timer) => window.clearTimeout(timer));
    revealCascadeRef.current = null;
    setIsRevealCascading(false);
  };

  const revealAll = () => {
    // Nothing responds while a cascade runs; it always plays out.
    if (!opening || revealPhase !== "ready" || revealCascadeRef.current) return;
    setActiveReveal(null);
    const prioritizedResults = opening.results
      .map((result, index) => ({ result, index }))
      .filter(({ index }) => !revealedCards.has(index))
      .sort((left, right) => compareCcgPullQuality(left.result, right.result) || left.index - right.index);
    const qualityResult = prioritizedResults.find(({ result }) => (
      hasCcgQualityRevealSound(result.finish, result.card.tierGrade, result.artVariant)
    ));
    const voiceResult = prioritizedResults.find(({ result }) => (
      result.card.quip?.audioPath
        ? getCcgPlaybackVolume("quips", 0.9) > 0
        : getCcgPlaybackVolume("announcer", 0.78) > 0
          && getCcgAnnouncerSoundSequences(locale, result.finish, result.card.tierGrade, result.artVariant).length > 0
    ));
    // Only the best card speaks, whenever it flips.
    const playBestCardAudio = (index: number) => {
      if (index === qualityResult?.index) playQualitySoundAfterFlip(index);
      if (index !== voiceResult?.index) return;
      if (voiceResult.result.card.quip?.audioPath) playQuipAfterFlip(index);
      else playAnnouncerAfterFlip(index);
    };
    const unrevealed = opening.results.map((_, index) => index).filter((index) => !revealedCards.has(index));
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (openingPackCount < 2 || reducedMotion || unrevealed.length < 2) {
      playRandomPackSound(CCG_CARD_SLIDE_SOUNDS, REVEAL_FLIP_VOLUME);
      unrevealed.forEach(playBestCardAudio);
      finishRevealAll();
      return;
    }

    // Multi-pack openings flip one card at a time in fan order instead of all at once.
    const pending = new Set(unrevealed);
    const revealCard = (index: number) => {
      pending.delete(index);
      playRandomPackSound(CCG_CARD_SLIDE_SOUNDS, REVEAL_FLIP_VOLUME * MULTI_REVEAL_FLIP_VOLUME_MULTIPLIER);
      playBestCardAudio(index);
      setRevealedCards((current) => new Set(current).add(index));
    };
    const timers = unrevealed.map((index, position) => window.setTimeout(() => {
      revealCard(index);
      if (pending.size > 0) return;
      revealCascadeRef.current = null;
      setIsRevealCascading(false);
      finishRevealAll();
    }, position * MULTI_REVEAL_STAGGER_MS));
    revealCascadeRef.current = { timers, pending };
    setIsRevealCascading(true);
  };

  const stopMobileRevealAll = () => {
    clearMobileRevealAllTimers();
    setIsMobileRevealAllHolding(false);
    setIsMobileAutoRevealing(false);
  };

  const runMobileRevealAll = (interruptible = false) => {
    if (!opening || revealPhase !== "ready" || isMobileAutoRevealing) return;
    clearMobileRevealAllTimers();
    setIsMobileAutoRevealing(true);
    const remaining = opening.results
      .map((result, index) => ({ result, index }))
      .filter(({ index }) => !mobileAdvancedCards.has(index));
    if (remaining.length === 0) {
      setMobileSummaryVisible(true);
      stopMobileRevealAll();
      return;
    }
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const revealDuration = reducedMotion ? 0 : 420;
    const nextCardDelay = reducedMotion ? 0 : 90;
    const schedule = (callback: () => void, delay: number) => {
      const timer = window.setTimeout(callback, delay);
      mobileAutoRevealTimersRef.current.push(timer);
    };

    const prioritizedResult = [...remaining]
      .sort((left, right) => compareCcgPullQuality(left.result, right.result) || left.index - right.index)[0];

    const complete = () => {
      if (prioritizedResult?.result.card.quip?.audioPath) playQuipAfterFlip(prioritizedResult.index);
      else if (prioritizedResult) playAnnouncerAfterFlip(prioritizedResult.index);
      showMobileSummaryAfterFinalCard();
      setIsMobileRevealAllHolding(false);
      setIsMobileAutoRevealing(false);
      mobileAutoRevealTimersRef.current = [];
    };

    const continueHolding = () => !interruptible || mobileRevealAllPointerActiveRef.current;
    const revealNext = (position: number) => {
      if (!continueHolding()) {
        stopMobileRevealAll();
        return;
      }

      const { result, index } = remaining[position];
      const lastCard = position === remaining.length - 1;
      const advance = () => {
        if (!continueHolding()) {
          stopMobileRevealAll();
          return;
        }
        setMobileAdvancedCards((current) => new Set(current).add(index));
        if (lastCard) {
          complete();
          return;
        }
        schedule(() => revealNext(position + 1), nextCardDelay);
      };

      if (revealedCards.has(index)) {
        advance();
        return;
      }

      playRandomPackSound(CCG_CARD_SLIDE_SOUNDS, 0.3);
      if (hasCcgQualityRevealSound(result.finish, result.card.tierGrade, result.artVariant)) playQualitySoundAfterFlip(index);
      setRevealedCards((current) => new Set(current).add(index));
      schedule(advance, revealDuration);
    };

    revealNext(0);
  };

  const startMobileRevealAllHold = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!isMobileRevealViewport || isMobileAutoRevealing || revealPhase !== "ready") return;
    clearMobileRevealAllTimers();
    mobileRevealAllPointerActiveRef.current = true;
    setIsMobileRevealAllHolding(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    mobileRevealAllHoldTimerRef.current = window.setTimeout(() => {
      mobileRevealAllHoldTimerRef.current = null;
      runMobileRevealAll(true);
    }, 180);
  };

  const cancelMobileRevealAllHold = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!isMobileRevealViewport) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    stopMobileRevealAll();
    window.setTimeout(() => {
      mobileRevealAllPointerActiveRef.current = false;
    }, 0);
  };

  const canOpen = hydrated && !recoveryId && !recoveryBatchId && Boolean(session) && !queryFailed && selectedPackCardCount > 0 && !noPacks && !mutation.isPending && !customizeSetsOpen;
  const hasAnotherPack = Boolean(opening && session && session.packs.totalRemaining > 0);
  const pendingPackCount = isPackCycling && mutation.isPending ? mutation.variables.count : 0;
  const pendingBatch = pendingPackCount > 1;
  const displayedPackCount = pendingBatch ? pendingPackCount : openingPackCount;
  const isMultiOpening = Boolean(opening) && displayedPackCount > 1;
  const multiPackAvailable = isDesktopRevealViewport && (session?.packs.totalRemaining ?? 0) >= MULTI_PACK_COUNT;
  const multiPackActive = multiPackEnabled && multiPackAvailable;
  const multiFanLayout = useMemo(
    () => (isMultiOpening && opening ? getMultiFanLayout(pendingBatch ? pendingPackCount * 5 : opening.results.length) : null),
    [isMultiOpening, opening, pendingBatch, pendingPackCount],
  );
  const shouldPromptGuestLogin = session?.ownerType === "guest" && !hasAnotherPack;
  const nextPackRemaining = opening && session
    ? Math.max(0, new Date(session.recharge.nextAt).getTime() - rechargeNow)
    : 0;
  const nextPackMinutes = Math.ceil(nextPackRemaining / (60 * 1000));
  const nextPackLabel = t("rechargeIn", {
    time: t("rechargeTime", { minutes: nextPackMinutes }),
  });
  const revealedSummary = useMemo(
    () =>
      opening?.results
        .filter((_, index) => revealedCards.has(index))
        .map((row) => `${row.card.name}, ${t(`finish.${row.finish}`)}, ${t(getPullStatusKey(row), { count: row.duplicateMilestonePacks ?? 1 })}`)
        .join(". ") ?? "",
    [opening, revealedCards, t],
  );
  const openingTargetSetId = opening?.selection.type === "supporter" ? supporterSet?.id ?? opening.sets.find((set) => set.kind === "supporter")?.id : opening?.selection.type === "raid" ? opening.selection.setId : null;
  const openingTargetSet = openingTargetSetId
    ? sets?.find((set) => set.id === openingTargetSetId) ?? opening?.sets.find((set) => set.id === openingTargetSetId)
    : undefined;
  const openingIsAllRaids = opening?.selection.type === "all";
  const openingPackSet = openingTargetSet ?? currentSet;
  const openingPackName = openingTargetSet?.raidName ?? t("open.allRaids");
  const openingSelection = opening?.selection;
  const openingCollectionSets = openingTargetSet ? [openingTargetSet] : openingSelection?.type === "all"
    ? raidSets.filter((set) => !openingSelection.setIds || openingSelection.setIds.includes(set.id))
    : [];
  const openingCollectionSetIds = new Set(openingCollectionSets.map((set) => set.id));
  const openingCollectionCardCount = openingCollectionSets.reduce((total, set) => total + set.cardCount, 0);
  const openingCollectionOwnedCount = openingCollectionSets.reduce((total, set) => total + set.ownedCards, 0);
  const openingCollectionDelta = opening
    ? opening.cacheUpdates
      ? Object.entries(opening.cacheUpdates.ownedCardsBySetDelta)
        .reduce((total, [setId, delta]) => total + (openingCollectionSetIds.has(setId) ? delta : 0), 0)
      : opening.results.reduce((total, result) => (
        total + (result.isNewCard && openingCollectionSetIds.has(result.card.set.id) ? 1 : 0)
      ), 0)
    : 0;
  const openingCollectionPreviousCount = Math.max(0, openingCollectionOwnedCount - openingCollectionDelta);
  const openingCollectionProgressFrom = openingCollectionCardCount > 0
    ? Math.min(1, openingCollectionPreviousCount / openingCollectionCardCount)
    : 0;
  const openingCollectionProgressTo = openingCollectionCardCount > 0
    ? Math.min(1, openingCollectionOwnedCount / openingCollectionCardCount)
    : 0;
  const openingCollectionName = openingPackName;
  const stageTheme = opening ? getPackTheme(openingPackSet, openingIsAllRaids) : getPackTheme(featuredPackSet, allRaids);

  const updatePackLight = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const target = event.currentTarget;
    applyPackPointerMotion(target, event.clientX, event.clientY);

    const drag = packDragRef.current;
    if (drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.dragging && Math.hypot(dx, dy) >= 7) drag.dragging = true;
    if (!drag.dragging) return;
    event.preventDefault();
    target.dataset.dragging = "true";
    target.style.setProperty("--pack-drag-x", `${Math.max(-76, Math.min(76, dx)).toFixed(1)}px`);
    target.style.setProperty("--pack-drag-y", `${Math.max(-52, Math.min(52, dy)).toFixed(1)}px`);
  };

  const applySealedCardMotion = (element: HTMLButtonElement, x: number, y: number) => {
    element.style.setProperty("--sealed-tilt-x", `${((0.5 - y) * 2.4).toFixed(2)}deg`);
    element.style.setProperty("--sealed-tilt-y", `${((x - 0.5) * 3.2).toFixed(2)}deg`);
    element.style.setProperty("--sealed-finish-x", `${(50 + (x - 0.5) * 34).toFixed(1)}%`);
    element.style.setProperty("--sealed-finish-y", `${(50 + (y - 0.5) * 24).toFixed(1)}%`);
  };

  const updateSealedCardMotion = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const y = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
    pendingSealedMotion.current = { element: event.currentTarget, x, y };
    if (sealedMotionFrame.current !== null) return;
    sealedMotionFrame.current = requestAnimationFrame(() => {
      const motion = pendingSealedMotion.current;
      if (motion) applySealedCardMotion(motion.element, motion.x, motion.y);
      pendingSealedMotion.current = null;
      sealedMotionFrame.current = null;
    });
  };

  const resetSealedCardMotion = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (sealedMotionFrame.current !== null) cancelAnimationFrame(sealedMotionFrame.current);
    sealedMotionFrame.current = null;
    pendingSealedMotion.current = null;
    applySealedCardMotion(event.currentTarget, 0.5, 0.5);
  };

  const startMobileCardTilt = (index: number, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!isMobileRevealViewport || packComplete || index !== mobileActiveCardIndex || event.button !== 0) return;
    mobileCardGestureRef.current = {
      pointerId: event.pointerId,
      index,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
      suppressClick: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const updateMobileCardTilt = (index: number, event: ReactPointerEvent<HTMLButtonElement>) => {
    const gesture = mobileCardGestureRef.current;
    if (!isMobileRevealViewport || gesture.pointerId !== event.pointerId || gesture.index !== index) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (Math.hypot(dx, dy) >= 6) gesture.dragging = true;
    if (!gesture.dragging) return;
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const y = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
    applySealedCardMotion(event.currentTarget, x, y);
  };

  const finishMobileCardTilt = (index: number, event: ReactPointerEvent<HTMLButtonElement>) => {
    const gesture = mobileCardGestureRef.current;
    if (gesture.pointerId !== event.pointerId || gesture.index !== index) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    gesture.suppressClick = gesture.dragging;
    gesture.pointerId = -1;
    gesture.index = -1;
    gesture.dragging = false;
    applySealedCardMotion(event.currentTarget, 0.5, 0.5);
    if (gesture.suppressClick) {
      window.setTimeout(() => {
        mobileCardGestureRef.current.suppressClick = false;
      }, 0);
    }
  };

  const cancelMobileCardTilt = (index: number, event: ReactPointerEvent<HTMLButtonElement>) => {
    const gesture = mobileCardGestureRef.current;
    if (gesture.pointerId !== event.pointerId || gesture.index !== index) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    gesture.pointerId = -1;
    gesture.index = -1;
    gesture.dragging = false;
    gesture.suppressClick = false;
    applySealedCardMotion(event.currentTarget, 0.5, 0.5);
  };

  const startPackDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!canOpen || event.button !== 0 || event.pointerType !== "mouse") return;
    packDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
      suppressClick: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const finishPackDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = packDragRef.current;
    if (drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    drag.suppressClick = drag.dragging;
    drag.pointerId = -1;
    drag.dragging = false;
    resetPackMotion(event.currentTarget);
  };

  const cancelPackDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = packDragRef.current;
    if (drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    drag.pointerId = -1;
    drag.dragging = false;
    drag.suppressClick = false;
    resetPackMotion(event.currentTarget);
  };

  const requestMobileFullscreen = () => {
    if (!window.matchMedia(MOBILE_REVEAL_BREAKPOINT).matches) return;
    if (document.fullscreenElement || !document.fullscreenEnabled) return;
    void document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => undefined);
  };

  const openPack = () => {
    if (packDragRef.current.suppressClick) {
      packDragRef.current.suppressClick = false;
      return;
    }
    if (!canOpen) return;
    requestMobileFullscreen();
    if (!submitPackOpening(selectedSet?.kind === "supporter" ? { type: "supporter" } : selectedSet ? { setId: selectedSet.id } : { setIds: customSetIds === null ? undefined : selectedPackSets.map((set) => set.id) })) return;
    resumeCcgAudio();
  };

  const openAnotherPack = () => {
    if (!opening || !hasAnotherPack || mutation.isPending || isPackCycling) {
      skipNextDesktopCardAutofocusRef.current = false;
      return;
    }
    const selection: PackSelection = opening.selection.type === "supporter" ? { type: "supporter" } : opening.selection.type === "raid" ? { setId: opening.selection.setId } : { setIds: opening.selection.setIds };
    // A pending batch replaces the cards with its sealed packs at once, so only single packs wait for the exit.
    const exitMs = multiPackActive || window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : PACK_EXIT_MS;
    if (!submitPackOpening(selection, multiPackActive ? MULTI_PACK_COUNT : 1, exitMs)) {
      skipNextDesktopCardAutofocusRef.current = false;
      return;
    }
    setRecoveryId("");
    setRecoveryBatchId("");
    setActiveReveal(null);
    setIsPackCycling(true);
    resumeCcgAudio();
    playPackSound(FADE_OUT_SOUND, 0.42);

  };

  useEffect(() => {
    if (!opening || hasAnotherPack) return;
    const timer = window.setInterval(() => setRechargeNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [opening, hasAnotherPack]);

  const renderSetChoice = (set: CcgSet) => (
    <button
      key={set.id}
      type="button"
      disabled={set.cardCount === 0}
      aria-pressed={selectedSet?.id === set.id}
      className={packStyles.modeChoice}
      onClick={() => {
        setSelectedSetId(set.id);
        closePackSelector();
      }}
    >
      <span className={packStyles.modeChoiceIcon}>
        <PackSetIcon set={set} />
      </span>
      <span className={packStyles.modeChoiceCopy}>
        <small>{set.kind === "supporter" ? t("open.supporterEyebrow") : set.expansionName}</small>
        <strong>{set.raidName}</strong>
      </span>
      <span className={packStyles.modeChoiceMark} aria-hidden="true" />
    </button>
  );

  if (queryFailed) {
    return (
      <CcgShell>
        <div className="mx-auto max-w-3xl px-4 py-12">
          <CcgLoadError
            onRetry={() => {
              void sessionQuery.refetch();
              void setsQuery.refetch();
            }}
          />
        </div>
      </CcgShell>
    );
  }

  if (bootstrapLoading) {
    return <CcgShell compact><CcgOpenContentSkeleton label={t("loading")} /></CcgShell>;
  }

  return (
    <CcgShell compact immersiveOnMobile={Boolean(opening)} onOpenPacksClick={clearSavedOpening}>
      <div className={`${packStyles.openWorkspace} ${packSelectorOpen ? packStyles.openWorkspacePickerOpen : ""}`}>
        {!opening ? (
          <div className={packStyles.packChooser}>
            <section className={`${packStyles.packStage} ${packStyles.packChooserStage}`} style={getPackTheme(featuredPackSet, allRaids)}>
              <span className={packStyles.stageArt} />
              <span className={packStyles.stageVeil} />
              <span className={packStyles.vaultRing} aria-hidden="true" />
              <span className={packStyles.vaultRingInner} aria-hidden="true" />
              <div className={packStyles.packChooserLayout}>
                <aside className={packStyles.packControls}>
                  <div className={`${packStyles.packSelector} ${packSelectorOpen ? packStyles.packSelectorOpen : ""}`}>
                    <button
                      ref={packSelectorToggleRef}
                      type="button"
                      className={packStyles.mobilePackSelectorSummary}
                      aria-expanded={packSelectorOpen}
                      aria-controls="ccg-pack-selector-options"
                      onClick={() => {
                        // The selector only opens as a sheet on narrow screens.
                        const narrow = window.matchMedia(PACK_SELECTOR_MOBILE_QUERY).matches;
                        setPackSelectorOpen((open) => !open && narrow);
                      }}
                    >
                      <span className={packStyles.modeChoiceIcon}>
                        <PackSetIcon set={selectedSet} />
                      </span>
                      <span className={packStyles.mobilePackSelectorCopy}>
                        <strong>
                          {selectedSet?.raidName ?? t("open.allRaids")}
                        </strong>
                        <small>{t("open.changeRaidSet")}</small>
                      </span>
                      <span className={packStyles.mobilePackSelectorChevron} aria-hidden="true" />
                    </button>

                    <div
                      ref={packSelectorDialogRef}
                      id="ccg-pack-selector-options"
                      className={packStyles.packSelectorOptions}
                      role={packSelectorOpen ? "dialog" : undefined}
                      aria-modal={packSelectorOpen || undefined}
                      aria-labelledby={packSelectorOpen ? "ccg-pack-selector-title" : undefined}
                    >
                      <header className={packStyles.mobilePackSelectorHeader}>
                        <span className={packStyles.mobilePackSelectorHeading}>
                          <small>{t("open.chooseMode")}</small>
                          <strong id="ccg-pack-selector-title">{t("open.chooseRaidSet")}</strong>
                        </span>
                        <button
                          type="button"
                          className={packStyles.mobilePackSelectorClose}
                          onClick={closePackSelector}
                          aria-label={t("open.closeRaidSetPicker")}
                        >
                          <span aria-hidden="true" />
                        </button>
                      </header>

                      <div className={packStyles.packSelectorBody}>
                        <div className={packStyles.modeChoices}>
                          <div className={packStyles.allSetsToolbar}>
                            <button
                              type="button"
                              className={packStyles.customizeSetsButton}
                              disabled={mutation.isPending || raidSets.length === 0}
                              onClick={() => {
                                setPackSelectorOpen(false);
                                setCustomizeSetsOpen(true);
                              }}
                            >
                              {t("open.customizeSets")}
                            </button>
                            <span aria-live="polite">
                              {t("open.selectedSets", { count: raidSets.filter((set) => customSetIds === null || customSetIds.includes(set.id)).length, total: raidSets.length })}
                            </span>
                          </div>
                          <button
                            type="button"
                            aria-pressed={allRaids}
                            onClick={() => {
                              setSelectedSetId(ALL_RAIDS);
                              closePackSelector();
                            }}
                            className={packStyles.modeChoice}
                          >
                            <span className={packStyles.modeChoiceIcon}>
                              <PackSetIcon />
                            </span>
                            <span className={packStyles.modeChoiceCopy}>
                              <small>{t("open.allRaidsEyebrow")}</small>
                              <strong>{t("open.allRaids")}</strong>
                            </span>
                            <span className={packStyles.modeChoiceMark} aria-hidden="true" />
                          </button>
                          {pinnedSets.map(renderSetChoice)}
                        </div>

                        <div className={packStyles.packChoiceDivider} aria-hidden="true" />

                        <div className={packStyles.legacyTarget}>
                          <div className={packStyles.raidList} aria-label={t("open.chooseRaidSet")}>
                            {remainingRaidSets.map(renderSetChoice)}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </aside>

                <div className={packStyles.packPresentation}>
                  <span className={packStyles.packMode}>
                    {selectedSet ? selectedSet.expansionName : customSetIds === null ? t("open.allRaidsEyebrow") : t("open.selectedSets", { count: selectedPackSets.length, total: raidSets.length })}
                  </span>
                  <button
                    type="button"
                    className={`${packStyles.packButton} ${mutation.isPending ? packStyles.packButtonOpening : ""}`}
                    disabled={!canOpen}
                    onClick={openPack}
                    onPointerDown={startPackDrag}
                    onPointerMove={updatePackLight}
                    onPointerUp={finishPackDrag}
                    onPointerCancel={cancelPackDrag}
                    onPointerLeave={(event) => {
                      if (packDragRef.current.pointerId === -1) resetPackMotion(event.currentTarget);
                    }}
                    onBlur={(event) => resetPackMotion(event.currentTarget)}
                    aria-label={t("open.openPack")}
                    aria-busy={mutation.isPending}
                  >
                    <PackBoosterVisual title={selectedPackCardCount > 0 ? poolTitle : t("landing.preparing")} cardsLabel={t("landing.cards")} />
                  </button>
                  <span className={packStyles.packHint}>
                    {mutation.isPending
                      ? t("open.openingHint")
                      : noPacks
                        ? t("open.noPacks")
                        : isMobileRevealViewport
                          ? t("open.mobilePackHint")
                          : t("open.packHint")}
                  </span>
                </div>

                  <aside className={packStyles.packBalancePanel}>
                    <div className={packStyles.packBalanceSummary}>
                      {session ? <PackBalance session={session} stripOnMobile /> : <div className={packStyles.balancePlaceholder} />}
                      {session?.ownerType === "user" ? <Link href="/ccg/rewards" className={styles.shellPromotedLink}>{t("rewards.view")}</Link> : null}
                    </div>
                    {session ? (
                      <div className={packStyles.qualityDetails}>
                        {selectedPackCardCount > 0 ? (
                          <section className={packStyles.qualityDetail}>
                            <h2>{t("open.collectionProgressEyebrow")}</h2>
                            <div className={packStyles.collectionProgressSummary}>
                              <span>{poolTitle}</span>
                              <strong>{selectedPackOwnedCount} / {selectedPackCardCount}</strong>
                            </div>
                            <div
                              className={packStyles.collectionProgressTrack}
                              role="progressbar"
                              aria-label={`${poolTitle}: ${selectedPackOwnedCount}/${selectedPackCardCount} ${t("landing.collected")}`}
                              aria-valuemin={0}
                              aria-valuemax={selectedPackCardCount}
                              aria-valuenow={selectedPackOwnedCount}
                            >
                              <span style={{ transform: `scaleX(${selectedPackProgress})` }} />
                            </div>
                          </section>
                        ) : null}
                        <section className={packStyles.qualityDetail}>
                          <h2>{t("open.badLuckProtectionEyebrow")}</h2>
                          <dl>
                            {qualityRows.map((row) => (
                              <div key={row.key}>
                                <dt>{t(`finish.${row.finish}`)}</dt>
                                <dd>{row.counter} / {row.hardPity}</dd>
                              </div>
                            ))}
                            {!hasCustomQualityRow ? (
                              <div className={packStyles.qualityRowPlaceholder} aria-hidden="true">
                                <dt>&nbsp;</dt>
                                <dd>&nbsp;</dd>
                              </div>
                            ) : null}
                          </dl>
                        </section>
                        <section className={packStyles.qualityDetail}>
                          <h2>{t("open.baseRatesEyebrow")}</h2>
                          <dl>
                            {qualityRows.map((row) => (
                              <div key={row.key}>
                                <dt>{t(`finish.${row.finish}`)}</dt>
                                <dd>{t("open.baseRate", { odds: oddsFormat.format(row.hardPity) })}</dd>
                              </div>
                            ))}
                            {!hasCustomQualityRow ? (
                              <div className={packStyles.qualityRowPlaceholder} aria-hidden="true">
                                <dt>&nbsp;</dt>
                                <dd>&nbsp;</dd>
                              </div>
                            ) : null}
                          </dl>
                        </section>
                      </div>
                    ) : null}
                    {recoveryQuery.isError || recoveryBatchQuery.isError ? (
                    <div className="mt-4 rounded-md border border-amber-300/20 bg-amber-300/[0.05] p-3" role="alert">
                      <p className="text-sm leading-5 text-amber-100">{t("open.recoveryFailed")}</p>
                      <button type="button" className={`${styles.secondaryButton} mt-3 w-full`} onClick={clearSavedOpening}>
                        {t("open.dismissRecovery")}
                      </button>
                    </div>
                  ) : null}
                  {mutation.error ? (
                    <p className="mt-4 text-sm text-red-300" role="alert">
                      {packError}
                    </p>
                  ) : null}
                </aside>
              </div>
            </section>
          </div>
        ) : (
          <section
            className={`${packStyles.packStage} ${packStyles.revealStage} ${packComplete ? packStyles.revealStageComplete : ""} ${isMobileAutoRevealing ? packStyles.revealStageAutoRevealing : ""} ${isPackCycling ? packStyles.revealStageCycling : ""} ${pendingBatch ? packStyles.revealStagePending : ""}`}
            style={stageTheme}
            aria-busy={isPackCycling || mutation.isPending || isMobileAutoRevealing}
          >
            <span className={packStyles.stageArt} />
            <span className={packStyles.stageVeil} />
            <span className={packStyles.vaultRing} aria-hidden="true" />
            <span className={packStyles.vaultRingInner} aria-hidden="true" />
            <button type="button" className={packStyles.mobileRevealExit} onClick={clearSavedOpening} disabled={mutation.isPending} aria-label={t("open.closeOpening")}>
              <span aria-hidden="true" />
            </button>

            {!isMultiOpening ? (
              <div
                className={`${packStyles.tearSequence} ${revealPhase === "holding" ? packStyles.tearSequenceHolding : ""} ${revealPhase === "ready" ? packStyles.tearSequenceComplete : ""}`}
                aria-hidden="true"
              >
                {revealPhase === "holding" ? (
                  <span className={`${packStyles.packButton} ${packStyles.heldPack}`}>
                    <PackBoosterVisual title={openingPackName ?? t("open.allRaids")} cardsLabel={t("landing.cards")} />
                  </span>
                ) : null}
                <span className={`${packStyles.tornHalf} ${packStyles.tornHalfLeft}`}>
                  <span />
                </span>
                <span className={`${packStyles.tornHalf} ${packStyles.tornHalfRight}`}>
                  <span />
                </span>
                <span className={packStyles.tearParticles}>
                  {tearParticles.map((particle, index) => (
                    <i
                      key={index}
                      style={
                        {
                          "--particle-x": `${particle.x}px`,
                          "--particle-y": `${particle.y}px`,
                          "--particle-rotate": `${particle.rotate}deg`,
                          "--particle-delay": `${particle.delay}ms`,
                        } as CSSProperties
                      }
                    />
                  ))}
                </span>
                <span className={packStyles.tearShardOne} />
                <span className={packStyles.tearShardTwo} />
                <span className={packStyles.tearShardThree} />
              </div>
            ) : null}

            <div className={`${packStyles.revealContent} ${packComplete ? packStyles.revealContentSummary : ""} ${revealPhase === "holding" || revealPhase === "tearing" ? packStyles.revealContentWaiting : ""}`}>
              <div className={packStyles.revealLead}>
                <span>{isMultiOpening ? `${openingPackName} · ${t("open.multiPackLead", { count: displayedPackCount })}` : openingPackName}</span>
                <strong>
                  {pendingBatch ? t("open.opening") : packComplete
                    ? isMultiOpening ? t("open.allPacksRevealed") : t("open.allRevealed")
                    : isMobileRevealViewport
                      ? mobileActiveCardRevealed ? t("open.mobileAdvancePrompt") : t("open.mobileRevealPrompt")
                      : t("open.revealPrompt")}
                </strong>
              </div>

              <div ref={cardFanScrollerRef} className={`${packStyles.cardFanScroller} ${packComplete ? packStyles.cardFanScrollerSummary : ""}`}>
                <div
                  className={`${packStyles.cardFan} ${packComplete ? packStyles.cardFanSummary : ""} ${multiFanLayout ? packStyles.multiFan : ""}`}
                  style={multiFanLayout ? { "--multi-fan-height": multiFanLayout.heightUnits, "--multi-pack-count": displayedPackCount } as CSSProperties : undefined}
                >
                  {multiFanLayout ? (
                    <div
                      key={mutation.variables?.idempotencyKey ?? opening.id}
                      className={`${packStyles.multiPackBurst} ${!pendingBatch && (revealPhase === "tearing" || revealPhase === "dealing") ? packStyles.multiPackBurstTearing : ""} ${!pendingBatch && revealPhase === "ready" ? packStyles.tearSequenceComplete : ""}`}
                      aria-hidden="true"
                    >
                      {Array.from({ length: displayedPackCount }, (_, index) => {
                        const pack = getMultiPackFan(index, displayedPackCount);
                        return (
                          <span
                            key={index}
                            className={packStyles.multiPackSlot}
                            style={{
                              "--multi-pack-index": index,
                              "--multi-pack-offset": pack.offset,
                              "--fan-angle": `${pack.angle}deg`,
                              "--fan-y": `${pack.y}px`,
                            } as CSSProperties}
                          >
                            <span className={`${packStyles.packButton} ${packStyles.multiHeldPack}`}>
                              <PackBoosterVisual title={openingPackName ?? t("open.allRaids")} cardsLabel={t("landing.cards")} />
                            </span>
                            <i className={packStyles.multiPackFlash} />
                            <span className={packStyles.multiPackShockwaves}>
                              <i />
                              <i />
                              <i />
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  ) : null}
                  {opening.results.map((result, index) => {
                    const revealed = revealedCards.has(index);
                    const dealt = index < dealtCards;
                    const special = result.finish !== "standard" || result.card.tierGrade === "S";
                    const mobileStackPosition = Math.max(0, index - Math.max(0, mobileActiveCardIndex));
                    const mobileCardState = packComplete
                      ? "summary"
                      : revealPhase !== "ready"
                        ? "queued"
                        : mobileAdvancedCards.has(index)
                          ? "advanced"
                          : index === mobileActiveCardIndex ? "active" : "queued";
                    const summaryRank = summaryRankByIndex.get(index) ?? index;
                    const sealedCardHint = `${t(`finish.${result.finish}`)} · ${t(`rarity.${CCG_RARITY_KEYS[result.card.tierGrade]}`)}`;
                    const cardBackSetName = result.card.set.raidName;
                    const multiSlot = multiFanLayout?.slots[index];
                    const sourcePack = multiSlot
                      ? getMultiPackFan(Math.min(openingPackCount - 1, Math.floor((index * openingPackCount) / opening.results.length)), openingPackCount)
                      : null;
                    const cardGeometry: Record<string, string | number> = multiSlot && multiFanLayout && sourcePack
                      ? {
                        "--fan-angle": `${multiSlot.angle}deg`,
                        "--multi-x": multiSlot.x,
                        "--multi-y": multiSlot.y,
                        "--multi-from-pack": sourcePack.offset,
                        "--multi-from-angle": `${sourcePack.angle}deg`,
                        "--multi-from-y": multiFanLayout.dealFromY,
                        "--multi-z": multiSlot.zIndex,
                        "--deal-delay": `${index * MULTI_FAN_DEAL_STAGGER_MS}ms`,
                        "--pack-exit-delay": `${index * 10}ms`,
                      }
                      : {
                        "--fan-angle": `${fanAngles[index] ?? 0}deg`,
                        "--fan-y": `${fanOffsets[index] ?? 0}px`,
                        "--deal-x": dealOffsets[index] ?? "0%",
                        "--deal-angle": "0deg",
                        "--deal-delay": `${index * 58}ms`,
                        "--pack-exit-delay": `${index * 24}ms`,
                      };
                    const cardStyle = {
                      ...getPackTheme(result.card.set),
                      ...cardGeometry,
                      "--mobile-stack-position": mobileStackPosition,
                      "--summary-rank": summaryRank,
                    } as CSSProperties;
                    return (
                      <button
                        key={`${opening.id}-${result.card.id}-${index}`}
                        type="button"
                        className={`${packStyles.revealSlot} ${dealt ? packStyles.revealSlotDealt : ""} ${revealPhase === "ready" ? packStyles.revealSlotReady : ""} ${revealed ? packStyles.revealSlotRevealed : ""} ${special ? packStyles.revealSlotSpecial : ""}`}
                        style={cardStyle}
                        data-finish={result.finish}
                        data-grade={result.card.tierGrade}
                        data-mobile-state={mobileCardState}
                        data-summary-rank={summaryRank}
                        data-multi-row={multiSlot ? (multiSlot.lastRow ? "last" : "upper") : undefined}
                        ref={(element) => {
                          cardRefs.current[index] = element;
                        }}
                        disabled={!dealt || revealPhase !== "ready" || isPackCycling || isMobileAutoRevealing || isRevealCascading
                          || (isMobileRevealViewport && !packComplete && index !== mobileActiveCardIndex)}
                        onPointerDown={(event) => startMobileCardTilt(index, event)}
                        onPointerEnter={(event) => {
                          if (event.pointerType === "mouse" && dealt && revealPhase === "ready" && !isPackCycling) {
                            playPackSound(HOVER_SOUND, 0.28);
                          }
                        }}
                        onPointerMove={(event) => {
                          if (isMobileRevealViewport) updateMobileCardTilt(index, event);
                          else if (!revealed) updateSealedCardMotion(event);
                        }}
                        onPointerUp={(event) => finishMobileCardTilt(index, event)}
                        onPointerCancel={(event) => cancelMobileCardTilt(index, event)}
                        onPointerLeave={(event) => {
                          if (!isMobileRevealViewport && !revealed) resetSealedCardMotion(event);
                          setActiveReveal((current) => (current?.index === index ? null : current));
                        }}
                        onClick={(event) => revealCard(index, event)}
                        aria-label={revealed
                          ? isMobileRevealViewport && !packComplete
                            ? t("open.advanceCard", { name: result.card.name })
                            : t("open.viewCard", { name: result.card.name })
                          : `${t("open.revealCard", { position: index + 1 })}. ${sealedCardHint}`}
                      >
                        <span className={packStyles.sealedAura} aria-hidden="true" />
                        <span className={packStyles.cardFlip} data-card-surface>
                          <span className={`${packStyles.cardFace} ${packStyles.cardBack}`} aria-hidden={revealed}>
                            <span className={packStyles.cardBackField} />
                            <span className={packStyles.cardBackFinish} />
                            <span className={packStyles.cardBackSigil} aria-hidden="true">
                              <span />
                            </span>
                            <span className={packStyles.cardBackBrand}>
                              <span>SUOMIWOW</span>
                              <strong>CCG</strong>
                            </span>
                            <span className={packStyles.cardBackSet}>{cardBackSetName}</span>
                          </span>
                          <span className={`${packStyles.cardFace} ${packStyles.cardFront}`} aria-hidden={!revealed}>
                            <CollectibleCard
                              card={result.card}
                              finish={result.finish}
                              artVariant={result.artVariant}
                              compact
                              renderPriority
                              className={multiSlot ? `${packStyles.openedCard} ${styles.scaledCardTypography}` : packStyles.openedCard}
                              forcedPointer={activeReveal?.index === index ? activeReveal : undefined}
                              effectsPaused={!revealed || (isMobileRevealViewport && !packComplete && mobileCardState !== "active")}
                            />
                          </span>
                        </span>
                        <span className={packStyles.revealFlare} aria-hidden="true" />
                        <span className={packStyles.revealCeremony} aria-hidden="true">
                          <span className={packStyles.revealRays} />
                          <span className={packStyles.revealRings}>
                            <i />
                            <i />
                            <i />
                            <i />
                            <i />
                            <i />
                          </span>
                          <span className={packStyles.revealMotes} />
                        </span>
                        <span className={`${packStyles.pullStatus} ${result.bonusPackReward ? packStyles.pullStatusReward : ""}`} aria-hidden={!revealed}>
                          <strong>{t(getPullStatusKey(result), { count: result.duplicateMilestonePacks ?? 1 })}</strong>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className={packStyles.revealControls}>
                {!packComplete || (hasAnotherPack && !shouldPromptGuestLogin) ? (
                  <span className={packStyles.revealShortcutHint}>
                    <span className="sr-only">
                      {t("open.spaceShortcut", { action: packComplete ? t("open.openAnother") : t("open.revealAll") })}
                    </span>
                    <kbd className={packStyles.revealShortcutKey} aria-hidden="true" />
                    <span aria-hidden="true">{t("open.pressSpaceTo")}</span>
                  </span>
                ) : null}
                <div className={packStyles.revealActionStack}>
                  <div className={packStyles.revealActionSlot}>
                    {packComplete && shouldPromptGuestLogin ? (
                      <button
                        type="button"
                        className={styles.primaryButton}
                        onClick={() => login(`${window.location.pathname}${window.location.search}${window.location.hash}`, { ccgOpeningId: opening.id })}
                      >
                        {t("guest.loginForPacks")}
                      </button>
                    ) : packComplete && !hasAnotherPack && pickemOpportunityQuery.data?.hasOpportunity ? (
                      <Link href="/pickems" className={styles.primaryButton}>
                        {pickemOpportunityQuery.data.claimablePacks > 0
                          ? t("open.claimPickemPacks", { count: pickemOpportunityQuery.data.claimablePacks })
                          : t("open.getPickemPacks")}
                      </Link>
                    ) : packComplete ? (
                      <>
                        <button
                          ref={desktopPackActionRef}
                          type="button"
                          data-pack-action="open-another"
                          className={styles.primaryButton}
                          onClick={openAnotherPack}
                          disabled={!hasAnotherPack || mutation.isPending || isPackCycling || (isDesktopRevealViewport && !isDesktopOpenAnotherReady)}
                        >
                          {mutation.isPending || isPackCycling
                            ? t("open.opening")
                            : !hasAnotherPack
                              ? nextPackLabel
                              : multiPackActive
                                ? t("open.openMultiple", { count: MULTI_PACK_COUNT })
                                : t("open.openAnother")}
                        </button>
                        {isDesktopRevealViewport && hasAnotherPack ? (
                          <label
                            className={packStyles.multiPackToggle}
                            data-disabled={!multiPackAvailable || undefined}
                            title={multiPackAvailable ? undefined : t("open.multiPackNeedsPacks", { count: MULTI_PACK_COUNT })}
                          >
                            <input
                              type="checkbox"
                              checked={multiPackActive}
                              disabled={!multiPackAvailable || mutation.isPending || isPackCycling}
                              onChange={(event) => setMultiPackEnabled(event.currentTarget.checked)}
                            />
                            <span className={packStyles.multiPackToggleBox} aria-hidden="true" />
                            <span>{t("open.multiPackToggle", { count: MULTI_PACK_COUNT })}</span>
                          </label>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                  <div className={packStyles.revealStatusSlot}>
                    {!packComplete ? (
                      <span className={packStyles.revealProgressLabel}>
                        {t("open.revealProgress", { revealed: revealedCards.size, total: opening.results.length })}
                      </span>
                    ) : session ? (
                      <>
                        <strong>{session.packs.totalRemaining}</strong>
                        <span>{t("packsRemaining")}</span>
                      </>
                    ) : null}
                  </div>
                  <div className={packStyles.revealActionSlot}>
                    {!allRevealed || (isMobileRevealViewport && isMobileAutoRevealing) ? (
                      <button
                        ref={desktopPackActionRef}
                        type="button"
                        className={`${styles.secondaryButton} ${packStyles.revealAllButton}`}
                        data-holding={isMobileRevealAllHolding ? "true" : undefined}
                        onPointerDown={startMobileRevealAllHold}
                        onPointerUp={cancelMobileRevealAllHold}
                        onPointerCancel={cancelMobileRevealAllHold}
                        onKeyDown={(event) => {
                          if (isMobileRevealViewport && (event.key === "Enter" || event.key === " ")) {
                            event.preventDefault();
                            runMobileRevealAll();
                          }
                        }}
                        onClick={() => {
                          if (isMobileRevealViewport) {
                            if (!mobileRevealAllPointerActiveRef.current) runMobileRevealAll();
                            return;
                          }
                          revealAll();
                        }}
                        disabled={revealPhase !== "ready" || isRevealCascading}
                      >
                        {isMobileRevealViewport ? t("open.holdToRevealAll") : t("open.revealAll")}
                      </button>
                    ) : isMobileRevealViewport && !packComplete ? (
                      <button
                        type="button"
                        className={`${styles.secondaryButton} ${packStyles.revealAllPlaceholder}`}
                        aria-hidden="true"
                        tabIndex={-1}
                        disabled
                      >
                        {t("open.holdToRevealAll")}
                      </button>
                    ) : packComplete ? (
                      <button type="button" className={styles.secondaryButton} onClick={clearSavedOpening} disabled={mutation.isPending || isPackCycling}>
                        {t("open.chooseDifferent")}
                      </button>
                    ) : null}
                  </div>
                  <div className={packStyles.revealActionSlot}>
                    {packComplete ? (
                      <CcgShareButton
                        key={opening.batchId ?? opening.id}
                        target={opening.batchId ? { kind: "batch", batchId: opening.batchId } : { kind: "pack", openingId: opening.id }}
                        className={packStyles.packShareButton}
                        loginRequired={!user}
                      />
                    ) : null}
                  </div>
                </div>
                <div className={packStyles.revealCollectionProgressSlot}>
                  {packComplete && openingCollectionCardCount > 0 ? (
                    <div
                      className={packStyles.revealCollectionProgress}
                      style={{
                        "--collection-progress-from": openingCollectionProgressFrom,
                        "--collection-progress-to": openingCollectionProgressTo,
                      } as CSSProperties}
                    >
                      <span className={packStyles.revealCollectionIcon} aria-hidden="true">
                        <PackSetIcon
                          set={openingIsAllRaids ? undefined : openingPackSet}
                          size={36}
                          className={packStyles.revealCollectionIconImage}
                        />
                      </span>
                      <span className={packStyles.revealCollectionDetails}>
                        <span className={packStyles.revealCollectionHeading}>
                          <strong>{openingCollectionName}</strong>
                          <small aria-hidden="true">
                            {openingCollectionDelta > 0 ? <em>+{openingCollectionDelta}</em> : null}
                            {openingCollectionOwnedCount >= openingCollectionCardCount
                              ? t("open.setComplete")
                              : <><b>{openingCollectionOwnedCount}</b> / {openingCollectionCardCount}</>}
                          </small>
                        </span>
                        <span
                          className={packStyles.revealCollectionTrack}
                          role="progressbar"
                          aria-label={`${openingCollectionName}: ${openingCollectionOwnedCount}/${openingCollectionCardCount} ${t("landing.collected")}`}
                          aria-valuemin={0}
                          aria-valuemax={openingCollectionCardCount}
                          aria-valuenow={openingCollectionOwnedCount}
                        >
                          <i />
                        </span>
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>
              {packComplete && mutation.error ? (
                <p className={packStyles.packActionError} role="alert">
                  {packError}
                </p>
              ) : null}
            </div>
            <div
              className={`${packStyles.burstOverlay} ${isMultiOpening ? packStyles.multiBurstOverlay : ""} ${revealPhase === "holding" ? packStyles.tearSequenceHolding : ""} ${revealPhase === "ready" ? packStyles.tearSequenceComplete : ""}`}
              aria-hidden="true"
            >
              <span className={packStyles.tearFlash} />
              <span className={packStyles.tearBurst} />
              <span className={packStyles.tearShockwaves}>
                <i />
                <i />
                <i />
              </span>
            </div>
            <p className="sr-only" aria-live="polite">
              {pendingBatch ? t("open.opening") : revealPhase === "ready" && revealedCards.size === 0 ? t("open.cardsReady") : revealedSummary}
            </p>
          </section>
        )}
      </div>
      {customizeSetsOpen ? (
        <CcgPackSetPicker
          sets={raidSets}
          selectedSetIds={customSetIds}
          onClose={() => setCustomizeSetsOpen(false)}
          onApply={(setIds) => {
            setCustomSetIds(setIds);
            try {
              window.localStorage.setItem(CUSTOM_SET_IDS_STORAGE_KEY, JSON.stringify(setIds));
            } catch {
              console.warn("Unable to save pack set preferences in this browser.");
            }
            setSelectedSetId(ALL_RAIDS);
            setCustomizeSetsOpen(false);
            mutation.reset();
            const url = new URL(window.location.href);
            url.searchParams.delete("set");
            if (setIds) url.searchParams.set("sets", setIds.join(","));
            else url.searchParams.delete("sets");
            router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
          }}
        />
      ) : null}
      {opening && viewerIndex !== null ? (
        <CardViewer
          card={{
            ...opening.results[viewerIndex].card,
            ownership: [{
              finish: opening.results[viewerIndex].finish,
              artVariant: opening.results[viewerIndex].artVariant,
              quantity: 1,
            }],
          }}
          initialFinish={opening.results[viewerIndex].finish}
          initialArtVariant={opening.results[viewerIndex].artVariant}
          originElement={viewerOriginElement}
          originBounds={viewerOriginBounds}
          sharedTransition={viewerSharedTransition}
          showFinishControls={false}
          onClose={() => {
            setViewerIndex(null);
            setViewerOriginElement(null);
            setViewerOriginBounds(null);
            setViewerSharedTransition(false);
          }}
        />
      ) : null}
    </CcgShell>
  );
}
