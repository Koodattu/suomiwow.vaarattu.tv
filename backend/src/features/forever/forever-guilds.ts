import { Types } from "mongoose";
import { ForeverCharacter, ForeverGuild } from "./forever.models";
import { confirmedGuildRuleset } from "./forever-guild-ruleset";
import { foreverVisibility } from "./forever-visibility";
import { armoryUrl, normalizeSlug } from "./forever-armory";
import { ForeverError } from "./forever-errors";
import { ForeverSnapshotCache } from "./forever-snapshot";
import { foreverGuildRecords, foreverRecordsCache } from "./forever-records";
import { foreverGuildRaids, foreverRaids } from "./forever-raids";
import type { ForeverGuildCrest } from "./forever-armory";

const publicGuildFilter = { status: "approved", hidden: { $ne: true } } as const;
const guildFields = "name region slug lastFetchedAt roster crest foundedAt";
const characterFields = "region slug guild faction ruleset rulesetInferredFromGuild sourceUpdatedAt";
type Guild = {
  _id: Types.ObjectId; name: string; region: "eu" | "us"; slug: string; lastFetchedAt?: Date | null;
  crest?: ForeverGuildCrest | null; foundedAt?: Date | null;
  roster: { region: "eu" | "us"; slug: string; name?: string | null; level?: number | null;
    className?: string | null; race?: string | null; faction?: string | null; isOutdated?: boolean | null }[];
};
type Character = Parameters<typeof confirmedGuildRuleset>[2][number] & { _id: Types.ObjectId; region: string };

function summary(guild: Guild, characters: Character[]) {
  const classification = confirmedGuildRuleset(guild, guild.roster, characters);
  const factions = new Set(guild.roster.filter(member => !member.isOutdated && member.faction).map(member => member.faction));
  const faction = factions.size === 1 && ["Horde", "Alliance"].includes([...factions][0] || "") ? [...factions][0] : null;
  return {
    _id: String(guild._id), name: guild.name, region: guild.region, slug: guild.slug,
    rosterCount: guild.roster.length, lastFetchedAt: guild.lastFetchedAt ?? null,
    faction: classification?.faction ?? faction, ruleset: classification?.ruleset ?? null,
    level60: guild.roster.filter(member => !member.isOutdated && member.level === 60).length, crest: guild.crest ?? null,
  };
}

export const foreverGuildsCache = new ForeverSnapshotCache("forever:guilds:v1", async () => {
  const guilds = await ForeverGuild.find(publicGuildFilter).select(guildFields).lean<Guild[]>();
  if (!guilds.length) return { guilds: [] };
  // Fetch profile evidence once for the directory, rather than once per guild.
  const regions = new Map<string, string[]>();
  for (const guild of guilds) {
    const slugs = regions.get(guild.region) ?? [];
    slugs.push(guild.slug);
    regions.set(guild.region, slugs);
  }
  const characters = await ForeverCharacter.find({ status: "tracked", $or: [...regions].map(([region, slugs]) => ({
    region, "guild.region": region, "guild.slug": { $in: slugs },
  })) }).select(characterFields).lean();
  const byGuild = new Map<string, Character[]>();
  for (const character of characters) {
    const key = `${character.region}/${character.guild?.slug}`;
    const members = byGuild.get(key) ?? [];
    members.push(character); byGuild.set(key, members);
  }
  return { guilds: guilds.map(guild => summary(guild, byGuild.get(`${guild.region}/${guild.slug}`) ?? [])) };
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
        progress: current.map(raid => guild.region === "eu" ? raid.guilds.find(row => row.guild.slug === guild.slug)?.killed ?? 0 : 0) };
    }) };
}

/** Accepts a guild ID, or an EU guild slug for links from character profiles. */
export async function publicGuildDetail(id: Types.ObjectId | string) {
  let identity: Record<string, unknown> = { _id: id };
  if (typeof id === "string") {
    try { identity = { region: "eu", slug: normalizeSlug(id) }; } catch { throw new ForeverError("not_found", 404); }
  }
  const guild = await ForeverGuild.findOne({ ...publicGuildFilter, ...identity }).select(guildFields).lean<Guild | null>();
  if (!guild) throw new ForeverError("not_found", 404);
  const members = await ForeverCharacter.find({
    status: "tracked", region: guild.region, slug: { $in: guild.roster.map(member => member.slug) },
  }).select(`${characterFields} avatarUrl source independentlyTracked`).lean();
  const visibility = await foreverVisibility(members);
  const characters = members.filter(visibility.includes).map(({ source: _source, independentlyTracked: _independent, ...member }) => member);
  const tracked = new Map(characters.map(character => [character.slug, character]));
  const current = guild.roster.filter(member => !member.isOutdated);
  const classes = new Map<string, number>();
  for (const member of current) if (member.level === 60 && member.className) classes.set(member.className, (classes.get(member.className) ?? 0) + 1);
  const [records, raids, { rows }] = await Promise.all([foreverGuildRecords(guild.slug), foreverGuildRaids(guild.slug), foreverRecordsCache.get()]);
  const recordBySlug: Map<string, (typeof rows)[number]> = guild.region === "eu" ? new Map(rows.filter(row => row.guild?.slug === guild.slug).map(row => [row.slug, row])) : new Map();
  return {
    ...summary(guild, characters), armoryUrl: armoryUrl(guild, "guild"), foundedAt: guild.foundedAt ?? null,
    overview: {
      level60: current.filter(member => member.level === 60).length,
      classes60: [...classes].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      ...records, raids: raids.raids, recentKills: raids.recent,
    },
    roster: guild.roster.map(member => ({
      region: member.region, slug: member.slug, name: member.name || member.slug,
      level: member.level ?? null, className: member.className ?? null, race: member.race ?? null,
      faction: member.faction ?? null, isOutdated: member.isOutdated === true,
      characterId: tracked.has(member.slug) ? String(tracked.get(member.slug)!._id) : null,
      avatarUrl: tracked.get(member.slug)?.avatarUrl ?? null,
      spec: recordBySlug.get(member.slug)?.spec ?? null, itemLevel: recordBySlug.get(member.slug)?.values.itemLevel ?? null,
    })),
  };
}
