import assert from "node:assert/strict";
import test from "node:test";
import { calendarWeeks, entriesByDate, helsinkiToday, shiftMonth, weekdayWeights } from "../src/lib/raid-calendar.ts";

const guild = (id, name) => ({ _id: id, name, realm: "Kazzak" });
const night = (guildId, date) => ({ guildId, date, start: 0, end: 0, reportCode: "A", bosses: [] });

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
  assert.deepEqual([...entriesByDate(calendar, "2").keys()], ["2026-12-03"]);
});

test("busier weekdays get more width, and an empty month is even", () => {
  const weeks = calendarWeeks("2026-12");
  const calendar = { guilds: [guild("1", "A"), guild("2", "B")], nights: [night("1", "2026-12-03"), night("2", "2026-12-03"), night("1", "2026-12-06")] };
  assert.deepEqual(weekdayWeights(weeks, entriesByDate(calendar)), [1, 1, 1, 2, 1, 1, 1.5]);
  assert.deepEqual(weekdayWeights(weeks, new Map()), [1, 1, 1, 1, 1, 1, 1]);
});
