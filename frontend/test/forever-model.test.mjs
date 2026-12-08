import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const exports = {};
const source = readFileSync(new URL("../src/lib/forever-model.ts", import.meta.url), "utf8");
runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports });
const { viewerWeapons } = exports;

// Inventory types: 13 one-hander, 14 shield, 15 bow, 17 two-hander, 26 gun. Sheath types: 1 back, 2 staff, 3 hip.
const weapon = (slot, displayId, inventoryType, sheatheType, drawn) => ({ slot, displayId, inventoryType, sheatheType, drawn });
const plain = value => JSON.parse(JSON.stringify(value));

test("a rogue holds both daggers with the bow across the back in the spare slot", () => {
  assert.deepEqual(plain(viewerWeapons([weapon("main", 1, 13, 3, true), weapon("off", 2, 13, 3, true), weapon("ranged", 3, 15, 0, false)])), {
    items: [[13, 1], [22, 2], [27, 3]], points: { 21: 1, 22: 2, 27: 26 }, sheathMain: -1, sheathOff: -1,
    fallback: { sheathMain: 3, sheathOff: 3, clearSpare: true },
  }, "the off-hand dagger takes the off-hand type so it lands in that slot");
});

test("a hunter aims the ranged weapon with melee weapons put away", () => {
  assert.deepEqual(plain(viewerWeapons([weapon("main", 1, 17, 1, false), weapon("ranged", 3, 15, 0, true)])), {
    items: [[17, 1], [15, 3]], points: { 21: 26, 22: 2 }, sheathMain: 1, sheathOff: -1,
    fallback: { sheathMain: 1, sheathOff: 0, clearSpare: false },
  }, "a bow is held in the left hand, the two-hander on the back");
  assert.deepEqual(plain(viewerWeapons([weapon("main", 1, 17, 1, false), weapon("ranged", 4, 26, 0, true)])), {
    items: [[26, 4], [27, 1]], points: { 21: 1, 27: 26 }, sheathMain: -1, sheathOff: -1,
    fallback: { sheathMain: 0, sheathOff: -1, clearSpare: true },
  }, "a gun takes the right hand, so the two-hander moves to the spare slot");
  assert.deepEqual(plain(viewerWeapons([weapon("main", 1, 13, 3, false), weapon("off", 2, 13, 3, false), weapon("ranged", 3, 15, 0, true)])).points,
    { 21: 32, 22: 2, 27: 33 }, "one-handers go on either hip");
});

test("weapons all in hand need no patch; shields and staves keep their own points", () => {
  assert.deepEqual(plain(viewerWeapons([weapon("main", 5, 17, 2, true)])),
    { items: [[17, 5]], points: { 21: 1 }, sheathMain: -1, sheathOff: -1, fallback: null });
  assert.deepEqual(plain(viewerWeapons([weapon("main", 1, 13, 3, true), weapon("off", 6, 14, 4, true), weapon("ranged", 4, 26, 0, false)])).points,
    { 21: 1, 22: 0, 27: 26 }, "a warrior's shield sits on the shield point and the gun on the back");
  assert.deepEqual(plain(viewerWeapons([])), { items: [], points: {}, sheathMain: -1, sheathOff: -1, fallback: null });
});
