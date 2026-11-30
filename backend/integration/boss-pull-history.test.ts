import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import BossPullHistory from "../src/models/BossPullHistory";
import Guild from "../src/models/Guild";
import Raid from "../src/models/Raid";
import { migrateEmbeddedPullHistory, verifyBossPullHistoryMigration } from "../src/services/boss-pull-history.service";

process.env.BLIZZARD_CLIENT_ID ||= "test";
process.env.BLIZZARD_CLIENT_SECRET ||= "test";
process.env.RAIDER_IO_API_KEY ||= "test";

// Fixed localhost destination; never load deployment credentials or an application database.
const database = `wow_pull_history_test_${process.pid}`;
const RAID = 42;
const start = Date.parse("2025-03-01T19:00:00Z");

const legacyPulls = (count: number, report: string, killed: boolean) => Array.from({ length: count }, (_, index) => ({
  pullNumber: index + 1,
  fightPercentage: killed && index === count - 1 ? 0 : 90 - index,
  bossPercentage: 95 - index,
  phase: index < count / 2 ? "P1" : "P2",
  isKill: killed && index === count - 1,
  reportCode: report,
  fightId: index + 1,
  url: `https://www.warcraftlogs.com/reports/${report}#fight=${index + 1}`,
  timestamp: new Date(start + index * 300_000),
  duration: 200,
}));

const boss = (bossId: number, pulls: ReturnType<typeof legacyPulls>, extra: Record<string, unknown> = {}) => ({
  bossId, bossName: `Boss ${bossId}`, kills: pulls.some((pull) => pull.isKill) ? 1 : 0, bestPercent: 50,
  pullCount: pulls.length, timeSpent: pulls.length * 200, lastUpdated: new Date(start), pullHistory: pulls, ...extra,
});

const progress = (bosses: unknown[], extra: Record<string, unknown> = {}) => ({
  raidId: RAID, raidName: "Liberation", difficulty: "mythic", bossesDefeated: 0, totalBosses: 2, totalTimeSpent: 0,
  bosses, lastUpdated: new Date(start), ...extra,
});

test("MongoDB: embedded pull history moves out once and feeds prediction and Wipeprint", async () => {
  await mongoose.connect(`mongodb://127.0.0.1:27141/${database}?directConnection=true`, {
    autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000,
  });
  try {
    await BossPullHistory.createIndexes();
    const ids = Array.from({ length: 4 }, () => new mongoose.Types.ObjectId());
    const updatedAt = new Date("2026-11-01T00:00:00Z");
    const guild = (index: number, raidProgress: unknown[], lairProgress: unknown[] = []) => ({
      _id: ids[index], name: `Guild ${index}`, realm: "realm", region: "EU", crest: { emblem: { id: 7 } },
      progress: raidProgress, lairProgress, excludedRaidIds: [], createdAt: updatedAt, updatedAt,
    });
    await Guild.collection.insertMany([
      guild(0, [progress([
        boss(1001, legacyPulls(25, "target", false), { bestPullReportCode: "target", bestPullFightId: 7, bestPullPhase: { bossHealth: 60 } }),
        boss(1002, [], { pullCount: 0 }),
      ])], [progress([boss(1003, legacyPulls(3, "lair", false))], { lairEncounterId: 1003, totalBosses: 1 })]),
      guild(1, [progress([boss(1001, legacyPulls(30, "peer1", true))])]),
      guild(2, [progress([boss(1001, legacyPulls(40, "peer2", true)), boss(1002, legacyPulls(22, "peer2b", true))])]),
      guild(3, [progress([boss(1001, legacyPulls(50, "peer3", true))])]),
    ] as never[]);
    // A history a recalculation already wrote is newer than the embedded copy.
    await BossPullHistory.collection.insertOne({ guildId: ids[1], raidId: RAID, difficulty: "mythic", bossId: 1001,
      pullCount: 1, killed: false, signature: "newer", pulls: [{ pullNumber: 1, fightPercentage: 80, isKill: false }], updatedAt });

    const totals = await migrateEmbeddedPullHistory();
    assert.equal(totals.guilds, 4);
    assert.deepEqual(await migrateEmbeddedPullHistory(), { guilds: 0, pulls: 0 }, "a rerun has nothing left to move");
    assert.deepEqual(await verifyBossPullHistoryMigration(), { legacyGuilds: 0, bosses: 6, documents: 6, missing: 0 });

    const target: any = await Guild.collection.findOne({ _id: ids[0] });
    assert.equal(JSON.stringify(target).includes("pullHistory\""), false);
    assert.equal(+target.updatedAt, +updatedAt, "moving history is not a guild change");
    assert.equal(target.crest.emblem.id, 7);
    const [alpha, beta] = target.progress[0].bosses;
    assert.equal(alpha.bestPullBossHealth, 89, "health of pull 7 (95 - 6)");
    assert.equal(+alpha.lastPullAt, start + 24 * 300_000);
    assert.equal(typeof alpha.pullHistorySignature, "string");
    assert.equal(beta.pullHistorySignature, undefined);
    assert.equal(beta.pullCount, 0);
    assert.equal(target.lairProgress[0].bosses[0].pullHistorySignature !== undefined, true);

    const stored: any = await BossPullHistory.findOne({ guildId: ids[0], bossId: 1001 }).lean();
    assert.equal(stored.pulls.length, 25);
    assert.equal(stored.killed, false);
    assert.equal(stored.signature, alpha.pullHistorySignature);
    assert.equal("url" in stored.pulls[0], false, "links are rebuilt from report and fight");
    const kept: any = await BossPullHistory.findOne({ guildId: ids[1], bossId: 1001 }).lean();
    assert.equal(kept.signature, "newer");

    const prediction = (await import("../src/services/boss-kill-prediction.service")).default;
    const recent = await prediction.findMostRecentlyPulledBoss(ids[0], [RAID]);
    assert.equal(recent?.bossId, 1001, "the only unkilled boss with pulls");
    const result = await prediction.predictForGuildBoss("realm", "Guild 0", RAID, 1001, "mythic");
    assert.ok(result.available);
    assert.deepEqual(result.facts.phaseCounts, [{ phase: "P1", count: 13 }, { phase: "P2", count: 12 }]);
    assert.equal(result.facts.killedGuilds, 3);
    assert.equal(result.facts.currentPulls, 25);

    await Raid.create({ id: RAID, name: "Liberation", slug: "liberation", expansion: "The War Within",
      bosses: [{ id: 1001, name: "Alpha", slug: "alpha" }, { id: 1002, name: "Beta", slug: "beta" }] });
    const { generateWipeprintRound } = await import("../src/features/fun/generators/wipeprint");
    const round: any = await generateWipeprintRound();
    assert.equal(round.bossOptions.length, 2);
    assert.ok(round.pulls.length >= 20);
    assert.equal(round.pulls.at(-1).isKill, true);
    assert.ok(["Guild 2", "Guild 3"].includes(round.solution.sourceGuild.name), "only killed bosses with 20+ stored pulls qualify");

    const plan: any = await BossPullHistory.find({ difficulty: "mythic", killed: true, raidId: { $in: [RAID] }, pullCount: { $gte: 20 } })
      .select("-_id raidId bossId guildId").explain("executionStats");
    assert.equal(plan.executionStats.totalDocsExamined, 0, "the Wipeprint candidate list never loads pulls");
    assert.equal(plan.executionStats.nReturned, 3);
  } finally {
    if (mongoose.connection.name === database) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
