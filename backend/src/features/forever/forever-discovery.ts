import { ForeverCharacter, ForeverGuild } from "./forever.models";
import { publicGuildFilter } from "./forever-guilds";
import { ForeverSnapshotCache } from "./forever-snapshot";
import { foreverVisibility } from "./forever-visibility";

// A guild stores the character that led to it (`foundBy`), but older guilds lack it and characters do not store the guild
// that added them. Those links are rebuilt from what each step leaves behind:
// - A profile read that reveals an unknown guild stores the guild right after the level it saw, and reads run one at a time.
// - One roster read stamps every level it sees with the same time, including the first level of the characters it adds.
/** How long before a guild was stored its member's profile read can have been. */
const SAME_READ_MS = 1000;
/** The same for a character that has since left the guild: shorter than the time between two reads, as only the time ties them. */
const FORMER_MEMBER_MS = 150;

type Guild = { slug: string; name: string; faction?: string | null; proposedBy?: string | null; foundBy?: unknown; createdAt: Date };
type Character = {
  _id?: unknown; slug: string; name?: string | null; className?: string | null; source: string; createdAt: Date;
  guild?: { slug: string } | null; rosterGuildSlug?: string | null;
  history?: { level: number; observedAt: Date; source?: string | null }[];
};
/** Name, index into `classes` (-1 when unknown) and minutes since `startedAt`. */
export type ForeverDiscoveryMember = [name: string, classIndex: number, minute: number];
export type ForeverDiscoveryGuild = {
  name: string; slug: string; faction: string | null; minute: number;
  /** Added by hand; the rest were found through a character. */
  manual: boolean;
  /** Index of the guild whose character led here, -1 for the starting characters (and guilds added by hand), null when unknown. */
  from: number | null;
  /** That character's index among the members there; null when unknown or not public. */
  by: number | null;
  /** The character is a member known before the guild, but the read that found the guild is not on record. */
  likely: boolean;
  /** Characters first found through this guild, oldest first. */
  members: ForeverDiscoveryMember[];
};
export type ForeverDiscovery = {
  startedAt: string; classes: string[];
  /** Characters added by hand: the seed list, admins and suggestions. */
  start: ForeverDiscoveryMember[];
  /** Oldest first, so a guild always comes after the one that led to it. */
  guilds: ForeverDiscoveryGuild[];
  /** Public characters whose first guild is no longer known. */
  unplaced: number;
};

const byAge = (a: { createdAt: Date; slug: string }, b: { createdAt: Date; slug: string }) =>
  a.createdAt.getTime() - b.createdAt.getTime() || a.slug.localeCompare(b.slug);

/** The guild whose roster added each imported character: the one that most characters with a level from that same read are in. */
function importGuilds(characters: Character[], foundAt: ReadonlyMap<string, number>) {
  // The first days' levels do not say what they were read from; those characters share the time they were stored instead.
  const readOf = (character: Character) => {
    const first = character.history?.[0];
    return first?.source === "roster" ? `level:${first.observedAt.getTime()}` : `stored:${character.createdAt.getTime()}`;
  };
  const imported = characters.filter(character => character.source === "guild");
  const votes = new Map(imported.map(character => [readOf(character), new Map<string, number>()]));
  const vote = (read: string, at: Date, character: Character) => {
    const counts = votes.get(read);
    if (counts) for (const slug of new Set([character.guild?.slug, character.rosterGuildSlug])) {
      if (slug && (foundAt.get(slug) ?? Infinity) < at.getTime()) counts.set(slug, (counts.get(slug) ?? 0) + 1);
    }
  };
  for (const character of imported) vote(`stored:${character.createdAt.getTime()}`, character.createdAt, character);
  for (const character of characters) for (const point of character.history ?? []) {
    if (point.source === "roster") vote(`level:${point.observedAt.getTime()}`, point.observedAt, character);
  }
  const winners = new Map([...votes].map(([read, counts]) => [read, [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0]]));
  return new Map(imported.flatMap(character => {
    const guild = winners.get(readOf(character));
    return guild ? [[character.slug, guild] as const] : [];
  }));
}

