import assert from "node:assert/strict";
import test from "node:test";
import { ArmoryError } from "../src/features/forever/forever-armory";
import { characterModel, itemDisplays } from "../src/features/forever/forever-appearance";
import { tableColumns } from "../src/features/forever/forever-game-tables";

// Rows as wago.tools serves them for the Forever build (branch "wowf"), trimmed. Felhide Cap (18325) is display
// 16137 on Wowhead; item 19000 has a modified look listed first that must not win over its own.
const modifiedAppearances = [
  "ID,ItemID,ItemAppearanceModifierID,ItemAppearanceID,OrderIndex,TransmogSourceTypeEnum,Flags",
  "163471,18325,0,65677,0,4,0",
  "200001,19000,1,70001,0,0,0",
  "200002,19000,0,70002,1,0,0",
  "200003,19000,0,70003,2,0,0",
  "200004,19001,0,70004,0,0,0",
  "200005,19002,0,99999,0,0,0",
  "broken,row",
].join("\r\n");
const appearances = [
  "ID,DisplayType,ItemDisplayInfoID,DefaultIconFileDataID,UiOrder,TransmogPlayerConditionID",
  "65677,0,16137,133143,0,0", "70001,0,1,0,0,0", "70002,0,2,0,0,0", "70003,0,3,0,0,0", "70004,0,4,0,0,0",
].join("\r\n");
const items = [
  "ID,ClassID,SubclassID,Material,InventoryType,SheatheType",
  "18325,4,2,8,1,0", "19000,2,7,1,13,3", "19001,15,0,0,0,0", "19002,4,1,7,5,0",
].join("\r\n");

test("item displays join the three game tables, preferring the item's own look", () => {
  assert.deepEqual([...itemDisplays({ modifiedAppearances, appearances, items })], [
    [18325, { displayId: 16137, inventoryType: 1 }],
    [19000, { displayId: 2, inventoryType: 13 }],
  ], "19001 cannot be worn and 19002 has no display");
  assert.throws(() => tableColumns(items, ["ID", "DisplayId"]), ArmoryError);
});

test("the model follows race and gender and draws only the worn slots with a known display", () => {
  const displays = new Map([[1, { displayId: 11, inventoryType: 1 }], [2, { displayId: 22, inventoryType: 2 }],
    [3, { displayId: 33, inventoryType: 15 }], [4, { displayId: 44, inventoryType: 17 }]]);
  const gear = [{ slot: "head", id: 1 }, { slot: "neck", id: 2 }, { slot: "ranged", id: 3 }, { slot: "weapon", id: 4 }, { slot: "chest", id: 5 }];
  assert.deepEqual(characterModel("Troll", "male", gear, displays), { modelId: 15, items: [[1, 11], [17, 44]] });
  assert.equal(characterModel("Windshaper Skyborne", "female", [], displays)?.modelId, 219);
  assert.equal(characterModel("High Order Skyborne", "male", [], displays)?.modelId, 218);
  assert.equal(characterModel("Goblin", "male", gear, displays), null);
  assert.equal(characterModel("Troll", null, gear, displays), null);
});
