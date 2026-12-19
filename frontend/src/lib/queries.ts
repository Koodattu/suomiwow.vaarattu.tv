import { keepPreviousData, queryOptions, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { MechanicFilters } from "@/types/avoidable-damage";

export function useAvoidableMechanicOptions() {
  return useQuery({ queryKey: ["avoidable-damage", "options"], queryFn: ({ signal }) => api.getAvoidableMechanicOptions(signal), staleTime: 5 * 60 * 1000 });
}

export function useAvoidableDamage(filters: MechanicFilters) {
  return useQuery({
    queryKey: ["avoidable-damage", "leaderboard", filters],
    queryFn: ({ signal }) => api.getAvoidableDamage(filters, signal),
    enabled: Boolean(filters.mechanic),
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    placeholderData: (previousData, previousQuery) => {
      const previous = previousQuery?.queryKey[2] as MechanicFilters | undefined;
      // Keep the table mounted during filtering, but never show another boss/guild's data.
      return previous?.mechanic === filters.mechanic && previous.guildId === filters.guildId && previous.outcome === filters.outcome
        ? previousData : undefined;
    },
  });
}
import type { CcgActivityFilter, CcgCollectionSort, CharacterTierListRole, CompareDifficulty, EventFilters, FunGameSearchSlug } from "@/types";

const LIVE_STATUS_STALE_TIME = 15 * 60 * 1000;
const LIVE_STATUS_REFETCH_INTERVAL = 15 * 60 * 1000;

export type CharacterTierListQueryFilters = {
  minReports?: number;
  role?: CharacterTierListRole | null;
  classId?: number | null;
  limit?: number | "all";
};

// Query Key Factory
// Centralized query keys for cache management and invalidation.

export const queryKeys = {
  home: ["home"] as const,
  guilds: {
    list: ["guilds", "list"] as const,
    byRaid: (raidId: number) => ["guilds", "byRaid", raidId] as const,
    detail: (id: string) => ["guilds", "detail", id] as const,
    summary: (id: string) => ["guilds", "summary", id] as const,
    summaryByRealmName: (realm: string, name: string) => ["guilds", "summary", realm, name] as const,
    profile: (id: string) => ["guilds", "profile", id] as const,
    horseRaceUmaReservations: ["guilds", "horseRaceUmaReservations"] as const,
    bossProgress: (realm: string, name: string, raidId: number) => ["guilds", "bossProgress", realm, name, raidId] as const,
    bossPullHistory: (realm: string, name: string, raidId: number, bossId: number, difficulty: string) =>
      ["guilds", "bossPullHistory", realm, name, raidId, bossId, difficulty] as const,
    bossPrediction: (realm: string, name: string, raidId: number, bossId: number, difficulty: string) =>
      ["guilds", "bossPrediction", realm, name, raidId, bossId, difficulty] as const,
    schedules: ["guilds", "schedules"] as const,
    raidCalendar: (month: string) => ["guilds", "raidCalendar", month] as const,
    raidingToday: ["guilds", "raidingToday"] as const,
    liveStreamers: ["guilds", "liveStreamers"] as const,
  },
  events: {
    list: (limit: number) => ["events", "list", limit] as const,
    paginated: (page: number, limit: number, filters?: EventFilters) => ["events", "paginated", page, limit, filters] as const,
    guild: (guildId: string, limit: number) => ["events", "guild", guildId, limit] as const,
    guildByRealmName: (realm: string, name: string, limit: number) => ["events", "guildByRealmName", realm, name, limit] as const,
  },
  raids: {
    all: ["raids"] as const,
    detail: (raidId: number) => ["raids", "detail", raidId] as const,
    bosses: (raidId: number) => ["raids", "bosses", raidId] as const,
    dates: (raidId: number) => ["raids", "dates", raidId] as const,
  },
  tierLists: {
    overall: ["tierLists", "overall"] as const,
    forRaid: (raidId: number) => ["tierLists", "forRaid", raidId] as const,
    raids: ["tierLists", "raids"] as const,
  },
  characterTierLists: {
    raids: ["characterTierLists", "raids"] as const,
    global: (raidId: number, filters: CharacterTierListQueryFilters) => ["characterTierLists", "global", raidId, filters] as const,
    guild: (realm: string, name: string, raidId: number, filters: CharacterTierListQueryFilters) => ["characterTierLists", "guild", realm, name, raidId, filters] as const,
    custom: (realm: string, name: string, raidId: number) => ["characterTierLists", "custom", realm, name, raidId] as const,
    shared: (shareId: string) => ["characterTierLists", "shared", shareId] as const,
  },
  pickems: {
    list: ["pickems", "list"] as const,
    // Details hold the visitor's own picks, so each signed-in account keeps its own copy.
    details: (pickemId: string, viewer: string) => ["pickems", "details", pickemId, viewer] as const,
    ccgOpportunity: ["pickems", "ccgOpportunity"] as const,
    guilds: ["pickems", "guilds"] as const,
    rwfGuilds: ["pickems", "rwfGuilds"] as const,
    referenceRankings: (pickemId: string, raidId: number) => ["pickems", "referenceRankings", pickemId, raidId] as const,
  },
  characterRankings: {
    options: ["characterRankings", "options"] as const,
    list: (query: string) => ["characterRankings", "list", query] as const,
  },
  characterMechanics: {
    options: ["characterMechanics", "options"] as const,
    list: (query: string) => ["characterMechanics", "list", query] as const,
  },
  mythicPlus: {
    options: ["mythicPlus", "options"] as const,
    leaderboard: (query: string) => ["mythicPlus", "leaderboard", query] as const,
  },
  characters: {
    search: (query: string, eligibility?: "fun") => ["characters", "search", eligibility ?? "all", query] as const,
  },
  funSearch: (game: FunGameSearchSlug, query: string) => ["fun", "search", game, query] as const,
  raidAnalytics: {
    raids: ["raidAnalytics", "raids"] as const,
    detail: (raidId: number) => ["raidAnalytics", "detail", raidId] as const,
    all: ["raidAnalytics", "all"] as const,
    bossProgression: ["raidAnalytics", "bossProgression"] as const,
  },
  guildNetwork: {
    meta: ["guildNetwork", "meta"] as const,
  },
  compare: {
    raid: (raidId: number, difficulty: CompareDifficulty) => ["compare", "raid", raidId, difficulty] as const,
  },
  ccg: {
    analytics: ["ccg", "analytics"] as const,
    leaderboard: ["ccg", "leaderboard"] as const,
    leaderboardShowcase: (collectorId: string) => ["ccg", "leaderboard", "showcase", collectorId] as const,
    leaderboardRecords: ["ccg", "leaderboard", "records"] as const,
    leaderboardMe: ["ccg", "leaderboard", "me"] as const,
    session: ["ccg", "session"] as const,
    sets: ["ccg", "sets"] as const,
    catalog: (setSlug: string | undefined, page: number, owned: string, grade: string, guildId: string, characterId: string, characterName: string, finish: string, sort: string, limit: number) => ["ccg", "catalog", setSlug ?? "all", page, owned, grade, guildId, characterId, characterName, finish, sort, limit] as const,
    featured: (setSlug: string) => ["ccg", "featured", setSlug] as const,
    promo: ["ccg", "promo"] as const,
    guilds: (setSlug?: string) => ["ccg", "guilds", setSlug ?? "all"] as const,
    characterSearch: (search: string) => ["ccg", "characterSearch", search] as const,
    collection: (options: Record<string, unknown>) => ["ccg", "collection", options] as const,
    opening: (openingId: string) => ["ccg", "opening", openingId] as const,
    openingBatch: (batchId: string) => ["ccg", "openingBatch", batchId] as const,
    activity: (filter: CcgActivityFilter) => ["ccg", "activity", 6, filter] as const,
    characterCheck: (name: string, realm: string) => ["ccg", "characterCheck", name, realm] as const,
  },
} as const;

// Home

// Event cards on the home page; the server prefetches the same query.
export const HOME_EVENT_COUNT = 4;

export function useHomeData() {
  return useQuery({
    queryKey: queryKeys.home,
    queryFn: () => api.getHomeData(),
    refetchInterval: 60 * 1000, // Auto-refresh every 1 minute
  });
}

// Guilds

export function useGuilds(raidId?: number, enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.guilds.byRaid(raidId!),
    queryFn: () => api.getGuilds(raidId!),
    enabled: enabled && raidId !== undefined && raidId > 0,
    refetchInterval: 60 * 1000,
  });
}

