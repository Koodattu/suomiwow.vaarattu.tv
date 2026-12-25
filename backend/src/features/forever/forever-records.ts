import { averageItemLevel, type ForeverProfession, type ForeverRecords } from "./forever-details";
import { ForeverCharacterDetail, ForeverItem, ForeverMedia } from "./forever-details.models";
import { ForeverError } from "./forever-errors";
import { ForeverCharacter } from "./forever.models";
import { DETAIL_TIERS } from "./forever-policy";
import { foreverVisibility } from "./forever-visibility";
import { talentLayoutsByDefinition, talentSplit } from "./forever-talents";
import { ForeverSnapshotCache } from "./forever-snapshot";

export const RECORD_BOARDS = ["itemLevel", "epicsEquipped", "achievements", "questsCompleted", "mounts", "exalted",
  "battlegroundsWon", "honorableKills", "duelsWon", "totalKills"] as const;
export type RecordBoard = typeof RECORD_BOARDS[number];
const PAGE_SIZE = 50;
// Newer Forever items are missing from Blizzard's item catalogs until it publishes them.
// Averages over the known slots are ranked while at most two are unknown; each row shows its count.
const MAX_UNKNOWN_SLOTS = 2;
// Boards include characters whose details are read at least twice a day: level 40 and up. Item level ranks
// level 60s only, as leveling gear is replaced too often to compare and would pull down guild averages.
const RECORDS_MIN_LEVEL = DETAIL_TIERS[0].min;

export interface ForeverRecordRow {
  id: string; region: string; slug: string; name: string; className: string | null; race: string | null;
  faction: string | null; ruleset: string | null; level: number | null; avatarUrl: string | null;
  guild: { name: string; slug: string } | null;
  /** The talent tree with the most points spent, as Forever has no active specialization. */
  spec: { name: string; icon: string | null } | null;
  /** Points in each talent tree, in tree order; null before the class's trees are known. */
  talents: number[] | null;
  /** Primary professions with their skill. */
  professions: { name: string; skill: number; max: number; icon: string | null }[];
  /** Full-body Armory render; sent only for the podium. */
  renderUrl: string | null;
  /** When Blizzard last saved the character, which it does only while the character is online. */
  lastSeenAt: string | null;
  values: Partial<Record<RecordBoard, number>>; itemLevelUnknown: number | null;
}

export async function itemLevels(ids: readonly number[]): Promise<Map<number, number>> {
  if (!ids.length) return new Map();
  // The level in Blizzard's Forever catalog first, then Wowhead's. The Classic catalog comes last: Forever changed the
  // level of some items that only Classic's catalog lists.
  const rows = await ForeverItem.find({ _id: { $in: [...new Set(ids)] }, $or: [{ level: { $ne: null } }, { wowheadLevel: { $ne: null } }] })
    .select("level namespace wowheadLevel").lean();
  return new Map(rows.map(row => [row._id as number,
    (row.namespace?.startsWith("static-classic1x") ? row.wowheadLevel ?? row.level : row.level ?? row.wowheadLevel) as number]));
}

/** Icon URLs by `forever_media` key; icons not yet resolved are absent. */
export async function mediaIcons(keys: readonly string[]): Promise<Map<string, string>> {
  if (!keys.length) return new Map();
  const rows = await ForeverMedia.find({ _id: { $in: [...new Set(keys)] }, icon: { $type: "string" } }).select("icon").lean();
  return new Map(rows.map(row => [row._id, row.icon as string]));
}

type SpecPoints = { id?: number; name?: string; points?: number; icon?: string | null; talents?: { id?: number; rank: number }[] };
export const specIconKey = (spec: SpecPoints) => spec.id ? `playable-specialization:${spec.id}` : null;
export function mainSpec(specs: SpecPoints[] | undefined): ForeverRecordRow["spec"] {
  const best = (specs ?? []).reduce<SpecPoints | null>((top, spec) => (spec.points ?? 0) > (top?.points ?? 0) ? spec : top, null);
  return best?.name ? { name: best.name, icon: best.icon ?? null } : null;
}

