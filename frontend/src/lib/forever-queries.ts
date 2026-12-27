// Forever queries shared by the server, which loads each page's first data, and the browser.
import { queryOptions } from "@tanstack/react-query";
import { foreverApi, foreverRecordBoards, type ForeverAnalyticsSelection, type ForeverCharacter, type ForeverGuildBossKill, type ForeverPublicGuildRef, type ForeverRaids,
  type ForeverRecordBoard, type ForeverRecordsPage, type ForeverSpec } from "./forever-api";
import type { ForeverGuildDirectory, PublicForeverGuildDetail } from "./forever-guilds";
import type { ForeverDiscovery } from "./forever-discovery";
import { foreverLevelingRefetchInterval } from "./forever-leveling-query";

export type ForeverHubData = {
  generatedAt: string; characters: number; guilds: number; levelsGained24h: number; featuredName: string | null;
  latestRaidKill: { boss: string; guild: string; at: string } | null;
  milestones: { name: string; slug: string; className?: string; avatarUrl?: string | null; observedAt: string }[];
  topGeared: { name: string; slug: string; className: string | null; avatarUrl: string | null; spec: ForeverSpec | null; guild: { name: string; slug: string } | null; itemLevel: number }[];
  raids: { key: string; instance: string; icon: string | null; size: number | null; opensAt: string | null; bossCount: number;
    leader: { guild: ForeverPublicGuildRef; killed: number; clearedAt: string | null;
      bosses: { name: string; icon: string | null; kill: ForeverGuildBossKill | null }[] } | null }[];
};

export function foreverHubOptions() {
  return queryOptions({
    queryKey: ["forever", "hub"],
    queryFn: ({ signal }) => foreverApi<ForeverHubData>("forever/hub", "GET", undefined, signal),
    staleTime: 15_000, refetchInterval: 30_000,
  });
}

export function foreverGuildDirectoryOptions() {
  return queryOptions({
    queryKey: ["forever", "guilds"],
    queryFn: ({ signal }) => foreverApi<ForeverGuildDirectory>("forever/guilds", "GET", undefined, signal),
    staleTime: 30_000, refetchInterval: 60_000,
  });
}

export function foreverRaidsOptions() {
  return queryOptions({
    queryKey: ["forever", "raids"],
    queryFn: ({ signal }) => foreverApi<ForeverRaids>("forever/raids", "GET", undefined, signal),
    staleTime: 30_000, refetchInterval: 60_000,
  });
}

/** New data would start the map over, so a visit keeps what it first got. */
export function foreverDiscoveryOptions() {
  return queryOptions({
    queryKey: ["forever", "discovery"],
    queryFn: ({ signal }) => foreverApi<ForeverDiscovery>("forever/discovery", "GET", undefined, signal),
    staleTime: Infinity,
  });
}

/** A null date follows the latest day across refetches and midnight. */
export type ForeverAnalyticsRequest = { date: string | null; minimum: number };
export const INITIAL_ANALYTICS_REQUEST: ForeverAnalyticsRequest = { date: null, minimum: 1 };

export function foreverAnalyticsOptions(request: ForeverAnalyticsRequest) {
  const search = new URLSearchParams({ ...(request.date ? { date: request.date } : {}), minimum: String(request.minimum) });
  return queryOptions({
    queryKey: ["forever", "analytics", request],
    queryFn: ({ signal }) => foreverApi<ForeverAnalyticsSelection>(`forever/analytics?${search}`, "GET", undefined, signal),
    staleTime: 15_000,
    // Past days no longer change; the latest one follows the backend's snapshots.
    refetchInterval: query => request.date ? false : foreverLevelingRefetchInterval(query.state.data),
  });
}

export function foreverCharacterOptions(identity: string) {
  return queryOptions({
    queryKey: ["forever", "character", identity],
    queryFn: ({ signal }) => foreverApi<ForeverCharacter>(`forever/characters/${encodeURIComponent(identity)}`, "GET", undefined, signal),
    staleTime: 60_000, refetchInterval: 60_000,
  });
}

export function foreverGuildOptions(identity: string) {
  return queryOptions({
    queryKey: ["forever", "guild", identity],
    queryFn: ({ signal }) => foreverApi<PublicForeverGuildDetail>(`forever/guilds/${encodeURIComponent(identity)}`, "GET", undefined, signal),
    staleTime: 30_000,
  });
}

export const foreverRecordFilterKeys = ["className", "guild", "ruleset", "faction"] as const;

/** The records board, filters, search and page that the address asks for. */
export function readForeverRecordsRequest(get: (key: string) => string | null) {
  const requested = get("board") as ForeverRecordBoard | null;
  const board: ForeverRecordBoard = requested && foreverRecordBoards.includes(requested) ? requested : "itemLevel";
  const filters = Object.fromEntries(foreverRecordFilterKeys.map(key => [key, get(key) || ""])) as Record<typeof foreverRecordFilterKeys[number], string>;
  const search = (get("search") || "").slice(0, 100);
  const page = Math.max(1, Number.parseInt(get("page") || "1", 10) || 1);
  const request = new URLSearchParams({ board, page: String(page), ...Object.fromEntries(Object.entries({ ...filters, search }).filter(([, value]) => value)) });
  return { board, filters, search, page, request: request.toString() };
}

/** The best geared characters: the page Characters opens on. */
export const foreverBestGearedOptions = () => foreverRecordsOptions(readForeverRecordsRequest(() => null).request);

export function foreverRecordsOptions(request: string) {
  return queryOptions({
    queryKey: ["forever", "records", request],
    queryFn: ({ signal }) => foreverApi<ForeverRecordsPage>(`forever/records?${request}`, "GET", undefined, signal),
    staleTime: 30_000,
  });
}
