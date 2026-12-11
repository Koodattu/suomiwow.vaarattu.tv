import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const exports = {};
const source = readFileSync(new URL("../src/lib/forever-api.ts", import.meta.url), "utf8");
runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports });
const { foreverRaiderIoUrl, foreverWarcraftLogsCharacterUrl, foreverGuildPath } = exports;

test("Raider.IO links follow Forever's region/ruleset/full-name format", () => {
  assert.equal(foreverRaiderIoUrl("characters", { region: "eu", ruleset: "Normal", name: "Hávi Hávi" }),
    "https://forever.raiderio.com/characters/eu/normal/H%C3%A1vi%20H%C3%A1vi");
  assert.equal(foreverRaiderIoUrl("characters", { region: "eu", ruleset: "PvP", name: "Deimi Hunu" }), "https://forever.raiderio.com/characters/eu/pvp/Deimi%20Hunu");
  assert.equal(foreverRaiderIoUrl("characters", { region: "eu", ruleset: " Self Found ", name: "Sisu Sus" }), "https://forever.raiderio.com/characters/eu/self-found/Sisu%20Sus",
    "spaces in a ruleset become dashes; other letters are kept");
  assert.equal(foreverRaiderIoUrl("characters", { region: "eu", ruleset: undefined, name: "Deimi Hunu" }), null, "no link without a known ruleset");
  assert.equal(foreverRaiderIoUrl("guilds", { region: "eu", ruleset: "Roleplay PvP", name: "Höbsistä Öljy" }),
    "https://forever.raiderio.com/guilds/eu/roleplay-pvp/H%C3%B6bsist%C3%A4%20%C3%96ljy");
});

test("Warcraft Logs character links follow the same format", () => {
  assert.equal(foreverWarcraftLogsCharacterUrl({ region: "eu", ruleset: "Roleplay PvP", name: "Hávi Hávi" }),
    "https://forever.warcraftlogs.com/character/eu/roleplay-pvp/H%C3%A1vi%20H%C3%A1vi");
  assert.equal(foreverWarcraftLogsCharacterUrl({ region: "eu", ruleset: null, name: "Zei Jr" }), null, "no link without a known ruleset");
});

test("EU guild paths use the name slug and other regions keep the ID", () => {
  assert.equal(foreverGuildPath({ region: "eu", slug: "karhun-keskikohta", _id: "abc" }), "/forever/guilds/karhun-keskikohta");
  assert.equal(foreverGuildPath({ region: "us", slug: "same-name", _id: "abc" }), "/forever/guilds/abc");
});

test("gear opens Wowhead's Forever item page", () => {
  assert.equal(exports.foreverWowheadItemUrl(16720), "https://www.wowhead.com/forever/item=16720");
});
