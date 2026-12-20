import { Types } from "mongoose";
import { ForeverCharacter, ForeverGuild } from "./forever.models";
import { foreverVisibility } from "./forever-visibility";
import { armoryUrl, normalizeSlug } from "./forever-armory";
import { ForeverError } from "./forever-errors";
import { missingGuilds } from "./forever-policy";
import { ForeverSnapshotCache } from "./forever-snapshot";
import { foreverGuildRecords, foreverRecordsCache } from "./forever-records";
import { foreverGuildRaids, foreverRaids } from "./forever-raids";
import type { ForeverGuildCrest } from "./forever-armory";

export const publicGuildFilter = { status: "approved", hidden: { $ne: true } } as const;
const guildFields = "name region slug lastFetchedAt roster crest foundedAt faction ruleset";
type Guild = {
  _id: Types.ObjectId; name: string; region: "eu" | "us"; slug: string; lastFetchedAt?: Date | null;
  crest?: ForeverGuildCrest | null; foundedAt?: Date | null; faction?: string | null; ruleset?: string | null;
  roster: { region: "eu" | "us"; slug: string; name?: string | null; level?: number | null;
    className?: string | null; race?: string | null; faction?: string | null; rank?: number | null }[];
};
type Activity = { region: string; slug: string; sourceUpdatedAt?: Date | null; level?: number | null;
  estimatedLevel60At?: Date | null; lastLevelAt?: Date | null };
const activityFields = "region slug sourceUpdatedAt level estimatedLevel60At lastLevelAt";
const WEEK = 7 * 24 * 3600_000;

/** Members seen online in the last week (Blizzard saves a character only while it is online) and members who reached 60 in it. */
function weeklyActivity(guild: Guild, characters: ReadonlyMap<string, Activity>, now = Date.now()) {
  let active7d = 0, new60 = 0;
  for (const member of guild.roster) {
    const character = characters.get(`${member.region}:${member.slug}`);
    if (!character) continue;
    if (character.sourceUpdatedAt && now - character.sourceUpdatedAt.getTime() <= WEEK) active7d++;
    const reached = character.level === 60 ? character.estimatedLevel60At ?? character.lastLevelAt : null;
    if (reached && now - reached.getTime() <= WEEK) new60++;
  }
  return { active7d, new60 };
}

