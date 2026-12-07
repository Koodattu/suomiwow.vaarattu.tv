import { ForeverCharacter, ForeverWorker } from "./forever.models";
import { foreverVisibility } from "./forever-visibility";
import { ForeverError } from "./forever-errors";
import { compareForeverLevels } from "./forever-level60";
import { foreverRecordIndex } from "./forever-records";
import { ForeverSnapshotCache } from "./forever-snapshot";

export const FOREVER_PUBLIC_FIELDS = "region slug name level className race faction ruleset avatarUrl guild lastFetchedAt lastAttemptAt nextFetchAt sourceUpdatedAt lastLevelAt estimatedLevel60At errorCode twitchChannel twitchIsLive twitchCheckedAt";
const fields = ["race", "className", "faction", "ruleset", "guild"] as const;
const skyborneRaces = ["Skyborne", "Windshaper Skyborne", "High Order Skyborne"];
const displayRace = (race: string) => skyborneRaces.includes(race) ? "Skyborne" : race;
async function buildSnapshot() {
  const visible = await foreverVisibility();
  const [characters, pending] = await Promise.all([
    ForeverCharacter.find({ region: "eu", status: "tracked", level: { $gte: 1 } })
      .select(FOREVER_PUBLIC_FIELDS + " source independentlyTracked").sort({ level: -1, lastLevelAt: 1, _id: 1 }).readConcern("snapshot").lean().maxTimeMS(10_000),
    ForeverCharacter.countDocuments({ ...visible.filter, region: "eu", status: "tracked", level: { $exists: false } }).maxTimeMS(10_000),
  ]);
  // Rank once, before any filtering or pagination. Histories never enter the snapshot.
  const ranked = characters.filter(visible.includes).sort(compareForeverLevels)
    .map(({ source, independentlyTracked, ...character }, index) => ({ ...character, rank: index + 1 }));
  const filterOptions = Object.fromEntries(fields.map(field => [field, [...new Set(ranked.map(character => {
    const value = field === "guild" ? character.guild?.name : character[field];
    return field === "race" && value ? displayRace(value) : value;
  }).filter((value): value is string => !!value))].sort((a, b) => a.localeCompare(b, "en"))]));
  return { generatedAt: new Date().toISOString(), characters: ranked, pending, filterOptions };
}

type Query = { page?: unknown; race?: unknown; className?: unknown; faction?: unknown; ruleset?: unknown; guild?: unknown; twitch?: unknown; search?: unknown };
// Level changes show on the board within half a minute; moderation bumps the revision in the key.
export const foreverLeaderboardCache = new ForeverSnapshotCache("forever:leaderboard:v3", buildSnapshot, undefined, 30_000);

export async function invalidateForeverLeaderboard() {
  // Versioned keys prevent a pre-moderation build from publishing into the new view.
  await ForeverWorker.updateOne({ _id: "armory" }, { $inc: { leaderboardRevision: 1 } }, { upsert: true });
}

export async function publicLeaderboardCharacters() {
  return (await foreverLeaderboardCache.get()).characters;
}

type Level60Row = { _id: unknown; rank: number; level?: number | null; estimatedLevel60At?: Date | string | null; lastLevelAt?: Date | string | null };
/** Where a level-60 character placed among everyone who reached 60, in leaderboard order; null below 60. */
export function level60Placing(characters: Level60Row[], id: string) {
  const character = characters.find(row => String(row._id) === id);
  if (character?.level !== 60) return null;
  const at = character.estimatedLevel60At ?? character.lastLevelAt;
  // Level-60 characters lead the ranked list, so their count is the size of the race.
  return { rank: character.rank, total: characters.filter(row => row.level === 60).length, at: at ? new Date(at).toISOString() : null };
}

export async function foreverLevel60Placing(id: string) {
  return level60Placing(await publicLeaderboardCharacters(), id);
}

