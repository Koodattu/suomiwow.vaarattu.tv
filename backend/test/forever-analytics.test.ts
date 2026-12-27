import assert from "node:assert/strict";
import test from "node:test";
import { buildForeverAnalytics, foreverAnalytics, foreverAnalyticsCache, latestLevel60s } from "../src/features/forever/forever-analytics";

test("the hub shows the ten newest observed crossings using the first cap sighting", () => {
  const at = (level: number, time: number) => ({ level, observedAt: new Date(time) });
  const capped = (slug: string, ...history: ReturnType<typeof at>[]) => ({ slug, level: 60, history });
  const results = latestLevel60s([
    capped("late-import", at(60, 98)),
    capped("same-time", at(58, 97), at(60, 97)),
    capped("inverted", at(59, 96), at(60, 95)),
    capped("future", at(59, 80), at(60, 101)),
    capped("no-cap", at(59, 94)),
    capped("invalid", at(0, 10), at(60, 99)),
    capped("oldest", at(59, 11), at(60, 20)),
    capped("b", at(48, 10), at(60, 50)),
    capped("a", at(60, 50), at(59, 11), at(60, 98)),
    capped("newest", at(55, 50), at(60, 80)),
    capped("older", at(40, 5), at(60, 30)),
    ...[15, 14, 13, 12, 11, 10].map(time => capped(`early-${time}`, at(30, 1), at(60, time))),
  ], 100);
  assert.deepEqual(results.map(row => [row.slug, Date.parse(row.observedAt)]), [["newest", 80], ["a", 50], ["b", 50], ["older", 30], ["oldest", 20],
    ["early-15", 15], ["early-14", 14], ["early-13", 13], ["early-12", 12], ["early-11", 11]]);
});

