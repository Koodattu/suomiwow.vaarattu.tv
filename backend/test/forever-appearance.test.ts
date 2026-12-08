import assert from "node:assert/strict";
import test from "node:test";
import { ArmoryError } from "../src/features/forever/forever-armory";
import { characterModel, itemAppearances, type ItemLook } from "../src/features/forever/forever-appearance";
import { tableColumns } from "../src/features/forever/forever-game-tables";

// Rows as wago.tools serves them for the Forever build (branch "wowf"), trimmed. Felhide Cap (18325) is display
// 16137 on Wowhead; item 19000 has a modified look listed first that must not count as its own. Hidden Shoulder
// (134112, appearance 77343) is the transmog that hides a slot: display 0.
const modifiedAppearances = [
  "ID,ItemID,ItemAppearanceModifierID,ItemAppearanceID,OrderIndex,TransmogSourceTypeEnum,Flags",
  "163471,18325,0,65677,0,4,0",
  "200001,19000,1,70001,0,0,0",
  "200002,19000,0,70002,1,0,0",
  "200003,19000,0,70003,2,0,0",
  "200004,19001,0,70004,0,0,0",
  "200005,19002,0,99999,0,0,0",
  "77343,134112,0,77000,0,0,0",
  "broken,row",
].join("\r\n");
const appearances = [
  "ID,DisplayType,ItemDisplayInfoID,DefaultIconFileDataID,UiOrder,TransmogPlayerConditionID",
  "65677,0,16137,133143,0,0", "70001,0,1,0,0,0", "70002,0,2,0,0,0", "70003,0,3,0,0,0", "70004,0,4,0,0,0", "77000,0,0,0,0,0",
].join("\r\n");
const items = [
  "ID,ClassID,SubclassID,Material,InventoryType,SheatheType",
  "18325,4,2,8,1,0", "19000,2,7,1,13,3", "19001,15,0,0,0,0", "19002,4,1,7,5,0", "134112,4,0,0,3,0",
].join("\r\n");

test("item appearances join the three game tables and mark each item's own look", () => {
  assert.deepEqual([...itemAppearances({ modifiedAppearances, appearances, items })], [
    [163471, { item: 18325, own: true, displayId: 16137, inventoryType: 1, sheatheType: 0 }],
    [200001, { item: 19000, own: false, displayId: 1, inventoryType: 13, sheatheType: 3 }],
    [200002, { item: 19000, own: true, displayId: 2, inventoryType: 13, sheatheType: 3 }],
    [200003, { item: 19000, own: false, displayId: 3, inventoryType: 13, sheatheType: 3 }],
    [77343, { item: 134112, own: true, displayId: 0, inventoryType: 3, sheatheType: 0 }],
  ], "19001 cannot be worn and 19002 has no appearance row; the hidden shoulder is kept");
  assert.throws(() => tableColumns(items, ["ID", "DisplayId"]), ArmoryError);
});

const look = (displayId: number, inventoryType: number, sheatheType = 0): ItemLook => ({ displayId, inventoryType, sheatheType });

test("the model follows race and gender and draws transmogs, hiding what a hidden transmog hides", () => {
  const looks = {
    items: new Map([[1, look(11, 1)], [2, look(22, 2)], [3, look(33, 3)], [4, look(44, 17, 1)], [6, look(66, 5)]]),
    transmogs: new Map([[901, look(91, 1)], [903, look(0, 3)]]),
  };
  const gear = [{ slot: "head", id: 1, transmog: 901 }, { slot: "neck", id: 2 }, { slot: "shoulder", id: 3, transmog: 903 },
    { slot: "weapon", id: 4 }, { slot: "chest", id: 6, transmog: 999 }, { slot: "leg", id: 7 }];
  const customizations = [{ optionId: 9034, choiceId: 62211 }];
  assert.deepEqual(characterModel({ race: "Troll", gender: "male", className: "Mage", customizations }, gear, looks), {
    modelId: 15, items: [[1, 91], [5, 66]], customizations,
    weapons: [{ slot: "main", displayId: 44, inventoryType: 17, sheatheType: 1, drawn: true }],
  }, "the head shows its transmog, the shoulder is hidden, an unknown transmog shows the chest's own look, and no look is known for the legs");
  assert.deepEqual(characterModel({ race: "Windshaper Skyborne", gender: "female" }, [], looks),
    { modelId: 219, items: [], weapons: [], customizations: [] });
  assert.equal(characterModel({ race: "High Order Skyborne", gender: "male" }, [], looks)?.modelId, 218);
  assert.equal(characterModel({ race: "Goblin", gender: "male" }, gear, looks), null);
  assert.equal(characterModel({ race: "Troll", gender: null }, gear, looks), null);
});

test("hunters aim their ranged weapon; rogues and warriors hold melee weapons with it put away", () => {
  const looks = {
    // A dagger (one-hander, hip sheath), a two-handed sword (back), a bow, a wand and a libram.
    items: new Map([[1, look(10, 13, 3)], [2, look(20, 17, 1)], [3, look(30, 15)], [4, look(40, 26)], [5, look(50, 28)]]),
    // Blizzard reports some ranged weapons transmogrified to the main hand's dagger.
    transmogs: new Map([[901, look(10, 13, 3)]]),
  };
  const weapons = (className: string, gear: { slot: string; id: number; transmog?: number }[]) =>
    characterModel({ race: "Human", gender: "female", className }, gear, looks)!.weapons.map(weapon => [weapon.slot, weapon.displayId, weapon.drawn]);
  assert.deepEqual(weapons("Rogue", [{ slot: "weapon", id: 1 }, { slot: "offhand", id: 1 }, { slot: "ranged", id: 3, transmog: 901 }]),
    [["main", 10, true], ["off", 10, true], ["ranged", 30, false]], "the bow is drawn as itself, slung");
  assert.deepEqual(weapons("Hunter", [{ slot: "weapon", id: 2 }, { slot: "ranged", id: 3 }]), [["main", 20, false], ["ranged", 30, true]]);
  assert.deepEqual(weapons("Hunter", [{ slot: "weapon", id: 2 }]), [["main", 20, true]], "a hunter without a ranged weapon holds the melee one");
  assert.deepEqual(weapons("Warrior", [{ slot: "weapon", id: 2 }, { slot: "ranged", id: 4 }]), [["main", 20, true], ["ranged", 40, false]]);
  assert.deepEqual(weapons("Priest", [{ slot: "weapon", id: 2 }, { slot: "ranged", id: 4 }]), [["main", 20, true]], "wands are not drawn");
  assert.deepEqual(weapons("Paladin", [{ slot: "weapon", id: 2 }, { slot: "ranged", id: 5 }]), [["main", 20, true]], "nor librams");
});
