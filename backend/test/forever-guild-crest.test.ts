import assert from "node:assert/strict";
import test from "node:test";
import { ArmoryError, parseGuildData } from "../src/features/forever/forever-armory";
import { mainSpec } from "../src/features/forever/forever-records";

const color = (r: number, g: number, b: number) => ({ id: 1, rgba: { r, g, b, a: 1 } });

test("guild data keeps the ruleset and faction every member shares, the crest artwork names and the founding time", () => {
  const data = parseGuildData({
    name: "Murtumaton", created_timestamp: 1793850852000, faction: { type: "HORDE", name: "Horde" }, ruleset: { id: 2, name: "PvP" },
    crest: { emblem: { id: 169, color: color(177, 184, 177) }, border: { id: 3, color: color(255, 255, 255) }, background: { color: color(0, 99, 145) } },
  });
  assert.deepEqual(data.crest, {
    emblem: { id: 169, imageName: "emblem_169.png", color: { r: 177, g: 184, b: 177, a: 1 } },
    border: { id: 3, imageName: "border_03.png", color: { r: 255, g: 255, b: 255, a: 1 } },
    background: { color: { r: 0, g: 99, b: 145, a: 1 } },
  });
  assert.equal(data.foundedAt?.toISOString(), new Date(1793850852000).toISOString());
  assert.deepEqual([data.name, data.faction, data.ruleset], ["Murtumaton", "Horde", "PvP"]);
});

test("a guild without a crest is valid, but a malformed crest is rejected", () => {
  assert.deepEqual(parseGuildData({ name: "Uusi" }), { name: "Uusi", faction: null, ruleset: null, crest: null, foundedAt: null });
  assert.throws(() => parseGuildData({ crest: { emblem: { id: -1, color: color(1, 1, 1) }, border: { id: 1, color: color(1, 1, 1) }, background: { color: color(1, 1, 1) } } }),
    (error: unknown) => error instanceof ArmoryError && error.code === "invalid_data");
  assert.throws(() => parseGuildData({ crest: { emblem: { id: 1, color: color(300, 1, 1) }, border: { id: 1, color: color(1, 1, 1) }, background: { color: color(1, 1, 1) } } }));
});

test("main spec is the talent tree with the most points", () => {
  assert.deepEqual(mainSpec([{ name: "Balance", points: 21, icon: "b.jpg" }, { name: "Restoration", points: 30, icon: "r.jpg" }, { name: "Feral", points: 0 }]),
    { name: "Restoration", icon: "r.jpg" });
  assert.equal(mainSpec([{ name: "Arcane", points: 0 }]), null, "no points spent means no spec");
  assert.equal(mainSpec(undefined), null);
});
