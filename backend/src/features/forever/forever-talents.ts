import { ArmoryError } from "./forever-armory";
import { gameTable, tableColumns, textColumns } from "./forever-game-tables";
import { ForeverTalentTree, ForeverWowheadTalentTree } from "./forever-details.models";
import type { WowheadTalentTree } from "./forever-wowhead";

// Forever's talents are one trait tree per class, drawn like the classic three-tree calculator: each tree is a group
// of columns, talents sit 600 game units apart, and a few stray nodes far off the grid are not part of it. Blizzard's
// API names a character's learned talents by trait definition ID; Forever's game tables (read with the item displays,
// see forever-appearance.ts) give every talent's place, ranks, spell and the arrows between them.
const STEP = 600;
// Columns further apart than this belong to different trees.
const TAB_GAP = 2 * STEP;
const MAX_ROWS = 12;
const TABS = 3;
// Forever has nine classes; fewer trees means a broken download, which must not replace the stored ones.
const MIN_TREES = 9;

export interface TalentEntry { definition: number; spell: number; name: string; icon: number; maxRanks: number }
export interface TalentNode { col: number; row: number; entries: TalentEntry[] }
export interface TalentTab { columns: number; rows: number; nodes: TalentNode[]; edges: [number, number][] }
export interface TalentLayout { _id: number; definitions: number[]; tabs: TalentTab[] }
type Tables = Record<"nodes" | "nodeEntries" | "entries" | "definitions" | "edges" | "spellNames" | "spellMisc", string>;
type Placed = { id: number; x: number; row: number; entries: TalentEntry[] };

const modulo = (value: number) => ((value % STEP) + STEP) % STEP;

/** One class tree's three talent trees, or null when the nodes do not form three. */
function layoutTree(nodes: { id: number; x: number; y: number; entries: TalentEntry[] }[], arrows: number[][]): TalentTab[] | null {
  // Rows count from the first row of the grid most talents share.
  const offsets = new Map<number, number>();
  for (const node of nodes) offsets.set(modulo(node.y), (offsets.get(modulo(node.y)) ?? 0) + 1);
  const offset = [...offsets].sort((a, b) => b[1] - a[1])[0][0];
  const top = Math.min(...nodes.filter(node => modulo(node.y) === offset).map(node => node.y));
  const placed: Placed[] = nodes.map(node => ({ id: node.id, x: node.x, row: Math.round((node.y - top) / STEP), entries: node.entries }))
    .filter(node => node.row >= 0 && node.row < MAX_ROWS);
  const groups: Placed[][] = [];
  for (const node of [...placed].sort((a, b) => a.x - b.x)) {
    const group = groups[groups.length - 1];
    if (group && node.x - group[group.length - 1].x <= TAB_GAP) group.push(node); else groups.push([node]);
  }
  const tabs = groups.filter(group => group.length >= 3);
  if (tabs.length !== TABS) return null;
  const rows = Math.max(...tabs.flat().map(node => node.row)) + 1;
  const where = new Map<number, { tab: number; index: number; row: number; col: number }>();
  const laidOut = tabs.map((group, tab) => {
    const left = group[0].x;
    const nodes = group.map(node => ({ id: node.id, col: Math.round((node.x - left) / STEP), row: node.row, entries: node.entries }))
      .sort((a, b) => a.row - b.row || a.col - b.col);
    nodes.forEach((node, index) => where.set(node.id, { tab, index, row: node.row, col: node.col }));
    return { columns: Math.max(4, ...nodes.map(node => node.col + 1)), rows, nodes: nodes.map(({ col, row, entries }) => ({ col, row, entries })), edges: [] as [number, number][] };
  });
  const seen = new Set<string>();
  for (const [left, right] of arrows) {
    const a = where.get(left), b = where.get(right);
    if (!a || !b || a.tab !== b.tab) continue;
    // Arrows point down the tree; the game lists some both ways.
    const [from, to] = a.row < b.row || (a.row === b.row && a.col < b.col) ? [a, b] : [b, a];
    const key = `${from.tab}:${from.index}:${to.index}`;
    if (seen.has(key)) continue;
    seen.add(key);
    laidOut[from.tab].edges.push([from.index, to.index]);
  }
  return laidOut;
}