const now = Date.parse("2026-11-08T12:00:00Z"), hour = 3_600_000;
const point = (level: number, hoursAgo: number) => ({ level, observedAt: new Date(now - hoursAgo * hour) });
test("level histogram includes every level; unknown labels and Skyborne grouping preserve totals", () => {
  const result = buildForeverAnalytics([
    { level: 1, race: "Windshaper Skyborne", className: "Mage" },
    { level: 60, race: "High Order Skyborne", className: "Mage" },
    { level: 20, race: "Orc", className: "Warrior" }, { level: 21 }, { level: 0 }, { level: 61 }, { level: null },
  ], now);
  assert.equal(result.total, 4); assert.equal(result.levels.length, 60);
  assert.equal(result.levels[0].count, 1); assert.equal(result.levels[59].count, 1); assert.equal(result.levels[1].count, 0);
  assert.equal(result.averageLevel, 25.5); assert.equal(result.medianLevel, 20.5); assert.equal(result.atMaxLevel, 1);
  assert.equal(result.races.find(row => row.name === "Skyborne")?.count, 2);
  assert.equal(result.classes.find(row => row.name === null)?.count, 1);
  assert.equal(result.combinations.reduce((sum, row) => sum + row.count, 0), 4);
  assert.equal(result.combinations[0].count, 2);
});
test("race faction segments use actual affiliations and combine both Skyborne variants", () => {
  const result = buildForeverAnalytics([
    { level: 20, race: "Windshaper Skyborne", faction: "Horde" },
    { level: 30, race: "High Order Skyborne", faction: "Alliance" },
    { level: 25, race: "Skyborne", faction: "Horde" },
    { level: 10, race: "Orc", faction: "Horde" },
    { level: 10, race: "Human", faction: "Alliance" },
    { level: 10, race: "Human" },
    { level: 0, race: "Skyborne", faction: "Alliance" },
  ], now);
  assert.deepEqual(result.races.find(race => race.name === "Skyborne"), {
    name: "Skyborne", count: 3, factions: { alliance: 1, horde: 2, unknown: 0 },
  });
  assert.deepEqual(result.races.find(race => race.name === "Orc")?.factions, { alliance: 0, horde: 1, unknown: 0 });
  assert.deepEqual(result.races.find(race => race.name === "Human")?.factions, { alliance: 1, horde: 0, unknown: 1 });
  for (const race of result.races) assert.equal(Object.values(race.factions).reduce((sum, count) => sum + count, 0), race.count);
});
test("race-class faction counts split Skyborne without changing combined popularity totals", () => {
  const result = buildForeverAnalytics([
    { level: 20, race: "Windshaper Skyborne", className: "Mage", faction: "Horde" },
    { level: 30, race: "High Order Skyborne", className: "Mage", faction: "Alliance" },
    { level: 25, race: "Skyborne", className: "Mage", faction: "Horde" },
    { level: 15, race: "Skyborne", className: "Warrior", faction: "Alliance" },
    { level: 10, race: "Skyborne", className: "Warrior" },
    { level: 10, race: "Orc", className: "Mage", faction: "Horde" },
  ], now);
  assert.equal(result.races.find(race => race.name === "Skyborne")?.count, 5);
  assert.deepEqual(result.combinations.find(entry => entry.race === "Skyborne" && entry.className === "Mage"), {
    race: "Skyborne", className: "Mage", count: 3, factions: { alliance: 1, horde: 2, unknown: 0 },
  });
  assert.deepEqual(result.combinations.find(entry => entry.race === "Skyborne" && entry.className === "Warrior")?.factions,
    { alliance: 1, horde: 0, unknown: 1 });
  for (const entry of result.combinations) assert.equal(Object.values(entry.factions).reduce((sum, count) => sum + count, 0), entry.count);
  assert.equal(result.combinations.reduce((sum, entry) => sum + entry.count, 0), result.total);
});
test("activity counts unique new or leveling characters in (now - 24h, now] without inventing gains", () => {
  const result = buildForeverAnalytics([
    { level: 30, history: [point(30, 1)] }, // First sighting is not thirty gains.
    { level: 12, history: [point(10, 48), point(11, 23), point(12, 1)] },
    { level: 60, history: [point(59, 48), point(60, 2)] }, // Recently capped is active.
    { level: 21, history: [point(20, 48), point(21, 24)] }, // Exactly outside half-open window.
    { level: 20, history: [point(20, 48), point(20, 1), point(19, 0.5)] },
    { level: 2, history: [point(1, 48), point(2, -1)] }, // Future data cannot count.
  ], now);
  assert.equal(result.active24h, 3); assert.equal(result.historyCharacters, 6);
  assert.equal(result.new24h, 1); assert.equal(result.levelsGained24h, 3);
  assert.equal(result.activity[result.activity.length - 1].observed, 6);
  assert.equal(result.activity[result.activity.length - 1].active, 3);
  assert.ok(result.activity.every(row => row.active <= row.observed));
  assert.equal(result.activity[0].partial, true); assert.equal(result.activity[result.activity.length - 1].partial, false);
});
test("new arrivals expire after 24h, repeated observations do not extend activity, and genuine gains restart it", () => {
  const fresh = buildForeverAnalytics([{ level: 30, history: [point(30, 2), point(30, 1)] }], now);
  assert.equal(fresh.active24h, 1); assert.equal(fresh.new24h, 1); assert.equal(fresh.levelsGained24h, 0);
  assert.equal(fresh.activity[0].active, 1);
  const expired = buildForeverAnalytics([{ level: 30, history: [point(30, 24), point(30, 1)] }], now);
  assert.equal(expired.active24h, 0); assert.equal(expired.new24h, 0);
  const restarted = buildForeverAnalytics([{ level: 35, history: [point(30, 72), point(35, 1), point(32, 0.5), point(35, 0)] }], now);
  assert.equal(restarted.active24h, 1); assert.equal(restarted.new24h, 0); assert.equal(restarted.levelsGained24h, 5);
  const overlap = buildForeverAnalytics([{ level: 22, history: [point(20, 23), point(21, 22), point(22, 1)] }], now);
  assert.equal(overlap.active24h, 1); assert.equal(overlap.new24h, 1); assert.equal(overlap.levelsGained24h, 2);
  assert.ok(overlap.activity.every(row => row.active === 1));
  const starter = buildForeverAnalytics([{ level: 1, history: [point(1, 2)] }], now);
  assert.equal(starter.new24h, 1); assert.equal(starter.active24h, 0); assert.equal(starter.levelsGained24h, 0);
});