export async function buildForeverRecords(): Promise<{ rows: ForeverRecordRow[] }> {
  const visibility = await foreverVisibility();
  const characters = (await ForeverCharacter.find({ region: "eu", status: "tracked", level: { $gte: RECORDS_MIN_LEVEL } })
    .select("region slug name className race faction ruleset level avatarUrl guild sourceUpdatedAt source independentlyTracked").lean()).filter(visibility.includes);
  const capped = new Set(characters.flatMap(character => character.level === 60 ? [String(character._id)] : []));
  const details = await ForeverCharacterDetail.find({ _id: { $in: characters.map(character => character._id) } })
    .select("armory.gear.id armory.gear.slot armory.gear.inventoryType armory.specs.id armory.specs.name armory.specs.points armory.specs.icon "
      + "armory.specs.talents.id armory.specs.talents.rank armory.professions armory.renderUrl armory.honorableKills blizzard.records blizzard.achievementCount").lean();
  const primaries = (detail: (typeof details)[number]) => ((detail.armory?.professions ?? []) as ForeverProfession[]).filter(profession => profession.primary);
  const [levels, icons, layouts] = await Promise.all([
    itemLevels(details.flatMap(detail => capped.has(String(detail._id)) ? (detail.armory?.gear ?? []).map(item => (item as { id: number }).id) : [])),
    mediaIcons(details.flatMap(detail => [...((detail.armory?.specs ?? []) as SpecPoints[]).flatMap(spec => specIconKey(spec) ?? []),
      ...primaries(detail).flatMap(profession => profession.id ? [`profession:${profession.id}`] : [])])),
    talentLayoutsByDefinition(),
  ]);
  const byId = new Map(details.map(detail => [String(detail._id), detail]));
  const rows = characters.flatMap(character => {
    const detail = byId.get(String(character._id));
    if (!detail) return [];
    const records = (detail.blizzard?.records ?? {}) as ForeverRecords;
    const specs = (detail.armory?.specs ?? []) as SpecPoints[];
    const gear = (detail.armory?.gear ?? []) as { id: number; slot: string; inventoryType?: string | null }[];
    const itemLevel = character.level === 60 ? averageItemLevel(gear, levels) : null;
    const values: ForeverRecordRow["values"] = {};
    if (itemLevel && itemLevel.unknown <= MAX_UNKNOWN_SLOTS) values.itemLevel = itemLevel.average;
    for (const key of ["epicsEquipped", "questsCompleted", "mounts", "exalted", "battlegroundsWon", "duelsWon", "totalKills"] as const) {
      if (typeof records[key] === "number") values[key] = records[key];
    }
    // Forever achievements award no points, so completed achievements are counted instead.
    if (typeof detail.blizzard?.achievementCount === "number") values.achievements = detail.blizzard.achievementCount;
    if (typeof detail.armory?.honorableKills === "number") values.honorableKills = detail.armory.honorableKills;
    return [{
      id: String(character._id), region: character.region, slug: character.slug, name: character.name || character.slug,
      className: character.className ?? null, race: character.race ?? null, faction: character.faction ?? null,
      ruleset: character.ruleset ?? null, level: character.level ?? null, avatarUrl: character.avatarUrl ?? null,
      guild: character.guild?.name ? { name: character.guild.name, slug: character.guild.slug } : null,
      spec: mainSpec(specs.map(spec => ({ ...spec, icon: spec.icon ?? icons.get(specIconKey(spec) ?? "") ?? null }))),
      talents: talentSplit(specs.map(spec => ({ talents: spec.talents ?? [] })), layouts),
      professions: primaries(detail).map(profession => ({ name: profession.name, skill: profession.skill, max: profession.max,
        icon: profession.icon ?? (profession.id ? icons.get(`profession:${profession.id}`) : undefined) ?? null })),
      renderUrl: detail.armory?.renderUrl ?? null, lastSeenAt: character.sourceUpdatedAt?.toISOString() ?? null,
      values, itemLevelUnknown: itemLevel?.unknown ?? null,
    }];
  });
  return { rows };
}

// Gear and statistics change when a character is next read; rebuild every five minutes.
export const foreverRecordsCache = new ForeverSnapshotCache("forever:records:v5", buildForeverRecords, undefined, 5 * 60_000);

const filterValue = (value: unknown) => {
  if (value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length > 100) throw new ForeverError("invalid_input");
  return value;
};

