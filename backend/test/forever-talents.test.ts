import assert from "node:assert/strict";
import test from "node:test";
import { textColumns } from "../src/features/forever/forever-game-tables";
import { publicTalentTree, talentLayouts, talentSplit } from "../src/features/forever/forever-talents";

// A trimmed class tree in the shape of Forever's trait tables (wago.tools, branch "wowf"): three column groups 4000
// units apart, talents 600 apart, one node 10 units off its row, and stray nodes far off the grid.
const positions: Record<number, [number, number, number]> = {
  1: [50, 1020, 2130], 2: [50, 1020, 2730], 3: [50, 1620, 2130], 4: [50, 2220, 2720],
  5: [50, 5020, 2130], 6: [50, 5020, 2730], 7: [50, 5620, 3330],
  8: [50, 9080, 2130], 9: [50, 9680, 2130], 10: [50, 9680, 2730],
  11: [50, 9280, 21300], 12: [50, 102800, 2130], 15: [50, 5620, 2130],
  // Another system's tree with a single column group.
  13: [60, 0, 2130], 14: [60, 600, 2130],
};
const withEntries = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const csv = (header: string, rows: (string | number)[][]) => [header, ...rows.map(row => row.join(","))].join("\r\n");
const tables = {
  nodes: csv("ID,TraitTreeID,PosX,PosY,Type,Flags,TraitSubTreeID", Object.entries(positions).map(([id, [tree, x, y]]) => [id, tree, x, y, 0, 0, 0])),
  // Node 3 is a choice; its entries are listed out of order.
  nodeEntries: csv("ID,TraitNodeID,TraitNodeEntryID,_Index", [...withEntries.map(node => [node, node, node + 100, 0]), [99, 3, 190, -1]]),
  entries: csv("ID,TraitDefinitionID,MaxRanks,NodeEntryType,TraitSubTreeID", [...withEntries.map(node => [node + 100, node + 200, node === 1 ? 5 : 1, 1, 0]), [190, 290, 2, 1, 0]]),
  definitions: csv("OverrideName_lang,OverrideSubtext_lang,OverrideDescription_lang,ID,SpellID,OverrideIcon,OverridesSpellID,VisibleSpellID",
    [...withEntries.map(node => node === 3 ? ['"Fury, ""Unbound"""', "", '"Two\nlines"', 203, 303, 555, 0, 0] : ["", "", "", node + 200, node + 300, 0, 0, 0]), ["", "", "", 290, 390, 0, 0, 0]]),
  edges: csv("ID,VisualStyle,LeftTraitNodeID,RightTraitNodeID,Type", [[1, 1, 2, 1, 2], [2, 1, 1, 2, 2], [3, 1, 1, 5, 2], [4, 1, 3, 4, 2], [5, 1, 8, 9, 2]]),
  spellNames: csv("ID,Name_lang", [...withEntries.map(node => [node + 300, node === 2 ? '"Holy, Fire"' : `Talent ${node}`]), [390, "Choice B"]]),
  // A spell's first row may have no icon; the first one with an icon counts.
  spellMisc: csv("ID,SpellIconFileDataID,SpellID", [[1, 0, 301], ...withEntries.map(node => [node + 1, node + 9300, node + 300]), [50, 9390, 390]]),
};

test("text columns keep quoted commas, quotes and line breaks inside one field", () => {
  assert.deepEqual(textColumns('ID,Name,Note\r\n1,"Fury, ""Unbound""","a\nb"\r\n2,Plain,\r\nshort', ["Name", "ID"]),
    [['Fury, "Unbound"', "1"], ["Plain", "2"]], "a row with missing columns is skipped");
});

test("talent layouts form three trees on a 600-unit grid, with arrows down each tree", () => {
  const layouts = talentLayouts(tables);
  assert.deepEqual(layouts.map(layout => layout._id), [50], "a tree that does not form three trees is left out");
  const [{ tabs, definitions }] = layouts;
  assert.deepEqual(tabs.map(tab => tab.nodes.map(node => [node.col, node.row])), [[[0, 0], [1, 0], [0, 1], [2, 1]], [[0, 0], [0, 1], [1, 2]], [[0, 0], [1, 0], [1, 1]]]);
  assert.deepEqual(tabs.map(tab => [tab.columns, tab.rows]), [[4, 3], [4, 3], [4, 3]]);
  assert.deepEqual(tabs.map(tab => tab.edges), [[[0, 2], [1, 3]], [], [[0, 1]]], "duplicates and arrows between trees are dropped");
  assert.deepEqual(tabs[0].nodes[1].entries, [{ definition: 290, spell: 390, name: "Choice B", icon: 9390, maxRanks: 2 },
    { definition: 203, spell: 303, name: 'Fury, "Unbound"', icon: 555, maxRanks: 1 }]);
  assert.deepEqual(tabs[0].nodes[0].entries, [{ definition: 201, spell: 301, name: "Talent 1", icon: 9301, maxRanks: 5 }]);
  assert.equal(tabs[0].nodes[2].entries[0].name, "Holy, Fire");
  assert.equal(definitions.includes(211) || definitions.includes(212), false, "stray nodes are not on the tree");
});