export function useGuildList() {
  return useQuery({
    queryKey: queryKeys.guilds.list,
    queryFn: () => api.getGuildList(),
    staleTime: LIVE_STATUS_STALE_TIME,
    refetchInterval: LIVE_STATUS_REFETCH_INTERVAL,
    refetchOnWindowFocus: true,
  });
}

export function useHorseRaceUmaReservations() {
  return useQuery({
    queryKey: queryKeys.guilds.horseRaceUmaReservations,
    queryFn: () => api.getHorseRaceUmaReservations(),
    staleTime: 5 * 60 * 1000,
  });
}

export function useGuildSummaryByRealmName(realm: string, name: string) {
  return useQuery({
    queryKey: queryKeys.guilds.summaryByRealmName(realm, name),
    queryFn: () => api.getGuildSummaryByRealmName(realm, name),
    enabled: !!realm && !!name,
    staleTime: LIVE_STATUS_STALE_TIME,
    refetchInterval: LIVE_STATUS_REFETCH_INTERVAL,
    refetchOnWindowFocus: true,
  });
}

export function useGuildBossProgress(realm: string, name: string, raidId: number) {
  return useQuery({
    queryKey: queryKeys.guilds.bossProgress(realm, name, raidId),
    queryFn: () => api.getGuildBossProgressByRealmName(realm, name, raidId),
    enabled: !!realm && !!name && raidId > 0,
  });
}

