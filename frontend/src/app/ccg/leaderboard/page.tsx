"use client";

import { usePageOutcome } from "@/components/ProductAnalytics";

import Link from "next/link";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { FaCrown, FaTrophy, FaXmark } from "react-icons/fa6";
import type {
  CcgLeaderboardCollectorEntry,
  CcgLeaderboardEntryBase,
  CcgLeaderboardShowcaseCard,
  CcgLeaderboardShowcaseSummary,
} from "@/types";
import DiscordAvatar from "@/components/DiscordAvatar";
import { useAuth } from "@/context/AuthContext";
import { CCG_CLASS_COLORS, CCG_FINISH_COLORS, CCG_RARITY_COLORS, CCG_RARITY_KEYS } from "@/lib/ccg";
import { useCcgLeaderboard, useCcgLeaderboardMe, useCcgLeaderboardShowcase } from "@/lib/queries";
import { formatRealmName } from "@/lib/utils";
import CcgShell from "@/components/ccg/CcgShell";
import CcgLoadError from "@/components/ccg/CcgLoadError";
import CcgLeaderboardNav from "@/components/ccg/CcgLeaderboardNav";
import CollectibleCard from "@/components/ccg/CollectibleCard";
import CardViewer, { openCardViewer } from "@/components/ccg/CardViewer";
import type { CardViewerOriginBounds } from "@/components/ccg/CardViewer";
import { CcgLeaderboardLoadingSkeleton } from "@/components/ccg/CcgPageSkeletons";
import styles from "@/components/ccg/ccg.module.css";

type DialogPhase = "entering" | "open" | "closing";
type LeaderboardCardViewer = CcgLeaderboardShowcaseCard & {
  originElement: HTMLElement | null;
  originBounds: CardViewerOriginBounds | null;
  sharedTransition: boolean;
};

