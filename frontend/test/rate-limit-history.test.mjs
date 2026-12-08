import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const exports = {};
const source = readFileSync(new URL("../src/lib/rate-limit-history.ts", import.meta.url), "utf8");
runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, Date });
// Results come from the sandbox realm; copy them so deepEqual compares plain values.
const rateLimitChartPoints = (...args) => JSON.parse(JSON.stringify(exports.rateLimitChartPoints(...args)));

const sample = (at, pointsUsed) => ({ at, pointsUsed, pointsMax: 9000, requestsRemaining: 700, requestsLimit: 800 });

test("a missing bin breaks the line instead of bridging it", () => {
  const rows = rateLimitChartPoints([
    sample("2026-12-09T10:00:00Z", 100),
    sample("2026-12-09T10:05:00Z", 200),
    sample("2026-12-09T10:20:00Z", 300),
  ], 5);

  assert.deepEqual(rows.map((row) => [new Date(row.time).toISOString().slice(11, 16), row.pointsUsed]), [
    ["10:00", 100], ["10:05", 200], ["10:10", null], ["10:20", 300],
  ]);
  assert.equal(rows[2].requestsRemaining, null);
});

test("consecutive bins stay connected", () => {
  assert.equal(rateLimitChartPoints([sample("2026-12-09T10:00:00Z", 1), sample("2026-12-09T10:01:00Z", 2)], 1).length, 2);
  assert.deepEqual(rateLimitChartPoints([], 5), []);
});
