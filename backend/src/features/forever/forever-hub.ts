import { foreverAnalyticsCache } from "./forever-analytics";
import { ForeverError } from "./forever-errors";
import { publicGuilds } from "./forever-guilds";
import { publicLeaderboardCharacters } from "./forever-leaderboard";
import { foreverNamegameCache } from "./forever-namegame";
import { foreverRaids } from "./forever-raids";
import { foreverRecords } from "./forever-records";

export async function foreverHub() {
  const [{ analytics, milestones }, { guilds }, { names }, records, raids] = await Promise.all([
    foreverAnalyticsCache.get(), publicGuilds(), foreverNamegameCache.get(), foreverRecords({ board: "itemLevel" }), foreverRaids(),
  ]);
  const top = records.rows[0];
  const latestRaid = raids.recent.find(kill => !kill.clear);
  return {
    generatedAt: analytics.generatedAt, characters: analytics.total, guilds: guilds.length,
    levelsGained24h: analytics.levelsGained24h, milestones, featuredName: names[0]?.name ?? null,
    topItemLevel: top ? { name: top.name, value: top.values.itemLevel! } : null,
    latestRaidKill: latestRaid ? { boss: latestRaid.boss, guild: latestRaid.guild.name, at: latestRaid.at } : null,
    topGeared: records.rows.slice(0, 5).map(row => ({ name: row.name, slug: row.slug, className: row.className, avatarUrl: row.avatarUrl,
      spec: row.spec, guild: row.guild, itemLevel: row.values.itemLevel! })),
    // Current raids with their leading guild, for the raid race on the hub.
    raids: raids.raids.filter(raid => !raid.legacy).map(raid => {
      const [leader] = raid.guilds, kills = new Map(leader?.bosses.map(({ name, at, approximate }) => [name, { at, approximate }]));
      return { key: raid.key, instance: raid.instance, icon: raid.icon, size: raid.size, opensAt: raid.opensAt, bossCount: raid.bossCount,
        leader: leader ? { guild: leader.guild, killed: leader.killed, clearedAt: leader.clearedAt,
          bosses: raid.bosses.map(({ name, icon }) => ({ name, icon, kill: kills.get(name) ?? null })) } : null };
    }),
  };
}

const normalize = (value: string) => value.trim().normalize("NFC").toLocaleLowerCase("fi");

type Named = { name?: string | null; slug: string };
// Snapshots are replaced, never mutated, so each one is normalized and sorted once.
const indexes = new WeakMap<readonly Named[], { row: Named; name: string }[]>();
function nameIndex<T extends Named>(rows: readonly T[]) {
  let index = indexes.get(rows);
  if (!index) {
    index = rows.map(row => ({ row, name: normalize(row.name || row.slug) }))
      .sort((a, b) => a.name.localeCompare(b.name, "fi") || a.row.slug.localeCompare(b.row.slug));
    indexes.set(rows, index);
  }
  return index as { row: T; name: string }[];
}

/** Exact names first, then names that start with the term, then the rest; alphabetical within each. */
function nameMatches<T extends Named>(rows: readonly T[], term: string, limit: number) {
  const buckets: T[][] = [[], [], []];
  for (const { row, name } of nameIndex(rows)) {
    const position = name.indexOf(term);
    if (position >= 0) buckets[name === term ? 0 : position === 0 ? 1 : 2].push(row);
  }
  const matches = buckets.flat();
  return { total: matches.length, rows: matches.slice(0, limit) };
}

type SearchCharacter = Named & { _id: unknown; region: string; level?: number | null; className?: string | null; avatarUrl?: string | null; ruleset?: string | null; guild?: { name?: string | null } | null };
type SearchGuild = Named & { _id: string; region: string; crest: unknown; faction?: string | null; rosterCount: number };

/** Characters and guilds whose name contains the term. */
export function searchForeverNames(characters: readonly SearchCharacter[], guilds: readonly SearchGuild[], query: unknown, limitValue?: unknown) {
  if (typeof query !== "string" || query.length > 100) throw new ForeverError("invalid_input");
  const limit = Math.min(50, Math.max(1, Number.parseInt(String(limitValue ?? ""), 10) || 6));
  const term = normalize(query);
  if (!term) return { characters: [], guilds: [], totals: { characters: 0, guilds: 0 } };
  const people = nameMatches(characters, term, limit), groups = nameMatches(guilds, term, limit);
  return {
    characters: people.rows.map(({ _id, region, slug, name, level, className, avatarUrl, ruleset, guild }) => ({
      id: String(_id), region, slug, name: name || slug, level: level ?? null, className: className ?? null, avatarUrl: avatarUrl ?? null, ruleset: ruleset ?? null, guild: guild?.name ?? null })),
    guilds: groups.rows.map(({ _id, name, region, slug, crest, faction, rosterCount }) => ({ _id, name: name || slug, region, slug, crest, faction: faction ?? null, rosterCount })),
    totals: { characters: people.total, guilds: groups.total },
  };
}

export async function searchForeverHub(query: unknown, limit?: unknown) {
  const [characters, { guilds }] = await Promise.all([publicLeaderboardCharacters(), publicGuilds()]);
  return searchForeverNames(characters, guilds, query, limit);
}
