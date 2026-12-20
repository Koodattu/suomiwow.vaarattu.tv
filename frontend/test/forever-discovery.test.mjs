import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const exports = {};
const source = readFileSync(new URL("../src/lib/forever-discovery.ts", import.meta.url), "utf8");
runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports });
const { circleRadius, discoveryBranches, discoveryRoute, foundBy, layoutDiscovery, memberOffset } = exports;

// Copied out of the module's own realm, so its arrays compare equal to these.
const plain = value => JSON.parse(JSON.stringify(value));
const members = count => Array.from({ length: count }, (_, index) => [`Hahmo ${index}`, 0, index]);
const guild = (from, size = 20, extra = {}) => ({ name: "Kilta", slug: "kilta", faction: null, minute: 0, manual: false, from, by: null, likely: false, members: members(size), ...extra });
// Start -> 0 -> 1 -> 3, start -> 2, unknown -> 5, and a lone unknown 4.
const guilds = [guild(-1, 200), guild(0, 90), guild(-1, 5), guild(1), guild(null), guild(null, 40), guild(5), ...Array.from({ length: 60 }, (_, index) => guild(index % 3 ? -1 : 0, index * 3))];
const data = { startedAt: "2026-11-05T16:00:00Z", classes: ["Mage"], start: members(100), guilds, unplaced: 0 };

test("routes lead back to the start, or to the first guild whose origin is unknown", () => {
  assert.deepEqual(plain(discoveryRoute(guilds, 3)), [0, 1, 3]);
  assert.deepEqual(plain(discoveryRoute(guilds, 6)), [5, 6]);
});

test("branches count every guild behind one, not only those it led to itself", () => {
  const { children, descendants } = discoveryBranches(guilds.slice(0, 7));
  assert.deepEqual(plain(children), [[1], [3], [], [], [], [6], []]);
  assert.deepEqual(plain(descendants), [2, 1, 0, 0, 0, 1, 0]);
});

test("no guild covers another or the starting characters, and the same data gives the same picture", () => {
  const layout = layoutDiscovery(data);
  const circles = [layout.start, ...layout.guilds];
  circles.forEach((a, index) => circles.slice(index + 1).forEach(b =>
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.radius + b.radius, `circle ${index} is covered`)));
  assert.ok(layout.guilds.every(circle => Math.hypot(circle.x, circle.y) + circle.radius <= layout.extent));
  assert.deepEqual(plain(layoutDiscovery(data)), plain(layout));
});

test("every character fits inside its circle", () => {
  for (const start of [false, true]) for (const count of [1, 7, 450]) {
    const { x, y } = memberOffset(count - 1, start);
    assert.ok(Math.hypot(x, y) < circleRadius(count, start));
  }
});

test("an empty history lays out, and time counts what was found by then", () => {
  assert.deepEqual(plain(layoutDiscovery({ ...data, start: [], guilds: [] }).guilds), []);
  const found = [["a", 0, 0], ["b", 0, 5], ["c", 0, 5], ["d", 0, 9]];
  assert.deepEqual([-1, 0, 5, 8, 20].map(minute => foundBy(found, minute)), [0, 1, 3, 3, 4]);
});
