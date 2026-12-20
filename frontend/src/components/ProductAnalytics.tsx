"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useReportWebVitals } from "next/web-vitals";
import { useAuth } from "@/context/AuthContext";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  choice, createJourney, configured as isConfigured, preferenceKey, saveChoice, type Mode, type Observation, type Ranking, type Status,
} from "@/lib/product-analytics";

type Journey = ReturnType<typeof createJourney>;
const Analytics = createContext<Journey | null>(null);
const Preference = createContext<ReturnType<typeof choice> | null>(null);
const serverChoice = () => null;
const browserChoice = () => document.visibilityState === "visible" ? choice() : "hidden";

function subscribe(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener(preferenceKey, update);
  document.addEventListener("visibilitychange", update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener(preferenceKey, update);
    document.removeEventListener("visibilitychange", update);
  };
}

export function ProductAnalytics({ mode, children }: { mode: Mode; children: ReactNode }) {
  if (!mode) return children;
  return <ConfiguredAnalytics mode={mode}>{children}</ConfiguredAnalytics>;
}

function ConfiguredAnalytics({ mode, children }: { mode: Mode; children: ReactNode }) {
  const [journey] = useState(() => createJourney(mode));
  useReportWebVitals(journey.reportVital);
  const { user, isLoading } = useAuth();
  const previous = useRef(user);
  useEffect(() => {
    if (isLoading) return;
    if (previous.current && previous.current !== user) journey.discardPending();
    previous.current = user;
  }, [journey, user, isLoading]);
  const path = usePathname();
  const params = useSearchParams();
  const preference = useSyncExternalStore(subscribe, browserChoice, serverChoice);
  const configured = preference !== null && isConfigured(mode);
  const enabled = configured && preference === "yes";

  useEffect(() => {
    const stopIfDenied = () => { if (choice() !== "yes") journey.clear(); };
    window.addEventListener("storage", stopIfDenied);
    window.addEventListener(preferenceKey, stopIfDenied);
    window.addEventListener("pagehide", journey.leave);
    return () => {
      window.removeEventListener("storage", stopIfDenied);
      window.removeEventListener(preferenceKey, stopIfDenied);
      window.removeEventListener("pagehide", journey.leave);
    };
  }, [journey]);

  useEffect(() => {
    journey.observe(path);
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) journey.observe(path);
    };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, [journey, path, preference, params]);

  return (
    <Analytics.Provider value={enabled ? journey : null}>
      <Preference.Provider value={configured && preference !== "hidden" ? preference : null}>
        {children}
      </Preference.Provider>
    </Analytics.Provider>
  );
}

export function AnalyticsChoice() {
  const preference = useContext(Preference);
  const t = useTranslations("siteAnalytics");
  if (!preference) return null;
  const enabled = preference === "yes";
  return (
    <section aria-labelledby="analytics-title" className="space-y-3 text-sm leading-6 text-gray-300">
      <h2 id="analytics-title" className="text-xl font-semibold text-white">{t("optionalTitle")}</h2>
      <p>{t("optionalPrompt")}</p>
      <div className="flex flex-wrap items-center gap-3 text-white">
        <p role="status">{t(preference === "unavailable" ? "optionalUnavailable" : preference === "blocked" ? "optionalBlocked" : enabled ? "optionalOn" : "optionalOff")}</p>
        {(enabled || preference === "no") && (
          <button
            className="min-h-11 rounded-md border border-gray-500 px-4 py-2 font-medium hover:bg-gray-800 focus-visible:outline-2 focus-visible:outline-blue-400"
            onClick={() => saveChoice(enabled ? "no" : "yes")}
          >
            {t(enabled ? "optionalDisable" : "optionalEnable")}
          </button>
        )}
      </div>
      <p>{t("optionalData")}</p>
      <p>{t("profilePrivacy")}</p>
      <p>{t("optionalRetention")}</p>
    </section>
  );
}

export function useJourney() {
  return useContext(Analytics);
}

export function useRankingOutcome(mode: Ranking, status: Status) {
  const journey = useJourney();
  useEffect(() => journey?.observeRanking(mode, status), [journey, mode, status]);
}

export function usePageOutcome(state: Observation) {
  const journey = useContext(Analytics);
  const path = usePathname();
  const { surface, status } = state;
  const query = state.surface === "search" ? state.query : "";
  const count = state.surface === "search" ? state.count : 0;
  const profileKey = state.surface === "search" ? undefined : state.profileKey;
  const engaged = state.surface !== "search" && state.engaged;

  // Fast-changing screens (notably the 3D world) can redraw many times per second.
  useEffect(() => {
    journey?.observe(path, surface === "search"
      ? { surface, status, query, count }
      : { surface, status, engaged, profileKey });
  }, [journey, path, surface, status, query, count, engaged, profileKey]);
  return journey?.select;
}