/** The character whose profile read found each guild. */
function discoverers(guilds: Guild[], characters: Character[]) {
  const bySecond = new Map<number, Guild[]>();
  for (const guild of guilds) {
    const second = Math.floor(guild.createdAt.getTime() / 1000);
    bySecond.set(second, [...bySecond.get(second) ?? [], guild]);
  }
  const reads = new Map<string, { character: Character; member: boolean; lag: number }>();
  const known = new Map<string, Character[]>(), byId = new Map(characters.map(character => [String(character._id), character]));
  for (const character of characters) {
    if (character.guild) known.set(character.guild.slug, [...known.get(character.guild.slug) ?? [], character]);
    for (const point of character.history ?? []) {
      if (point.source === "roster") continue;
      const at = point.observedAt.getTime(), second = Math.floor(at / 1000);
      for (const guild of [...bySecond.get(second) ?? [], ...bySecond.get(second + 1) ?? []]) {
        const lag = guild.createdAt.getTime() - at, member = character.guild?.slug === guild.slug;
        if (lag < 0 || lag > (member ? SAME_READ_MS : FORMER_MEMBER_MS) || character.createdAt > guild.createdAt) continue;
        const best = reads.get(guild.slug);
        if (!best || (member !== best.member ? member : lag < best.lag)) reads.set(guild.slug, { character, member, lag });
      }
    }
  }
  const result = new Map<string, { character: Character; likely: boolean }>();
  for (const guild of guilds) {
    if (guild.proposedBy) continue;
    const recorded = guild.foundBy ? byId.get(String(guild.foundBy)) : undefined;
    if (recorded) { result.set(guild.slug, { character: recorded, likely: false }); continue; }
    // A read that brought no new level left no time. The character was then known before the guild, and may still be in it.
    const read = reads.get(guild.slug)?.character;
    const character = read ?? (known.get(guild.slug) ?? []).filter(member => member.createdAt < guild.createdAt).sort(byAge)[0];
    if (character) result.set(guild.slug, { character, likely: !read });
  }
  return result;
}

/**
 * How the tracked population grew from the characters and guilds added by hand. `isPublic` decides which characters are
 * named: the rest only serve as evidence. `guilds` and `characters` are of one region.
 */
export function buildForeverDiscovery(guilds: Guild[], characters: Character[], isPublic: (character: Character) => boolean): ForeverDiscovery {
  const ordered = [...guilds].sort(byAge);
  const index = new Map(ordered.map((guild, position) => [guild.slug, position]));
  const imports = importGuilds(characters, new Map(ordered.map(guild => [guild.slug, guild.createdAt.getTime()])));
  const found = discoverers(ordered, characters);
  const shown = characters.filter(isPublic).sort(byAge);
  const startedAt = Math.min(...[...shown.slice(0, 1), ...ordered.slice(0, 1)].map(row => row.createdAt.getTime()));
  const minute = (date: Date) => Math.max(0, Math.round((date.getTime() - startedAt) / 60_000));
  const classes = [...new Set(shown.flatMap(character => character.className ? [character.className] : []))].sort();

  /** -1 for a character added by hand, otherwise the guild it came from, when that is known. */
  const origin = (character: Character) => character.source !== "guild" ? -1 : index.get(imports.get(character.slug) ?? "") ?? null;
  const start: ForeverDiscoveryMember[] = [], members: ForeverDiscoveryMember[][] = ordered.map(() => []);
  const place = new Map<string, number>();
  let unplaced = 0;
  for (const character of shown) {
    const from = origin(character);
    if (from === null) { unplaced++; continue; }
    const group = from < 0 ? start : members[from];
    place.set(character.slug, group.length);
    group.push([character.name || character.slug, character.className ? classes.indexOf(character.className) : -1, minute(character.createdAt)]);
  }
  return { startedAt: new Date(Number.isFinite(startedAt) ? startedAt : 0).toISOString(), classes, start, unplaced,
    guilds: ordered.map((guild, position) => {
      const finder = found.get(guild.slug), manual = !!guild.proposedBy;
      const source = finder ? origin(finder.character) : null;
      // A guild cannot come from one found after it; merged records of a renamed character could say so.
      const from = manual ? -1 : source !== null && source < position ? source : null;
      return { name: guild.name, slug: guild.slug, faction: guild.faction ?? null, minute: minute(guild.createdAt), manual, from,
        by: finder && from !== null ? place.get(finder.character.slug) ?? null : null,
        likely: from !== null && !!finder?.likely, members: members[position] };
    }) };
}

// A guild a day is found at most, so this is rebuilt far less often than the other pages.
export const foreverDiscoveryCache = new ForeverSnapshotCache("forever:discovery:v1", async () => {
  const [guilds, characters, visibility] = await Promise.all([
    ForeverGuild.find({ ...publicGuildFilter, region: "eu" }).select("-_id slug name faction proposedBy foundBy createdAt").lean<Guild[]>(),
    ForeverCharacter.find({ region: "eu" })
      .select("region slug name className status source independentlyTracked createdAt guild.slug rosterGuildSlug history.level history.observedAt history.source").lean(),
    foreverVisibility(),
  ]);
  const visible = new Set(characters.filter(character => character.status === "tracked" && visibility.includes(character)).map(character => character.slug));
  return buildForeverDiscovery(guilds, characters as unknown as Character[], character => visible.has(character.slug));
}, undefined, 15 * 60_000);
