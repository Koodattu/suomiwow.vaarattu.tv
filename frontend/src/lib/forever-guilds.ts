import type { GuildCrest } from "@/types";
import type { ForeverBuild, ForeverGuildBossKill, ForeverRecordRow, ForeverSpec } from "./forever-api";
export interface PublicForeverGuild {
  _id: string; name: string; region: string; slug: string; rosterCount: number;
  lastFetchedAt: string | null; faction: string | null; ruleset: string | null; foundedAt: string | null;
  level60: number; crest: GuildCrest | null;
  /** Members seen online in the last 7 days, and members who reached level 60 in them. */
  active7d: number; new60: number;
}
export interface ForeverDirectoryGuild extends PublicForeverGuild {
  averageItemLevel: number | null;
  /** Level 60 members per class, most first. */
  classes60: { name: string; count: number }[];
  guildMaster: { name: string; className: string | null } | null;
  /** Bosses killed in each current raid, in the order of `ForeverGuildDirectory.raids`. */
  progress: number[];
  /** The guild's place in each current raid, or null without a kill there. */
  placings: (number | null)[];
}
export interface ForeverGuildDirectory {
  raids: { key: string; instance: string; icon: string | null; bossCount: number }[];
  guilds: ForeverDirectoryGuild[];
}
export interface ForeverRosterMember extends ForeverBuild {
  region: string; slug: string; name: string; level: number | null; className: string | null;
  race: string | null; faction: string | null; characterId: string | null;
  avatarUrl: string | null; spec: ForeverSpec | null; itemLevel: number | null;
  /** From the records, which cover level 40 and up. */
  achievements: number | null; honorableKills: number | null; epicsEquipped: number | null;
  level60At: string | null;
  /** Guild rank, 0 for the Guild Master; null when Blizzard sends none. */
  rank: number | null; lastSeenAt: string | null;
}
export interface PublicForeverGuildDetail extends PublicForeverGuild {
  armoryUrl: string; roster: ForeverRosterMember[];
  overview?: {
    level60: number; classes60: { name: string; count: number }[];
    averageItemLevel: number | null; gearedMembers: number; topGeared: ForeverRecordRow[];
    /** Its place among Finnish guilds by bosses killed in all current raids, or null without a kill. Each raid has its own below. */
    raidRank: number | null;
    /** The Warcraft Logs guild its raids are logged under, or null when none is known. */
    warcraftLogsId: number | null;
    raids: { key: string; instance: string; size: number | null; icon: string | null; opensAt: string | null; bossCount: number; killed: number; clearedAt: string | null; clearApproximate: boolean;
      rank: number | null; /** On Warcraft Logs; null where it doesn't rank the guild. */ worldRank: number | null;
      bosses: { name: string; icon: string | null; kill: (ForeverGuildBossKill & { name: string }) | null }[] }[];
  };
}
export const guildSorts = ["sizeDesc", "sizeAsc", "activeDesc", "new60Desc", "level60Desc", "itemLevelDesc", "progressDesc", "foundedAsc", "nameAsc", "nameDesc"] as const;
export type GuildSort = typeof guildSorts[number];
export const rosterSorts = ["rankAsc", "levelDesc", "levelAsc", "itemLevelDesc", "nameAsc", "nameDesc"] as const;
export type RosterSort = typeof rosterSorts[number];
export const emptyGuildFilters = { search: "", faction: "", ruleset: "" };

export function readGuildDirectoryQuery(params: Pick<URLSearchParams, "get">) {
  const sort = params.get("sort"), page = params.get("page") || "1";
  return {
    search: (params.get("search") || "").slice(0, 100), faction: params.get("faction") || "", ruleset: params.get("ruleset") || "",
    sort: guildSorts.includes(sort as GuildSort) ? sort as GuildSort : "sizeDesc" as GuildSort,
    page: /^[1-9]\d{0,6}$/.test(page) ? Number(page) : 1,
  };
}

