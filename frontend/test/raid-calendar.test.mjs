import assert from "node:assert/strict";
import test from "node:test";
import { bossesByImportance, calendarWeeks, entriesByDate, helsinkiToday, parseGuildParam, shiftMonth, weekdayWeights } from "../src/lib/raid-calendar.ts";

const guild = (id, name) => ({ _id: id, name, realm: "Kazzak" });
const night = (guildId, date, bosses = []) => ({ guildId, date, start: 0, end: 0, reportCode: "A", bosses });

test("weeks start on Monday and are completed from the neighbouring months", () => {
  const december = calendarWeeks("2026-12");
  assert.equal(december.length, 5);
  assert.deepEqual([december[0][0], december[0][1], december[4][3], december[4][6]], ["2026-11-30", "2026-12-01", "2026-12-31", "2027-01-03"]);
  assert.equal(calendarWeeks("2027-02").length, 4);
  assert.equal(calendarWeeks("2026-08").length, 6);
});

test("months shift across years and today follows Helsinki", () => {
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(helsinkiToday(new Date("2026-12-31T22:30:00Z")), "2027-01-01");
});

test("days list guilds by name and can be narrowed to one guild", () => {
  const calendar = { guilds: [guild("1", "Tuju"), guild("2", "algos")], nights: [night("1", "2026-12-03"), night("2", "2026-12-03"), night("1", "2026-12-06")] };
  assert.deepEqual(entriesByDate(calendar).get("2026-12-03").map((entry) => entry.guild.name), ["algos", "Tuju"]);
  assert.deepEqual([...entriesByDate(calendar, { name: "algos", realm: "Kazzak" }).keys()], ["2026-12-03"]);
});

test("guilds with a first Mythic kill lead their day", () => {
  const kill = { id: 1, difficulty: 5, pulls: 3, kills: 1, firstKill: true };
  const calendar = { guilds: [guild("1", "Tuju"), guild("2", "algos"), guild("3", "Kilta")], nights: [night("1", "2026-12-03", [kill]), night("2", "2026-12-03"), night("3", "2026-12-03", [kill])] };
  assert.deepEqual(entriesByDate(calendar).get("2026-12-03").map((entry) => entry.guild.name), ["Kilta", "Tuju", "algos"]);
});

test("the most telling bosses of a night come first", () => {
  const boss = (id, difficulty, pulls, firstKill) => ({ id, difficulty, pulls, kills: 0, firstKill });
  assert.deepEqual(bossesByImportance([boss(1, 4, 9), boss(2, 5, 1), boss(3, 5, 20), boss(4, 5, 2, true)]).map(({ id }) => id), [4, 3, 2, 1]);
});

test("the guild in the address is read as realm and name", () => {
  assert.deepEqual(parseGuildParam("Argent-Dawn/Kaaos"), { realm: "Argent-Dawn", name: "Kaaos" });
  assert.equal(parseGuildParam("Kaaos"), null);
  assert.equal(parseGuildParam(null), null);
});

test("busier weekdays get more width, and an empty month is even", () => {
  const weeks = calendarWeeks("2026-12");
  const calendar = { guilds: [guild("1", "A"), guild("2", "B")], nights: [night("1", "2026-12-03"), night("2", "2026-12-03"), night("1", "2026-12-06")] };
  assert.deepEqual(weekdayWeights(weeks, entriesByDate(calendar)), [1, 1, 1, 2.5, 1, 1, 1.75]);
  assert.deepEqual(weekdayWeights(weeks, new Map()), [1, 1, 1, 1, 1, 1, 1]);
});
