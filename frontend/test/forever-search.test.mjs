import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const load = (file, require) => {
  const exports = {};
  const source = readFileSync(new URL(`../src/lib/${file}`, import.meta.url), "utf8");
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports, require });
  return exports;
};
const api = load("forever-api.ts");
const { foreverSearchTarget, foreverSearchPage } = load("forever-search.ts", name => name === "./forever-api" ? api : {});

const character = { id: "id1", region: "eu", slug: "hávi-hávi", name: "Hávi Hávi" };
const guild = { _id: "g1", region: "eu", slug: "murtumaton", name: "Murtumaton" };
const results = (characters, guilds, totals = { characters: characters.length, guilds: guilds.length }) => ({ characters, guilds, totals });

test("Enter opens the only match directly", () => {
  assert.equal(foreverSearchTarget("hávi", results([character], [])), "/forever/characters/h%C3%A1vi-h%C3%A1vi");
  assert.equal(foreverSearchTarget("murtu", results([], [guild])), "/forever/guilds/murtumaton");
  assert.equal(foreverSearchTarget("x", results([{ ...character, region: "us" }], [])), "/forever/characters/id1", "other regions keep the ID");
});

test("Enter opens the results page for several matches, none, or an unknown answer", () => {
  assert.equal(foreverSearchTarget("m", results([character], [guild])), "/forever/search?q=m");
  assert.equal(foreverSearchTarget("m", results([character], [], { characters: 7, guilds: 0 })), "/forever/search?q=m", "totals count, not just the shown rows");
  assert.equal(foreverSearchTarget("zz", results([], [])), "/forever/search?q=zz");
  assert.equal(foreverSearchTarget("a b&c", null), "/forever/search?q=a%20b%26c");
  assert.equal(foreverSearchPage("Ä"), "/forever/search?q=%C3%84");
});