/** Every class's talent trees from the trait and spell tables. */
export function talentLayouts(tables: Tables): TalentLayout[] {
  const names = new Map(textColumns(tables.spellNames, ["ID", "Name_lang"]).map(([id, name]) => [Number(id), name]));
  const icons = new Map<number, number>();
  for (const [spell, icon] of tableColumns(tables.spellMisc, ["SpellID", "SpellIconFileDataID"])) if (icon > 0 && !icons.has(spell)) icons.set(spell, icon);
  const definitions = new Map(textColumns(tables.definitions, ["ID", "SpellID", "OverrideName_lang", "OverrideIcon"])
    .map(([id, spell, name, icon]) => [Number(id), { spell: Number(spell), name, icon: Number(icon) || 0 }]));
  const entries = new Map(tableColumns(tables.entries, ["ID", "TraitDefinitionID", "MaxRanks"]).map(([id, definition, maxRanks]) => [id, { definition, maxRanks }]));
  const nodeEntries = new Map<number, { index: number; entry: number }[]>();
  for (const [node, entry, index] of tableColumns(tables.nodeEntries, ["TraitNodeID", "TraitNodeEntryID", "_Index"])) {
    nodeEntries.set(node, [...nodeEntries.get(node) ?? [], { index, entry }]);
  }
  const entry = (id: number): TalentEntry | null => {
    const nodeEntry = entries.get(id), definition = nodeEntry && definitions.get(nodeEntry.definition);
    if (!nodeEntry || !definition) return null;
    const name = definition.name || names.get(definition.spell);
    return name && nodeEntry.maxRanks > 0
      ? { definition: nodeEntry.definition, spell: definition.spell, name, icon: definition.icon || icons.get(definition.spell) || 0, maxRanks: nodeEntry.maxRanks } : null;
  };
  const trees = new Map<number, { id: number; x: number; y: number; entries: TalentEntry[] }[]>();
  for (const [id, tree, x, y] of tableColumns(tables.nodes, ["ID", "TraitTreeID", "PosX", "PosY"])) {
    const resolved = [...nodeEntries.get(id) ?? []].sort((a, b) => a.index - b.index).flatMap(item => entry(item.entry) ?? []);
    if (resolved.length) trees.set(tree, [...trees.get(tree) ?? [], { id, x, y, entries: resolved }]);
  }
  const arrows = tableColumns(tables.edges, ["LeftTraitNodeID", "RightTraitNodeID"]);
  return [...trees].flatMap(([id, nodes]) => {
    const tabs = layoutTree(nodes, arrows);
    return tabs ? [{ _id: id, definitions: [...new Set(tabs.flatMap(tab => tab.nodes.flatMap(node => node.entries.map(item => item.definition))))], tabs }] : [];
  });
}

export async function fetchTalentLayouts(): Promise<TalentLayout[]> {
  const [nodes, nodeEntries, entries, definitions, edges, spellNames, spellMisc] = await Promise.all(
    ["TraitNode", "TraitNodeXTraitNodeEntry", "TraitNodeEntry", "TraitDefinition", "TraitEdge", "SpellName", "SpellMisc"].map(gameTable));
  const layouts = talentLayouts({ nodes, nodeEntries, entries, definitions, edges, spellNames, spellMisc });
  if (layouts.length < MIN_TREES) throw new ArmoryError("invalid_data");
  return layouts;
}

/** Replaces the stored trees with the given ones. */
export async function storeTalentLayouts(layouts: readonly TalentLayout[]) {
  await Promise.all(layouts.map(layout => ForeverTalentTree.replaceOne({ _id: layout._id }, layout, { upsert: true })));
  await ForeverTalentTree.deleteMany({ _id: { $nin: layouts.map(layout => layout._id) } });
}

type LearnedSpec = { name: string; talents: { id?: number; rank: number }[] };
type Ranks = ReadonlyMap<number, number>;
const learnedRanks = (specs: readonly Pick<LearnedSpec, "talents">[]): Ranks =>
  new Map(specs.flatMap(spec => spec.talents.flatMap(talent => talent.id ? [[talent.id, talent.rank] as const] : [])));
/** The entry a node shows (the learned choice, else its first) and its rank, never past the maximum. */
function learnedEntry<T extends Pick<TalentEntry, "definition" | "maxRanks">>(entries: readonly T[], ranks: Ranks) {
  const shown = entries.find(item => ranks.has(item.definition)) ?? entries[0];
  return { shown, rank: Math.min(shown.maxRanks, ranks.get(shown.definition) ?? 0) };
}

type WowheadTrees = readonly Pick<WowheadTalentTree, "version" | "talents">[];
/** The character's build as Wowhead's talent calculator links it, such as "vgakgd21-01-1": the version, then each tree's
 * ranks in Wowhead's order without trailing zeros, trees in tree order. Null until Wowhead's data holds every tree. */
