import assert from "node:assert/strict";
import test from "node:test";
import { calendarRange, collectRaidNights, markFirstKills } from "../src/services/raid-calendar.service";
import type { PullIdentity } from "../src/utils/fight-deduplication";

const december = { first: "2026-11-30", last: "2027-01-03" };
const pull = (timestamp: string, patch: Partial<PullIdentity> = {}): PullIdentity => ({
  reportCode: "A", fightId: Date.parse(timestamp), guildId: "tuju", zoneId: 53, encounterID: 3470, difficulty: 5,
  timestamp: new Date(timestamp), duration: 300_000, isKill: false, bossPercentage: 40, ...patch,
});
async function* stream(pulls: PullIdentity[]) { yield* pulls; }

test("a calendar page covers whole weeks from Monday to Sunday", () => {
  assert.deepEqual(calendarRange("2026-12"), december);
  assert.deepEqual(calendarRange("2027-02"), { first: "2027-02-01", last: "2027-02-28" });
});

test("pulls after midnight stay on the evening the raid started", async () => {
  const nights = await collectRaidNights(stream([pull("2026-12-03T20:00:00Z"), pull("2026-12-03T22:30:00Z"), pull("2026-12-04T17:00:00Z")]), december);
  assert.deepEqual(nights.map((night) => [night.date, night.bosses[0].pulls]), [["2026-12-03", 2], ["2026-12-04", 1]]);
  assert.equal(nights[0].end, Date.parse("2026-12-03T22:35:00Z"));
});

test("two recordings of one pull count once and the fuller report is linked", async () => {
  const nights = await collectRaidNights(stream([
    pull("2026-12-03T18:00:00Z", { reportCode: "SHORT", fightId: 1 }),
    pull("2026-12-03T18:00:00.400Z", { reportCode: "FULL", fightId: 1 }),
    pull("2026-12-03T18:20:00Z", { reportCode: "FULL", fightId: 2, isKill: true, bossPercentage: 0 }),
  ]), december);
  assert.equal(nights.length, 1);
  assert.equal(nights[0].reportCode, "FULL");
  assert.deepEqual(nights[0].bosses, [{ id: 3470, difficulty: 5, pulls: 2, kills: 1 }]);
});

test("guilds, bosses and difficulties stay separate, and days outside the page are left out", async () => {
  const nights = await collectRaidNights(stream([
    pull("2026-11-29T18:00:00Z"),
    pull("2026-12-06T18:00:00Z", { difficulty: 4, encounterID: 3445 }),
    pull("2026-12-06T18:10:00Z"),
    pull("2026-12-06T18:15:00Z", { guildId: "other", reportCode: "B" }),
  ]), december);
  assert.deepEqual(nights.map((night) => [night.guildId, night.bosses.map((boss) => [boss.id, boss.difficulty])]),
    [["tuju", [[3445, 4], [3470, 5]]], ["other", [[3470, 5]]]]);
});

test("only the night of a guild's first Mythic kill is marked", async () => {
  const kill = { isKill: true, bossPercentage: 0 };
  const nights = await collectRaidNights(stream([
    pull("2026-12-03T18:00:00Z", { ...kill, difficulty: 4 }),
    pull("2026-12-03T22:30:00Z", kill), // 00:30 in Helsinki: still the evening of the 3rd
    pull("2026-12-03T22:40:00Z", { ...kill, guildId: "other", reportCode: "B" }),
    pull("2026-12-06T18:00:00Z", kill),
    pull("2026-12-06T18:30:00Z", { ...kill, encounterID: 3513 }),
  ]), december);
  const progress = (bossId: number, firstKillTime: string, difficulty = "mythic") => [{ difficulty, bosses: [{ bossId, firstKillTime: new Date(firstKillTime) }] }];
  markFirstKills(nights, [
    { _id: "tuju", progress: [...progress(3470, "2026-12-03T22:30:00Z"), ...progress(3470, "2026-12-06T18:00:00Z", "heroic")], lairProgress: progress(3513, "2026-12-06T18:30:00Z") },
    { _id: "other", progress: progress(3470, "2026-10-01T18:00:00Z") },
  ] as unknown as Parameters<typeof markFirstKills>[1]);
  const marked = nights.flatMap((night) => night.bosses.filter((boss) => boss.firstKill).map((boss) => [night.guildId, night.date, boss.id, boss.difficulty]));
  assert.deepEqual(marked, [["tuju", "2026-12-03", 3470, 5], ["tuju", "2026-12-06", 3513, 5]]);
});