export function useBossPullHistory(realm: string, name: string, raidId: number, bossId: number, difficulty: "mythic" | "heroic") {
  return useQuery({
    queryKey: queryKeys.guilds.bossPullHistory(realm, name, raidId, bossId, difficulty),
    queryFn: () => api.getBossPullHistory(realm, name, raidId, bossId, difficulty),
    enabled: !!realm && !!name && raidId > 0 && bossId > 0,
  });
}

export function useBossPrediction(realm: string, name: string, raidId: number, bossId: number, difficulty: "mythic" | "heroic") {
  return useQuery({
    queryKey: queryKeys.guilds.bossPrediction(realm, name, raidId, bossId, difficulty),
    queryFn: () => api.getBossPrediction(realm, name, raidId, bossId, difficulty),
    enabled: !!realm && !!name && raidId > 0 && bossId > 0,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}

export function useGuildSchedules() {
  return useQuery({
    queryKey: queryKeys.guilds.schedules,
    queryFn: () => api.getGuildSchedules(),
    staleTime: 5 * 60 * 1000, // Schedules are slow-changing
  });
}

export const raidCalendarQuery = (month: string) =>
  queryOptions({
    queryKey: queryKeys.guilds.raidCalendar(month),
    queryFn: () => api.getRaidCalendar(month),
    staleTime: 5 * 60 * 1000,
  });

export function useRaidCalendar(month: string) {
  return useQuery(raidCalendarQuery(month));
}

export function useRaidingToday() {
  return useQuery({
    queryKey: queryKeys.guilds.raidingToday,
    queryFn: () => api.getRaidingToday(),
    staleTime: 5 * 60 * 1000,
    refetchInterval: 15 * 60 * 1000,
  });
}

export function useLiveStreamers() {
  return useQuery({
    queryKey: queryKeys.guilds.liveStreamers,
    queryFn: () => api.getLiveStreamers(),
    refetchInterval: 60 * 1000, // Auto-refresh every minute
  });
}

// Events

export function useEventsPaginated(page: number, limit: number = 50, filters?: EventFilters, enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.events.paginated(page, limit, filters),
    queryFn: () => api.getEventsPaginated(page, limit, filters),
    enabled,
    refetchInterval: page === 1 ? 30 * 1000 : undefined, // Auto-refresh first page every 30s
  });
}

export function useEvents(limit: number = 50) {
  return useQuery({
    queryKey: queryKeys.events.list(limit),
    queryFn: () => api.getEvents(limit),
  });
}

export function useGuildEventsByRealmName(realm: string, name: string, limit: number = 50) {
  return useQuery({
    queryKey: queryKeys.events.guildByRealmName(realm, name, limit),
    queryFn: () => api.getGuildEventsByRealmName(realm, name, limit),
    enabled: !!realm && !!name,
  });
}

// Raids

export function useRaids() {
  return useQuery({
    queryKey: queryKeys.raids.all,
    queryFn: () => api.getRaids(),
    staleTime: 10 * 60 * 1000, // Raids list is very slow-changing
  });
}

