import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { QueryClient } from "@tanstack/query-core";
import ts from "typescript";

const exports = {};
const source = readFileSync(new URL("../src/lib/cached-then-fresh.ts", import.meta.url), "utf8");
runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports });
const { showCachedThenFresh } = exports;

const key = ["pickems", "details", "season-2", "guest"];

// A query whose server returns each of `responses` in turn, and a record of what the page was shown.
function setup(responses, staleTime = 30_000) {
  const client = new QueryClient();
  const shown = [];
  let requests = 0;
  const options = {
    queryKey: key,
    queryFn: async () => {
      const response = responses[Math.min(requests++, responses.length - 1)];
      if (response instanceof Error) throw response;
      return structuredClone(response);
    },
    staleTime,
  };
  const show = () => showCachedThenFresh(client, options, (data, fromCache) => shown.push([data.entries, fromCache]));
  return { client, shown, show, requests: () => requests };
}

test("without cached details the page waits for the server's copy", async () => {
  const query = setup([{ entries: 132 }]);
  await query.show();
  assert.deepEqual(query.shown, [[132, false]]);
  assert.equal(query.requests(), 1);
});

test("details opened again while fresh are shown from the cache without a request", async () => {
  const query = setup([{ entries: 132 }]);
  await query.show();
  query.shown.length = 0;
  await query.show();
  assert.deepEqual(query.shown, [[132, true]]);
  assert.equal(query.requests(), 1);
});

test("older cached details are shown at once and replaced only when the server's copy differs", async () => {
  const unchanged = setup([{ entries: 132 }], 0);
  await unchanged.show();
  unchanged.shown.length = 0;
  await unchanged.show();
  assert.deepEqual(unchanged.shown, [[132, true]]);
  assert.equal(unchanged.requests(), 2);

  const changed = setup([{ entries: 132 }, { entries: 133 }], 0);
  await changed.show();
  changed.shown.length = 0;
  await changed.show();
  assert.deepEqual(changed.shown, [[132, true], [133, false]]);
});

test("a failed refresh rejects after the cached details were shown", async () => {
  const query = setup([{ entries: 132 }, new Error("backend down")], 0);
  await query.show();
  query.shown.length = 0;
  await assert.rejects(query.show(), /backend down/);
  assert.deepEqual(query.shown, [[132, true]]);
});