function wowheadBuild(layout: Pick<TalentLayout, "tabs">, ranks: Ranks, wowhead: WowheadTrees): string | null {
  const trees = layout.tabs.map(tab => {
    const definitions = new Set(tab.nodes.flatMap(node => node.entries.map(item => item.definition)));
    return wowhead.find(tree => tree.talents.some(talent => definitions.has(talent.definition)));
  });
  if (!trees.length || trees.some(tree => !tree)) return null;
  const points = trees.map(tree => tree!.talents.map(talent => Math.min(ranks.get(talent.definition) ?? 0, talent.descriptions.length))
    .join("").replace(/0+$/, "")).join("-").replace(/-+$/, "");
  return points ? trees[0]!.version + points : null;
}

/** A character's talent trees with its learned ranks. A tree takes the name of the Blizzard spec whose talents it holds;
 * a tree without learned talents is named only when Blizzard lists one spec per tree, in tree order. Wowhead's data adds
 * each talent's description at its rank (the first rank before it is learned) and the build's Wowhead link. */
export function publicTalentTree(layout: Pick<TalentLayout, "tabs">, specs: readonly LearnedSpec[], region = "eu", wowhead: WowheadTrees = []) {
  const ranks = learnedRanks(specs);
  const descriptions = new Map(wowhead.flatMap(tree => tree.talents.map(talent => [talent.definition, talent.descriptions] as const)));
  const specName = (tab: TalentTab, index: number) => {
    const definitions = new Set(tab.nodes.flatMap(node => node.entries.map(item => item.definition)));
    const owner = specs.find(spec => spec.talents.some(talent => talent.id && definitions.has(talent.id)));
    return owner?.name ?? (specs.length === layout.tabs.length ? specs[index].name : null);
  };
  return { tabs: layout.tabs.map((tab, index) => {
    const nodes = tab.nodes.map(node => {
      const { shown, rank } = learnedEntry(node.entries, ranks);
      return { col: node.col, row: node.row, name: shown.name, maxRanks: shown.maxRanks, rank,
        icon: shown.icon ? `https://render.worldofwarcraft.com/forever-${region}/icons/56/${shown.icon}.jpg` : null,
        // Trees stored before spells were kept have none until the next daily read.
        definition: shown.definition, spell: shown.spell || null,
        description: descriptions.get(shown.definition)?.[Math.max(rank, 1) - 1] || null };
    });
    return { name: specName(tab, index), points: nodes.reduce((sum, node) => sum + node.rank, 0),
      columns: tab.columns, rows: tab.rows, nodes, edges: tab.edges };
  }), wowheadBuild: wowheadBuild(layout, ranks, wowhead) };
}
export type PublicTalentTree = ReturnType<typeof publicTalentTree>;

/** The talent trees a character's learned talents belong to, or null before it has any or before the trees are read. */
export async function characterTalentTree(specs: readonly LearnedSpec[], region: string): Promise<PublicTalentTree | null> {
  const first = specs.flatMap(spec => spec.talents).find(talent => talent.id);
  if (!first) return null;
  const layout = await ForeverTalentTree.findOne({ definitions: first.id }).select("tabs definitions").lean<Pick<TalentLayout, "tabs" | "definitions"> | null>();
  if (!layout) return null;
  const wowhead = await ForeverWowheadTalentTree.find({ "talents.definition": { $in: layout.definitions } }).select("version talents").lean<WowheadTalentTree[]>();
  return publicTalentTree(layout, specs, region, wowhead);
}

type SplitLayout = { definitions: number[]; tabs: { nodes: { entries: Pick<TalentEntry, "definition" | "maxRanks">[] }[] }[] };
/** Every stored class tree by each talent it holds, to work out many characters' splits with one read. */
export async function talentLayoutsByDefinition(): Promise<Map<number, SplitLayout>> {
  const layouts = await ForeverTalentTree.find().select("definitions tabs.nodes.entries.definition tabs.nodes.entries.maxRanks").lean<SplitLayout[]>();
  return new Map(layouts.flatMap(layout => layout.definitions.map(definition => [definition, layout] as const)));
}

/** Points spent in each of the class's trees, in tree order, as the game's "31/20/0"; null before any talent is learned
 * or before the class's trees are read. Blizzard lists only the specs with points, so their order cannot stand in. */
export function talentSplit(specs: readonly Pick<LearnedSpec, "talents">[], layouts: ReadonlyMap<number, SplitLayout>): number[] | null {
  const first = specs.flatMap(spec => spec.talents).find(talent => talent.id);
  const layout = first?.id ? layouts.get(first.id) : undefined;
  if (!layout) return null;
  const ranks = learnedRanks(specs);
  return layout.tabs.map(tab => tab.nodes.reduce((sum, node) => sum + learnedEntry(node.entries, ranks).rank, 0));
}
