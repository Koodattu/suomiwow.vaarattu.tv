import mongoose, { Schema } from "mongoose";
import { DETAIL_TIERS, detailTierLevels } from "./forever-policy";

const identity = { region: { type: String, enum: ["eu", "us"], required: true }, slug: { type: String, required: true } };
const polling = {
  nextFetchAt: { type: Date, default: Date.now }, lastAttemptAt: Date, lastFetchedAt: Date,
  failures: { type: Number, default: 0 }, errorCode: String,
};
const member = new Schema({ ...identity, name: String, level: Number, className: String, race: String, faction: String, blizzardId: Number, rank: Number }, { _id: false });
const characterSchema = new Schema({
  ...identity, ...polling,
  status: { type: String, enum: ["pending", "tracked", "paused", "rejected"], default: "pending", required: true },
  proposedBy: String, source: { type: String, enum: ["proposal", "admin", "guild", "seed"], required: true },
  independentlyTracked: Boolean,
  namegameBatch: { type: String, select: false },
  nameRating: { type: new Schema({
    name: { type: String, required: true }, score: { type: Number, required: true }, category: { type: String, required: true },
  }, { _id: false }) },
  twitchChannel: String, twitchIsLive: Boolean, twitchCheckedAt: Date, twitchNextCheckAt: Date,
  name: String, level: Number, className: String, race: String, faction: String, ruleset: String, avatarUrl: String, blizzardId: Number,
  // When Blizzard's current image addresses were last read (forever-blizzard.worker.ts).
  imagesReadAt: Date,
  gender: { type: String, enum: ["male", "female"] },
  // When a roster member below 60 was queued for the one profile read that brings its gender (see forever-policy.ts).
  genderRequestedAt: Date,
  sourceUpdatedAt: Date, lastLevelAt: Date, refreshRequestedAt: Date, refreshQueuedAt: Date,
  // A visitor's refresh: the profile is read first (refreshRequestedAt), then the details, and both are cleared once tried.
  detailsRequestedAt: Date, refreshCooldownUntil: Date,
  estimatedLevel60At: Date, level60NextCheckAt: Date,
  // Profile details (gear, talents, statistics, achievements). A level 60's are due when Blizzard saves the
  // character, and null means up to date; below 60 this is the next scheduled check. Missing means never read.
  statsNextCheckAt: Date, statsFailures: Number,
  profileFetchedAt: Date, profileLevel: Number,
  // A level 60's latest save time on each Helsinki day: Blizzard saves a character while it is online,
  // so analytics can tell who was online in any 24 hours ending at a day's end or now.
  onlineDays: { type: [{ type: Date }], default: undefined },
  lowLevelRecheck: Boolean,
  // Set when the worker paused a missing character; any approved roster listing it again resumes tracking.
  retiredAt: Date,
  rosterObservedAt: Date, rosterLevel: Number, rosterGuildSlug: String, rosterCoverageUntil: Date,
  guild: { type: new Schema({ ...identity, name: String }, { _id: false }), default: null },
  history: { type: [new Schema({ level: { type: Number, required: true }, observedAt: { type: Date, required: true }, sourceUpdatedAt: Date,
    source: { type: String, enum: ["character", "roster"] } }, { _id: false })], default: [] },
}, { timestamps: true, collection: "forever_characters" });
characterSchema.index({ region: 1, slug: 1 }, { unique: true });
characterSchema.index({ "nameRating.score": -1, "nameRating.name": 1, _id: 1 }, { partialFilterExpression: { "nameRating.score": { $exists: true } } });
characterSchema.index({ status: 1, _id: 1 }, { name: "unrated_unclaimed_names",
  partialFilterExpression: { status: "tracked", nameRating: null, namegameBatch: null } });
characterSchema.index({ status: 1, refreshRequestedAt: 1, _id: 1 });
characterSchema.index({ status: 1, level: -1, name: 1 });
characterSchema.index({ region: 1, status: 1, level: -1, lastLevelAt: 1, _id: 1 });
characterSchema.index({ level60NextCheckAt: 1, _id: 1 }, { partialFilterExpression: { region: "eu", status: "tracked", level: 60 } });
characterSchema.index({ statsNextCheckAt: 1, _id: 1 }, { partialFilterExpression: { region: "eu", status: "tracked", level: 60 } });
for (const tier of DETAIL_TIERS) characterSchema.index({ statsNextCheckAt: 1, _id: 1 },
  { name: `details_due_${tier.min}`, partialFilterExpression: { region: "eu", status: "tracked", level: detailTierLevels(tier) } });
