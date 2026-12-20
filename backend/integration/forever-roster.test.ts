import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { ArmoryError, ForeverGuildData, ForeverMember, ForeverProfile, ForeverRoster } from "../src/features/forever/forever-armory";
import { ForeverCharacter, ForeverGuild, ForeverWorker } from "../src/features/forever/forever.models";
import { ForeverRunner, initializeForever } from "../src/features/forever/forever.worker";
import { ACTIVE_INTERVAL, GENDER_READ_SPREAD, LEVEL_60_INTERVAL, LOW_LEVEL_RECHECK_INTERVAL, MINUTE, ROSTER_INTERVAL } from "../src/features/forever/forever-policy";
import { releaseRosterCoverage, scheduleUncoveredLowLevels } from "../src/features/forever/forever-roster-sync";
import * as service from "../src/features/forever/forever.service";
import { seedForeverCharacters } from "../src/features/forever/forever-seed";
import { foreverLeaderboardCache, invalidateForeverLeaderboard } from "../src/features/forever/forever-leaderboard";
import { ForeverCharacterDetail } from "../src/features/forever/forever-details.models";

const DAY = 86_400_000;
const uri = process.env.FOREVER_TEST_MONGODB_URI;
test("roster-driven polling (isolated replica-set database)", { skip: !uri }, async t => {
  await mongoose.connect(uri!, { dbName: `forever_roster_test_${randomUUID().replace(/-/g, "")}`, serverSelectionTimeoutMS: 5000 });
  const guildIdentity = { region: "eu" as const, slug: "test-guild", name: "Test Guild" };
  const member = (slug: string, level = 20): ForeverMember => ({ region: "eu", slug, name: slug.replace(/-/g, " "),
    level, className: "Mage", race: "Human", faction: "Alliance" });
  const profile = (slug: string, level = 20): ForeverProfile => ({ ...member(slug, level), race: "Human", faction: "Alliance",
    ruleset: "Normal", avatarUrl: null, sourceUpdatedAt: new Date(Date.now() - MINUTE), guild: guildIdentity });
  const info: ForeverGuildData = { name: "Test Guild", faction: "Alliance", ruleset: "PvP", crest: null, foundedAt: new Date(1000) };
  const guild = () => ForeverGuild.create({ ...guildIdentity, status: "approved", nextFetchAt: new Date(0), rosterPollingVersion: 1 });
  const tracked = (slug: string, extra: Record<string, unknown> = {}) => ForeverCharacter.create({ ...profile(slug),
    source: "guild", status: "tracked", gender: "male", nextFetchAt: new Date(0), lastFetchedAt: new Date(Date.now() - 10 * MINUTE),
    history: [{ level: 20, observedAt: new Date(Date.now() - 10 * MINUTE) }], lastLevelAt: new Date(Date.now() - 10 * MINUTE), ...extra });
  const ready = () => ForeverWorker.updateOne({ _id: "armory" }, { $set: { nextRequestAt: new Date(0) } });
  const dueGuild = () => ForeverGuild.updateOne(guildIdentity, { $set: { nextFetchAt: new Date(0) } });
  const roster = (members: ForeverMember[], modifiedAt: Date | null = null): ForeverRoster => ({ members, modifiedAt });
  const run = async (members: ForeverMember[] | ForeverRoster, character = async (identity: { slug: string }): Promise<ForeverProfile | null> => profile(identity.slug)) => {
    await ready(); await new ForeverRunner({ roster: async () => Array.isArray(members) ? roster(members) : members, character }).tick();
  };
  const find = (slug: string) => ForeverCharacter.findOne({ slug }).lean().then(character => character!);
  try {
    await initializeForever();
    t.beforeEach(() => invalidateForeverLeaderboard());
    t.after(() => foreverLeaderboardCache.stop());
    t.afterEach(async () => {
      await ForeverCharacter.deleteMany({}); await ForeverGuild.deleteMany({});
      await ForeverWorker.updateOne({ _id: "armory" }, { $set: { nextRequestAt: new Date(0), failedJobs: [], consecutiveGuilds: 0, consecutiveNewCharacters: 0, consecutiveNewGuilds: 0 },
        $unset: { leaseToken: 1, leaseUntil: 1, errorCode: 1, failureWindowStartedAt: 1 } });
    });

    await t.test("a long-lived runner reconciles expired coverage without scanning it on every request", async t => {
      const runner = new ForeverRunner({ roster: async () => roster([]), character: async identity => profile(identity.slug) });
      t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
      await runner.tick();
      const record = await tracked("expired-member", { rosterCoverageUntil: new Date(Date.now() - 1),
        nextFetchAt: new Date(Date.now() + DAY) });
      await ready(); await runner.tick();
      assert.ok((await ForeverCharacter.findById(record._id).lean())?.rosterCoverageUntil);
      t.mock.timers.tick(30_000);
      await ready(); await runner.tick();
      assert.equal((await ForeverCharacter.findById(record._id).lean())?.rosterCoverageUntil, undefined);
    });

    await t.test("one roster updates members in bulk ahead of the individual backlog and leaves those below 60 unscheduled", async () => {
      await guild();
      const old = await tracked("first-member", { lastFetchedAt: new Date(Date.now() - 11 * 60 * MINUTE) });
      const second = await tracked("second-member", { avatarUrl: "portrait", sourceUpdatedAt: new Date(Date.now() - 5 * MINUTE) });
      const failed = await tracked("failed-member", { failures: 3, nextFetchAt: new Date(Date.now() + DAY), errorCode: "upstream_error" });
      await tracked("paused-member", { status: "paused" });
      await tracked("rejected-member", { status: "rejected" });
      const members = [{ ...member("first-member", 21), rank: 0 }, { ...member("second-member", 22), blizzardId: 535990 }, member("failed-member", 23),
        member("new-member", 24), member("paused-member", 25), member("rejected-member", 25), member("capped-member", 60)];
      await run(members, async () => { throw new Error("roster should precede backlog"); });
      const a = await ForeverCharacter.findById(old._id).lean(), b = await ForeverCharacter.findById(second._id).lean();
      assert.equal(a?.level, 21); assert.equal(b?.level, 22);
      assert.equal(a?.nextFetchAt, null, "a roster supplies everything below 60");
      assert.equal(b?.blizzardId, 535990);
      const stored = (await ForeverGuild.findOne(guildIdentity).lean())!.roster;
      assert.deepEqual(stored.slice(0, 2).map(entry => entry.rank), [0, undefined], "guild ranks are stored with the roster");
      assert.equal(b?.avatarUrl, "https://render.worldofwarcraft.com/forever-eu/character/182/535990-avatar.jpg", "portraits derive from the roster's character ID");
      assert.equal(b?.sourceUpdatedAt?.getTime(), second.sourceUpdatedAt?.getTime(), "roster must not invent source timestamps");
      assert.equal(b?.history[1]?.source, "roster"); assert.equal(b?.history[1]?.sourceUpdatedAt, undefined);
      const newMember = await find("new-member");
      assert.equal(newMember.level, 24); assert.equal(newMember.source, "guild");
      assert.ok(newMember.genderRequestedAt instanceof Date && newMember.nextFetchAt instanceof Date &&
        newMember.nextFetchAt.getTime() < Date.now() + GENDER_READ_SPREAD, "a member without a gender is queued for one read");
      const retry = await ForeverCharacter.findById(failed._id).lean();
      assert.deepEqual([retry?.level, retry?.failures, retry?.nextFetchAt, retry?.errorCode], [23, 0, null, undefined], "profile errors no longer apply");
      const capped = await find("capped-member");
      assert.ok(capped.nextFetchAt instanceof Date && capped.nextFetchAt <= new Date(), "a level 60 gets its first profile check");
      assert.equal((await find("paused-member")).level, 20);
      assert.equal((await find("rejected-member")).status, "rejected");
      await dueGuild(); await run(members);
      assert.equal((await ForeverCharacter.findById(second._id).lean())?.history.length, 2);
      assert.equal((await ForeverCharacter.findById(second._id).lean())?.lastLevelAt?.getTime(), b?.lastLevelAt?.getTime());
      const board = await service.leaderboard({ search: "second member" });
      assert.equal(board.characters[0].rank, 4);
      const schedule = (await ForeverGuild.findOne().lean())!.nextFetchAt!;
      assert.ok(schedule > new Date()); assert.ok(schedule.getTime() <= Date.now() + ROSTER_INTERVAL);
    });

    await t.test("a member below 60 without a gender gets one routine profile read, kept through rosters and restarts", async () => {
      await guild(); await tracked("existing-member", { nextFetchAt: new Date(Date.now() + DAY) });
      await run([member("young-member", 30), member("failing-member", 30), member("existing-member")], async () => { throw new Error("roster first"); });
      const queued = await find("young-member");
      assert.equal(queued.nextFetchAt instanceof Date, true);
      await dueGuild(); await run([member("young-member", 30), member("failing-member", 30), member("existing-member")]);
      await initializeForever();
      assert.equal((await find("young-member")).nextFetchAt?.getTime(), queued.nextFetchAt?.getTime(), "rosters and restarts keep the queued read");
      // Due now, the reads go to the routine lane: a newcomer's first profile still goes first.
      await ForeverCharacter.updateMany({ slug: { $in: ["young-member", "failing-member"] } }, { $set: { nextFetchAt: new Date(0) } });
      await ForeverCharacter.create({ region: "eu", slug: "newcomer", source: "admin", status: "tracked", level: 20, nextFetchAt: new Date(Date.now() - MINUTE) });
      const calls: string[] = [], since: (Date | null | undefined)[] = [];
      const runner = new ForeverRunner({ roster: async () => roster([]), character: async (identity, after) => {
        calls.push(identity.slug); since.push(after);
        if (identity.slug === "failing-member") throw new ArmoryError("not_found", 404);
        return { ...profile(identity.slug, 30), gender: "female" };
      } });
      for (let i = 0; i < 3; i++) { await ready(); await runner.tick(); }
      assert.deepEqual(calls, ["newcomer", "young-member", "failing-member"]);
      assert.deepEqual(since.slice(1), [null, null], "the read is unconditional");
      const read = await find("young-member");
      assert.deepEqual([read.gender, read.nextFetchAt, read.level], ["female", null, 30], "one read, then the roster covers it again");
      assert.ok((await find("failing-member")).nextFetchAt instanceof Date, "a failed read keeps its retry until the next roster");
      await dueGuild(); await run([member("young-member", 30), member("failing-member", 30), member("existing-member")]);
      const failed = await find("failing-member");
      assert.deepEqual([failed.nextFetchAt, failed.failures, failed.gender], [null, 0, undefined], "after a miss the roster covers it until next week");
      assert.equal((await find("existing-member")).nextFetchAt, null, "a member with a gender stays unscheduled");
    });

    await t.test("the guild's ruleset, faction and crest come from Blizzard's guild API, read before the first roster and weekly after, or daily without a crest", async () => {
      await guild(); await tracked("known-one");
      let infoCalls = 0;
      const runner = (data: () => Promise<ForeverGuildData>) => new ForeverRunner({ roster: async () => roster([member("known-one"), member("young-member", 5)]),
        character: async () => { throw new Error("no profile expected"); }, guild: async () => { infoCalls++; return data(); } });
      await ready(); await runner(async () => info).tick();
      const saved = (await ForeverGuild.findOne().lean())!;
      assert.deepEqual([saved.ruleset, saved.faction, saved.foundedAt?.getTime(), saved.lastFetchedAt instanceof Date], ["PvP", "Alliance", 1000, true]);
      for (const slug of ["known-one", "young-member"]) assert.equal((await find(slug)).ruleset, "PvP", `${slug} shares the guild's ruleset`);
      await dueGuild(); await ready(); await runner(async () => info).tick();
      assert.equal(infoCalls, 1, "the guild itself is read weekly, not with every roster");
      await ForeverGuild.updateOne({}, { $set: { guildCheckedAt: new Date(Date.now() - 2 * DAY) } });
      await dueGuild(); await ready(); await runner(async () => info).tick();
      assert.equal(infoCalls, 2, "a guild without a crest is read daily, as it may have made one");
      await ForeverGuild.updateOne({}, { $set: { guildCheckedAt: new Date(Date.now() - 2 * DAY), crest: { emblem: { id: 1 } } } });
      await dueGuild(); await ready(); await runner(async () => info).tick();
      assert.equal(infoCalls, 2);
      await ForeverGuild.updateOne({}, { $set: { guildCheckedAt: new Date(Date.now() - 8 * DAY) } });
      await dueGuild(); await ready(); await runner(async () => { throw new ArmoryError("upstream_error", 500); }).tick();
      const failed = (await ForeverGuild.findOne().lean())!;
      assert.deepEqual([infoCalls, failed.failures, failed.ruleset, failed.roster.length], [3, 1, "PvP", 2], "a failed read keeps the guild's data");
    });

    await t.test("without the guild's ruleset, members keep their own; sub-10 members never enter the profile queue", async () => {
      await guild(); await tracked("known-one", { ruleset: "Normal" });
      await run([member("known-one"), member("young-member", 9)]);
      assert.equal((await find("known-one")).ruleset, "Normal");
      const young = await find("young-member");
      assert.equal(young.ruleset, undefined, "never guessed from guildmates");
      assert.equal(young.sourceUpdatedAt, undefined); assert.equal(young.profileFetchedAt, undefined);
      assert.equal(young.nextFetchAt, null); assert.equal(young.history.length, 1);
      await assert.rejects(service.adminRefreshNow(String(young._id)), /below_armory_level/);
      await assert.rejects(service.requestRefresh(String(young._id), "low-level-user"), /below_armory_level/);
      assert.deepEqual(await service.adminCharacterAction([String(young._id)], "retry"), { updated: 0, skipped: 1 });
      // Even a leftover priority request or due date cannot bypass the worker guard.
      await ForeverCharacter.updateOne({ _id: young._id }, { $set: { nextFetchAt: new Date(0), refreshRequestedAt: new Date(0) } });
      let calls = 0;
      await ready(); await new ForeverRunner({ roster: async () => { calls++; return roster([]); }, character: async identity => { calls++; return profile(identity.slug); } }).tick();
      assert.equal(calls, 0);
    });

    await t.test("a direct profile never lowers roster progress, and an older save than the last one is rejected", async () => {
      await guild(); await tracked("first-member");
      await run([member("first-member", 31)]);
      const before = await find("first-member");
      await ForeverCharacter.updateOne({ slug: "first-member" }, { $set: { nextFetchAt: new Date(0) } });
      await run(roster([]), async () => profile("first-member", 20));
      const after = await find("first-member");
      assert.equal(after.level, 31); assert.equal(after.profileLevel, 20); assert.equal(after.failures, 0);
      assert.equal(after.history.length, 2); assert.equal(after.lastLevelAt?.getTime(), before.lastLevelAt?.getTime());
      assert.equal(after.nextFetchAt, null, "still covered below 60");
      assert.equal(after.onlineDays, undefined, "online times are kept for level 60s only");
      await ForeverCharacter.updateOne({ _id: after._id }, { $set: { nextFetchAt: new Date(0) } });
      await run(roster([]), async () => profile("first-member", 19));
      const regressed = await find("first-member");
      assert.equal(regressed.level, 31); assert.equal(regressed.profileLevel, 20); assert.equal(regressed.errorCode, "stale_data");
    });

    await t.test("departures return to profile checks without deleting history; a roster older than the member's last save cannot reclaim it", async () => {
      const g = await guild(); await tracked("first-member"); await tracked("second-member");
      await run([member("first-member"), member("second-member")]);
      await dueGuild(); await run([member("second-member")]);
      const departed = await find("first-member");
      assert.equal(departed.status, "tracked"); assert.equal(departed.rosterCoverageUntil, undefined);
      assert.ok(departed.nextFetchAt instanceof Date && departed.nextFetchAt <= new Date(), "back to profile checks"); assert.equal(departed.history.length, 1);
      const savedAt = new Date(Date.now() - MINUTE);
      await run(roster([]), async () => ({ ...profile("first-member"), sourceUpdatedAt: savedAt, guild: { ...guildIdentity, slug: "new-guild", name: "New Guild" } }));
      assert.equal((await ForeverGuild.findOne({ slug: "new-guild" }).lean())?.status, "pending");
      await ForeverGuild.updateOne({ slug: "new-guild" }, { $set: { nextFetchAt: null } });
      await ForeverGuild.updateOne({ _id: g._id }, { $set: { nextFetchAt: new Date(0) } });
      await run(roster([member("first-member", 40), member("second-member")], new Date(savedAt.getTime() - 3600_000)));
      const moved = await find("first-member");
      assert.equal(moved.guild?.slug, "new-guild"); assert.equal(moved.level, 20, "a cached roster cannot undo a newer move");
      assert.equal(moved.rosterCoverageUntil, undefined);
      await dueGuild(); await run(roster([member("first-member", 40), member("second-member")], new Date()));
      const rejoined = await find("first-member");
      assert.deepEqual([rejoined.guild?.slug, rejoined.level], ["test-guild", 40], "a roster built after the save is current");
    });

    await t.test("expired coverage falls back, fresh coverage and profile failure deadlines remain intact", async () => {
      const future = new Date(Date.now() + DAY);
      await tracked("expired-member", { rosterCoverageUntil: new Date(1), nextFetchAt: future });
      await tracked("fresh-member", { rosterCoverageUntil: future, nextFetchAt: future });
      await tracked("failed-member", { rosterCoverageUntil: new Date(1), failures: 4, nextFetchAt: future });
      await releaseRosterCoverage({ rosterCoverageUntil: { $lte: new Date(), $ne: null } }, new Date());
      const expired = await find("expired-member");
      assert.ok(expired.nextFetchAt instanceof Date && expired.nextFetchAt < future);
      assert.equal((await find("fresh-member")).nextFetchAt?.getTime(), future.getTime());
      assert.equal((await find("fresh-member")).rosterCoverageUntil?.getTime(), future.getTime());
      assert.equal((await find("failed-member")).nextFetchAt?.getTime(), future.getTime());
      assert.equal((await find("failed-member")).rosterCoverageUntil, undefined);
    });

    await t.test("roster errors retain the roster and its coverage until expiry", async () => {
      await guild(); await tracked("first-member"); await tracked("second-member");
      await run([member("first-member"), member("second-member")]);
      const before = await find("second-member");
      await dueGuild(); await ready();
      await new ForeverRunner({ roster: async () => { throw new ArmoryError("upstream_error", 500); }, character: async () => profile("first-member") }).tick();
      const failed = await ForeverGuild.findOne().lean();
      assert.equal(failed?.roster.length, 2); assert.equal(failed?.failures, 1);
      assert.equal((await ForeverCharacter.findById(before._id).lean())?.rosterCoverageUntil?.getTime(), before.rosterCoverageUntil?.getTime());
    });

    await t.test("level 60s are checked every two hours; an unchanged character answers 304 and keeps its data", async () => {
      await guild(); await tracked("capped-member", { level: 60, blizzardId: 2118448, gender: "male", sourceUpdatedAt: new Date(Date.now() - DAY) });
      await run([member("capped-member", 60)]);
      const since: (Date | null | undefined)[] = [];
      await run(roster([]), async (identity: { slug: string }, after?: Date | null) => { since.push(after); return null; });
      const checked = await find("capped-member");
      assert.equal(since[0]?.getTime(), checked.sourceUpdatedAt?.getTime(), "asks only for a newer save");
      assert.deepEqual([checked.level, checked.failures, checked.statsNextCheckAt, checked.onlineDays], [60, 0, undefined, undefined]);
      assert.ok(checked.nextFetchAt!.getTime() > Date.now() + LEVEL_60_INTERVAL - MINUTE && checked.nextFetchAt!.getTime() <= Date.now() + LEVEL_60_INTERVAL);
      await ForeverCharacter.updateOne({ _id: checked._id }, { $set: { nextFetchAt: new Date(0) } });
      const savedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
      await run(roster([]), async () => ({ ...profile("capped-member", 60), sourceUpdatedAt: savedAt }));
      const saved = await find("capped-member");
      assert.ok(saved.statsNextCheckAt! <= new Date(), "a new save makes the profile details due");
      assert.deepEqual(saved.onlineDays, [savedAt], "a level 60's save time is when it was last online");
      await ForeverCharacter.updateOne({ _id: checked._id }, { $set: { nextFetchAt: new Date(0) }, $unset: { gender: 1 } });
      since.length = 0;
      await run(roster([]), async (_identity: { slug: string }, after?: Date | null) => { since.push(after); return null; });
      assert.deepEqual(since, [null], "a character without a known gender is read in full once, to pick its 3D model");
    });

    await t.test("a visitor's and an admin's refresh precede a due guild", async t => {
      await guild();
      const first = await tracked("first-member", { level: 60 });
      const second = await tracked("second-member", { level: 60, nextFetchAt: new Date(Date.now() + DAY), lastAttemptAt: new Date(0) });
      await service.requestRefresh(String(second._id), "test-user");
      assert.ok((await ForeverCharacter.findById(second._id).lean())?.refreshRequestedAt);
      await ForeverCharacter.updateOne({ _id: first._id }, { $set: { nextFetchAt: new Date(Date.now() + DAY) } });
      await dueGuild();
      await run([member("first-member", 60), member("second-member", 60)], async identity => { assert.equal(identity.slug, "second-member"); return profile("second-member", 60); });
      assert.equal((await ForeverCharacter.findById(second._id).lean())?.refreshRequestedAt, undefined);
      await dueGuild();
      await ForeverCharacter.updateOne({ _id: first._id }, { $set: { refreshRequestedAt: new Date() } });
      await ready();
      const guildReads = t.mock.method(ForeverGuild, "findOne");
      const characterReads = t.mock.method(ForeverCharacter, "findOne");
      await new ForeverRunner({ roster: async () => { throw new Error("priority refresh must go first"); }, character: async identity => {
        assert.equal(identity.slug, "first-member"); return profile(identity.slug, 60);
      } }).tick();
      assert.equal(guildReads.mock.calls.filter(call => "nextFetchAt" in (call.arguments[0] ?? {})).length, 0);
      assert.equal(characterReads.mock.calls.filter(call => {
        const filter = call.arguments[0] ?? {};
        return "nextFetchAt" in filter || "$and" in filter;
      }).length, 0, "a manual refresh does not scan automatic candidate lanes");
      assert.equal((await ForeverCharacter.findById(first._id).lean())?.refreshRequestedAt, undefined);
    });

    await t.test("a roster clears leftover requests and errors of its members below 60", async () => {
      await guild(); const c = await tracked("first-member", { refreshQueuedAt: new Date(), errorCode: "upstream_error", failures: 2 });
      await run([member("first-member")]);
      const covered = await ForeverCharacter.findById(c._id).lean();
      assert.deepEqual([covered?.refreshQueuedAt, covered?.errorCode, covered?.failures, covered?.nextFetchAt], [undefined, undefined, 0, null]);
    });

    await t.test("hidden guilds cannot hide confirmed individuals; approvals and seed reruns upgrade existing imports", async () => {
      const g = await guild();
      await tracked("guild-member"); await tracked("admin-member", { source: "admin" }); await tracked("seed-member", { source: "seed" });
      const upgraded = await tracked("upgraded-member"), approved = await tracked("approved-member", { source: "proposal", status: "pending" });
      await service.addCharacter("Upgraded Member", "admin", "admin");
      await service.setCharacterStatus(String(approved._id), "tracked");
      const seededImport = await tracked("wiba-wiba", { status: "paused", twitchChannel: "edited_channel" });
      const seededBefore = await ForeverCharacter.findById(seededImport._id).lean();
      await seedForeverCharacters();
      assert.equal((await ForeverCharacter.findById(seededImport._id).lean())?.independentlyTracked, true);
      assert.equal((await ForeverCharacter.findById(seededImport._id).lean())?.status, "paused");
      assert.equal((await seedForeverCharacters()).inserted, 0);
      const seededAfter = await ForeverCharacter.findById(seededImport._id).lean();
      assert.equal(seededAfter?.twitchChannel, "edited_channel"); assert.equal(seededAfter?.level, 20);
      assert.equal(seededAfter?.history.length, 1); assert.equal(seededAfter?.updatedAt.getTime(), seededBefore?.updatedAt.getTime());
      await service.setGuildVisibility(String(g._id), true);
      await service.setGuildStatus(String(g._id), "rejected");
      await assert.rejects(service.characterDetail("guild-member"), /not_found/);
      for (const slug of ["admin-member", "seed-member", "upgraded-member", "approved-member"]) assert.equal((await service.characterDetail(slug)).level, 20);
      assert.equal((await ForeverCharacter.findById(upgraded._id).lean())?.source, "guild", "preserve original acquisition source");
      const imported = await find("guild-member");
      assert.deepEqual(await service.adminCharacterAction([String(imported._id)], "tracked"), { updated: 1, skipped: 0 });
      assert.equal((await service.characterDetail("guild-member")).level, 20);
      await service.setCharacterStatus(String(upgraded._id), "paused");
      await assert.rejects(service.characterDetail("upgraded-member"), /not_found/);
    });

    await t.test("automatic guild approval of a pending proposal does not falsely mark it individually confirmed on restart", async () => {
      await guild(); await tracked("proposed-member", { source: "proposal", status: "pending" });
      await run([member("proposed-member")]); await initializeForever();
      assert.equal((await ForeverCharacter.findOne().lean())?.independentlyTracked, false);
    });

    await t.test("guild moderation during an in-flight roster stops member updates", async () => {
      const g = await guild(); await tracked("first-member"); await ready();
      await new ForeverRunner({ character: async () => profile("first-member"), roster: async () => {
        await service.setGuildVisibility(String(g._id), true); return roster([member("first-member", 50), member("new-member")]);
      } }).tick();
      assert.equal((await find("first-member")).level, 20);
      assert.equal(await ForeverCharacter.countDocuments({ slug: "new-member" }), 0);
    });

    await t.test("hidden-guild members are skipped while manual characters continue to fetch and discover new guilds", async () => {
      const g = await guild(); await tracked("guild-member"); await tracked("manual-member", { source: "admin" });
      await service.setGuildVisibility(String(g._id), true);
      await ready(); const fetched: string[] = [];
      await new ForeverRunner({ roster: async () => { throw new Error("hidden guild cannot fetch"); }, character: async identity => {
        fetched.push(identity.slug); return { ...profile(identity.slug, 21), guild: { ...guildIdentity, slug: "unreviewed-guild", name: "Unreviewed Guild" } };
      } }).tick();
      assert.deepEqual(fetched, ["manual-member"]);
      assert.equal((await find("manual-member")).level, 21);
      const found = await ForeverGuild.findOne({ slug: "unreviewed-guild" }).lean();
      assert.equal(found?.status, "pending");
      assert.equal(String(found?.foundBy), String((await find("manual-member"))._id), "the guild keeps who led to it");
      assert.equal((await find("guild-member")).level, 20);
    });

    await t.test("a guild hidden during an individual request prevents publishing its imported member", async () => {
      const g = await guild(); await ForeverGuild.updateOne({ _id: g._id }, { $set: { nextFetchAt: new Date(Date.now() + ROSTER_INTERVAL) } });
      await tracked("guild-member"); await ready();
      await new ForeverRunner({ roster: async () => roster([]), character: async () => {
        await service.setGuildVisibility(String(g._id), true); return profile("guild-member", 40);
      } }).tick();
      assert.equal((await ForeverCharacter.findOne().lean())?.level, 20);
    });

    await t.test("ordinary characters cannot be starved by continuously due guilds", async () => {
      await tracked("first-member");
      await ForeverGuild.insertMany(Array.from({ length: 8 }, (_, i) => ({ ...guildIdentity, slug: `busy-guild${i}`, status: "approved", nextFetchAt: new Date(0) })));
      const calls: string[] = [];
      const runner = new ForeverRunner({ roster: async () => { calls.push("guild"); return roster([]); }, character: async identity => {
        calls.push("character"); return profile(identity.slug);
      } });
      for (let i = 0; i < 4; i++) { await ready(); await runner.tick(); }
      assert.deepEqual(calls, ["guild", "guild", "guild", "character"]);
    });

    await t.test("sub-10 departures get slow discovery checks, survive restart/backoff, and resume normal tracking at level 10", async () => {
      await guild(); await run([member("young-member", 5)]);
      await dueGuild(); await run([]);
      await scheduleUncoveredLowLevels(new Date());
      const departed = await find("young-member");
      assert.equal(departed.lowLevelRecheck, true);
      assert.ok(departed.nextFetchAt!.getTime() >= Date.now() + 59 * MINUTE);
      const calls: string[] = [], since: (Date | null | undefined)[] = [];
      const runner = new ForeverRunner({ roster: async () => roster([]), character: async (identity, after) => {
        calls.push(identity.slug); since.push(after); throw new ArmoryError("not_found", 404);
      } });
      await ready(); await runner.tick(); assert.deepEqual(calls, []);
      await ForeverCharacter.updateOne({ _id: departed._id }, { $set: { nextFetchAt: new Date(0) } });
      await ready(); await runner.tick(); assert.deepEqual(calls, ["young-member"]); assert.deepEqual([...since], [null], "discovery reads are unconditional");
      const failed = await ForeverCharacter.findById(departed._id).lean().then(c => c!);
      assert.ok(failed.nextFetchAt!.getTime() >= Date.now() + LOW_LEVEL_RECHECK_INTERVAL - 1000);
      await initializeForever(); await scheduleUncoveredLowLevels(new Date());
      assert.equal((await ForeverCharacter.findById(departed._id).lean())!.nextFetchAt!.getTime(), failed.nextFetchAt!.getTime());
      await ForeverCharacter.updateOne({ _id: departed._id }, { $set: { nextFetchAt: new Date(0) } });
      await run(roster([]), async identity => ({ ...profile(identity.slug, 10), guild: null }));
      const leveled = await ForeverCharacter.findById(departed._id).lean().then(c => c!);
      assert.equal(leveled.level, 10); assert.equal(leveled.guild, null); assert.equal(leveled.lowLevelRecheck, undefined);
      assert.equal(leveled.failures, 0); assert.ok(leveled.nextFetchAt!.getTime() <= Date.now() + ACTIVE_INTERVAL);
    });

    await t.test("fresh roster membership cancels low-level discovery, and expiry re-enables it", async () => {
      await guild();
      await ForeverCharacter.create({ region: "eu", slug: "young-member", source: "admin", status: "tracked", level: 5 });
      await scheduleUncoveredLowLevels(new Date());
      assert.equal((await ForeverCharacter.findOne().lean())!.lowLevelRecheck, true);
      await run([member("young-member", 5)]);
      const covered = (await ForeverCharacter.findOne().lean())!;
      assert.equal(covered.lowLevelRecheck, undefined); assert.equal(covered.nextFetchAt, null);
      assert.ok(covered.rosterCoverageUntil! > new Date());
      await scheduleUncoveredLowLevels(new Date());
      assert.equal((await ForeverCharacter.findOne().lean())!.lowLevelRecheck, undefined);
      await ForeverCharacter.updateOne({ _id: covered._id }, { $set: { rosterCoverageUntil: new Date(1) } });
      await releaseRosterCoverage({ rosterCoverageUntil: { $lte: new Date(), $ne: null } }, new Date());
      await scheduleUncoveredLowLevels(new Date());
      assert.equal((await ForeverCharacter.findOne().lean())!.lowLevelRecheck, true);
    });

    await t.test("manual and approved-suggestion characters remain individually polled when their guild is hidden", async () => {
      const g = await guild();
      await tracked("manual-member", { source: "admin" });
      await tracked("suggested-member", { source: "proposal", independentlyTracked: true });
      await tracked("imported-member");
      await run([member("manual-member"), member("suggested-member"), member("imported-member")]);
      await service.setGuildVisibility(String(g._id), true);
      for (const slug of ["manual-member", "suggested-member"]) assert.ok((await find(slug)).nextFetchAt instanceof Date, `${slug} is scheduled again`);
      const calls: string[] = [];
      for (let i = 0; i < 2; i++) await run(roster([]), async identity => { calls.push(identity.slug); return profile(identity.slug); });
      assert.deepEqual(calls.sort(), ["manual-member", "suggested-member"]);
      for (const slug of calls) {
        const character = await find(slug);
        assert.equal(character.rosterCoverageUntil, undefined);
        assert.ok(character.nextFetchAt!.getTime() <= Date.now() + ACTIVE_INTERVAL);
      }
    });

    await t.test("first profiles precede existing ones, but every fourth character turn goes to an existing profile", async () => {
      await tracked("existing-member");
      const first = (slug: string, extra = {}) => ForeverCharacter.create({ region: "eu", slug, source: "admin", status: "tracked", level: 20,
        nextFetchAt: new Date(Date.now() - MINUTE), ...extra });
      await first("new-one", { nextFetchAt: new Date(1) }); await first("new-two"); await first("new-three"); await first("new-four");
      const calls: string[] = [];
      const runner = new ForeverRunner({ roster: async () => roster([]), character: async identity => {
        calls.push(identity.slug); return { ...profile(identity.slug), guild: null };
      } });
      for (let i = 0; i < 4; i++) { await ready(); await runner.tick(); }
      assert.deepEqual(calls, ["new-one", "new-two", "new-three", "existing-member"]);
    });

    await t.test("new guild rosters precede old roster refreshes without starving them", async () => {
      await ForeverGuild.create({ ...guildIdentity, slug: "existing-guild", status: "approved", lastFetchedAt: new Date(1), nextFetchAt: new Date(0) });
      await ForeverGuild.insertMany(Array.from({ length: 5 }, (_, i) => ({ ...guildIdentity, slug: `new-guild-${i}`, status: "pending", nextFetchAt: new Date(2) })));
      const calls: string[] = [];
      const runner = new ForeverRunner({ roster: async identity => { calls.push(identity.slug); return roster([]); }, character: async identity => profile(identity.slug) });
      for (let i = 0; i < 4; i++) { await ready(); await runner.tick(); }
      assert.deepEqual(calls, ["new-guild-0", "new-guild-1", "new-guild-2", "existing-guild"]);
    });

    await t.test("automatic newcomer priority respects low levels, moderation, visibility and retry deadlines", async () => {
      const future = new Date(Date.now() + ROSTER_INTERVAL);
      await ForeverGuild.create({ ...guildIdentity, hidden: true, status: "approved", nextFetchAt: new Date(0) });
      await ForeverCharacter.insertMany([
        { slug: "low-member", level: 9 }, { slug: "hint-low-member", rosterLevel: 5 },
        { slug: "hidden-member", level: 20, guild: guildIdentity }, { slug: "paused-member", level: 20, status: "paused" },
        { slug: "rejected-member", level: 20, status: "rejected" }, { slug: "pending-member", level: 20, status: "pending" },
        { slug: "failed-member", level: 20, failures: 3, nextFetchAt: future },
      ].map(row => ({ region: "eu", source: "guild", status: "tracked", nextFetchAt: new Date(0), ...row })));
      await ForeverGuild.create({ ...guildIdentity, slug: "failed-guild", status: "pending", failures: 2, nextFetchAt: future });
      await tracked("independent-member", { source: "admin" });
      const calls: string[] = [];
      await ready(); await new ForeverRunner({ roster: async () => { throw new Error("hidden/backoff guild must not run"); }, character: async identity => {
        calls.push(identity.slug); return profile(identity.slug);
      } }).tick();
      assert.deepEqual(calls, ["independent-member"]);
      assert.equal((await find("failed-member")).nextFetchAt?.getTime(), future.getTime());
    });

    await t.test("failed first profiles yield to other new characters and retain their backoff", async () => {
      await ForeverCharacter.insertMany(["failing-new", "healthy-new"].map(slug => ({ region: "eu", slug, status: "tracked", source: "admin", nextFetchAt: new Date(0) })));
      const calls: string[] = [];
      const runner = new ForeverRunner({ roster: async () => roster([]), character: async identity => {
        calls.push(identity.slug);
        if (identity.slug === "failing-new") throw new ArmoryError("upstream_error");
        return { ...profile(identity.slug), guild: null };
      } });
      await ready(); await runner.tick(); await ready(); await runner.tick();
      assert.deepEqual(calls, ["failing-new", "healthy-new"]);
      const failed = await find("failing-new");
      assert.equal(failed.failures, 1); assert.ok(failed.nextFetchAt! > new Date());
    });

    await t.test("a newly queued admin retry arriving during a profile fetch is not postponed", async () => {
      await guild(); const c = await tracked("first-member");
      await run([member("first-member")]);
      await ForeverCharacter.updateOne({ _id: c._id }, { $set: { nextFetchAt: new Date(0) } });
      await ready(); await new ForeverRunner({ roster: async () => roster([]), character: async () => {
        await ForeverCharacter.updateOne({ _id: c._id }, { $set: { refreshQueuedAt: new Date() } });
        return profile("first-member");
      } }).tick();
      const after = await ForeverCharacter.findById(c._id).lean();
      assert.ok(after?.refreshQueuedAt); assert.ok(after!.nextFetchAt instanceof Date && after!.nextFetchAt <= new Date());
    });

    await t.test("startup staggers the legacy schedule once without shortening failed retries", async () => {
      const future = new Date(Date.now() + DAY);
      const g = await ForeverGuild.create({ ...guildIdentity, status: "approved", nextFetchAt: future });
      const failed = await ForeverGuild.create({ ...guildIdentity, slug: "failed-guild", status: "approved", failures: 4, nextFetchAt: future });
      await initializeForever();
      const first = await ForeverGuild.findById(g._id).lean();
      const since = (await ForeverWorker.findById("armory").lean())?.onlineSince;
      assert.ok(since instanceof Date, "online tracking has a start");
      assert.equal(first?.rosterPollingVersion, 1); assert.ok(first!.nextFetchAt!.getTime() <= Date.now() + ROSTER_INTERVAL);
      await initializeForever();
      assert.equal((await ForeverGuild.findById(g._id).lean())?.nextFetchAt?.getTime(), first?.nextFetchAt?.getTime());
      assert.equal((await ForeverWorker.findById("armory").lean())?.onlineSince?.getTime(), since.getTime(), "set once");
      assert.equal((await ForeverGuild.findById(failed._id).lean())?.nextFetchAt?.getTime(), future.getTime());
    });

    await t.test("startup drops the former ruleset inference and comparison fields and unschedules covered members below 60", async () => {
      const future = new Date(Date.now() + DAY);
      await ForeverGuild.collection.insertOne({ ...guildIdentity, status: "approved", hidden: false, roster: [{ region: "eu", slug: "covered-member", level: 20, isOutdated: false }],
        profileComparisons: 3, profileAheadCount: 1, rosterAheadCount: 1, lastComparedAt: new Date(), rosterLaggingMembers: 1, crestCheckedAt: new Date() });
      await ForeverCharacter.collection.insertMany([
        { region: "eu", slug: "covered-member", source: "guild", status: "tracked", level: 20, ruleset: "Normal", rulesetInferredFromGuild: "test-guild",
          rosterCoverageUntil: future, nextFetchAt: future, history: [] },
        { region: "eu", slug: "covered-60", source: "guild", status: "tracked", level: 60, rosterCoverageUntil: future, nextFetchAt: future, history: [] },
      ]);
      await initializeForever();
      const stored = await ForeverGuild.collection.findOne({ slug: guildIdentity.slug });
      for (const field of ["profileComparisons", "profileAheadCount", "rosterAheadCount", "lastComparedAt", "rosterLaggingMembers", "crestCheckedAt"]) assert.equal(field in stored!, false, field);
      assert.equal("isOutdated" in stored!.roster[0], false);
      const covered = await ForeverCharacter.collection.findOne({ slug: "covered-member" });
      assert.deepEqual([covered!.ruleset, "rulesetInferredFromGuild" in covered!, covered!.nextFetchAt], ["Normal", false, null]);
      assert.equal((await ForeverCharacter.collection.findOne({ slug: "covered-60" }))!.nextFetchAt.getTime(), future.getTime());
    });

    await t.test("characters failing outside every roster for a week are retired until a roster or an admin resumes them", async () => {
      const future = new Date(Date.now() + DAY), weekAgo = new Date(Date.now() - 8 * DAY);
      const failing = { failures: 6, errorCode: "not_found", lastFetchedAt: weekAgo, nextFetchAt: future, guild: guildIdentity };
      await ForeverWorker.updateOne({ _id: "armory" }, { $set: { lastSuccessAt: new Date() } });
      const ghost = await tracked("ghost-member", { ...failing, level: 60 });
      const lowGhost = await tracked("low-ghost", { ...failing, level: 5, lowLevelRecheck: true });
      const upstream = await tracked("upstream-ghost", { ...failing, errorCode: "upstream_error" });
      const recent = await tracked("recent-failure", { ...failing, lastFetchedAt: new Date(Date.now() - 2 * DAY) });
      const few = await tracked("few-failures", { ...failing, failures: 4 });
      const covered = await tracked("covered-failure", { ...failing, rosterCoverageUntil: future });
      const stale = await tracked("stale-failure", { ...failing, errorCode: "stale_data" });
      const idle = () => new ForeverRunner({ roster: async () => roster([]), character: async () => { throw new Error("nothing is due"); } }).tick();
      await ready(); await idle();
      const status = async (id: unknown) => (await ForeverCharacter.findById(id).lean())!;
      for (const record of [ghost, lowGhost, upstream]) {
        const stored = await status(record._id);
        assert.equal(stored.status, "paused", record.slug); assert.ok(stored.retiredAt instanceof Date, record.slug);
        assert.equal(stored.history.length, 1, "history is kept");
      }
      for (const record of [recent, few, covered, stale]) assert.equal((await status(record._id)).status, "tracked", record.slug);
      assert.equal((await service.leaderboard()).characters.some(character => character.slug === "ghost-member"), false, "a retired character no longer counts for its guild");

      // Failures while the Armory itself is failing are no evidence against single characters.
      await ForeverWorker.updateOne({ _id: "armory" }, { $set: { lastSuccessAt: new Date(Date.now() - 60 * MINUTE) } });
      const duringOutage = await tracked("outage-failure", failing);
      await ready(); await idle();
      assert.equal((await status(duringOutage._id)).status, "tracked");

      await guild();
      await run([member("ghost-member", 60), member("low-ghost", 6)], async identity => profile(identity.slug, 60));
      const resumed = await status(ghost._id);
      assert.deepEqual([resumed.status, resumed.retiredAt, resumed.failures, resumed.errorCode], ["tracked", undefined, 0, undefined]);
      assert.ok(resumed.nextFetchAt instanceof Date && resumed.nextFetchAt <= new Date(), "a resumed level 60 is checked right away");
      const resumedLow = await status(lowGhost._id);
      assert.deepEqual([resumedLow.status, resumedLow.level, resumedLow.nextFetchAt], ["tracked", 6, null]);

      await service.setCharacterStatus(String(upstream._id), "tracked");
      const byAdmin = await status(upstream._id);
      assert.deepEqual([byAdmin.status, byAdmin.retiredAt, byAdmin.failures], ["tracked", undefined, 0], "an admin resume starts a fresh run of attempts");
      await service.setCharacterStatus(String(upstream._id), "paused");
      await run([member("upstream-ghost")]);
      assert.equal((await status(upstream._id)).status, "paused", "a roster never undoes an admin pause");
    });

    await t.test("a roster member whose character ID is tracked under another name is that character renamed", async () => {
      await guild();
      const now = Date.now(), day = (days: number) => new Date(now - days * DAY);
      const old = await tracked("old-name", { blizzardId: 4242, twitchChannel: "streamer", rosterGuildSlug: guildIdentity.slug,
        nameRating: { name: "old name", score: 7, category: "pun" }, level: 20,
        history: [{ level: 18, observedAt: day(2) }, { level: 20, observedAt: day(1) }] });
      await ForeverCharacterDetail.create({ region: "eu", slug: "old-name", armory: { fetchedAt: new Date() } });
      await ForeverCharacterDetail.create({ region: "eu", slug: "new-name", armory: { fetchedAt: day(30) } });
      await run([{ ...member("new-name", 21), blizzardId: 4242 }]);
      assert.equal(await ForeverCharacter.countDocuments({ slug: "old-name" }), 0);
      const renamed = await find("new-name");
      assert.equal(String(renamed._id), String(old._id), "the record moves with its history");
      assert.deepEqual([renamed.name, renamed.twitchChannel, renamed.nameRating], ["new name", "streamer", undefined]);
      assert.deepEqual(renamed.history.map(point => point.level), [18, 20, 21]);
      const details = await ForeverCharacterDetail.find({ region: "eu" }).lean();
      assert.deepEqual(details.map(detail => [detail.slug, detail.armory!.fetchedAt.getTime() > day(1).getTime()]), [["new-name", true]],
        "the character's own details move; the former holder's are dropped");
      await ForeverCharacterDetail.deleteMany({});
    });

    await t.test("a rename already tracked under its new name absorbs the old record", async () => {
      await guild();
      const now = Date.now(), day = (days: number) => new Date(now - days * DAY);
      await tracked("playerabcdef-ghijkl", { blizzardId: 777, twitchChannel: "streamer", independentlyTracked: true, level: 44,
        history: [{ level: 40, observedAt: day(5) }, { level: 44, observedAt: day(3) }], onlineDays: [day(4)] });
      await ForeverGuild.create({ ...guildIdentity, slug: "found-guild", nextFetchAt: new Date(now + DAY), foundBy: (await find("playerabcdef-ghijkl"))._id });
      await ForeverCharacterDetail.create({ region: "eu", slug: "playerabcdef-ghijkl", armory: { fetchedAt: day(3) } });
      const current = await tracked("real-name", { level: 44, lastLevelAt: day(1), history: [{ level: 44, observedAt: day(1) }], onlineDays: [day(1)] });
      await run([{ ...member("real-name", 44), blizzardId: 777 }]);
      assert.equal(await ForeverCharacter.countDocuments({ slug: "playerabcdef-ghijkl" }), 0, "the old name is free again");
      const merged = await find("real-name");
      assert.equal(String(merged._id), String(current._id));
      assert.equal(String((await ForeverGuild.findOne({ slug: "found-guild" }).lean())?.foundBy), String(current._id), "the guild it led to follows");
      assert.deepEqual(merged.history.map(point => [point.level, point.observedAt.getTime()]), [[40, day(5).getTime()], [44, day(3).getTime()]]);
      assert.equal(merged.lastLevelAt?.getTime(), day(3).getTime(), "the level was reached under the old name");
      assert.deepEqual([merged.twitchChannel, merged.independentlyTracked, merged.blizzardId], ["streamer", true, 777]);
      assert.deepEqual(merged.onlineDays?.map(at => at.getTime()), [day(4).getTime(), day(1).getTime()].sort((a, b) => a - b));
      assert.deepEqual((await ForeverCharacterDetail.find({ region: "eu" }).lean()).map(detail => detail.slug), ["real-name"]);
      await ForeverCharacterDetail.deleteMany({});
    });

    await t.test("a thousand-member roster uses bounded bulk operations and one upstream call", async () => {
      await guild(); const rows = Array.from({ length: 1000 }, (_, i) => member(`load-member${i}`, i % 60 + 1));
      const start = Date.now(); let calls = 0;
      await ready(); await new ForeverRunner({ roster: async () => { calls++; return roster(rows); }, character: async () => { throw new Error("individual fetch not expected"); } }).tick();
      assert.equal(calls, 1); assert.equal(await ForeverCharacter.countDocuments({ status: "tracked", level: { $gte: 1 } }), 1000);
      assert.equal((await service.leaderboard()).totalRanked, 1000);
      console.log(JSON.stringify({ rosterMembers: 1000, upstreamRequests: calls, syncMilliseconds: Date.now() - start }));
    });
  } finally {
    await mongoose.connection.dropDatabase(); await mongoose.disconnect();
  }
});
