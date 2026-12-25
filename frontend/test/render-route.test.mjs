import assert from "node:assert/strict";
import test from "node:test";
import { GET } from "../src/app/api/ccg/render/route.ts";

const image = (url) => { const nextUrl = new URL("http://localhost/api/ccg/render"); nextUrl.searchParams.set("url", url); return GET({ nextUrl }); };

test("Forever renders are fetched anew and kept an hour; collectible renders keep for a month", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("png", { headers: { "content-type": "image/png" } }));
  const forever = await image("https://render.worldofwarcraft.com/forever-eu/character/6856/28/3181084-main-raw.png?v=1798218000");
  assert.match(forever.headers.get("cache-control"), /max-age=3600\b/);
  assert.equal(fetch.mock.calls[0].arguments[0].search, "?v=1798218000");
  assert.equal(fetch.mock.calls[0].arguments[1].cache, "no-store");
  const retail = await image("https://render.worldofwarcraft.com/eu/character/kazzak/1/1-main-raw.png");
  assert.match(retail.headers.get("cache-control"), /max-age=2592000\b/);
  assert.equal(fetch.mock.calls[1].arguments[1].next.revalidate, 2592000);
});
