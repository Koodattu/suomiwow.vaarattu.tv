import mongoose, { Schema, Types } from "mongoose";

// One progression pull, up to and including the first kill.
export interface IStoredPull {
  pullNumber: number;
  fightPercentage: number; // Raw WCL value; zero can also mean unavailable on old reports
  bossPercentage?: number;
  phase?: string; // "P1", "I2", ...
  isKill: boolean;
  reportCode?: string;
  fightId?: number;
  timestamp?: Date;
  duration?: number; // seconds
  progressDisplay?: string;
}

// Kept outside guild documents so guild reads do not pull every chart into the cache.
export interface IBossPullHistory {
  guildId: Types.ObjectId;
  raidId: number;
  difficulty: "mythic" | "heroic";
  bossId: number;
  pullCount: number;
  killed: boolean;
  signature: string;
  pulls: IStoredPull[];
  updatedAt: Date;
}

const StoredPullSchema = new Schema<IStoredPull>(
  {
    pullNumber: { type: Number, required: true },
    fightPercentage: { type: Number, required: true },
    bossPercentage: { type: Number },
    phase: { type: String },
    isKill: { type: Boolean, required: true },
    reportCode: { type: String },
    fightId: { type: Number },
    timestamp: { type: Date },
    duration: { type: Number },
    progressDisplay: { type: String },
  },
  { _id: false },
);

const BossPullHistorySchema = new Schema<IBossPullHistory>(
  {
    guildId: { type: Schema.Types.ObjectId, ref: "Guild", required: true },
    raidId: { type: Number, required: true },
    difficulty: { type: String, enum: ["mythic", "heroic"], required: true },
    bossId: { type: Number, required: true },
    pullCount: { type: Number, required: true },
    killed: { type: Boolean, required: true },
    signature: { type: String, required: true },
    pulls: { type: [StoredPullSchema], default: [] },
  },
  { timestamps: { createdAt: false, updatedAt: true }, collection: "bosspullhistories" },
);

BossPullHistorySchema.index({ guildId: 1, raidId: 1, difficulty: 1, bossId: 1 }, { unique: true });
// Kill prediction compares every guild on one boss.
BossPullHistorySchema.index({ raidId: 1, difficulty: 1, bossId: 1 });
// Covers the Wipeprint candidate list so a round never loads the pulls of every boss.
BossPullHistorySchema.index({ difficulty: 1, killed: 1, raidId: 1, pullCount: 1, bossId: 1, guildId: 1 });

export default mongoose.model<IBossPullHistory>("BossPullHistory", BossPullHistorySchema);
