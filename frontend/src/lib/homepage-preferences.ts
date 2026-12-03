"use client";

import { useCallback } from "react";
import { useLegacyPreferenceMigration, usePreference } from "@/lib/preferences-context";
import type { HomePagePreferences } from "@/lib/preference-cookies";

const LEGACY_STORAGE_KEYS = {
  showEvents: "home-show-events",
  showLivestreams: "home-show-livestreams",
  showHighlights: "home-show-highlights",
  showRaidingToday: "home-show-raiding-today",
} as const;
const LEGACY_STORAGE_KEY_LIST = Object.values(LEGACY_STORAGE_KEYS);

function readLegacyValues(getItem: (key: string) => string | null) {
  const values: Partial<HomePagePreferences> = {};
  for (const [field, storageKey] of Object.entries(LEGACY_STORAGE_KEYS) as [keyof HomePagePreferences, string][]) {
    const storedValue = getItem(storageKey);
    if (storedValue !== null) values[field] = storedValue === "true";
  }
  return values;
}

export function useHomePagePreferences() {
  const [preferences, updatePreferences] = usePreference("homePage");
  useLegacyPreferenceMigration("homePage", LEGACY_STORAGE_KEY_LIST, readLegacyValues);

  const setShowEvents = useCallback((showEvents: boolean) => updatePreferences({ showEvents }), [updatePreferences]);
  const setShowLivestreams = useCallback((showLivestreams: boolean) => updatePreferences({ showLivestreams }), [updatePreferences]);
  const setShowHighlights = useCallback((showHighlights: boolean) => updatePreferences({ showHighlights }), [updatePreferences]);
  const setShowRaidingToday = useCallback((showRaidingToday: boolean) => updatePreferences({ showRaidingToday }), [updatePreferences]);

  return { ...preferences, setShowEvents, setShowLivestreams, setShowHighlights, setShowRaidingToday };
}
