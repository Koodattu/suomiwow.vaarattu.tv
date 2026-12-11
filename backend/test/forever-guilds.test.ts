import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { Types } from "mongoose";
import { ForeverCharacter, ForeverGuild, ForeverWorker } from "../src/features/forever/forever.models";
import { foreverGuildsCache, publicGuilds, publicGuildDetail } from "../src/features/forever/forever-guilds";
import { ForeverLeaderboardCache, ForeverLeaderboardLease } from "../src/features/forever/forever-leaderboard.models";
import { mockSnapshotStorage } from "./helpers/snapshot-cache";
import { ForeverAccountSignal, ForeverCharacterDetail, ForeverItem, ForeverLogGuild, ForeverLogKill, ForeverTalentTree } from "../src/features/forever/forever-details.models";
import { foreverRaidsCache } from "../src/features/forever/forever-raids";
import { foreverRecordsCache } from "../src/features/forever/forever-records";
import { clearForeverVisibilityCache } from "../src/features/forever/forever-visibility";

const guildId = new Types.ObjectId();
const roster = ["alpha", "beta", "gamma"].map((slug, index) => ({ region: "eu" as const, slug, name: slug, level: 20, className: "Mage", faction: "Alliance",
  ...(index === 0 ? { rank: 0 } : {}) }));
const foundedAt = new Date("2026-03-01T12:00:00Z");
const guild = { _id: guildId, name: "Test Guild", region: "eu" as const, slug: "test-guild", roster, lastFetchedAt: new Date(), foundedAt,
  faction: "Alliance", ruleset: "Normal", proposedBy: "private-user", languageAssessment: { percent: 90 }, failures: 2 };
const characters = roster.map(member => ({ ...member, _id: new Types.ObjectId(), guild: { region: "eu", slug: guild.slug },
  ruleset: "Normal", sourceUpdatedAt: new Date() }));
const query = (value: unknown) => ({ select: () => ({ lean: async () => value }) });

function setupCache(t: TestContext) {
  mockSnapshotStorage(t, { cache: ForeverLeaderboardCache, leases: ForeverLeaderboardLease });
  t.mock.method(ForeverWorker, "findById", () => query({ leaderboardRevision: 0 }));
  t.after(() => foreverGuildsCache.stop());
  t.after(clearForeverVisibilityCache);
}

test("public directory requires approved visible guilds and returns only summaries with Blizzard's faction and ruleset", async t => {
  setupCache(t);
  t.mock.method(ForeverGuild, "find", (filter: Record<string, unknown>) => {
    if (filter.hidden === true) return query([]); // The visibility policy.
    const { $nor, ...visible } = filter;
    assert.deepEqual(visible, { status: "approved", hidden: { $ne: true } });
    assert.ok($nor, "guilds Blizzard no longer finds are left out");
    // The US guild has no Guild Master in its roster; its level 59 does not count among the classes at 60.
    const level60s = [["Priest", 60], ["Warrior", 60], ["Priest", 60], ["Mage", 59]].map(([className, level], index) =>
      ({ region: "us" as const, slug: `member-${index}`, name: `Member ${index}`, className, level, rank: 3 }));
    return query([guild, { ...guild, _id: new Types.ObjectId(), region: "us", roster: level60s, faction: undefined, ruleset: undefined, foundedAt: undefined }]);
  });
  const day = 24 * 3600_000, now = Date.now();
  // Alpha was online yesterday. Beta reached 60 two days ago but was last saved ten days ago. Gamma's level changed
  // two days ago, but its estimated 60 is a month old, and the estimate wins.
  const recent = [{ region: "eu", slug: "alpha", level: 20, sourceUpdatedAt: new Date(now - day) },
    { region: "eu", slug: "beta", level: 60, sourceUpdatedAt: new Date(now - 10 * day), lastLevelAt: new Date(now - 2 * day) },
    { region: "eu", slug: "gamma", level: 60, sourceUpdatedAt: new Date(now - 9 * day), lastLevelAt: new Date(now - 2 * day), estimatedLevel60At: new Date(now - 30 * day) },
    { region: "us", slug: "alpha", level: 60, sourceUpdatedAt: new Date(now), lastLevelAt: new Date(now) }]
    .map(character => ({ ...character, source: "guild" }));
  t.mock.method(ForeverCharacter, "find", (filter: Record<string, unknown>) => { assert.equal(filter.status, "tracked"); return query(recent); });
  const result = await publicGuilds();
  assert.equal(result.guilds.length, 2);
  assert.equal(result.guilds[0].ruleset, "Normal");
  assert.equal(result.guilds[0].faction, "Alliance");
  assert.equal(result.guilds[0].rosterCount, 3);
  assert.deepEqual([result.guilds[0].guildMaster, result.guilds[0].classes60], [{ name: "alpha", className: "Mage" }, []]);
  assert.deepEqual([result.guilds[1].guildMaster, result.guilds[1].classes60], [null, [{ name: "Priest", count: 2 }, { name: "Warrior", count: 1 }]]);
  assert.equal(result.guilds[1].ruleset, null, "not read from Blizzard yet");
  assert.equal(result.guilds[1].faction, null);
  assert.deepEqual(Object.keys(result.guilds[0]).sort(), ["_id", "name", "region", "slug", "rosterCount", "lastFetchedAt", "faction", "ruleset", "foundedAt",
    "level60", "crest", "active7d", "new60", "classes60", "guildMaster"].sort());
  assert.deepEqual(result.guilds[0].foundedAt, foundedAt);
  assert.deepEqual([result.guilds[0].active7d, result.guilds[0].new60], [1, 1], "the US alpha is another guild's character");
  assert.deepEqual([result.guilds[1].active7d, result.guilds[1].new60, result.guilds[1].foundedAt], [0, 0, null]);
});