characterSchema.index({ detailsRequestedAt: 1, _id: 1 }, { partialFilterExpression: { detailsRequestedAt: { $type: "date" } } });
characterSchema.index({ twitchChannel: 1 }, { partialFilterExpression: { twitchChannel: { $type: "string" } } });
characterSchema.index({ twitchNextCheckAt: 1, _id: 1 }, { partialFilterExpression: { status: "tracked", twitchChannel: { $type: "string" } } });
characterSchema.index({ status: 1, nextFetchAt: 1, _id: 1 });
characterSchema.index({ status: 1, profileFetchedAt: 1, sourceUpdatedAt: 1, nextFetchAt: 1, _id: 1 });
characterSchema.index({ rosterCoverageUntil: 1 });
characterSchema.index({ status: 1, lowLevelRecheck: 1, rosterCoverageUntil: 1 });
characterSchema.index({ region: 1, rosterGuildSlug: 1 });
characterSchema.index({ failures: 1, _id: 1 }, { partialFilterExpression: { failures: { $gte: 5 } } });
characterSchema.index({ region: 1, blizzardId: 1 }, { partialFilterExpression: { blizzardId: { $type: "number" } } });
characterSchema.index({ region: 1, status: 1, "guild.slug": 1 });

const guildSchema = new Schema({
  ...identity, ...polling, name: { type: String, required: true },
  status: { type: String, enum: ["proposed", "pending", "approved", "paused", "rejected"], default: "pending", required: true },
  proposedBy: String, hidden: { type: Boolean, default: false },
  // The character whose profile first showed this guild. Guilds found before this was recorded lack it.
  foundBy: Schema.Types.ObjectId,
  manualReviewAt: Date,
  // Suggested guilds are fetched only after an admin asks for a roster preview; cleared by the next successful fetch.
  previewRequestedAt: Date,
  autoReview: { type: new Schema({
    action: { type: String, enum: ["approved", "rejected"], required: true },
    reviewedAt: { type: Date, required: true },
    structured: { type: Number, required: true }, decision: { type: Number, required: true },
    // Older decisions have no evidence snapshot; never infer one from the latest roster.
    evidence: { type: new Schema({ guildName: String, characterNames: [String] }, { _id: false }) },
    fingerprint: String, model: String, version: Number, rosterFetchedAt: Date,
  }, { _id: false }) },
  rosterPollingVersion: Number,
  roster: { type: [member], default: [] },
  // Faction, ruleset, crest and founding time from Blizzard's guild API, rechecked weekly with the roster.
  // Every member shares the guild's ruleset.
  faction: String, ruleset: String, crest: Schema.Types.Mixed, foundedAt: Date, guildCheckedAt: Date,
  languageDueAt: Date, languageLease: { type: String, select: false },
  languageAssessment: { type: new Schema({
    automationChecked: Boolean,
    fingerprint: String, assessedAt: Date, nameCount: Number, source: { type: String, enum: ["roster", "profiles"] },
    structured: Number,
    decision: { type: new Schema({
      percent: { type: Number, required: true }, yes: { type: Boolean, required: true },
      confidence: { type: String, enum: ["low", "medium", "high"], required: true },
    }, { _id: false }) },
  }, { _id: false }) },
}, { timestamps: true, collection: "forever_guilds" });
guildSchema.index({ region: 1, slug: 1 }, { unique: true });
guildSchema.index({ status: 1, nextFetchAt: 1 });
guildSchema.index({ status: 1, lastFetchedAt: 1, nextFetchAt: 1 });
guildSchema.index({ languageDueAt: 1 }, { sparse: true });

const workerSchema = new Schema({
  _id: { type: String, default: "armory" }, leaseToken: String, leaseUntil: Date,
  nextRequestAt: { type: Date, default: Date.now }, lastTickAt: Date, lastSuccessAt: Date, errorCode: String,
  failedJobs: { type: [String], default: [] }, failureWindowStartedAt: Date,
  consecutiveGuilds: { type: Number, default: 0 },
  consecutiveNewCharacters: { type: Number, default: 0 },
  consecutiveNewGuilds: { type: Number, default: 0 },
  namegameRevision: { type: Number, default: 0 },
  leaderboardRevision: { type: Number, default: 0 },
  /** When level 60 online times started being recorded; earlier days have none. */
  onlineSince: Date,
  /** When our guilds were last looked up on Warcraft Logs, and when logs of unlogged kills were last searched for. */
  logGuildsMatchedAt: Date, logsSearchedAt: Date,
  /** When their world ranks were last read there. */
  logRanksReadAt: Date,
  /** Shared across restarts and workers holding the logs lease. */
  logCatalogCheckedAt: Date, logUnknownEncounters: { type: [Number], default: undefined },
  logRecoveryCheckedAt: Date,
  /** When items with a random suffix, once rejected by the item name check, were queued again (once). */
  suffixItemsRequeuedAt: Date,
}, { collection: "forever_worker" });
const limitSchema = new Schema({ _id: String, count: { type: Number, default: 0 }, expiresAt: Date }, { collection: "forever_request_limits" });
limitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ForeverCharacter = mongoose.model("ForeverCharacter", characterSchema);
export const ForeverGuild = mongoose.model("ForeverGuild", guildSchema);
export const ForeverWorker = mongoose.model("ForeverWorker", workerSchema);
export const ForeverRequestLimit = mongoose.model("ForeverRequestLimit", limitSchema);