type RankedRow = ForeverRecordRow & { rank: number; search: string };
type Board = { ranked: RankedRow[]; byId: Map<string, RankedRow> };
const searchText = (value: string) => value.normalize("NFC").toLocaleLowerCase("fi");
// Rankings depend only on the snapshot, so each board is sorted and indexed once per snapshot, not per request.
const rankings = new WeakMap<ForeverRecordRow[], Map<RecordBoard, Board>>();
function ranking(rows: ForeverRecordRow[], board: RecordBoard): Board {
  const boards = rankings.get(rows) ?? new Map<RecordBoard, Board>();
  rankings.set(rows, boards);
  let ranked = boards.get(board);
  if (!ranked) {
    const list = rows.filter(row => row.values[board] !== undefined && row.values[board]! > 0)
      .sort((a, b) => b.values[board]! - a.values[board]! || a.name.localeCompare(b.name, "fi") || a.id.localeCompare(b.id))
      // Ranks stay global so a filtered or searched view still shows each character's standing.
      .map((row, index) => ({ ...row, rank: index + 1, search: searchText(row.name) }));
    ranked = { ranked: list, byId: new Map(list.map(row => [row.id, row])) };
    boards.set(board, ranked);
  }
  return ranked;
}
const PODIUM = 3;
const publicRow = ({ search: _search, renderUrl: _render, ...row }: RankedRow) => row;

export async function foreverRecords(query: { board?: unknown; className?: unknown; guild?: unknown; ruleset?: unknown; faction?: unknown; search?: unknown; page?: unknown }) {
  const board = (query.board ?? "itemLevel") as RecordBoard;
  if (!RECORD_BOARDS.includes(board)) throw new ForeverError("invalid_input");
  const filters = { className: filterValue(query.className), guild: filterValue(query.guild), ruleset: filterValue(query.ruleset), faction: filterValue(query.faction) };
  const search = searchText(filterValue(query.search)?.trim() ?? "");
  const { rows } = await foreverRecordsCache.get();
  const { ranked } = ranking(rows, board);
  const matching = ranked.filter(row => (!filters.className || row.className === filters.className)
    && (!filters.guild || row.guild?.slug === filters.guild) && (!filters.ruleset || row.ruleset === filters.ruleset)
    && (!filters.faction || row.faction === filters.faction));
  // The podium follows the filters but not the name search, so searching never moves the top three.
  const podium = matching.slice(0, PODIUM).map(row => ({ ...publicRow(row), renderUrl: row.renderUrl }));
  const filtered = search ? matching.filter(row => row.search.includes(search)) : matching;
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(String(query.page ?? 1), 10) || 1));
  const options = (key: "className" | "ruleset" | "faction") => [...new Set(ranked.map(row => row[key]).filter((value): value is string => !!value))].sort();
  const guilds = new Map(ranked.flatMap(row => row.guild ? [[row.guild.slug, row.guild.name] as const] : []));
  return {
    board, total: filtered.length, ranked: ranked.length, page, pageSize: PAGE_SIZE,
    rows: filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(publicRow), podium,
    filterOptions: { className: options("className"), ruleset: options("ruleset"), faction: options("faction"),
      guild: [...guilds].map(([slug, name]) => ({ slug, name })).sort((a, b) => a.name.localeCompare(b.name, "fi")) },
  };
}

// Record rows by character, for renders, specs and item levels on other boards; indexed once per snapshot.
const rowIndexes = new WeakMap<ForeverRecordRow[], Map<string, ForeverRecordRow>>();
/** Level 40+ characters' record rows by character ID, from the records snapshot. */
export async function foreverRecordIndex(): Promise<Map<string, ForeverRecordRow>> {
  const { rows } = await foreverRecordsCache.get();
  let index = rowIndexes.get(rows);
  if (!index) {
    index = new Map(rows.map(row => [row.id, row]));
    rowIndexes.set(rows, index);
  }
  return index;
}

/** A character's rank on every board it appears on, from the same snapshot as the records page. */
export async function foreverCharacterRanks(id: string) {
  const { rows } = await foreverRecordsCache.get();
  return RECORD_BOARDS.flatMap(board => {
    const { ranked, byId } = ranking(rows, board), row = byId.get(id);
    return row ? [{ board, rank: row.rank, total: ranked.length, value: row.values[board]! }] : [];
  });
}

/** Gear and record highlights for one guild's tracked members. */
export async function foreverGuildRecords(slug: string) {
  const { rows } = await foreverRecordsCache.get();
  const members = rows.filter(row => row.guild?.slug === slug);
  const geared = members.filter(row => row.values.itemLevel !== undefined).sort((a, b) => b.values.itemLevel! - a.values.itemLevel!);
  const average = geared.length ? Math.round(geared.reduce((sum, row) => sum + row.values.itemLevel!, 0) / geared.length * 10) / 10 : null;
  return { averageItemLevel: average, gearedMembers: geared.length, topGeared: geared.slice(0, 5) };
}