export function useBosses(raidId: number | null) {
  return useQuery({
    queryKey: [...queryKeys.raids.bosses(raidId!), "with-lairs"],
    queryFn: () => api.getBosses(raidId!, true),
    enabled: raidId !== null && raidId > 0,
    staleTime: 10 * 60 * 1000, // Boss list is very slow-changing
  });
}

export function useRaidDates(raidId: number | null, enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.raids.dates(raidId!),
    queryFn: () => api.getRaidDates(raidId!),
    enabled: enabled && raidId !== null && raidId > 0,
  });
}

// Tier Lists

export function useTierListRaids() {
  return useQuery({
    queryKey: queryKeys.tierLists.raids,
    queryFn: () => api.getTierListRaids(),
    staleTime: 5 * 60 * 1000,
  });
}

export function useOverallTierList(enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.tierLists.overall,
    queryFn: () => api.getOverallTierList(),
    enabled,
  });
}

export function useTierListForRaid(raidId: number | null) {
  return useQuery({
    queryKey: queryKeys.tierLists.forRaid(raidId!),
    queryFn: () => api.getTierListForRaid(raidId!),
    enabled: raidId !== null && raidId > 0,
  });
}

export function useCharacterTierListRaids() {
  return useQuery({
    queryKey: queryKeys.characterTierLists.raids,
    queryFn: () => api.getCharacterTierListRaids(),
    staleTime: 5 * 60 * 1000,
  });
}

export function useGlobalCharacterTierList(raidId: number | null, filters: CharacterTierListQueryFilters, enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.characterTierLists.global(raidId!, filters),
    queryFn: () => api.getGlobalCharacterTierList(raidId!, filters),
    enabled: enabled && raidId !== null && raidId > 0,
  });
}

export function useGuildCharacterTierList(realm: string, name: string, raidId: number | null, filters: CharacterTierListQueryFilters, enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.characterTierLists.guild(realm, name, raidId!, filters),
    queryFn: () => api.getGuildCharacterTierList(realm, name, raidId!, filters),
    enabled: enabled && !!realm && !!name && raidId !== null && raidId > 0,
  });
}

export function useCustomCharacterTierList(realm: string, name: string, raidId: number | null, enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.characterTierLists.custom(realm, name, raidId!),
    queryFn: () => api.getCustomCharacterTierList(realm, name, raidId!),
    enabled: enabled && !!realm && !!name && raidId !== null && raidId > 0,
  });
}

export function useSharedCharacterTierList(shareId: string | null, enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.characterTierLists.shared(shareId ?? ""),
    queryFn: () => api.getSharedCharacterTierList(shareId!),
    enabled: enabled && !!shareId,
  });
}

// Pickems

export const pickemsListOptions = queryOptions({
  queryKey: queryKeys.pickems.list,
  queryFn: ({ signal }) => api.getPickems({ signal }),
  staleTime: 5 * 60 * 1000,
});

export function usePickems() {
  return useQuery({ ...pickemsListOptions, refetchInterval: 60 * 1000, refetchIntervalInBackground: false });
}

/** A pickem's details as `viewer` ("guest" when signed out) sees them; reopening it within 30 seconds needs no request. */
export const pickemDetailsOptions = (pickemId: string, viewer: string) =>
  queryOptions({
    queryKey: queryKeys.pickems.details(pickemId, viewer),
    queryFn: () => api.getPickemDetails(pickemId),
    staleTime: 30 * 1000,
  });

export function usePickemCcgOpportunity(enabled = true) {
  return useQuery({
    queryKey: queryKeys.pickems.ccgOpportunity,
    queryFn: () => api.getPickemCcgOpportunity(),
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function usePickemsGuilds(raidType: string) {
  return useQuery({
    queryKey: raidType === "overall" ? queryKeys.pickems.guilds : queryKeys.pickems.rwfGuilds,
    queryFn: () => (raidType === "overall" ? api.getPickemsGuilds() : api.getPickemsRwfGuilds()),
    staleTime: 5 * 60 * 1000,
  });
}

export function usePickemReferenceRankings(pickemId: string, raidId: number | null) {
  return useQuery({
    queryKey: queryKeys.pickems.referenceRankings(pickemId, raidId!),
    queryFn: () => api.getPickemReferenceRankings(pickemId, raidId!),
    enabled: !!pickemId && raidId !== null,
    staleTime: 24 * 60 * 60 * 1000,
  });
}

// Character Rankings

export function useCharacterRankingOptions(enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.characterRankings.options,
    queryFn: () => api.getCharacterRankingOptions(),
    staleTime: 10 * 60 * 1000,
    enabled,
  });
}

export function useCharacterRankings(query: string, enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.characterRankings.list(query),
    queryFn: ({ signal }) => api.getCharacterRankings(query, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60 * 1000,
  });
}

