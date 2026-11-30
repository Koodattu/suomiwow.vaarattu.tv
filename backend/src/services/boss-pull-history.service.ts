import { createHash } from "node:crypto";
import mongoose from "mongoose";
import BossPullHistory, { IStoredPull } from "../models/BossPullHistory";
import Guild, { IBossProgress, IRaidProgress } from "../models/Guild";
import logger from "../utils/logger";

type Difficulty = IRaidProgress["difficulty"];
type PullSource = Partial<Omit<IStoredPull, "timestamp">> & Pick<IStoredPull, "pullNumber" | "fightPercentage" | "isKill"> & { timestamp?: Date | string | null };

export interface BossPullHistoryScope {
  guildId: mongoose.Types.ObjectId;
  raidId: number;
  difficulty: Difficulty;
}

export interface BossPullHistoryWrite {
  bossId: number;
  pulls: IStoredPull[];
  signature: string;
}

// Fixed field order and no empty fields, so the same pulls always produce the same signature.
export function toStoredPull(pull: PullSource): IStoredPull {
  const stored: Record<string, unknown> = {
    pullNumber: pull.pullNumber,
    fightPercentage: pull.fightPercentage,
    bossPercentage: pull.bossPercentage,
    phase: pull.phase,
    isKill: pull.isKill,
    reportCode: pull.reportCode,
    fightId: pull.fightId,
    timestamp: pull.timestamp == null ? undefined : new Date(pull.timestamp),
    duration: pull.duration,
    progressDisplay: pull.progressDisplay,
  };
  for (const key of Object.keys(stored)) if (stored[key] == null) delete stored[key];
  return stored as unknown as IStoredPull;
}

export function pullHistorySignature(pulls: IStoredPull[]): string {
  return createHash("sha1").update(JSON.stringify(pulls)).digest("base64");
}

export function latestPullAt(pulls: IStoredPull[]): Date | undefined {
  let latest: Date | undefined;
  for (const pull of pulls) if (pull.timestamp && (!latest || pull.timestamp > latest)) latest = pull.timestamp;
  return latest;
}

// Writes changed bosses and removes history of bosses in scope that no longer have pulls.
export async function syncBossPullHistories(scope: BossPullHistoryScope, scopeBossIds: number[], keptBossIds: number[], writes: BossPullHistoryWrite[]): Promise<void> {
  const kept = new Set(keptBossIds);
  const removed = scopeBossIds.filter((bossId) => !kept.has(bossId));
  const operations: mongoose.AnyBulkWriteOperation[] = writes.map(({ bossId, pulls, signature }) => ({
    updateOne: {
      filter: { ...scope, bossId },
      update: { $set: { pullCount: pulls.length, killed: pulls.some((pull) => pull.isKill), signature, pulls } },
      upsert: true,
    },
  }));
  if (removed.length > 0) operations.push({ deleteMany: { filter: { ...scope, bossId: { $in: removed } } } });
  if (operations.length > 0) await BossPullHistory.bulkWrite(operations, { ordered: false });
}

export async function deleteBossPullHistories(scope: BossPullHistoryScope, bossIds: number[]): Promise<void> {
  if (bossIds.length > 0) await BossPullHistory.deleteMany({ ...scope, bossId: { $in: bossIds } });
}

export async function findBossPullHistory(scope: BossPullHistoryScope, bossId: number): Promise<IStoredPull[] | null> {
  const history = await BossPullHistory.findOne({ ...scope, bossId }).select("-_id pulls").lean();
  return history?.pulls ?? null;
}

type LegacyBoss = Omit<IBossProgress, "lastUpdated"> & { lastUpdated?: Date; pullHistory?: Array<PullSource & { url?: string }> };
type LegacyProgress = Omit<IRaidProgress, "bosses"> & { bosses?: LegacyBoss[] };
type LegacyGuild = { _id: mongoose.Types.ObjectId; updatedAt?: Date; progress?: LegacyProgress[]; lairProgress?: LegacyProgress[] };

const LEGACY_HISTORY_FILTER = { $or: [{ "progress.bosses.pullHistory": { $exists: true } }, { "lairProgress.bosses.pullHistory": { $exists: true } }] };