test("a character's ranks fill its tree; a learned choice shows and ranks never pass the maximum", () => {
  const [layout] = talentLayouts(tables);
  const specs = [{ name: "One", talents: [{ id: 201, rank: 3 }, { id: 203, rank: 1 }] }, { name: "Two", talents: [] }, { name: "Three", talents: [{ id: 208, rank: 9 }] }];
  const tree = publicTalentTree(layout, specs);
  assert.deepEqual(tree.tabs.map(tab => [tab.name, tab.points]), [["One", 4], ["Two", 0], ["Three", 1]]);
  assert.deepEqual(tree.tabs[0].nodes.slice(0, 2), [
    { col: 0, row: 0, name: "Talent 1", maxRanks: 5, rank: 3, icon: "https://render.worldofwarcraft.com/forever-eu/icons/56/9301.jpg",
      definition: 201, spell: 301, description: null },
    { col: 1, row: 0, name: 'Fury, "Unbound"', maxRanks: 1, rank: 1, icon: "https://render.worldofwarcraft.com/forever-eu/icons/56/555.jpg",
      definition: 203, spell: 303, description: null },
  ]);
  assert.equal(tree.wowheadBuild, null, "no build link before Wowhead's data is read");
  assert.equal(tree.tabs[2].nodes[0].rank, 1);
  assert.equal(publicTalentTree(layout, [], "us").tabs[0].nodes[1].name, "Choice B", "an unlearned choice shows its first option");
  assert.deepEqual(publicTalentTree(layout, specs.slice(0, 2)).tabs.map(tab => tab.name), ["One", null, null],
    "a tree is named by the spec whose talents it holds; empty trees need one spec per tree");
  assert.deepEqual(publicTalentTree(layout, [specs[2], specs[0]]).tabs.map(tab => tab.name), ["One", null, "Three"], "spec order does not matter");
});

test("Wowhead's data adds each talent's description at its rank and the build's calculator link", () => {
  const [layout] = talentLayouts(tables);
  // Wowhead lists a choice's options as separate talents, in its own order.
  const wowhead = [
    { version: "vtest", talents: [{ definition: 201, descriptions: ["One at 1", "One at 2", "One at 3", "One at 4", "One at 5"] },
      { definition: 290, descriptions: ["B at 1", "B at 2"] }, { definition: 203, descriptions: ["Fury"] },
      { definition: 202, descriptions: ["Two"] }, { definition: 204, descriptions: ["Four"] }] },
    { version: "vtest", talents: [{ definition: 205, descriptions: ["Five"] }, { definition: 206, descriptions: ["Six"] }, { definition: 207, descriptions: ["Seven"] }] },
    { version: "vtest", talents: [{ definition: 208, descriptions: ["Eight"] }, { definition: 209, descriptions: [""] }, { definition: 210, descriptions: ["Ten"] }] },
  ];
  const specs = [{ name: "One", talents: [{ id: 201, rank: 3 }, { id: 203, rank: 1 }] }, { name: "Three", talents: [{ id: 208, rank: 9 }] }];
  const tree = publicTalentTree(layout, specs, "eu", wowhead);
  assert.deepEqual(tree.tabs[0].nodes.map(node => node.description), ["One at 3", "Fury", "Two", "Four"], "an unlearned talent shows its first rank");
  assert.equal(tree.tabs[2].nodes[1].description, null, "an empty description is left out");
  assert.equal(tree.wowheadBuild, "vtest301--1", "ranks in Wowhead's order without trailing zeros, capped at the talent's ranks");
  assert.equal(publicTalentTree(layout, [], "eu", wowhead).wowheadBuild, null, "nothing learned");
  assert.equal(publicTalentTree(layout, specs, "eu", wowhead.slice(0, 2)).wowheadBuild, null, "a tree Wowhead lacks");
  assert.equal(publicTalentTree(layout, specs, "eu", wowhead.slice(0, 2)).tabs[0].nodes[0].description, "One at 3");
});

test("a talent split counts each tree's points in tree order, even when Blizzard lists only the specs with points", () => {
  const [layout] = talentLayouts(tables);
  const layouts = new Map(layout.definitions.map(definition => [definition, layout]));
  const fire = { talents: [{ id: 201, rank: 3 }, { id: 290, rank: 9 }] }, third = { talents: [{ id: 208, rank: 1 }] };
  assert.deepEqual(talentSplit([fire, third], layouts), [5, 0, 1], "the learned choice counts, capped at its two ranks");
  assert.deepEqual(talentSplit([third, fire], layouts), [5, 0, 1], "spec order does not matter");
  assert.equal(talentSplit([{ talents: [] }], layouts), null, "nothing learned yet");
  assert.equal(talentSplit([{ talents: [{ id: 999, rank: 1 }] }], layouts), null, "the class's trees are not read yet");
});
