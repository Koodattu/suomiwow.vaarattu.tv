import assert from "node:assert/strict";
import test from "node:test";
import { mergeLogKills, parseLogReport, type LogKill } from "../src/features/forever/forever-log-kills";

const start = Date.parse("2026-12-09T23:00:00Z"), MINUTE = 60_000;

test("a report's raid kills name the boss and every player, whatever Warcraft Logs calls them", () => {
  const kills = parseLogReport("abc", { startTime: start, masterData: { actors: [
    { id: 1, name: "Väijy Myrkkynen" }, { id: 2, name: "De Coil" }, { id: 3, name: "Multiple Players!" }] },
  fights: [
    { id: 7, encounterID: 3490, endTime: 5 * MINUTE, friendlyPlayers: [1, 2, 2, 99, null] },
    { id: 10, encounterID: 3488, endTime: 7 * MINUTE, friendlyPlayers: [1, 2] },
    { id: 8, encounterID: 10329, endTime: 6 * MINUTE, friendlyPlayers: [1] },
    { id: 9, encounterID: 251084, endTime: 900 * MINUTE, friendlyPlayers: [1] }] }, start + 10 * MINUTE);
  assert.deepEqual(kills, [{ report: "abc", fight: 7, bossKey: "barrow-deeps:sonya darkhallow", at: new Date(start + 5 * MINUTE),
    players: [{ slug: "väijy-myrkkynen" }, { slug: "de-coil" }] },
    { report: "abc", fight: 10, bossKey: "barrow-deeps:umbrinoth", at: new Date(start + 7 * MINUTE),
      players: [{ slug: "väijy-myrkkynen" }, { slug: "de-coil" }] }], "dungeon bosses and kills from the future are left out");
});

const group = (prefix: string, size = 10) => Array.from({ length: size }, (_, index) => ({ slug: `${prefix}-${index}`, guildSlug: "kilta" }));
const kill = (report: string, seconds: number, players: LogKill["players"], bossKey = "barrow-deeps:chillhowl"): LogKill =>
  ({ report, fight: 1, bossKey, at: new Date(start + seconds * 1000), players });

test("two raiders' logs of one kill are one kill, even when their clocks differ", () => {
  // The two Darksun logs of Bandalar on 9 December 2026 were 134 seconds apart.
  const merged = mergeLogKills([kill("late", 134, group("a")), kill("early", 0, group("a").slice(0, 9))]);
  assert.deepEqual(merged.map(entry => [entry.report, entry.at, entry.players.size]), [["early", start, 10]]);
});

test("two groups of one guild, another boss and next week's kill stay separate", () => {
  const merged = mergeLogKills([kill("one", 0, group("a")), kill("two", 60, group("b")), kill("one", 60, group("a"), "barrow-deeps:amethrax"),
    kill("three", 7 * 86_400, group("a"))]);
  assert.equal(merged.length, 4);
});
