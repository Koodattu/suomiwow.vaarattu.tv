import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const exports = {};
const source = readFileSync(new URL("../src/lib/forever-guilds.ts", import.meta.url), "utf8");
runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports, URLSearchParams });
const { filterForeverGuilds, filterForeverRoster, emptyGuildFilters, readGuildDirectoryQuery, guildDirectoryQuery } = exports;
const guilds = [
  { _id: "1", name: "Näätä [EU]", rosterCount: 20, ruleset: "Normal", faction: "Alliance" },
  { _id: "2", name: "Alpha", rosterCount: 50, ruleset: "Hardcore", faction: "Horde" },
  { _id: "3", name: "Beta", rosterCount: 50, ruleset: "Normal", faction: "Horde" },
  { _id: "4", name: "Zulu", rosterCount: 0, ruleset: null, faction: null },
].map(guild => ({ ...guild, lastFetchedAt: "2026-11-16T10:00:00Z" }));
const ids = values => Array.from(values, value => value._id);

test("guild search is literal, Unicode-normalized and combined with faction/ruleset filters", () => {
  assert.deepEqual(ids(filterForeverGuilds(guilds, { search: "  NA\u0308A\u0308TA\u0308 [eu] ", faction: "Alliance", ruleset: "Normal" }, "sizeDesc", "fi")), ["1"]);
  assert.deepEqual(ids(filterForeverGuilds(guilds, { search: "", faction: "Horde", ruleset: "Normal" }, "sizeDesc", "en")), ["3"]);
  assert.equal(filterForeverGuilds(guilds, { search: "missing", faction: "", ruleset: "" }, "sizeDesc", "en").length, 0);
  assert.deepEqual(ids(filterForeverGuilds(guilds, { search: "", faction: "unknown", ruleset: "unknown" }, "sizeDesc", "en")), ["4"]);
});

test("guild sorting supports both size/name directions with deterministic ties and no mutation", () => {
  for (const [sort, expected] of [["sizeDesc", ["2", "3", "1", "4"]], ["sizeAsc", ["4", "1", "2", "3"]],
    ["nameAsc", ["2", "3", "1", "4"]], ["nameDesc", ["4", "1", "3", "2"]]]) {
    assert.deepEqual(ids(filterForeverGuilds(guilds, emptyGuildFilters, sort, "fi")), expected);
  }
  assert.deepEqual(ids(guilds), ["1", "2", "3", "4"]);
});

test("roster search and level/name sorting retain untracked members and place unknown levels last", () => {
  const roster = [{ name: "Zulu", slug: "z", level: 60 }, { name: "Alpha", slug: "a", level: 12 }, { name: "Beta", slug: "b", level: null }];
  const names = (search, sort) => Array.from(filterForeverRoster(roster, search, sort, "en"), member => member.name);
  assert.deepEqual(names("", "levelDesc"), ["Zulu", "Alpha", "Beta"]);
  assert.deepEqual(names("", "levelAsc"), ["Alpha", "Zulu", "Beta"]);
  assert.deepEqual(names("", "nameAsc"), ["Alpha", "Beta", "Zulu"]);
  assert.deepEqual(names("", "nameDesc"), ["Zulu", "Beta", "Alpha"]);
  assert.deepEqual(names(" ALPHA ", "levelDesc"), ["Alpha"]);
  assert.deepEqual(roster.map(member => member.name), ["Zulu", "Alpha", "Beta"]);
});

test("unknown roster sizes sort after known sizes, including confirmed empty guilds", () => {
  const data = [...guilds, { ...guilds[0], _id: "5", name: "Awaiting roster", lastFetchedAt: null, rosterCount: 0 }];
  assert.deepEqual(ids(filterForeverGuilds(data, emptyGuildFilters, "sizeAsc", "en")), ["4", "1", "2", "3", "5"]);
  assert.deepEqual(ids(filterForeverGuilds(data, emptyGuildFilters, "sizeDesc", "en")), ["2", "3", "1", "4", "5"]);
});

