"use client";

import { useCallback, useMemo } from "react";
import type { EventFilters } from "@/types";
import { useLegacyPreferenceMigration, usePreference } from "@/lib/preferences-context";
import { buildEventFilters, type EventFilterPreferences } from "@/lib/preference-cookies";

export { DIFFICULTIES, EVENT_TYPES } from "@/lib/preference-cookies";

const LEGACY_EVENT_TYPES_KEY = "event-types-filter";
const LEGACY_DIFFICULTIES_KEY = "event-difficulties-filter";
const LEGACY_GUILD_KEY = "event-guild-filter";
const LEGACY_STORAGE_KEY_LIST = [LEGACY_EVENT_TYPES_KEY, LEGACY_DIFFICULTIES_KEY, LEGACY_GUILD_KEY];

function parseLegacyArray(storedValue: string | null): unknown {
  if (!storedValue) return undefined;
  try {
    return JSON.parse(storedValue);
  } catch {
    // Unreadable old value: the default selection applies.
    return undefined;
  }
}

// Values are checked again when the cookie is read, so invalid ones fall back to the defaults.
function readLegacyValues(getItem: (key: string) => string | null) {
  return {
    selectedEventTypes: parseLegacyArray(getItem(LEGACY_EVENT_TYPES_KEY)),
    selectedDifficulties: parseLegacyArray(getItem(LEGACY_DIFFICULTIES_KEY)),
    selectedGuild: getItem(LEGACY_GUILD_KEY) ?? "",
  } as Partial<EventFilterPreferences>;
}

export function useEventFilterPreferences() {
  const [preferences, updatePreferences] = usePreference("eventFilters");
  useLegacyPreferenceMigration("eventFilters", LEGACY_STORAGE_KEY_LIST, readLegacyValues);

  const setEventTypes = useCallback((selectedEventTypes: string[]) => updatePreferences({ selectedEventTypes }), [updatePreferences]);
  const setDifficulties = useCallback((selectedDifficulties: string[]) => updatePreferences({ selectedDifficulties }), [updatePreferences]);
  const setSelectedGuild = useCallback((selectedGuild: string) => updatePreferences({ selectedGuild }), [updatePreferences]);

  const filters = useMemo(() => buildEventFilters(preferences), [preferences]);

  return { ...preferences, filters, setEventTypes, setDifficulties, setSelectedGuild };
}

export function useEventFilters(): EventFilters {
  return useEventFilterPreferences().filters;
}