/** How many level 60 members play each class, most first. */
function classes60(guild: Guild) {
  const counts = new Map<string, number>();
  for (const member of guild.roster) if (member.level === 60 && member.className) counts.set(member.className, (counts.get(member.className) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Faction and ruleset come from Blizzard's guild API. */
function summary(guild: Guild, characters: ReadonlyMap<string, Activity>) {
  return {
    _id: String(guild._id), name: guild.name, region: guild.region, slug: guild.slug,
    rosterCount: guild.roster.length, lastFetchedAt: guild.lastFetchedAt ?? null,
    faction: guild.faction ?? null, ruleset: guild.ruleset ?? null, foundedAt: guild.foundedAt ?? null,
    level60: guild.roster.filter(member => member.level === 60).length, crest: guild.crest ?? null,
    ...weeklyActivity(guild, characters),
  };
}

export const foreverGuildsCache = new ForeverSnapshotCache("forever:guilds:v3", async () => {
  // A missing guild keeps its page: its raid kills and old links lead there.
  const guilds = await ForeverGuild.find({ ...publicGuildFilter, $nor: [missingGuilds(new Date())] }).select(guildFields).lean<Guild[]>();
  if (!guilds.length) return { guilds: [] };
  const since = new Date(Date.now() - WEEK);
  const [visibility, recent] = await Promise.all([
    foreverVisibility(),
    // Only characters active in the last week can count toward either figure.
    ForeverCharacter.find({ status: "tracked", $or: [{ sourceUpdatedAt: { $gte: since } },
      { level: 60, estimatedLevel60At: { $gte: since } }, { level: 60, lastLevelAt: { $gte: since } }] })
      .select(`${activityFields} guild source independentlyTracked`).lean(),
  ]);
  const characters = new Map(recent.filter(visibility.includes).map(character => [`${character.region}:${character.slug}`, character as Activity]));
  return { guilds: guilds.map(guild => {
    const master = guild.roster.find(member => member.rank === 0);
    return { ...summary(guild, characters), classes60: classes60(guild),
      guildMaster: master ? { name: master.name || master.slug, className: master.className ?? null } : null };
  }) };
});

export function publicGuilds() {
  return foreverGuildsCache.get();
}

/** The directory with gear and current-raid progress from the shared record and raid snapshots. */
export async function foreverGuildDirectory() {
  const [{ guilds }, { rows }, { raids }] = await Promise.all([publicGuilds(), foreverRecordsCache.get(), foreverRaids()]);
  const gear = new Map<string, number[]>();
  for (const row of rows) if (row.guild && row.values.itemLevel !== undefined) gear.set(row.guild.slug, [...gear.get(row.guild.slug) ?? [], row.values.itemLevel]);
  const current = raids.filter(raid => !raid.legacy);
  return { raids: current.map(raid => ({ key: raid.key, instance: raid.instance, icon: raid.icon, bossCount: raid.bossCount })),
    guilds: guilds.map(guild => {
      // Records and raids cover EU characters only.
      const levels = guild.region === "eu" ? gear.get(guild.slug) ?? [] : [];
      return { ...guild,
        averageItemLevel: levels.length ? Math.round(levels.reduce((sum, value) => sum + value, 0) / levels.length * 10) / 10 : null,
        progress: current.map(raid => guild.region === "eu" ? raid.guilds.find(row => row.guild.slug === guild.slug)?.killed ?? 0 : 0),
        // Raid guilds are listed best first, so a guild's place is its position among those with a kill.
        placings: current.map(raid => {
          const index = guild.region === "eu" ? raid.guilds.findIndex(row => row.guild.slug === guild.slug && row.killed > 0) : -1;
          return index < 0 ? null : index + 1;
        }) };
    }) };
}

/** Accepts a guild ID, or an EU guild slug for links from character profiles. */
export async function publicGuildDetail(id: Types.ObjectId | string) {
  let identity: Record<string, unknown> = { _id: id };
  if (typeof id === "string") {
    try { identity = { region: "eu", slug: normalizeSlug(id) }; } catch { throw new ForeverError("not_found", 404); }
  }
  const guild = await ForeverGuild.findOne({ ...publicGuildFilter, ...identity }).select(guildFields).lean<Guild | null>();
  if (!guild) {
    // Profiles link to every character's guild, so say why there is no page: guilds are rejected for not being
    // Finnish; any other guild (unknown, suggested, awaiting review, paused or hidden) is simply not tracked.
    const known = await ForeverGuild.findOne(identity).select("status").lean();
    throw new ForeverError(known?.status === "rejected" ? "guild_not_finnish" : "guild_not_tracked", 404);
  }
  const members = await ForeverCharacter.find({
    status: "tracked", region: guild.region, slug: { $in: guild.roster.map(member => member.slug) },
  }).select(`${activityFields} guild avatarUrl source independentlyTracked`).lean();
  const visibility = await foreverVisibility(members);
  const characters = members.filter(visibility.includes).map(({ source: _source, independentlyTracked: _independent, ...member }) => member);
  const tracked = new Map(characters.map(character => [character.slug, character]));
  const [records, progress, { rows }] = await Promise.all([foreverGuildRecords(guild.slug), foreverGuildRaids(guild.slug), foreverRecordsCache.get()]);
  const recordBySlug: Map<string, (typeof rows)[number]> = guild.region === "eu" ? new Map(rows.filter(row => row.guild?.slug === guild.slug).map(row => [row.slug, row])) : new Map();
  return {
    ...summary(guild, new Map(characters.map(character => [`${character.region}:${character.slug}`, character]))), armoryUrl: armoryUrl(guild, "guild"),
    overview: {
      level60: guild.roster.filter(member => member.level === 60).length,
      classes60: classes60(guild),
      ...records, ...progress,
    },
    roster: guild.roster.map(member => {
      const character = tracked.get(member.slug), record = recordBySlug.get(member.slug);
      return {
        region: member.region, slug: member.slug, name: member.name || member.slug,
        level: member.level ?? null, className: member.className ?? null, race: member.race ?? null,
        faction: member.faction ?? null, rank: member.rank ?? null,
        lastSeenAt: character?.sourceUpdatedAt ?? null,
        characterId: character ? String(character._id) : null,
        avatarUrl: character?.avatarUrl ?? null,
        level60At: character?.level === 60 ? character.estimatedLevel60At ?? character.lastLevelAt ?? null : null,
        // Records cover level 40 and up.
        spec: record?.spec ?? null, talents: record?.talents ?? null, professions: record?.professions ?? [],
        itemLevel: record?.values.itemLevel ?? null, achievements: record?.values.achievements ?? null,
        honorableKills: record?.values.honorableKills ?? null, epicsEquipped: record?.values.epicsEquipped ?? null,
      };
    }),
  };
}