function ShowcaseCards({
  cards,
  onSelect,
  emptyLabel,
  personal = false,
}: {
  cards: CcgLeaderboardShowcaseCard[];
  onSelect: (item: CcgLeaderboardShowcaseCard, event: ReactMouseEvent<HTMLButtonElement>) => void;
  emptyLabel?: string;
  personal?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [cardsMounted, setCardsMounted] = useState(false);

  useEffect(() => {
    if (cardsMounted || cards.length === 0) return;
    const element = containerRef.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      const frame = window.requestAnimationFrame(() => setCardsMounted(true));
      return () => window.cancelAnimationFrame(frame);
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setCardsMounted(true);
        observer.disconnect();
      },
      { rootMargin: "500px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [cards.length, cardsMounted]);

  return (
    <div
      ref={containerRef}
      className={`${styles.leaderboardShowcaseCards} ${personal ? styles.leaderboardShowcaseCardsPersonal : ""}`}
      onFocusCapture={() => setCardsMounted(true)}
      onPointerEnter={() => setCardsMounted(true)}
    >
      {cards.map((item) => (
        <div className={styles.leaderboardShowcaseSlot} key={item.card.id}>
          <button
            type="button"
            className={styles.leaderboardShowcaseCard}
            onClick={(event) => onSelect(item, event)}
            aria-label={item.card.name}
          >
            {cardsMounted ? (
              <CollectibleCard card={item.card} finish={item.finish} artVariant={item.artVariant} compact effectsPaused />
            ) : <span className={styles.leaderboardShowcasePlaceholder} aria-hidden="true" />}
          </button>
        </div>
      ))}
      {Array.from({ length: Math.max(0, 3 - cards.length) }, (_, index) => (
        <div className={styles.leaderboardShowcaseEmpty} key={`empty-${index}`} aria-label={emptyLabel}>
          <span aria-hidden="true">+</span>
        </div>
      ))}
    </div>
  );
}

function CollectorStats({ entry, t }: { entry: CcgLeaderboardEntryBase; t: ReturnType<typeof useTranslations> }) {
  return (
    <dl className={styles.leaderboardStats}>
      <div><dt>{t("stats.cards")}</dt><dd>{entry.cardsOwned}</dd></div>
      <div><dt>{t("stats.finishes")}</dt><dd>{entry.finishesOwned}</dd></div>
      <div><dt>{t("stats.completedSets")}</dt><dd>{entry.completedSets}</dd></div>
    </dl>
  );
}

function ShowcaseSummary({ cards }: { cards: CcgLeaderboardShowcaseSummary[] }) {
  const tCcg = useTranslations("ccg");

  if (cards.length === 0) return null;
  return (
    <span className={styles.leaderboardRowShowcase}>
      {cards.map((item, index) => (
        <span className={styles.leaderboardRowShowcaseItem} key={item.card.id}>
          {index > 0 ? <span className={styles.leaderboardRowShowcaseSeparator} aria-hidden="true">•</span> : null}
          <span className={styles.leaderboardRowCardIdentity}>
            <strong style={{ color: CCG_CLASS_COLORS[item.card.classID] ?? "#fff" }}>{item.card.name}</strong>
            <span>-{formatRealmName(item.card.realm)}</span>
          </span>
          <span className={styles.leaderboardRowCardFinish} style={{ color: CCG_FINISH_COLORS[item.finish] }}>
            {tCcg(`finish.${item.finish}`)}
          </span>
          <span className={styles.leaderboardRowCardRarity} style={{ color: CCG_RARITY_COLORS[item.card.tierGrade] }}>
            {tCcg(`rarity.${CCG_RARITY_KEYS[item.card.tierGrade]}`)}
          </span>
        </span>
      ))}
    </span>
  );
}

function CollectorShowcaseDialog({
  entry,
  cards,
  isLoading,
  isError,
  isInspectingCard,
  emptyLabel,
  onDismiss,
  onInspectCard,
  onRetry,
}: {
  entry: CcgLeaderboardCollectorEntry;
  cards: CcgLeaderboardShowcaseCard[] | null;
  isLoading: boolean;
  isError: boolean;
  isInspectingCard: boolean;
  emptyLabel: string;
  onDismiss: () => void;
  onInspectCard: (viewer: LeaderboardCardViewer) => void;
  onRetry: () => void;
}) {
  const t = useTranslations("ccg.leaderboard");
  const [phase, setPhase] = useState<DialogPhase>("entering");
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const closingRef = useRef(false);
  const inspectingCardRef = useRef(isInspectingCard);

  useEffect(() => {
    inspectingCardRef.current = isInspectingCard;
  }, [isInspectingCard]);

  const requestClose = useCallback(() => {
    if (closingRef.current || inspectingCardRef.current) return;
    closingRef.current = true;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onDismiss();
      return;
    }
    setPhase("closing");
    closeTimerRef.current = window.setTimeout(onDismiss, 170);
  }, [onDismiss]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setPhase("open"));
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (inspectingCardRef.current) return;
      if (event.key === "Escape") {
        event.preventDefault();
        requestClose();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled), [href], [tabindex]:not([tabindex='-1'])") ?? []);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (document.activeElement === dialogRef.current) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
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
      window.cancelAnimationFrame(frame);
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (!inspectingCardRef.current && previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [requestClose]);

  const inspectCard = (item: CcgLeaderboardShowcaseCard, event: ReactMouseEvent<HTMLButtonElement>) => {
    const originElement = event.currentTarget;
    openCardViewer(originElement, (sharedTransition, originBounds) => {
      inspectingCardRef.current = true;
      onInspectCard({ ...item, originElement, originBounds, sharedTransition });
    }, event);
  };

  return (
    <div
      className={styles.redeemDialogBackdrop}
      data-phase={phase}
      inert={isInspectingCard ? true : undefined}
      onPointerDown={requestClose}
    >
      <div
        ref={dialogRef}
        className={`${styles.redeemDialog} ${styles.leaderboardCollectorDialog}`}
        role="dialog"
        aria-modal={isInspectingCard ? undefined : "true"}
        aria-labelledby="ccg-collector-showcase-title"
        tabIndex={-1}
      >
        <div className={styles.leaderboardCollectorHeading}>
          <DiscordAvatar src={entry.avatarUrl} alt="" width={72} height={72} className={styles.leaderboardCollectorAvatar} />
          <h2 id="ccg-collector-showcase-title">{t("showcase.collectorTitle", { name: entry.username })}</h2>
        </div>
        {isLoading ? (
          <div className={styles.leaderboardCollectorCards} aria-label={t("showcase.loading")}>
            {Array.from({ length: entry.showcase.length }, (_, index) => (
              <div className={styles.leaderboardCollectorCardSlot} key={index}>
                <span className={styles.leaderboardCollectorCardPlaceholder} aria-hidden="true" />
              </div>
            ))}
          </div>
        ) : isError ? (
          <div className={styles.leaderboardCollectorLoadError} role="alert" onPointerDown={(event) => event.stopPropagation()}>
            <p>{t("showcase.loadError")}</p>
            <button type="button" className={styles.secondaryButton} onClick={onRetry}>{t("retry")}</button>
          </div>
        ) : cards && cards.length > 0 ? (
          <div className={styles.leaderboardCollectorCards}>
            {cards.map((item) => (
              <div
                className={styles.leaderboardCollectorCardSlot}
                key={item.card.id}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <CollectibleCard
                  card={item.card}
                  finish={item.finish}
                  artVariant={item.artVariant}
                  compact
                  effectsPaused
                  className={styles.leaderboardCollectorCard}
                  onSelect={(event) => inspectCard(item, event)}
                  renderPriority
                />
              </div>
            ))}
          </div>
        ) : <p className={styles.leaderboardCollectorEmpty}>{emptyLabel}</p>}
      </div>
    </div>
  );
}

export default function CcgLeaderboardPage() {
  const t = useTranslations("ccg.leaderboard");
  const locale = useLocale();
  const { user, isLoading: authLoading, login } = useAuth();
  const leaderboardQuery = useCcgLeaderboard();
  const meQuery = useCcgLeaderboardMe(Boolean(user));
  const [viewerItem, setViewerItem] = useState<LeaderboardCardViewer | null>(null);
  const [selectedCollector, setSelectedCollector] = useState<CcgLeaderboardCollectorEntry | null>(null);
  const [scoringOpen, setScoringOpen] = useState(false);
  const selectedCollectorId = selectedCollector && selectedCollector.showcase.length > 0
    ? selectedCollector.collectorId
    : null;
  const selectedShowcaseQuery = useCcgLeaderboardShowcase(selectedCollectorId);
  const entries = leaderboardQuery.data?.entries ?? [];
  usePageOutcome({
    surface: "ccg_leaderboard",
    status: leaderboardQuery.isPending ? "loading" : leaderboardQuery.isError ? "failed" : entries.length ? "ready" : "empty",
  });
  const highlightedCollectors = entries.slice(0, 6);
  const remainingCollectors = entries.slice(6);
  const me = meQuery.data?.entry ?? null;
  const myShowcase = meQuery.data?.showcase ?? [];
  const numberFormatter = new Intl.NumberFormat(locale);
  const calculatedAt = leaderboardQuery.data?.calculatedAt
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(leaderboardQuery.data.calculatedAt))
    : null;

  const inspect = (item: CcgLeaderboardShowcaseCard, event: ReactMouseEvent<HTMLButtonElement>) => {
    const originElement = event.currentTarget;
    openCardViewer(originElement, (sharedTransition, originBounds) => {
      setViewerItem({ ...item, originElement, originBounds, sharedTransition });
    }, event);
  };

  const renderHighlightedCollector = (entry: CcgLeaderboardCollectorEntry) => (
    <article className={styles.leaderboardPodiumCard} data-rank={entry.rank} key={entry.rank}>
      <div className={styles.leaderboardCollectorHeader}>
        <span className={styles.leaderboardRank}>
          {entry.rank === 1 ? <FaCrown aria-hidden="true" /> : null}
          #{entry.rank}
        </span>
        <DiscordAvatar src={entry.avatarUrl} alt="" width={42} height={42} className={styles.leaderboardAvatar} />
        <div>
          <h3>{entry.username}</h3>
          <strong>{t("points", { score: numberFormatter.format(entry.score) })}</strong>
        </div>
        <CollectorStats entry={entry} t={t} />
      </div>
      <ShowcaseCards cards={entry.showcaseCards} onSelect={inspect} emptyLabel={t("showcase.empty")} />
    </article>
  );

  return (
    <CcgShell>
      <div className={styles.leaderboardPage}>
        <header className={styles.leaderboardHero}>
          <div>
            <span className={styles.eyebrow}>{t("eyebrow")}</span>
            <h1>{t("title")}</h1>
            <p>{t("body")}</p>
          </div>
          <div className={styles.leaderboardRefresh}>
            <span>{calculatedAt ? t("updated", { time: calculatedAt }) : t("updating")}</span>
          </div>
        </header>

        <CcgLeaderboardNav />

        {!authLoading && !user ? (
          <section className={`${styles.panel} ${styles.leaderboardLogin}`}>
            <div>
              <h2>{t("loginTitle")}</h2>
              <p>{t("loginBody")}</p>
            </div>
            <button type="button" className={styles.primaryButton} onClick={() => void login("/ccg/leaderboard")}>
              {t("loginAction")}
            </button>
          </section>
        ) : user ? (
          <section className={`${styles.panel} ${styles.leaderboardMe}`}>
            <div className={styles.leaderboardMeStanding}>
              <span className={styles.eyebrow}>{t("yourStanding")}</span>
              {me ? (
                <>
                  <h2>{t("rank", { rank: me.rank })}</h2>
                  <strong>{t("points", { score: numberFormatter.format(me.score) })}</strong>
                  <CollectorStats entry={me} t={t} />
                </>
              ) : (
                <>
                  <h2>{t("unranked")}</h2>
                  <p>{t("unrankedBody")}</p>
                </>
              )}
            </div>
            <div className={styles.leaderboardMeShowcase}>
              <div className={styles.leaderboardMeShowcaseIntro}>
                <div>
                  <h3>{t("showcase.title")}</h3>
                  <p>{t("showcase.body")}</p>
                </div>
                <Link href="/ccg/collection" className={styles.secondaryButton}>{t("showcase.choose")}</Link>
              </div>
              <ShowcaseCards
                cards={myShowcase}
                onSelect={inspect}
                emptyLabel={t("showcase.empty")}
                personal
              />
            </div>
          </section>
        ) : null}

        <section className={styles.leaderboardBoard} aria-busy={leaderboardQuery.isPending}>
          <div className={styles.leaderboardSectionHeading}>
            <div>
              <span className={styles.eyebrow}>{t("eyebrow")}</span>
              <h2>{t("rankingTitle")}</h2>
            </div>
            <p>
              {t("rankingBody")}{" "}
              {leaderboardQuery.data ? (
                <button type="button" className={styles.leaderboardScoringLink} onClick={() => setScoringOpen(true)}>
                  {t("scoring.open")}
                </button>
              ) : null}
            </p>
          </div>

          {leaderboardQuery.isError ? (
            <CcgLoadError onRetry={() => void leaderboardQuery.refetch()} />
          ) : leaderboardQuery.isPending ? (
            <CcgLeaderboardLoadingSkeleton label={t("updating")} />
          ) : entries.length === 0 ? (
            <div className={`${styles.panel} ${styles.leaderboardEmpty}`}>
              <FaTrophy aria-hidden="true" />
              <h3>{t("emptyTitle")}</h3>
              <p>{t("emptyBody")}</p>
            </div>
          ) : (
            <>
              <div className={styles.leaderboardPodium}>
                <div className={styles.leaderboardPodiumTop}>
                  {highlightedCollectors.slice(0, 3).map(renderHighlightedCollector)}
                </div>
                {highlightedCollectors.length > 3 ? (
                  <div className={styles.leaderboardPodiumGrid}>
                    {highlightedCollectors.slice(3).map(renderHighlightedCollector)}
                  </div>
                ) : null}
              </div>

              {remainingCollectors.length > 0 ? (
                <ol className={styles.leaderboardRows} start={7}>
                  {remainingCollectors.map((entry) => (
                    <li
                      className={styles.leaderboardRow}
                      key={entry.rank}
                      role="button"
                      tabIndex={0}
                      aria-label={t("showcase.openCollector", { name: entry.username })}
                      onClick={() => setSelectedCollector(entry)}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter" && event.key !== " ") return;
                        event.preventDefault();
                        setSelectedCollector(entry);
                      }}
                    >
                      <span className={styles.leaderboardRowRank}>#{entry.rank}</span>
                      <DiscordAvatar src={entry.avatarUrl} alt="" width={42} height={42} className={styles.leaderboardAvatar} />
                      <div className={styles.leaderboardRowIdentity}>
                        <strong>{entry.username}</strong>
                        <ShowcaseSummary cards={entry.showcase} />
                      </div>
                      <dl className={styles.leaderboardRowStats}>
                        <div data-stat="cards">
                          <dt>{t("stats.cards")}</dt>
                          <dd>{numberFormatter.format(entry.cardsOwned)}</dd>
                        </div>
                        <div>
                          <dt>{t("stats.finishes")}</dt>
                          <dd>{numberFormatter.format(entry.finishesOwned)}</dd>
                        </div>
                        <div>
                          <dt>{t("stats.completedSets")}</dt>
                          <dd>{numberFormatter.format(entry.completedSets)}</dd>
                        </div>
                      </dl>
                      <strong className={styles.leaderboardRowScore}>{numberFormatter.format(entry.score)}</strong>
                    </li>
                  ))}
                </ol>
              ) : null}
            </>
          )}
        </section>

      </div>

      {leaderboardQuery.data ? (
        <Dialog open={scoringOpen} onClose={setScoringOpen} className={styles.leaderboardScoringDialogRoot}>
          <DialogBackdrop transition className={styles.leaderboardScoringDialogBackdrop} />
          <div className={styles.leaderboardScoringDialogFrame}>
            <DialogPanel transition className={styles.leaderboardScoringDialog}>
              <div className={styles.leaderboardScoringDialogHeader}>
                <DialogTitle className={styles.leaderboardScoringDialogTitle}>{t("scoring.title")}</DialogTitle>
                <button
                  type="button"
                  className={styles.leaderboardScoringDialogClose}
                  onClick={() => setScoringOpen(false)}
                  aria-label={t("scoring.close")}
                >
                  <FaXmark aria-hidden="true" />
                </button>
              </div>
              <ul>
                <li>{t("scoring.base", { points: leaderboardQuery.data.scoring.seriesBase })}</li>
                <li>{t("scoring.rarity", {
                  min: Math.min(...Object.values(leaderboardQuery.data.scoring.grades)),
                  max: Math.max(...Object.values(leaderboardQuery.data.scoring.grades)),
                })}</li>
                <li>{t("scoring.finishes", {
                  min: Math.min(...Object.values(leaderboardQuery.data.scoring.finishes).filter((points) => points > 0)),
                  max: Math.max(...Object.values(leaderboardQuery.data.scoring.finishes)),
                })}</li>
                <li>{t("scoring.cardCompletion", { points: leaderboardQuery.data.scoring.allFinishesBonus })}</li>
                <li>{t("scoring.setCompletion", { points: leaderboardQuery.data.scoring.completeSetPerCard })}</li>
              </ul>
            </DialogPanel>
          </div>
        </Dialog>
      ) : null}

      {selectedCollector ? (
        <CollectorShowcaseDialog
          entry={selectedCollector}
          cards={selectedCollector.showcase.length === 0 ? [] : selectedShowcaseQuery.data?.showcase ?? null}
          isLoading={Boolean(selectedCollectorId) && selectedShowcaseQuery.isPending}
          isError={Boolean(selectedCollectorId) && selectedShowcaseQuery.isError}
          isInspectingCard={Boolean(viewerItem)}
          emptyLabel={t("showcase.empty")}
          onDismiss={() => setSelectedCollector(null)}
          onInspectCard={setViewerItem}
          onRetry={() => void selectedShowcaseQuery.refetch()}
        />
      ) : null}

      {viewerItem ? (
        <CardViewer
          card={viewerItem.card}
          initialFinish={viewerItem.finish}
          initialArtVariant={viewerItem.artVariant}
          originElement={viewerItem.originElement}
          originBounds={viewerItem.originBounds}
          sharedTransition={viewerItem.sharedTransition}
          canShare={false}
          showCollectionControls={false}
          showOwnershipStatus={false}
          onClose={() => setViewerItem(null)}
        />
      ) : null}
    </CcgShell>
  );
}