test("empty directory does not query character profiles", async t => {
  setupCache(t);
  t.mock.method(ForeverGuild, "find", () => query([]));
  t.mock.method(ForeverCharacter, "find", () => { throw new Error("Unexpected profile query"); });
  assert.deepEqual(await publicGuilds(), { guilds: [] });
});

test("public roster includes untracked members without exposing admin fields", async t => {
  setupCache(t);
  const level60At = new Date("2026-04-01T18:00:00Z");
  t.after(() => Promise.all([foreverRaidsCache.stop(), foreverRecordsCache.stop()]));
  t.mock.method(ForeverCharacterDetail, "find", () => query([]));
  t.mock.method(ForeverLogKill, "find", () => query([]));
  t.mock.method(ForeverLogGuild, "findById", () => query({ ids: [12, 34], worldRanks: [] }));
  t.mock.method(ForeverAccountSignal, "find", () => query([]));
  t.mock.method(ForeverItem, "find", () => query([]));
  t.mock.method(ForeverTalentTree, "find", () => query([]));
  t.mock.method(ForeverGuild, "findOne", (filter: unknown) => {
    assert.deepEqual(filter, { status: "approved", hidden: { $ne: true }, _id: guildId });
    return query({ ...guild, roster: [...roster, { ...roster[0], slug: "untracked" }] });
  });
  t.mock.method(ForeverGuild, "find", () => query([])); // Existing character visibility policy.
  t.mock.method(ForeverCharacter, "find", (filter: Record<string, unknown>) => {
    assert.equal(filter.status, "tracked"); assert.equal(filter.region, "eu");
    return query(characters.map(character => character.slug === "beta" ? { ...character, level: 60, estimatedLevel60At: level60At, lastLevelAt: new Date() } : character));
  });
  const result = await publicGuildDetail(guildId);
  assert.equal(result.roster.length, 4);
  assert.equal(result.roster[0].characterId, String(characters[0]._id));
  assert.equal(result.roster[3].characterId, null);
  assert.deepEqual(result.roster.map(member => member.rank), [0, null, null, 0], "the untracked copy of alpha keeps its rank");
  assert.deepEqual(result.roster.map(member => member.lastSeenAt), [...characters.map(character => character.sourceUpdatedAt), null]);
  assert.deepEqual(result.roster.map(member => member.level60At), [null, level60At, null, null], "the estimate of when a tracked member reached 60 wins");
  assert.deepEqual([result.roster[0].talents, result.roster[0].professions, result.roster[0].achievements], [null, [], null], "records cover level 40 and up");
  assert.equal(result.active7d, 3);
  assert.equal(result.ruleset, "Normal");
  assert.equal(result.armoryUrl, "https://worldofwarcraft.blizzard.com/en-gb/forever/eu/armory/guild/test-guild");
  assert.equal("proposedBy" in result, false);
  assert.equal("languageAssessment" in result, false);
  assert.equal("failures" in result, false);
  const { raids, ...overview } = result.overview;
  assert.deepEqual(overview, { level60: 0, classes60: [], averageItemLevel: null, gearedMembers: 0, topGeared: [], raidRank: null, warcraftLogsId: 12 });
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