// The guild's embedded history becomes its own documents. Returns null when the guild changed meanwhile.
async function migrateGuild(guild: LegacyGuild): Promise<number | null> {
  const operations: mongoose.AnyBulkWriteOperation[] = [];
  let pullCount = 0;
  const strip = (progresses: LegacyProgress[] | undefined) => (progresses ?? []).map((progress) => ({
    ...progress,
    bosses: (progress.bosses ?? []).map(({ pullHistory, ...boss }) => {
      if (!pullHistory) return boss;
      if (pullHistory.length === 0) {
        const { pullHistorySignature: _signature, lastPullAt: _last, ...cleared } = boss;
        return cleared;
      }
      const pulls = pullHistory.map(toStoredPull);
      const signature = pullHistorySignature(pulls);
      pullCount += pulls.length;
      // Created only when missing: a document from a recalculation is newer than this copy.
      operations.push({
        updateOne: {
          filter: { guildId: guild._id, raidId: progress.raidId, difficulty: progress.difficulty, bossId: boss.bossId },
          update: { $setOnInsert: { pullCount: pulls.length, killed: pulls.some((pull) => pull.isKill), signature, pulls, updatedAt: new Date() } },
          upsert: true,
          timestamps: false,
        },
      });
      const bestPull = boss.bestPullReportCode && boss.bestPullFightId !== undefined
        ? pulls.find((pull) => pull.reportCode === boss.bestPullReportCode && pull.fightId === boss.bestPullFightId)
        : undefined;
      return {
        ...boss,
        ...(bestPull ? { bestPullBossHealth: bestPull.bossPercentage ?? 0 } : {}),
        ...(latestPullAt(pulls) ? { lastPullAt: latestPullAt(pulls) } : {}),
        pullHistorySignature: signature,
      };
    }),
  }));
  const progress = strip(guild.progress);
  const lairProgress = strip(guild.lairProgress);

  if (operations.length > 0) await BossPullHistory.bulkWrite(operations, { ordered: false });
  const update: Record<string, unknown> = { progress };
  if (guild.lairProgress) update.lairProgress = lairProgress;
  // Raw write: it keeps every other stored field as it is and does not touch updatedAt.
  const result = await Guild.collection.updateOne({ _id: guild._id, updatedAt: guild.updatedAt }, { $set: update });
  return result.matchedCount === 1 ? pullCount : null;
}

// Moves pull history out of guild documents. Safe to rerun: guilds without embedded history are skipped.
export async function migrateEmbeddedPullHistory(): Promise<{ guilds: number; pulls: number }> {
  const totals = { guilds: 0, pulls: 0 };
  const ids = await Guild.collection.find(LEGACY_HISTORY_FILTER, { projection: { _id: 1 } }).map((guild) => guild._id as mongoose.Types.ObjectId).toArray();
  for (const id of ids) {
    for (let attempt = 1; ; attempt++) {
      const guild = await Guild.collection.findOne({ _id: id, ...LEGACY_HISTORY_FILTER }, { projection: { updatedAt: 1, progress: 1, lairProgress: 1 } }) as LegacyGuild | null;
      if (!guild) break;
      const pulls = await migrateGuild(guild);
      if (pulls !== null) {
        totals.guilds++;
        totals.pulls += pulls;
        break;
      }
      if (attempt === 5) throw new Error(`Guild ${id} kept changing while its pull history was moved`);
    }
  }
  return totals;
}

export async function ensureBossPullHistoryMigration(): Promise<void> {
  await BossPullHistory.createIndexes();
  const totals = await migrateEmbeddedPullHistory();
  if (totals.guilds > 0) logger.info(`[Pull history] Moved ${totals.pulls} pulls of ${totals.guilds} guilds out of guild documents`);
}

// Fails when any guild still embeds pull history or a boss with history has no stored document.
export async function verifyBossPullHistoryMigration(): Promise<{ legacyGuilds: number; bosses: number; documents: number; missing: number }> {
  const legacyGuilds = await Guild.collection.countDocuments(LEGACY_HISTORY_FILTER);
  const expected = await Guild.collection.aggregate<{ guildId: mongoose.Types.ObjectId; raidId: number; difficulty: Difficulty; bossId: number }>([
    { $project: { progress: { $concatArrays: [{ $ifNull: ["$progress", []] }, { $ifNull: ["$lairProgress", []] }] } } },
    { $unwind: "$progress" },
    { $unwind: "$progress.bosses" },
    { $match: { "progress.bosses.pullHistorySignature": { $type: "string" } } },
    { $project: { _id: 0, guildId: "$_id", raidId: "$progress.raidId", difficulty: "$progress.difficulty", bossId: "$progress.bosses.bossId" } },
  ]).toArray();
  const stored = new Set((await BossPullHistory.find().select("-_id guildId raidId difficulty bossId").lean())
    .map((doc) => `${doc.guildId}:${doc.raidId}:${doc.difficulty}:${doc.bossId}`));
  const missing = expected.filter((boss) => !stored.has(`${boss.guildId}:${boss.raidId}:${boss.difficulty}:${boss.bossId}`)).length;
  return { legacyGuilds, bosses: expected.length, documents: stored.size, missing };
}