test("faction and ruleset charts share the full analytics population, including unknowns and level one", () => {
  const result = buildForeverAnalytics([
    { level: 1, faction: "Horde", ruleset: "PvP" }, { level: 25, faction: "Horde", ruleset: "Normal" },
    { level: 60, faction: "Alliance", ruleset: "PvP" }, { level: 10, faction: "Alliance" }, { level: 20 }, { level: 0, faction: "Horde" },
  ], now);
  assert.deepEqual(result.statistics.factions, [{ name: "Alliance", count: 2 }, { name: "Horde", count: 2 }, { name: null, count: 1 }]);
  assert.equal(result.statistics.rulesets.find(entry => entry.name === "PvP")?.count, 2);
  assert.equal(result.statistics.rulesets.find(entry => entry.name === null)?.count, 2);
  assert.equal(result.statistics.combinations.reduce((sum, entry) => sum + entry.count, 0), 5);
  assert.equal(result.statistics.combinations.find(entry => entry.faction === "Alliance" && entry.ruleset === null)?.count, 1);
  assert.equal(result.statistics.averageLevel, result.averageLevel); assert.equal(result.statistics.atMaxLevel, result.atMaxLevel);
});
test("activity drop-off is reconstructed from the first observation, beyond thirty days", () => {
  const result = buildForeverAnalytics([{ level: 12, history: [point(10, 40 * 24), point(11, 4 * 24), point(12, 2)] }], now);
  assert.equal(result.activity[0].at, new Date(now - 40 * 24 * hour).toISOString());
  assert.equal(result.activity.find(row => row.at === new Date(now - 90 * hour).toISOString())?.active, 1);
  assert.equal(result.activity.find(row => row.at === new Date(now - 48 * hour).toISOString())?.active, 0);
  assert.equal(result.active24h, 1); assert.equal(result.activity.length, 161);
});
test("current level-one characters are excluded only from activity, while gains from level one still count", () => {
  const starter = { level: 1, race: "Orc", className: "Warrior", faction: "Horde", history: [point(1, 120), point(1, 1)] };
  const leveled = { level: 2, race: "Human", className: "Mage", faction: "Alliance", history: [point(1, 48), point(2, 1)] };
  const result = buildForeverAnalytics([starter, leveled], now);
  const activityOnly = buildForeverAnalytics([leveled], now);
  assert.deepEqual(result.activity, activityOnly.activity);
  assert.equal(result.coverageStart, activityOnly.coverageStart);
  assert.equal(result.historyCharacters, 1);
  assert.equal(result.active24h, 1);
  assert.equal(result.activity[result.activity.length - 1].observed, 1);
  assert.equal(result.total, 2);
  assert.equal(result.levels[0].count, 1);
  assert.equal(result.averageLevel, 1.5);
  assert.equal(result.medianLevel, 1.5);
  assert.equal(result.races.find(row => row.name === "Orc")?.count, 1);
  assert.equal(result.classes.find(row => row.name === "Warrior")?.count, 1);
  assert.equal(result.combinations.find(row => row.race === "Orc")?.count, 1);
  const startersOnly = buildForeverAnalytics([starter], now);
  assert.deepEqual(startersOnly.activity, []);
  assert.equal(startersOnly.coverageStart, null);
  assert.equal(startersOnly.historyCharacters, 0);
  assert.equal(startersOnly.total, 1);
});
test("empty and missing history produce no invented timeline or averages", () => {
  const empty = buildForeverAnalytics([], now);
  assert.equal(empty.total, 0); assert.equal(empty.averageLevel, null); assert.equal(empty.medianLevel, null);
  assert.equal(empty.coverageStart, null); assert.deepEqual(empty.activity, []);
  const unobserved = buildForeverAnalytics([{ level: 40, history: [{ level: 40, observedAt: new Date("invalid") }] }], now);
  assert.equal(unobserved.historyCharacters, 0); assert.deepEqual(unobserved.activity, []);
});

