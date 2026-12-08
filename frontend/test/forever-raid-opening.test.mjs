import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const exports = {};
const source = readFileSync(new URL("../src/lib/forever-api.ts", import.meta.url), "utf8");
runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports, Intl, Date, Number });
const { foreverDaysUntil } = exports;

// The first Forever raids open at 23:00 UTC on 9 December, which is 01:00 on 10 December in Finland.
const opens = "2026-12-09T23:00:00Z";
const at = (iso) => Date.parse(iso);

test("counts calendar days to the opening in Finnish time", () => {
  assert.equal(foreverDaysUntil(opens, at("2026-12-08T08:00:00Z")), 2);
  assert.equal(foreverDaysUntil(opens, at("2026-12-09T08:00:00Z")), 1);
  // 00:30 on 9 December in Finland is still one day before the opening night.
  assert.equal(foreverDaysUntil(opens, at("2026-12-08T22:30:00Z")), 1);
  // 00:30 on 10 December in Finland: the raid opens later the same day.
  assert.equal(foreverDaysUntil(opens, at("2026-12-09T22:30:00Z")), 0);
});
