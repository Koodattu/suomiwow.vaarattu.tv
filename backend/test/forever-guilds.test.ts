import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { Types } from "mongoose";
import { ForeverCharacter, ForeverGuild, ForeverWorker } from "../src/features/forever/forever.models";
import { foreverGuildsCache, publicGuilds, publicGuildDetail } from "../src/features/forever/forever-guilds";
import { ForeverLeaderboardCache, ForeverLeaderboardLease } from "../src/features/forever/forever-leaderboard.models";
import { mockSnapshotStorage } from "./helpers/snapshot-cache";
import { ForeverCharacterDetail, ForeverItem } from "../src/features/forever/forever-details.models";
import { foreverRaidsCache } from "../src/features/forever/forever-raids";
import { foreverRecordsCache } from "../src/features/forever/forever-records";

const guildId = new Types.ObjectId();
const roster = ["alpha", "beta", "gamma"].map(slug => ({ region: "eu" as const, slug, name: slug, level: 20, className: "Mage", faction: "Alliance" }));
const guild = { _id: guildId, name: "Test Guild", region: "eu" as const, slug: "test-guild", roster, lastFetchedAt: new Date(),
  faction: "Alliance", ruleset: "Normal", proposedBy: "private-user", languageAssessment: { percent: 90 }, failures: 2 };
const characters = roster.map(member => ({ ...member, _id: new Types.ObjectId(), guild: { region: "eu", slug: guild.slug },
  ruleset: "Normal", sourceUpdatedAt: new Date() }));
const query = (value: unknown) => ({ select: () => ({ lean: async () => value }) });

function setupCache(t: TestContext) {
  mockSnapshotStorage(t, { cache: ForeverLeaderboardCache, leases: ForeverLeaderboardLease });
  t.mock.method(ForeverWorker, "findById", () => query({ leaderboardRevision: 0 }));
  t.after(() => foreverGuildsCache.stop());
}

test("public directory requires approved visible guilds and returns only summaries with Blizzard's faction and ruleset", async t => {
  setupCache(t);
  t.mock.method(ForeverGuild, "find", (filter: unknown) => {
    assert.deepEqual(filter, { status: "approved", hidden: { $ne: true } });
    return query([guild, { ...guild, _id: new Types.ObjectId(), region: "us", roster: [], faction: undefined, ruleset: undefined }]);
  });
  t.mock.method(ForeverCharacter, "find", () => { throw new Error("Members are not needed to classify a guild"); });
  const result = await publicGuilds();
  assert.equal(result.guilds.length, 2);
  assert.equal(result.guilds[0].ruleset, "Normal");
  assert.equal(result.guilds[0].faction, "Alliance");
  assert.equal(result.guilds[0].rosterCount, 3);
  assert.equal(result.guilds[1].ruleset, null, "not read from Blizzard yet");
  assert.equal(result.guilds[1].faction, null);
  assert.deepEqual(Object.keys(result.guilds[0]).sort(), ["_id", "name", "region", "slug", "rosterCount", "lastFetchedAt", "faction", "ruleset", "level60", "crest"].sort());
});

test("empty directory does not query character profiles", async t => {
  setupCache(t);
  t.mock.method(ForeverGuild, "find", () => query([]));
  t.mock.method(ForeverCharacter, "find", () => { throw new Error("Unexpected profile query"); });
  assert.deepEqual(await publicGuilds(), { guilds: [] });
});

test("public roster includes untracked members without exposing admin fields", async t => {
  setupCache(t);
  t.after(() => Promise.all([foreverRaidsCache.stop(), foreverRecordsCache.stop()]));
  t.mock.method(ForeverCharacterDetail, "find", () => query([]));
  t.mock.method(ForeverItem, "find", () => query([]));
  t.mock.method(ForeverGuild, "findOne", (filter: unknown) => {
    assert.deepEqual(filter, { status: "approved", hidden: { $ne: true }, _id: guildId });
    return query({ ...guild, roster: [...roster, { ...roster[0], slug: "untracked" }] });
  });
  t.mock.method(ForeverGuild, "find", () => query([])); // Existing character visibility policy.
  t.mock.method(ForeverCharacter, "find", (filter: Record<string, unknown>) => {
    assert.equal(filter.status, "tracked"); assert.equal(filter.region, "eu");
    return query(characters);
  });
  const result = await publicGuildDetail(guildId);
  assert.equal(result.roster.length, 4);
  assert.equal(result.roster[0].characterId, String(characters[0]._id));
  assert.equal(result.roster[3].characterId, null);
  assert.equal(result.ruleset, "Normal");
  assert.equal(result.armoryUrl, "https://worldofwarcraft.blizzard.com/en-gb/forever/eu/armory/guild/test-guild");
  assert.equal("proposedBy" in result, false);
  assert.equal("languageAssessment" in result, false);
  assert.equal("failures" in result, false);
  const { raids, ...overview } = result.overview;
  assert.deepEqual(overview, { level60: 0, classes60: [], averageItemLevel: null, gearedMembers: 0, topGeared: [], recentKills: [] });
  assert.deepEqual(raids.map(raid => [raid.instance, raid.killed, raid.bosses.length]), [["Barrow Deeps", 0, 8], ["Hyjal Summit", 0, 13], ["Onyxia's Lair", 0, 1]],
    "current raids are listed before anyone has a kill");
});

test("hidden, unapproved and missing guilds cannot be opened, and say why", async t => {
  let stored: { status: string; hidden?: boolean } | null = null;
  t.mock.method(ForeverGuild, "findOne", (filter: Record<string, unknown>) => {
    if (filter.status === undefined) { assert.deepEqual(filter, { _id: guildId }); return query(stored); }
    assert.equal(filter.status, "approved"); assert.deepEqual(filter.hidden, { $ne: true });
    return query(null);
  });
  t.mock.method(ForeverCharacter, "find", () => { throw new Error("Unexpected roster query"); });
  stored = { status: "rejected", hidden: true };
  await assert.rejects(publicGuildDetail(guildId), { code: "guild_not_finnish", status: 404 }, "rejected guilds are not Finnish");
  for (const state of [null, { status: "proposed" }, { status: "pending" }, { status: "paused", hidden: true }, { status: "approved", hidden: true }]) {
    stored = state;
    await assert.rejects(publicGuildDetail(guildId), { code: "guild_not_tracked", status: 404 }, JSON.stringify(state));
  }
  await assert.rejects(publicGuildDetail("x".repeat(500)), { code: "not_found", status: 404 }, "not a guild name at all");
});