test("a level 60's online times start 24h active windows that merge with level gains", () => {
  const online = (...hours: number[]) => hours.map(hoursAgo => new Date(now - hoursAgo * 3_600_000));
  const result = buildForeverAnalytics([
    { level: 60, history: [point(59, 200), point(60, 100)], onlineDays: online(50, 3) },
    { level: 60, history: [point(59, 200), point(60, 100)], onlineDays: online(30) }, // Online, but not in the last 24 hours.
    { level: 60, history: [point(60, 10)], onlineDays: online(20, 2) }, // Saves before the first sighting add nothing more.
    { level: 60, history: [point(59, 200), point(60, 100)], onlineDays: online(-1) }, // Future data cannot count.
  ], now);
  assert.equal(result.active24h, 2);
  assert.ok(result.activity.every(row => row.active <= row.observed));
});

type Bucket = [facet: number, level: number, count: number, active: number, added: number, gains: number, observed: number];

test("the analytics route selects one date and minimum level from the cached timeline", async (t) => {
  const today = buildForeverAnalytics([], Date.parse("2026-11-09T10:00:00Z"));
  const timeline = {
    startedAt: "2026-11-07T20:00:00Z", onlineSince: null,
    facets: [{ race: "Orc", className: "Mage", faction: "Horde", ruleset: "PvP" }],
    days: [
      { date: "2026-11-08", at: "2026-11-08T21:59:59.999Z", buckets: [[0, 5, 2, 0, 2, 0, 0], [0, 20, 1, 1, 0, 3, 1]] as Bucket[] },
      { date: "2026-11-09", at: "2026-11-09T10:00:00Z", buckets: [[0, 5, 1, 0, 0, 0, 0], [0, 30, 4, 2, 0, 9, 4]] as Bucket[] },
    ],
  };
  t.mock.method(foreverAnalyticsCache, "get", async () => ({ analytics: { ...today, timeline }, milestones: [] }));

  const latest = await foreverAnalytics({});
  assert.equal(latest.date, "2026-11-09");
  assert.deepEqual(latest.days, ["2026-11-08", "2026-11-09"]);
  assert.equal(latest.total, 5);
  assert.equal(latest.distributionMaximum, 4);
  assert.equal(await foreverAnalytics({ date: "2026-11-09" }), latest, "the same selection is reused");

  const past = await foreverAnalytics({ date: "2026-11-08", minimum: "10" });
  assert.equal(past.date, "2026-11-08");
  assert.equal(past.total, 1);
  assert.equal(past.minimum, 10);
  assert.equal(past.distribution[4].count, 2, "the distribution keeps every level for the chart backdrop");
  assert.equal(past.levels[4].count, 0);

  assert.equal((await foreverAnalytics({ date: "1999-01-01", minimum: "99" })).date, "2026-11-09");
  const clamped = await foreverAnalytics({ minimum: "99" });
  assert.equal(clamped.minimum, 60, "minimum is clamped to 60");
  assert.equal(clamped.total, 0);
  assert.equal((await foreverAnalytics({ minimum: ["5"] })).total, 5, "a repeated parameter is ignored");
});

test("the analytics route falls back to today's figures before the first timeline day", async (t) => {
  const today = buildForeverAnalytics([], Date.parse("2026-11-09T10:00:00Z"));
  t.mock.method(foreverAnalyticsCache, "get", async () => ({ analytics: { ...today, timeline: { startedAt: "2026-11-07T20:00:00Z", onlineSince: null, facets: [], days: [] } }, milestones: [] }));
  const result = await foreverAnalytics({ date: "2026-11-09", minimum: "30" });
  assert.equal(result.total, 0);
  assert.deepEqual(result.days, []);
  assert.equal(result.date, null);
});