function parseQuery(query: Query) {
  const page = Math.min(1000, Math.max(1, Number.parseInt(String(query.page), 10) || 1));
  const filters: Partial<Record<typeof fields[number], string>> = {};
  for (const field of fields) {
    const value = query[field];
    if (value === undefined || value === "") continue;
    if (typeof value !== "string" || value.length > (field === "guild" ? 150 : 80)) throw new ForeverError("invalid_input");
    filters[field] = value;
  }
  if (query.search !== undefined && (typeof query.search !== "string" || query.search.length > 100)) throw new ForeverError("invalid_input");
  if (query.twitch !== undefined && query.twitch !== "" && query.twitch !== "only") throw new ForeverError("invalid_input");
  return { page, filters, search: ((query.search as string) || "").trim().toLowerCase(), twitchOnly: query.twitch === "only" };
}

const namedCounts = (counts: Map<string | null, number>) => [...counts].map(([name, count]) => ({ name, count }))
  .sort((a, b) => b.count - a.count || (a.name || "").localeCompare(b.name || "", "en"));

const PODIUM = 3;

export async function leaderboard(query: Query = {}) {
  const { page, filters, search, twitchOnly } = parseQuery(query);
  const [data, worker] = await Promise.all([foreverLeaderboardCache.get(),
    ForeverWorker.findById("armory").select("lastTickAt lastSuccessAt nextRequestAt errorCode").lean()]);
  const matchesFilters = (character: (typeof data.characters)[number]) => {
    if (twitchOnly && !character.twitchChannel) return false;
    return fields.every(field => {
      if (!filters[field]) return true;
      const value = field === "guild" ? character.guild?.name : character[field];
      return field === "race" && filters[field] === "Skyborne" ? !!value && skyborneRaces.includes(value) : value === filters[field];
    });
  };
  const filtered = data.characters.filter(matchesFilters);
  const characters = search ? filtered.filter(character => character.name?.toLowerCase().includes(search) || character.guild?.name?.toLowerCase().includes(search)) : filtered;
  // The podium follows the filters but not the name search, as on the records boards.
  const records = await foreverRecordIndex();
  const podium = filtered.slice(0, PODIUM).map(character => ({ ...character, renderUrl: records.get(String(character._id))?.renderUrl ?? null }));
  const factions = new Map<string | null, number>(), rulesets = new Map<string | null, number>();
  const combinations = new Map<string, { faction: string | null; ruleset: string | null; count: number }>();
  let levels = 0, atMaxLevel = 0;
  for (const character of characters) {
    const faction = character.faction || null, ruleset = character.ruleset || null;
    factions.set(faction, (factions.get(faction) || 0) + 1);
    rulesets.set(ruleset, (rulesets.get(ruleset) || 0) + 1);
    const key = JSON.stringify([faction, ruleset]);
    const combination = combinations.get(key) || { faction, ruleset, count: 0 };
    combination.count++; combinations.set(key, combination);
    levels += character.level!;
    if (character.level === 60) atMaxLevel++;
  }
  return {
    generatedAt: data.generatedAt,
    // Spec, talents, professions and item level come from the records snapshot, which covers level 40 and up.
    characters: characters.slice((page - 1) * 50, page * 50).map(character => {
      const record = records.get(String(character._id));
      return { ...character, spec: record?.spec ?? null, talents: record?.talents ?? null, professions: record?.professions ?? [],
        itemLevel: record?.values.itemLevel ?? null };
    }), total: characters.length, totalRanked: data.characters.length, podium,
    statistics: {
      factions: namedCounts(factions), rulesets: namedCounts(rulesets),
      combinations: [...combinations.values()].sort((a, b) => b.count - a.count || (a.faction || "").localeCompare(b.faction || "", "en") || (a.ruleset || "").localeCompare(b.ruleset || "", "en")),
      averageLevel: characters.length ? levels / characters.length : null, atMaxLevel,
    },
    pending: data.pending, filterOptions: data.filterOptions, page, pageSize: 50, worker, enabled: true,
  };
}