test("directory URLs preserve all browsing choices for roster return links without accepting unrelated parameters", () => {
  const params = new URLSearchParams({ search: "Näätä & Co", ruleset: "Normal", faction: "Alliance", sort: "nameDesc", page: "3", redirect: "https://example.com" });
  const state = readGuildDirectoryQuery(params), saved = guildDirectoryQuery(state);
  assert.deepEqual(readGuildDirectoryQuery(new URLSearchParams(saved)), state);
  assert.equal(new URLSearchParams(saved).get("search"), "Näätä & Co");
  assert.equal(new URLSearchParams(saved).has("redirect"), false);
  assert.equal(guildDirectoryQuery(readGuildDirectoryQuery(new URLSearchParams())), "");
  for (const value of ["0", "-1", "NaN", "2.5", "99999999999"]) {
    assert.equal(readGuildDirectoryQuery(new URLSearchParams({ page: value, sort: "invalid" })).page, 1);
    assert.equal(readGuildDirectoryQuery(new URLSearchParams({ page: value, sort: "invalid" })).sort, "sizeDesc");
  }
});

test("guild translations cover the same keys in both maintained languages", () => {
  const read = locale => JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), "utf8")).forever.guilds;
  assert.deepEqual(Object.keys(read("en")).sort(), Object.keys(read("fi")).sort());
  assert.deepEqual(Object.keys(read("en").sorts).sort(), Object.keys(read("fi").sorts).sort());
});

test("guilds sort by level 60s, gear and current raid progress, with unknown gear last", () => {
  const data = [
    { _id: "a", name: "A", level60: 5, averageItemLevel: 58.2, progress: [2, 0, 0] },
    { _id: "b", name: "B", level60: 12, averageItemLevel: null, progress: [0, 0, 0] },
    { _id: "c", name: "C", level60: 12, averageItemLevel: 60.1, progress: [2, 1, 0] },
  ].map(guild => ({ ...guild, rosterCount: 10, lastFetchedAt: "2026-11-16T10:00:00Z" }));
  assert.deepEqual(ids(filterForeverGuilds(data, emptyGuildFilters, "level60Desc", "en")), ["b", "c", "a"]);
  assert.deepEqual(ids(filterForeverGuilds(data, emptyGuildFilters, "itemLevelDesc", "en")), ["c", "a", "b"]);
  assert.deepEqual(ids(filterForeverGuilds(data, emptyGuildFilters, "progressDesc", "en")), ["c", "a", "b"]);
});

test("roster filters by class and sorts by item level with ungeared members last", () => {
  const roster = [
    { name: "Mage", slug: "m", level: 60, className: "Mage", itemLevel: 59 },
    { name: "Priest", slug: "p", level: 60, className: "Priest", itemLevel: 61 },
    { name: "Low", slug: "l", level: 30, className: "Mage", itemLevel: null },
  ];
  assert.deepEqual(Array.from(filterForeverRoster(roster, "", "itemLevelDesc", "en"), member => member.slug), ["p", "m", "l"]);
  assert.deepEqual(Array.from(filterForeverRoster(roster, "", "levelDesc", "en", "Mage"), member => member.slug), ["m", "l"]);
});

test("guilds sort by weekly activity, new level 60s and founding date, with unknown founding dates last", () => {
  const data = [
    { _id: "a", name: "A", active7d: 4, new60: 2, foundedAt: "2026-05-01T00:00:00Z" },
    { _id: "b", name: "B", active7d: 9, new60: 0, foundedAt: null },
    { _id: "c", name: "C", active7d: 4, new60: 5, foundedAt: "2026-02-10T00:00:00Z" },
    { _id: "d", name: "D", active7d: 0, new60: 2, foundedAt: null },
  ].map(guild => ({ ...guild, rosterCount: 10, lastFetchedAt: "2026-11-16T10:00:00Z" }));
  assert.deepEqual(ids(filterForeverGuilds(data, emptyGuildFilters, "activeDesc", "en")), ["b", "a", "c", "d"]);
  assert.deepEqual(ids(filterForeverGuilds(data, emptyGuildFilters, "new60Desc", "en")), ["c", "a", "d", "b"]);
  assert.deepEqual(ids(filterForeverGuilds(data, emptyGuildFilters, "foundedAsc", "en")), ["c", "a", "b", "d"]);
});

test("the roster sorts by guild rank, Guild Master first, with unranked members last and ties by level", () => {
  const roster = [{ name: "Officer", slug: "o", level: 40, rank: 1 }, { name: "Nobody", slug: "n", level: 60, rank: null },
    { name: "Master", slug: "m", level: 30, rank: 0 }, { name: "Veteran", slug: "v", level: 60, rank: 1 }];
  assert.deepEqual(Array.from(filterForeverRoster(roster, "", "rankAsc", "en"), member => member.name), ["Master", "Veteran", "Officer", "Nobody"]);
});
