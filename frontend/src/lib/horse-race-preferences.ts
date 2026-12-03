"use client";

import { useCallback } from "react";
import { useLegacyPreferenceMigration, usePreference } from "@/lib/preferences-context";
import type { HorseRaceMode, HorseRacePreferences, HorseRaceVisibility } from "@/lib/preference-cookies";

export type { HorseRaceMode, HorseRaceVisibility } from "@/lib/preference-cookies";

const LEGACY_MODE_KEY = "horse-race-mode";
const LEGACY_VISIBILITY_KEY = "horse-race-visibility";
const LEGACY_CHARACTERS_KEY = "horse-race-show-characters";
const LEGACY_BACKGROUND_KEY = "horse-race-show-background";
const LEGACY_STORAGE_KEY_LIST = [LEGACY_MODE_KEY, LEGACY_VISIBILITY_KEY, LEGACY_CHARACTERS_KEY, LEGACY_BACKGROUND_KEY];

// Values are checked again when the cookie is read, so invalid ones fall back to the defaults.
function readLegacyValues(getItem: (key: string) => string | null) {
  const values: Record<string, unknown> = {};
  const mode = getItem(LEGACY_MODE_KEY);
  const visibility = getItem(LEGACY_VISIBILITY_KEY);
  const showCharacters = getItem(LEGACY_CHARACTERS_KEY);
  const showBackground = getItem(LEGACY_BACKGROUND_KEY);
  if (mode !== null) values.mode = mode;
  if (visibility !== null) values.visibility = visibility;
  if (showCharacters !== null) values.showCharacters = showCharacters === "true";
  if (showBackground !== null) values.showBackground = showBackground === "true";
  return values as Partial<HorseRacePreferences>;
}

export function useHorseRaceMode() {
  const [preferences, updatePreferences] = usePreference("horseRace");
  useLegacyPreferenceMigration("horseRace", LEGACY_STORAGE_KEY_LIST, readLegacyValues);

  const setMode = useCallback((mode: HorseRaceMode) => updatePreferences({ mode }), [updatePreferences]);
  const setVisibility = useCallback((visibility: HorseRaceVisibility) => updatePreferences({ visibility }), [updatePreferences]);
  const setShowCharacters = useCallback((showCharacters: boolean) => updatePreferences({ showCharacters }), [updatePreferences]);
  const setShowBackground = useCallback((showBackground: boolean) => updatePreferences({ showBackground }), [updatePreferences]);

  return { ...preferences, setMode, setVisibility, setShowCharacters, setShowBackground };
}
