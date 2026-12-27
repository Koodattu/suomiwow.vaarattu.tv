import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// Each query option builder is replaced by one that reports its name and arguments.
const named = names => Object.fromEntries(names.map(name => [name, (...args) => [name, ...args]]));
const modules = {
  "./forever-api": {
    foreverRouteIdentity: segment => decodeURIComponent(segment),
    readForeverCharacterBoard: requested => ["mounts", "leveling"].includes(requested) ? requested : "itemLevel",
  },
  "./forever-leveling-query": {
    ...named(["foreverLevelingOptions"]),
    readForeverLevelingRequest: get => ({ filters: `leveling ${get("race")}`, page: Number(get("page") ?? 1) }),
  },
  "./forever-namegame-query": {
    ...named(["namegameOptions", "namegameOverviewOptions"]),
    readNamegameRequest: get => ({ expanded: get("view") === "all", filters: "namegame filters", page: 1 }),
  },
  "./forever-queries": {
    ...named(["foreverAnalyticsOptions", "foreverBestGearedOptions", "foreverCharacterOptions", "foreverGuildDirectoryOptions", "foreverGuildOptions",
      "foreverHubOptions", "foreverRaidsOptions", "foreverRecordsOptions"]),
    INITIAL_ANALYTICS_REQUEST: "today",
    readForeverRecordsRequest: get => ({ request: `records ${get("board")}` }),
  },
  "./forever-search": { ...named(["foreverSearchOptions"]), foreverSearchTerm: q => (q ?? "").trim(), RESULTS_LIMIT: 50 },
};
const exports = {};
const source = readFileSync(new URL("../src/lib/forever-page-queries.ts", import.meta.url), "utf8");
runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText,
  { exports, require: name => modules[name] });
// Copied out of the module's own realm, so its arrays compare equal to these.
const queries = address => JSON.parse(JSON.stringify(exports.foreverPageQueries(new URL(address, "http://localhost"))));

test("each Forever section loads the data its page shows first", () => {
  assert.deepEqual(queries("/forever"), [["foreverHubOptions"], ["foreverBestGearedOptions"]]);
  assert.deepEqual(queries("/forever/analytics"), [["foreverAnalyticsOptions", "today"]]);
  assert.deepEqual(queries("/forever/guilds?faction=Horde"), [["foreverGuildDirectoryOptions"]]);
  assert.deepEqual(queries("/forever/raids?raid=hyjal-summit"), [["foreverRaidsOptions"]]);
  assert.deepEqual(queries("/forever/namegame"), [["namegameOverviewOptions"]]);
  assert.deepEqual(queries("/forever/namegame?view=all"), [["namegameOptions", "namegame filters", 1]]);
});

test("characters show leveling only when asked for, and a records board otherwise", () => {
  assert.deepEqual(queries("/forever/characters?board=mounts"), [["foreverRecordsOptions", "records mounts"]]);
  assert.deepEqual(queries("/forever/characters?board=unknown"), [["foreverRecordsOptions", "records unknown"]]);
  assert.deepEqual(queries("/forever/characters"), [["foreverRecordsOptions", "records null"]]);
  assert.deepEqual(queries("/forever/characters?board=leveling&race=Troll&page=3"), [["foreverLevelingOptions", "leveling Troll", 3]]);
});

test("profiles load by their decoded identity, and search only with a term", () => {
  assert.deepEqual(queries("/forever/characters/yorito-archmage"), [["foreverCharacterOptions", "yorito-archmage"]]);
  assert.deepEqual(queries("/forever/guilds/Ter%C3%A4s"), [["foreverGuildOptions", "Teräs"]]);
  assert.deepEqual(queries("/forever/search?q=%20puujalka%20"), [["foreverSearchOptions", "puujalka", 50]]);
  assert.deepEqual(queries("/forever/search?q=%20"), []);
});

test("unknown and deeper addresses load nothing", () => {
  assert.deepEqual(queries("/forever/unknown"), []);
  assert.deepEqual(queries("/forever/records/extra"), []);
  assert.deepEqual(queries("/forever/characters/yorito/extra"), []);
});
