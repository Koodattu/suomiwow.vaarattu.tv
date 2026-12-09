import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const exports = {};
const source = readFileSync(new URL("../src/lib/forever-level-axis.ts", import.meta.url), "utf8");
runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports });
const { levelAxisBreak } = exports;

const plain = value => JSON.parse(JSON.stringify(value));
// 58 ordinary levels between 150 and 600, with a crowd of new characters at 1 and the level cap at 60.
const levels = (first, last) => [first, ...Array.from({ length: 58 }, (_, index) => index === 9 ? 600 : 150 + index * 3), last];

test("the axis is cut below the levels that tower over the rest", () => {
  assert.deepEqual(plain(levelAxisBreak(levels(1100, 6081))), { ceiling: 800, ticks: [0, 200, 400, 600, 800] });
});

test("an even spread keeps one scale", () => {
  assert.equal(levelAxisBreak(levels(400, 500)), null);
});

test("a level only slightly above the ordinary ceiling is not worth cutting", () => {
  assert.equal(levelAxisBreak(levels(1100, 900)), null, "1100 is more than four times the median but under twice the ceiling");
});

test("an empty distribution has nothing to cut", () => {
  assert.equal(levelAxisBreak(new Array(60).fill(0)), null);
});

test("small counts still get whole-number ticks", () => {
  assert.deepEqual(plain(levelAxisBreak([1, 2, 1, 2, 30])), { ceiling: 3, ticks: [0, 1, 2, 3] });
});
