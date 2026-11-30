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
  const latestRaid = raids.recent[0];
  return {
    generatedAt: analytics.generatedAt, characters: analytics.total, guilds: guilds.length,
    levelsGained24h: analytics.levelsGained24h, milestones, featuredName: names[0]?.name ?? null,
    topItemLevel: top ? { name: top.name, value: top.values.itemLevel! } : null,
    latestRaidKill: latestRaid ? { boss: latestRaid.boss, guild: latestRaid.guild?.name ?? null, at: latestRaid.at } : null,
    topGeared: records.rows.slice(0, 5).map(row => ({ name: row.name, slug: row.slug, className: row.className, avatarUrl: row.avatarUrl,
      spec: row.spec, guild: row.guild, itemLevel: row.values.itemLevel! })),
    // Current raids with their leading guild, for the raid race on the hub.
    raids: raids.raids.filter(raid => !raid.legacy).map(raid => ({ key: raid.key, instance: raid.instance, icon: raid.icon,
      size: raid.size, opensAt: raid.opensAt, bossCount: raid.bossCount,
      leader: raid.guilds[0] ? { guild: raid.guilds[0].guild, killed: raid.guilds[0].killed, clearedAt: raid.guilds[0].clearedAt } : null })),
  };
}

const normalize = (value: string) => value.trim().normalize("NFC").toLocaleLowerCase("fi");

function nameMatches<T extends { name?: string | null; slug: string }>(rows: T[], term: string) {
  return rows.flatMap(row => {
    const name = normalize(row.name || row.slug);
    const position = name.indexOf(term);
    if (position < 0) return [];
    return [{ row, name, priority: name === term ? 0 : position === 0 ? 1 : 2 }];
  }).sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name, "fi") || a.row.slug.localeCompare(b.row.slug))
    .slice(0, 5).map(match => match.row);
}

export async function searchForeverHub(query: unknown) {
  if (typeof query !== "string" || query.length > 100) throw new ForeverError("invalid_input");
  const term = normalize(query);
  if (!term) return { characters: [], guilds: [] };
  const [characters, { guilds }] = await Promise.all([publicLeaderboardCharacters(), publicGuilds()]);
  return {
    characters: nameMatches(characters, term).map(({ slug, name, level }) => ({ slug, name: name || slug, level })),
    guilds: nameMatches(guilds, term).map(({ _id, name, region, slug, crest }) => ({ _id, name, region, slug, crest })),
  };
}
