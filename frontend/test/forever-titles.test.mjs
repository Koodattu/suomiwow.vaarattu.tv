import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const exports = {};
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
runInNewContext(ts.transpileModule(read("../src/lib/seo.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, {
  exports, URL, URLSearchParams, decodeURIComponent, process: { env: {} },
  require: name => name.endsWith(".json") ? JSON.parse(read(`../messages/${name.split("/").at(-1)}`)) : {},
});

test("Forever character and guild pages are titled by name, others by section", () => {
  const title = path => exports.getPageMetadata(path, "en").title;
  assert.equal(title("/forever/characters/yorito-archmage"), "Yorito Archmage · Forever");
  assert.equal(title("/forever/guilds/n%C3%A4%C3%A4t%C3%A4-mafia"), "Näätä Mafia · Forever");
  assert.equal(title("/forever/guilds"), "Forever · Guilds");
  assert.equal(title("/forever/guilds/0123456789abcdef01234567"), "Forever · Guilds");
  assert.equal(typeof title("/forever/guilds/%E0%A4%A"), "string");
});
