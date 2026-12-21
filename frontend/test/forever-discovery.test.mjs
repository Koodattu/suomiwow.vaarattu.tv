import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const exports = {};
const source = readFileSync(new URL("../src/lib/forever-discovery.ts", import.meta.url), "utf8");
runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports });
const { circleRadius, dailyFinds, discoveryBranches, discoveryMilestones, discoveryRoute, foundBy, layoutDiscovery, longestRoute, memberOffset, playClock } = exports;

// Copied out of the module's own realm, so its arrays compare equal to these.
const plain = value => JSON.parse(JSON.stringify(value));
const members = count => Array.from({ length: count }, (_, index) => [`Hahmo ${index}`, 0, index]);
const DAY = 24 * 60, WEEK = 7 * DAY;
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

test("a guild stands in the ring of the week it was found in, on its faction's side", () => {
  // Every third guild is Alliance; five weeks, busiest first.
  const history = Array.from({ length: 90 }, (_, index) => guild(index % 5 ? -1 : null, 5 + index % 40, { faction: index % 3 ? "Horde" : "Alliance", minute: Math.floor((index / 90) ** 2 * 5 * WEEK) }));
  const { guilds: circles, rings, start, extent, reach, allianceHalf } = layoutDiscovery({ ...data, guilds: history });
  assert.equal(rings.length, 5);
  history.forEach(({ minute }, index) => {
    const week = Math.floor(minute / WEEK), { x, y, radius } = circles[index], distance = Math.hypot(x, y);
    assert.ok(distance - radius >= (week ? rings[week - 1].radius : start.radius) - 3 && distance + radius <= rings[week].radius + 3, `guild ${index} is outside its week`);
    assert.ok(distance + radius <= reach(minute) + .01, `guild ${index} appears beyond the edge of the history`);
  });
  const sideOf = faction => history.flatMap((row, index) => row.faction === faction ? [Math.abs(Math.atan2(circles[index].y, circles[index].x)) < allianceHalf] : []);
  assert.ok(sideOf("Alliance").filter(Boolean).length >= sideOf("Alliance").length * .9);
  assert.ok(sideOf("Horde").filter(Boolean).length <= sideOf("Horde").length * .1);
  assert.equal(reach(history.at(-1).minute + WEEK), extent);
});

test("a long history has wider steps between its rings", () => {
  const history = Array.from({ length: 53 }, (_, week) => guild(-1, 5, { minute: week * WEEK }));
  const { rings } = layoutDiscovery({ ...data, guilds: history });
  assert.ok(rings.length <= 13);
  assert.equal(rings[0].minute % WEEK, 0);
});

test("playback starts and ends with the history, never goes back, and slows down when much was found", () => {
  const busy = { ...data, start: [], guilds: [...Array.from({ length: 30 }, (_, index) => guild(-1, 0, { minute: index })), guild(-1, 0, { minute: 10 * DAY })] };
  const clock = playClock(busy, 40);
  assert.equal(clock.second(0), 0);
  assert.ok(Math.abs(clock.second(clock.span) - 40) < 1e-6);
  const seconds = Array.from({ length: 50 }, (_, step) => clock.second(step / 49 * clock.span));
  assert.ok(seconds.every((second, step) => !step || second > seconds[step - 1]));
  assert.ok(clock.second(DAY) > 40 * .4, "a first day with nearly every find gets far more than its tenth");
  for (const minute of [0, 77, 5000, clock.span]) assert.ok(Math.abs(clock.minute(clock.second(minute)) - minute) < .01);
});

test("days, milestones and the longest route follow from the finds", () => {
  const byHand = Array.from({ length: 25 }, () => guild(-1, 0, { minute: 2 * DAY + 5, manual: true }));
  const history = { ...data, start: members(998), guilds: [guild(-1, 0), { ...guild(0, 0), members: [["a", 0, DAY], ["b", 0, DAY + 1], ["c", 0, 2 * DAY]] }, ...byHand] };
  assert.deepEqual(plain(dailyFinds(history)), [998, 2, 1]);
  assert.deepEqual(plain(discoveryMilestones(history)), [{ kind: "characters", count: 1000, minute: DAY + 1 }, { kind: "manual", count: 25, minute: 2 * DAY + 5 }]);
  assert.deepEqual(plain(longestRoute(guilds)), { guild: 3, steps: 3 });
  assert.equal(longestRoute([guild(-1), guild(null)]), null);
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