export function useCharacterMechanicsOptions(enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.characterMechanics.options,
    queryFn: () => api.getCharacterMechanicsOptions(),
    staleTime: 10 * 60 * 1000,
    enabled,
  });
}

export function useCharacterMechanics(query: string, enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.characterMechanics.list(query),
    queryFn: ({ signal }) => api.getCharacterMechanics(query, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60 * 1000,
  });
}

export function useMythicPlusOptions(enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.mythicPlus.options,
    queryFn: () => api.getMythicPlusOptions(),
    staleTime: 10 * 60 * 1000,
    enabled,
  });
}

export function useMythicPlusLeaderboard(query: string, enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.mythicPlus.leaderboard(query),
    queryFn: ({ signal }) => api.getMythicPlusLeaderboard(query, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60 * 1000,
  });
}

export function useCharacterSearch(query: string, enabled: boolean = true, eligibility?: "fun") {
  return useQuery({
    queryKey: queryKeys.characters.search(query, eligibility),
    queryFn: ({ signal }) => api.searchCharacters(query, 10, eligibility, signal),
    enabled,
    staleTime: 60 * 1000,
  });
}

export function useFunGameSearch<Game extends FunGameSearchSlug>(game: Game, query: string, enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.funSearch(game, query),
    queryFn: ({ signal }) => api.searchFunGame(game, query, 10, signal),
    enabled,
    staleTime: 2 * 60 * 1000,
  });
}

// Raid Analytics

export function useRaidAnalyticsRaids() {
  return useQuery({
    queryKey: queryKeys.raidAnalytics.raids,
    queryFn: () => api.getRaidAnalyticsRaids(),
    staleTime: 5 * 60 * 1000,
  });
}

export function useRaidAnalytics(raidId: number | null) {
  return useQuery({
    queryKey: queryKeys.raidAnalytics.detail(raidId!),
    queryFn: () => api.getRaidAnalytics(raidId!),
    enabled: raidId !== null && raidId > 0,
  });
}

export function useAllRaidAnalytics(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.raidAnalytics.all,
    queryFn: () => api.getAllRaidAnalytics(),
    enabled,
  });
}

export function useRaidBossProgressionComparison(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.raidAnalytics.bossProgression,
    queryFn: () => api.getRaidBossProgressionComparison(),
    enabled,
  });
}

