import assert from "node:assert/strict";
import test from "node:test";
import { level60Placing } from "../src/features/forever/forever-leaderboard";

const ranked = [
  { _id: "a", rank: 1, level: 60, estimatedLevel60At: new Date("2026-11-10T08:00:00Z"), lastLevelAt: new Date("2026-11-12T08:00:00Z") },
  { _id: "b", rank: 2, level: 60, lastLevelAt: "2026-11-11T09:30:00.000Z" },
  { _id: "c", rank: 3, level: 59, lastLevelAt: "2026-11-09T09:30:00.000Z" },
];

test("a level-60 character's placing counts only characters who reached 60 and prefers the estimated finish time", () => {
  assert.deepEqual(level60Placing(ranked, "a"), { rank: 1, total: 2, at: "2026-11-10T08:00:00.000Z" });
  assert.deepEqual(level60Placing(ranked, "b"), { rank: 2, total: 2, at: "2026-11-11T09:30:00.000Z" });
});

test("characters below 60 or missing from the leaderboard have no placing", () => {
  assert.equal(level60Placing(ranked, "c"), null);
  assert.equal(level60Placing(ranked, "missing"), null);
});
