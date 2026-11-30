import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/forever-character-preview.ts", import.meta.url), "utf8");
const exports = {};
runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports });
const { foreverCharacterPreview } = exports;

const board = { characters: [{ _id: "c1", region: "eu", slug: "hávi", name: "Hávi", level: 60, className: "Mage", race: "Human", faction: "Alliance",
  ruleset: "Normal", avatarUrl: null, guild: { name: "Kilta", slug: "kilta", region: "eu" }, history: [{ level: 1 }] }] };
const hub = { milestones: [{ name: "Hávi", slug: "hávi", className: "Mage", observedAt: "2026-11-29T10:00:00Z" }] };
const guildPage = { slug: "hávi", name: "A guild named like her", roster: [{ region: "eu", slug: "roster-only", name: "Roster", level: 42, className: "Rogue", characterId: "c9" }] };

test("the page opens with the most complete row any loaded list holds, including its guild", () => {
  const preview = JSON.parse(JSON.stringify(foreverCharacterPreview([hub, board, guildPage], "hávi")));
  assert.deepEqual(preview, { _id: "c1", region: "eu", slug: "hávi", name: "Hávi", level: 60, className: "Mage", race: "Human",
    faction: "Alliance", ruleset: "Normal", guild: { name: "Kilta", slug: "kilta", region: "eu" } });
});

test("rows linked by ID are found, and guild objects that share a slug are not mistaken for characters", () => {
  assert.equal(foreverCharacterPreview([guildPage], "c9").name, "Roster");
  assert.equal(foreverCharacterPreview([guildPage], "hávi"), undefined);
});

test("slug addresses only match EU characters, and unknown characters have no preview", () => {
  const us = { rows: [{ id: "u1", region: "us", slug: "hávi", name: "US Hávi", className: "Priest", level: 60 }] };
  assert.equal(foreverCharacterPreview([us], "hávi"), undefined);
  assert.equal(foreverCharacterPreview([us], "u1").name, "US Hávi");
  assert.equal(foreverCharacterPreview([board, undefined, null], "someone-else"), undefined);
});
