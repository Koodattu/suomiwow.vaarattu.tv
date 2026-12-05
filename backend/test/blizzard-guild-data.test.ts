import assert from "node:assert/strict";
import test from "node:test";

test("guild data requests use the realm's slug, not its display name", async () => {
  const previousClientId = process.env.BLIZZARD_CLIENT_ID;
  const previousClientSecret = process.env.BLIZZARD_CLIENT_SECRET;
  process.env.BLIZZARD_CLIENT_ID = "test-client";
  process.env.BLIZZARD_CLIENT_SECRET = "test-secret";
  const { BlizzardApiClient } = await import("../src/services/blizzard.service");
  const client = new BlizzardApiClient() as any;
  const requestedUrls: string[] = [];

  try {
    // Stop after the request: the crest images it would look up next need a database.
    client.makeAuthenticatedRequest = async (url: string) => {
      requestedUrls.push(url);
      throw new Error("Blizzard API request failed: Request failed with status 404: Not Found");
    };

    for (const realm of ["Tarren Mill", "tarren mill", "Lightning's Blade", "Defias Brotherhood", "stormreaver"]) {
      assert.equal(await client.getGuildData("Käytii Vähä Kattelee", realm, "EU"), null);
    }

    assert.deepEqual(requestedUrls.map((url) => new URL(url).pathname), [
      "/data/wow/guild/tarren-mill/k%C3%A4ytii-v%C3%A4h%C3%A4-kattelee",
      "/data/wow/guild/tarren-mill/k%C3%A4ytii-v%C3%A4h%C3%A4-kattelee",
      "/data/wow/guild/lightnings-blade/k%C3%A4ytii-v%C3%A4h%C3%A4-kattelee",
      "/data/wow/guild/defias-brotherhood/k%C3%A4ytii-v%C3%A4h%C3%A4-kattelee",
      "/data/wow/guild/stormreaver/k%C3%A4ytii-v%C3%A4h%C3%A4-kattelee",
    ]);
  } finally {
    if (previousClientId === undefined) delete process.env.BLIZZARD_CLIENT_ID;
    else process.env.BLIZZARD_CLIENT_ID = previousClientId;
    if (previousClientSecret === undefined) delete process.env.BLIZZARD_CLIENT_SECRET;
    else process.env.BLIZZARD_CLIENT_SECRET = previousClientSecret;
  }
});
