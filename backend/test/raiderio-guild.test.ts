import assert from "node:assert/strict";
import test from "node:test";

test("guild lookups distinguish missing guilds from transient errors and invalid responses", async (t) => {
  process.env.RAIDER_IO_API_KEY ||= "test";
  const { RaiderIOApiClient } = await import("../src/services/raiderio.service");
  const client = new RaiderIOApiClient();
  const responses = [
    new Response(JSON.stringify({ message: "Could not find requested guild" }), { status: 400 }),
    new Response(JSON.stringify({ message: "Invalid fields" }), { status: 400 }),
    null,
    new Response(JSON.stringify({ raid_rankings: {} })),
    new Response(JSON.stringify({ raid_progression: {}, raid_rankings: {} })),
  ];
  t.mock.method(client as any, "rateLimitedFetch", async () => responses.shift());
  const fetchGuild = () => client.fetchGuildProgressionAndRankings("eu", "stormreaver", "Example");
  assert.equal((await fetchGuild()).progression, null);
  await assert.rejects(fetchGuild(), /400/);
  await assert.rejects(fetchGuild(), /response/);
  await assert.rejects(fetchGuild(), /progression/);
  assert.deepEqual((await fetchGuild()).progression, {});
});
