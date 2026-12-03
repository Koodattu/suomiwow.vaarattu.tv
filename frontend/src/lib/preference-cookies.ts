// Visitor preferences are stored in cookies so the server can render each page the way the
// visitor set it up. Shared by server components (reading) and the browser (reading and writing).
import type { EventFilters } from "@/types";

export const HORSE_RACE_MODES = ["random", "crest", "japanese", "uma"] as const;
export const HORSE_RACE_VISIBILITIES = ["auto", "show", "hide"] as const;
export const EVENT_TYPES = ["boss_kill", "best_pull", "hiatus", "regress", "reproge"] as const;
export const DIFFICULTIES = ["mythic", "heroic"] as const;

export type HorseRaceMode = (typeof HORSE_RACE_MODES)[number];
export type HorseRaceVisibility = (typeof HORSE_RACE_VISIBILITIES)[number];

export interface HomePagePreferences {
  showEvents: boolean;
  showLivestreams: boolean;
  showHighlights: boolean;
  showRaidingToday: boolean;
}

export interface HorseRacePreferences {
  mode: HorseRaceMode;
  visibility: HorseRaceVisibility;
  showCharacters: boolean;
  showBackground: boolean;
}

export interface EventFilterPreferences {
  selectedEventTypes: string[];
  selectedDifficulties: string[];
  selectedGuild: string;
}

export interface Preferences {
  homePage: HomePagePreferences;
  horseRace: HorseRacePreferences;
  eventFilters: EventFilterPreferences;
}

export type PreferenceGroup = keyof Preferences;

export const PREFERENCE_COOKIES: Record<PreferenceGroup, string> = {
  homePage: "home-page-preferences",
  horseRace: "horse-race-preferences",
  eventFilters: "event-filter-preferences",
};

type StoredValues = Record<string, unknown>;

function readBoolean(value: unknown, defaultValue: boolean) {
  return typeof value === "boolean" ? value : defaultValue;
}

function readOneOf<T extends string>(value: unknown, allowedValues: readonly T[], defaultValue: T): T {
  return allowedValues.includes(value as T) ? (value as T) : defaultValue;
}

// An empty or invalid selection means "all", as in the filter menus.
function readSelection(value: unknown, allowedValues: readonly string[]) {
  if (!Array.isArray(value)) return [...allowedValues];
  const selected = value.filter((item): item is string => typeof item === "string" && allowedValues.includes(item));
  return selected.length > 0 ? selected : [...allowedValues];
}

const PARSERS: { [Group in PreferenceGroup]: (stored: StoredValues) => Preferences[Group] } = {
  homePage: (stored) => ({
    showEvents: readBoolean(stored.showEvents, true),
    showLivestreams: readBoolean(stored.showLivestreams, true),
    showHighlights: readBoolean(stored.showHighlights, true),
    showRaidingToday: readBoolean(stored.showRaidingToday, true),
  }),
  horseRace: (stored) => ({
    mode: readOneOf(stored.mode, HORSE_RACE_MODES, "random"),
    visibility: readOneOf(stored.visibility, HORSE_RACE_VISIBILITIES, "auto"),
    showCharacters: readBoolean(stored.showCharacters, false),
    showBackground: readBoolean(stored.showBackground, false),
  }),
  eventFilters: (stored) => ({
    selectedEventTypes: readSelection(stored.selectedEventTypes, EVENT_TYPES),
    selectedDifficulties: readSelection(stored.selectedDifficulties, DIFFICULTIES),
    selectedGuild: typeof stored.selectedGuild === "string" ? stored.selectedGuild : "",
  }),
};

function parseStoredValues(cookieValue: string | undefined): StoredValues {
  if (!cookieValue) return {};
  try {
    const parsed: unknown = JSON.parse(cookieValue);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as StoredValues) : {};
  } catch {
    // A cookie that is not valid JSON falls back to the defaults.
    return {};
  }
}

/** Parses a cookie value (already URL-decoded); a missing or invalid cookie gives the defaults. */
export function parsePreference<Group extends PreferenceGroup>(group: Group, cookieValue: string | undefined): Preferences[Group] {
  return PARSERS[group](parseStoredValues(cookieValue));
}

export function readPreferences(getCookie: (name: string) => string | undefined): Preferences {
  return {
    homePage: parsePreference("homePage", getCookie(PREFERENCE_COOKIES.homePage)),
    horseRace: parsePreference("horseRace", getCookie(PREFERENCE_COOKIES.horseRace)),
    eventFilters: parsePreference("eventFilters", getCookie(PREFERENCE_COOKIES.eventFilters)),
  };
}

export function buildEventFilters(preferences: EventFilterPreferences): EventFilters {
  const filters: EventFilters = {};

  if (preferences.selectedEventTypes.length > 0 && preferences.selectedEventTypes.length < EVENT_TYPES.length) {
    filters.types = preferences.selectedEventTypes;
  }

  if (preferences.selectedDifficulties.length > 0 && preferences.selectedDifficulties.length < DIFFICULTIES.length) {
    filters.difficulties = preferences.selectedDifficulties;
  }

  if (preferences.selectedGuild) {
    filters.guildName = preferences.selectedGuild;
  }

  return filters;
}
