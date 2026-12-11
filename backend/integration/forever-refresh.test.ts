import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import mongoose from "mongoose";
import { ArmoryError, type ForeverProfile, type ForeverProfileSection } from "../src/features/forever/forever-armory";
import { ForeverBlizzardRunner } from "../src/features/forever/forever-blizzard.worker";
import { ForeverCharacterDetail } from "../src/features/forever/forever-details.models";
import { REFRESHES_PER_HOUR, REFRESHES_PER_VISITOR } from "../src/features/forever/forever-policy";
import { foreverLeaderboardCache } from "../src/features/forever/forever-leaderboard";
import { foreverRecordsCache } from "../src/features/forever/forever-records";
import { ForeverCharacter, ForeverRequestLimit, ForeverWorker } from "../src/features/forever/forever.models";
import * as service from "../src/features/forever/forever.service";
import { ForeverRunner, initializeForever } from "../src/features/forever/forever.worker";

const uri = process.env.FOREVER_TEST_MONGODB_URI;
const DAY = 86_400_000;

test("visitors' refreshes go first, finish once and are limited (isolated replica-set database)", { skip: !uri }, async t => {
  await mongoose.connect(uri!, { dbName: `forever_test_${randomUUID().replace(/-/g, "")}`, serverSelectionTimeoutMS: 5000 });
  t.after(async () => {
    await Promise.all([foreverLeaderboardCache.stop(), foreverRecordsCache.stop()]);
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await initializeForever();
  t.afterEach(() => Promise.all([ForeverCharacter.deleteMany({}), ForeverCharacterDetail.deleteMany({}), ForeverRequestLimit.deleteMany({})]));

  const create = (slug: string, extra: Record<string, unknown> = {}) => ForeverCharacter.create({ region: "eu", slug, name: slug, source: "admin", status: "tracked",
    level: 60, className: "Mage", blizzardId: 1, gender: "male", nextFetchAt: new Date(Date.now() + DAY), lastLevelAt: new Date(), statsNextCheckAt: null, ...extra });
  const find = (id: unknown) => ForeverCharacter.findById(id).lean().then(character => character!);
  const ready = (worker: string) => ForeverWorker.updateOne({ _id: worker }, { $set: { nextRequestAt: new Date(0) } });
  const reads: string[] = [];
  /** One turn of the profile worker; null means not saved since our copy. */
  const readProfile = async (answer: () => ForeverProfile | null = () => null) => {
    await ready("armory");
    await new ForeverRunner({ roster: async () => { throw new Error("no roster expected"); },
      character: async identity => { reads.push(`profile:${identity.slug}`); return answer(); } }).tick();
  };
  const payload = (slug: string, section: ForeverProfileSection | "achievements") => ({ character: { slug }, equipped_items: [], specialization_groups: [], primaries: [],
    honorable_kills: 1, pvp_rank: 0, customizations: [], total_points: 0, achievements: [], categories: [], statistics: [], section });
  const since: (Date | null)[] = [];
  let detailsFailure: ArmoryError | undefined;
  const readDetails = async () => {
    await ready("blizzard");
    await new ForeverBlizzardRunner({ item: async () => null, media: async () => null, section: async (identity, section) => payload(identity.slug, section),
      achievements: async (identity, after) => {
        reads.push(`details:${identity.slug}`); since.push(after);
        if (detailsFailure) throw detailsFailure;
        return { body: payload(identity.slug, "achievements"), modifiedAt: new Date() };
      } }).tick();
  };
  t.beforeEach(() => { reads.length = 0; since.length = 0; detailsFailure = undefined; });

  await t.test("a refresh reads the profile, then the details, ahead of everything due", async () => {
    await create("waiting-hero", { nextFetchAt: new Date(0), statsNextCheckAt: new Date(0) });
    const target = await create("asked-hero"), id = String(target._id);
    const asked = await service.requestRefresh(id, "guest:203.0.113.7");
    assert.equal(asked.pending, true); assert.ok(asked.availableAt! > new Date());
    await readDetails();
    assert.deepEqual(reads, ["details:waiting-hero"], "its details wait for its profile");
    await ForeverCharacter.updateOne({ slug: "waiting-hero" }, { $set: { statsNextCheckAt: new Date(0) } });
    await readProfile();
    assert.equal((await service.refreshStatus(id)).pending, true, "the profile alone does not finish it");
    assert.equal((await service.characterDetail(id)).refresh.pending, true, "other visitors see it under way");
    await readDetails();
    assert.deepEqual(reads, ["details:waiting-hero", "profile:asked-hero", "details:asked-hero"]);
    const done = await service.characterDetail(id);
    assert.deepEqual([done.refresh.pending, done.refresh.failed], [false, false]);
    assert.ok(done.profile!.armoryFetchedAt! > target.createdAt, "the page's dates move even when the character was not played");
    assert.equal("detailsRequestedAt" in done || "refreshCooldownUntil" in done || "statsFailures" in done, false, "bookkeeping stays private");
  });

  await t.test("a character below 60 under a roster is read too, unconditionally", async () => {
    const target = await create("young-hero", { level: 45, nextFetchAt: null, rosterCoverageUntil: new Date(Date.now() + DAY), statsNextCheckAt: new Date(Date.now() + DAY) });
    await ForeverCharacterDetail.create({ _id: target._id, region: "eu", slug: "young-hero", blizzard: { fetchedAt: new Date(0), modifiedAt: new Date(0) } });
    await service.requestRefresh(String(target._id), "member");
    await readProfile(); await readDetails();
    assert.deepEqual(reads, ["profile:young-hero", "details:young-hero"]); assert.deepEqual(since, [null]);
    assert.equal((await find(target._id)).nextFetchAt, null, "its schedule stays with the roster");
  });

  await t.test("a failed read ends the refresh instead of repeating it", async () => {
    const profileFails = await create("lost-hero"), detailsFail = await create("broken-hero");
    await service.requestRefresh(String(profileFails._id), "member");
    await readProfile(() => { throw new ArmoryError("upstream_error", 500); });
    assert.deepEqual((({ pending, failed }) => ({ pending, failed }))(await service.refreshStatus(String(profileFails._id))), { pending: false, failed: true });
    await assert.rejects(service.requestRefresh(String(profileFails._id), "member"), (error: service.ForeverError) => error.status === 409, "its own retry comes first");
    await service.requestRefresh(String(detailsFail._id), "member");
    await readProfile(); detailsFailure = new ArmoryError("upstream_error", 500); await readDetails();
    assert.deepEqual((({ pending, failed }) => ({ pending, failed }))(await service.refreshStatus(String(detailsFail._id))), { pending: false, failed: true });
    await readDetails();
    assert.equal(reads.filter(read => read.startsWith("details:")).length, 1);
  });

  await t.test("repeats on one character are free but start nothing until the cooldown ends", async () => {
    const id = String((await create("popular-hero"))._id);
    await Promise.all(Array.from({ length: 5 }, (_, index) => service.requestRefresh(id, `guest:${index}`)));
    const first = (await find(id)).refreshRequestedAt!;
    await readProfile(); await readDetails();
    assert.deepEqual(reads, ["profile:popular-hero", "details:popular-hero"], "simultaneous requests share one refresh");
    for (let index = 0; index < REFRESHES_PER_VISITOR + 5; index++) assert.equal((await service.requestRefresh(id, "guest:again")).pending, false);
    assert.equal((await find(id)).refreshRequestedAt, undefined);
    await ForeverCharacter.updateOne({ _id: id }, { $set: { refreshCooldownUntil: new Date(Date.now() - 1) } });
    assert.equal((await service.requestRefresh(id, "guest:again")).pending, true);
    assert.ok((await find(id)).refreshRequestedAt! >= first);
  });

  await t.test("each visitor and everyone together have an hourly limit", async () => {
    const ids = (await ForeverCharacter.insertMany(Array.from({ length: REFRESHES_PER_VISITOR + 2 }, (_, index) => ({ region: "eu", slug: `hero-${index}`, source: "admin", status: "tracked", level: 60 })))).map(row => String(row._id));
    for (const id of ids.slice(0, REFRESHES_PER_VISITOR)) await service.requestRefresh(id, "guest:busy");
    await assert.rejects(service.requestRefresh(ids[REFRESHES_PER_VISITOR], "guest:busy"), /rate_limited/);
    assert.equal((await find(ids[REFRESHES_PER_VISITOR])).refreshRequestedAt, undefined);
    assert.equal((await service.requestRefresh(ids[REFRESHES_PER_VISITOR], "guest:calm")).pending, true, "others are not affected");
    await ForeverRequestLimit.updateMany({}, { $set: { count: REFRESHES_PER_HOUR } });
    await assert.rejects(service.requestRefresh(ids[REFRESHES_PER_VISITOR + 1], "guest:new"), /rate_limited/, "many visitors cannot crowd out routine updates");
  });

  await t.test("hidden, paused and low-level characters are refused", async () => {
    const paused = await create("paused-hero", { status: "paused" }), young = await create("small-hero", { level: 5 });
    await assert.rejects(service.requestRefresh(String(paused._id), "member"), /not_found/);
    await assert.rejects(service.refreshStatus(String(paused._id)), /not_found/);
    await assert.rejects(service.requestRefresh(String(young._id), "member"), /below_armory_level/);
  });
});