export function guildDirectoryQuery(state: ReturnType<typeof readGuildDirectoryQuery>) {
  const params = new URLSearchParams();
  for (const field of ["search", "faction", "ruleset"] as const) if (state[field]) params.set(field, state[field]);
  if (state.sort !== "sizeDesc") params.set("sort", state.sort);
  if (state.page > 1) params.set("page", String(state.page));
  return params.size ? `?${params}` : "";
}

type SortableGuild = PublicForeverGuild & Partial<Pick<ForeverDirectoryGuild, "averageItemLevel" | "progress">>;
const totalProgress = (guild: SortableGuild) => (guild.progress ?? []).reduce((sum, killed) => sum + killed, 0);
/** Descending by a number, with unknown values after every known one. */
const descending = (a: number | null | undefined, b: number | null | undefined) => (b ?? -1) - (a ?? -1);
/** Founding time; unknown dates sort after every known one. */
const foundedTime = (guild: SortableGuild) => guild.foundedAt ? Date.parse(guild.foundedAt) : Number.POSITIVE_INFINITY;

export function filterForeverGuilds<T extends SortableGuild>(guilds: T[], filters: typeof emptyGuildFilters, sort: GuildSort, locale: string): T[] {
  const search = filters.search.trim().normalize("NFC").toLocaleLowerCase(locale);
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, locale) || a._id.localeCompare(b._id);
  return guilds.filter(guild => (!search || guild.name.normalize("NFC").toLocaleLowerCase(locale).includes(search)) &&
    (!filters.faction || (guild.faction || "unknown") === filters.faction) &&
    (!filters.ruleset || (guild.ruleset || "unknown") === filters.ruleset))
    .sort((a, b) => {
      if (sort === "nameAsc") return byName(a, b);
      if (sort === "nameDesc") return -byName(a, b);
      if (sort === "level60Desc") return descending(a.level60, b.level60) || byName(a, b);
      if (sort === "activeDesc") return descending(a.active7d, b.active7d) || byName(a, b);
      if (sort === "new60Desc") return descending(a.new60, b.new60) || byName(a, b);
      if (sort === "foundedAsc") return foundedTime(a) - foundedTime(b) || byName(a, b);
      if (sort === "itemLevelDesc") return descending(a.averageItemLevel, b.averageItemLevel) || byName(a, b);
      if (sort === "progressDesc") return totalProgress(b) - totalProgress(a) || descending(a.averageItemLevel, b.averageItemLevel) || byName(a, b);
      // An unfetched roster is unknown, not a zero-member guild.
      if (!a.lastFetchedAt && !b.lastFetchedAt) return byName(a, b);
      if (!a.lastFetchedAt) return 1;
      if (!b.lastFetchedAt) return -1;
      return (sort === "sizeDesc" ? b.rosterCount - a.rosterCount : a.rosterCount - b.rosterCount) || byName(a, b);
    });
}

export function filterForeverRoster<T extends Pick<ForeverRosterMember, "name" | "slug" | "level"> & Partial<Pick<ForeverRosterMember, "className" | "itemLevel" | "rank">>>(
  roster: T[], search: string, sort: RosterSort, locale: string, className = ""): T[] {
  const term = search.trim().normalize("NFC").toLocaleLowerCase(locale);
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, locale) || a.slug.localeCompare(b.slug);
  return roster.filter(member => member.name.normalize("NFC").toLocaleLowerCase(locale).includes(term) && (!className || member.className === className)).sort((a, b) => {
    if (sort === "nameAsc") return byName(a, b);
    if (sort === "nameDesc") return -byName(a, b);
    if (sort === "itemLevelDesc") return descending(a.itemLevel, b.itemLevel) || descending(a.level, b.level) || byName(a, b);
    // Guild Master first; a member without a known rank after every ranked one.
    if (sort === "rankAsc" && a.rank !== b.rank) return (a.rank ?? 99) - (b.rank ?? 99);
    if (a.level === null || b.level === null) return a.level === b.level ? byName(a, b) : a.level === null ? 1 : -1;
    return (sort === "levelAsc" ? a.level - b.level : b.level - a.level) || byName(a, b);
  });
}