export function useGuildNetworkMeta() {
  return useQuery({
    queryKey: queryKeys.guildNetwork.meta,
    queryFn: () => api.getGuildNetworkMeta(),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

// Compare

export function useRaidCompare(raidId: number | null, difficulty: CompareDifficulty) {
  return useQuery({
    queryKey: queryKeys.compare.raid(raidId!, difficulty),
    queryFn: () => api.getRaidCompare(raidId!, difficulty),
    enabled: raidId !== null && raidId > 0,
  });
}

export function useCcgSession(enabled = true) {
  return useQuery({
    queryKey: queryKeys.ccg.session,
    queryFn: () => api.getCcgSession(),
    enabled,
    staleTime: 15 * 1000,
    refetchInterval: (query) => {
      const session = query.state.data;
      if (!session) return false;
      if (session.packs.totalRemaining >= session.recharge.cap) return false;
      return Math.max(1_000, new Date(session.recharge.nextAt).getTime() - Date.now() + 1_000);
    },
  });
}

export function useCcgAnalytics() {
  return useQuery({
    queryKey: queryKeys.ccg.analytics,
    queryFn: () => api.getCcgAnalytics(),
    staleTime: 15 * 60 * 1000,
    refetchInterval: 15 * 60 * 1000,
  });
}

export function useCcgLeaderboard() {
  return useQuery({
    queryKey: queryKeys.ccg.leaderboard,
    queryFn: () => api.getCcgLeaderboard(),
    staleTime: 5 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
  });
}

export function useCcgLeaderboardShowcase(collectorId: string | null) {
  return useQuery({
    queryKey: queryKeys.ccg.leaderboardShowcase(collectorId ?? "none"),
    queryFn: () => api.getCcgLeaderboardShowcase(collectorId!),
    enabled: Boolean(collectorId),
    staleTime: 5 * 60 * 1000,
  });
}

export function useCcgLeaderboardRecords() {
  return useQuery({
    queryKey: queryKeys.ccg.leaderboardRecords,
    queryFn: () => api.getCcgLeaderboardRecords(),
    staleTime: 5 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
  });
}

export function useCcgLeaderboardMe(enabled = true) {
  return useQuery({
    queryKey: queryKeys.ccg.leaderboardMe,
    queryFn: () => api.getCcgLeaderboardMe(),
    enabled,
    staleTime: 30 * 1000,
  });
}

export function useCcgSets(enabled = true) {
  // Establish the guest cookie once before issuing parallel owner-specific reads.
  const session = useCcgSession(enabled);
  return useQuery({
    queryKey: queryKeys.ccg.sets,
    queryFn: () => api.getCcgSets(),
    enabled: enabled && session.isSuccess,
    staleTime: 5 * 60 * 1000,
  });
}

export function useCcgCatalog(setSlug: string | undefined, page: number, owned: "all" | "owned" | "missing", grade: string, guildId = "", characterId = "", characterName = "", finish = "", sort: CcgCollectionSort | "" = "", enabled = true, limit = 9) {
  return useQuery({
    queryKey: queryKeys.ccg.catalog(setSlug, page, owned, grade, guildId, characterId, characterName, finish, sort, limit),
    queryFn: () => api.getCcgCatalog(setSlug, { page, limit, owned, grade: grade || undefined, guild: guildId || undefined, character: characterId || undefined, characterName: characterName || undefined, finish: finish || undefined, sort: sort || undefined }),
    enabled,
    staleTime: 30 * 1000,
  });
}

export function useCcgFeaturedCard(setSlug: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.ccg.featured(setSlug),
    queryFn: () => api.getCcgFeaturedCard(setSlug),
    enabled: enabled && Boolean(setSlug),
    staleTime: 5 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
  });
}

export function useCcgPromo() {
  return useQuery({
    queryKey: queryKeys.ccg.promo,
    queryFn: () => api.getCcgPromo(),
    staleTime: 5 * 60 * 1000,
  });
}

export function useCcgCollectionGuilds(setSlug?: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.ccg.guilds(setSlug),
    queryFn: () => api.getCcgCollectionGuilds(setSlug),
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

export function useCcgCollectionCharacterSearch(search: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.ccg.characterSearch(search),
    queryFn: () => api.searchCcgCollectionCharacters(search, 10),
    enabled: enabled && search.length >= 2,
    staleTime: 2 * 60 * 1000,
  });
}

export function ccgCollectionQueryOptions(options: Parameters<typeof api.getCcgCollection>[0] = {}) {
  return {
    queryKey: queryKeys.ccg.collection(options),
    queryFn: ({ signal }: { signal: AbortSignal }) => api.getCcgCollection(options, signal),
    staleTime: 30 * 1000,
  };
}

export function useCcgCollection(options: Parameters<typeof api.getCcgCollection>[0], enabled = true) {
  return useQuery({ ...ccgCollectionQueryOptions(options), enabled });
}

export function useCcgOpening(openingId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.ccg.opening(openingId),
    queryFn: () => api.getCcgOpening(openingId),
    enabled: enabled && Boolean(openingId),
    staleTime: Infinity,
  });
}

export function useCcgOpeningBatch(batchId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.ccg.openingBatch(batchId),
    queryFn: () => api.getCcgOpeningBatch(batchId),
    enabled: enabled && Boolean(batchId),
    staleTime: Infinity,
  });
}

export function useCcgActivity(filter: CcgActivityFilter, enabled = true) {
  return useInfiniteQuery({
    queryKey: queryKeys.ccg.activity(filter),
    queryFn: ({ pageParam }) => api.getCcgActivity({
      filter,
      cursor: pageParam ?? undefined,
      limit: 20,
    }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled,
    staleTime: 0,
    refetchOnMount: "always",
  });
}

export function useCcgCharacterCheck(name: string, realm: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.ccg.characterCheck(name, realm),
    queryFn: () => api.checkCcgCharacter(name, realm),
    enabled: enabled && name.length >= 2 && realm.length >= 2,
    staleTime: 30 * 1000,
  });
}

export function useCcgRewards(userId?: string) {
  return useQuery({ queryKey: ["ccg", "rewards", userId], queryFn: () => api.getCcgRewards(), enabled: Boolean(userId), staleTime: 30_000 });
}
