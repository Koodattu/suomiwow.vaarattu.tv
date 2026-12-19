import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import mongoose from "mongoose";
import express from "express";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import router from "../src/routes/mythic-plus";
import Character from "../src/models/Character";
import Job from "../src/models/CharacterMythicPlusFetchJob";
import Run from "../src/models/CharacterMythicPlusDungeonRun";
import Score from "../src/models/CharacterMythicPlusSeasonScore";
import Participation from "../src/models/CharacterRaidParticipation";
import TaskLog from "../src/models/TaskLog";
import service from "../src/services/mythic-plus.service";

// Same disposable local MongoDB as the Mythic+ cache integration suite.
const database = `mythic_plus_refresh_test_${process.pid}`;
const season = "season-mn-2";
const ago = (hours: number) => new Date(Date.now() - hours * 3600000);

before(async () => {
  await mongoose.connect(`mongodb://127.0.0.1:27139/${database}?directConnection=true`, {
    autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000,
  });
  await Job.createIndexes();
});
after(async () => {
  if (mongoose.connection.name === database) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
beforeEach(async () => {
  for (const model of [Character, Participation, Score, Job, Run, TaskLog]) await model.collection.deleteMany({});
});

async function seed(name: string, options: {
  raidHours?: number; scoreHours?: number; score?: number; runHours?: number; previous?: boolean; hidden?: boolean; qualified?: boolean;
} = {}) {
  const characterId = new mongoose.Types.ObjectId();
  const identity = { name, realm: "stormreaver", region: "eu", classID: 1, wclCanonicalCharacterId: 1 };
  await Character.collection.insertOne({ _id: characterId, ...identity, wclProfileHidden: !!options.hidden });
  await Participation.collection.insertOne({
    characterId, lastSeenAt: ago(options.raidHours ?? 1200), affiliationQualifiedAt: options.qualified === false ? null : ago(1200),
  });
  if (options.scoreHours !== undefined) {
    await Score.collection.insertOne({
      ...identity, characterId, season: options.previous ? "season-mn-1" : season,
      scores: { all: options.score ?? 2500 }, fetchedAt: ago(options.scoreHours),
    });
  }
  if (options.runHours !== undefined) {
    await Run.collection.insertOne({ ...identity, characterId, season, bucket: "all", completedAt: ago(options.runHours), fetchedAt: ago(options.scoreHours!) });
  }
  return { ...identity, characterId };
}

test("refresh follows dungeon activity and rotates eligible players beyond the recent raid window", async () => {
  await seed("Raider", { raidHours: 24, scoreHours: 23 });
  await seed("Runner", { scoreHours: 23, runHours: 48 });
  await seed("Quiet", { scoreHours: 23, runHours: 960 });
  await seed("Returning", { scoreHours: 72, runHours: 960 });
  await seed("Previous", { scoreHours: 2400, previous: true });
  await seed("Zero", { scoreHours: 96, score: 0 });
  await seed("Weekly", { scoreHours: 168, score: 0 });
  await seed("Hidden", { scoreHours: 720, hidden: true });
  await seed("Unqualified", { scoreHours: 720, qualified: false });
  await seed("Fresh", { scoreHours: 3, runHours: 24 });
  await service.enqueueCurrentSeasonRefreshJobs();
  assert.deepEqual((await Job.distinct("name", { jobType: "profile" })).sort(), ["Previous", "Raider", "Returning", "Runner", "Weekly"]);
  assert.equal(await Job.countDocuments({ jobType: "season_progress" }), 0);
  assert.equal((await service.enqueueCurrentSeasonRefreshJobs()).profileJobs.candidates, 0);
});

test("overdue scores get a turn before previous-season discovery and reach the leaderboard with one detail fetch", async (t) => {
  await seed("Stale", { scoreHours: 240 });
  await seed("Previous", { scoreHours: 2400, previous: true });
  await service.enqueueCurrentSeasonRefreshJobs({ characterLimit: 1 });
  assert.deepEqual(await Job.distinct("name"), ["Stale"]);
  t.mock.method(service, "fetchCharacterProfileScores", async () => ({
    ok: true, status: 200, data: { class: "Death Knight", mythic_plus_scores_by_season: [{ season, scores: { all: 2700 } }] },
  }));
  t.mock.method(service, "fetchCharacterSeasonProgress", async () => ({
    ok: true, status: 200, data: { mythicPlusScores: { all: {
      score: 2700, runs: [{ zoneId: 12, mythicLevel: 14, score: 350, completedAt: ago(5).toISOString() }],
    } } },
  }));
  assert.equal(await service.processPendingJobs(), 2);
  assert.equal(await Run.countDocuments({ name: "Stale", season, bucket: "all" }), 1);
  const server = express().use(router).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/?season=${season}&characterName=Stale`);
  assert.equal(response.status, 200);
  const { data } = await response.json() as any;
  assert.equal(data[0].score.value, 2700);
  assert.deepEqual(data[0].dungeonRuns, [{ dungeonId: 12, mythicLevel: 14, score: 350 }]);
  await service.enqueueCurrentSeasonRefreshJobs({ characterLimit: 1 });
  assert.deepEqual(await Job.distinct("name", { status: "pending" }), ["Previous"]);
});

test("current refresh retries missing profiles after a week without resetting a queued detail retry", async () => {
  for (const [name, hours] of [["Recent", 160], ["Due", 170], ["Limited", 200]] as const) {
    const identity = await seed(name, { scoreHours: 240 });
    const limited = name === "Limited";
    await Job.collection.insertOne({
      ...identity, jobType: limited ? "season_progress" : "profile", season: limited ? season : null,
      status: limited ? "rate_limited" : "not_found", completedAt: limited ? null : ago(hours),
    });
  }
  await service.enqueueCurrentSeasonRefreshJobs({ characterLimit: 1 });
  assert.deepEqual(await Job.distinct("name", { status: "pending" }), ["Due"]);
  assert.deepEqual(await Job.distinct("name", { status: "rate_limited" }), ["Limited"]);
});

test("repairs respect missing, mismatched and legacy 400 cooldowns before applying the limit", async () => {
  for (const [name, status, hours] of [["Missing", "not_found", 48], ["Mismatch", "class_mismatch", 48],
    ["Legacy", "failed", 480], ["Expired", "not_found", 2400]] as const) {
    const identity = await seed(name);
    await Job.collection.insertOne({
      ...identity, jobType: "profile", season: null, status, completedAt: ago(hours), updatedAt: ago(hours),
      httpStatus: 400, lastError: '{"statusCode":400,"message":"Could not find requested character"}',
    });
  }
  await service.enqueueHistoricalScoreRepairJobs({ limit: 1 });
  assert.deepEqual(await Job.distinct("name", { status: "pending" }), ["Expired"]);
});

test("a malformed season row cannot erase an existing score", async (t) => {
  await seed("Stale", { scoreHours: 240 });
  t.mock.method(service, "fetchCharacterProfileScores", async () => ({
    ok: true, status: 200, data: { class: "Death Knight", mythic_plus_scores_by_season: [{ season, scores: {} }] },
  }));
  await service.enqueueCurrentSeasonRefreshJobs();
  await service.processPendingJobs();
  assert.equal((await Score.findOne({ season }).lean())?.scores.all, 2500);
  assert.equal(await Job.countDocuments({ status: "failed" }), 1);
});

test("crawler distinguishes missing profiles from bad requests and records actual writes", async (t) => {
  for (const name of ["Missing", "Invalid", "Valid", "Empty"]) await seed(name, { raidHours: 12 });
  t.mock.method(service, "fetchCharacterProfileScores", async ({ name }: { name: string }) => {
    if (name === "Valid" || name === "Empty") {
      const rows = name === "Valid" ? [{ season, scores: { all: 0 } }] : [];
      return { ok: true, status: 200, data: { class: "Death Knight", mythic_plus_scores_by_season: rows } };
    }
    const message = name === "Missing" ? "Could not find requested character" : "Invalid fields";
    return { ok: false, status: 400, error: JSON.stringify({ statusCode: 400, message }), retryable: false };
  });
  await service.enqueueCurrentSeasonRefreshJobs();
  assert.equal(await service.processPendingJobs(), 4);
  assert.deepEqual(await Job.distinct("name", { status: "not_found" }), ["Missing"]);
  assert.deepEqual((await Job.distinct("name", { status: "failed" })).sort(), ["Empty", "Invalid"]);
  assert.deepEqual(await Score.distinct("name", { season, scoreStatus: "no_score" }), ["Valid"]);
  const task = await TaskLog.findOne({ taskName: "Mythic+ Crawler" }).lean();
  assert.equal(task?.metadata?.scoresWritten, 1);
  assert.equal(task?.metadata?.notFound, 1);
  assert.equal(task?.metadata?.failed, 2);
});
