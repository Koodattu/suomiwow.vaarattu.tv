import type { GuildCrest } from "@/types";
import { foreverApi, foreverCharacterPath, foreverGuildPath } from "./forever-api";

export type ForeverSearchCharacter = { id: string; region: "eu" | "us"; slug: string; name: string; level: number | null; className: string | null;
  avatarUrl: string | null; ruleset: string | null; guild: string | null };
export type ForeverSearchGuild = { _id: string; region: "eu" | "us"; slug: string; name: string; crest: GuildCrest | null; faction: string | null; rosterCount: number };
export type ForeverSearchResults = { characters: ForeverSearchCharacter[]; guilds: ForeverSearchGuild[]; totals: { characters: number; guilds: number } };

/** Suggestions show a few rows; the results page shows the first 50 of each. */
export const SUGGESTION_LIMIT = 6, RESULTS_LIMIT = 50;

export function foreverSearchOptions(term: string, limit = SUGGESTION_LIMIT) {
  return {
    queryKey: ["forever", "search", term, limit] as const,
    queryFn: ({ signal }: { signal?: AbortSignal }) =>
      foreverApi<ForeverSearchResults>(`forever/hub/search?q=${encodeURIComponent(term)}&limit=${limit}`, "GET", undefined, signal),
    staleTime: 60_000,
  };
}

/** The term a results page searches for, from its `q` parameter. */
export const foreverSearchTerm = (q: string | null) => (q ?? "").trim().slice(0, 100);
export const foreverSearchPage = (term: string) => `/forever/search?q=${encodeURIComponent(term)}`;
export const searchCharacterPath = (character: ForeverSearchCharacter) => foreverCharacterPath({ ...character, _id: character.id });

/** Where Enter goes: the only match opens directly, anything else opens the results page. */
export function foreverSearchTarget(term: string, results: ForeverSearchResults | null | undefined) {
  if (results && results.totals.characters + results.totals.guilds === 1) {
    if (results.characters[0]) return searchCharacterPath(results.characters[0]);
    if (results.guilds[0]) return foreverGuildPath(results.guilds[0]);
  }
  return foreverSearchPage(term);
}
