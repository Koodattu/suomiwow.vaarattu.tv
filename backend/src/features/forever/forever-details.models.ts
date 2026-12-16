import mongoose, { Schema } from "mongoose";

// Profile sections live beside, not inside, `forever_characters`: leaderboard scans
// over the character collection stay small while profiles carry full gear lists.
const killSchema = new Schema({ at: { type: Date, required: true }, guildSlug: String }, { _id: false });
const bossSchema = new Schema({
  id: { type: Number, required: true }, boss: { type: String, required: true }, instance: { type: String, required: true },
  count: { type: Number, required: true }, lastKillAt: { type: Date, required: true }, firstKillAt: Date,
  kills: { type: [killSchema], default: [] },
}, { _id: false });
const detailSchema = new Schema({
  region: { type: String, enum: ["eu", "us"], required: true }, slug: { type: String, required: true },
  // `armory` holds the profile sections (equipment, talents, professions, PvP) and `blizzard` the
  // statistics and achievements. Both come from the official profile API since December 2026, except gear read
  // from the public Armory page for characters the API cannot find (forever-blizzard.worker.ts).
  armory: { type: new Schema({
    fetchedAt: { type: Date, required: true }, sourceUpdatedAt: Date,
    gear: { type: [Schema.Types.Mixed], default: [] }, specs: { type: [Schema.Types.Mixed], default: [] },
    professions: { type: [Schema.Types.Mixed], default: [] },
    honorableKills: Number, pvpRank: Number, renderUrl: String,
    // The character's customization choices from the appearance section; absent until first read.
    customizations: { type: [Schema.Types.Mixed], default: undefined },
    // When re-reading gear stored in the old format failed or was skipped (forever-blizzard.worker.ts, upgradeGear).
    gearUpgradeFailedAt: Date,
  }, { _id: false }) },
  blizzard: { type: new Schema({
    fetchedAt: { type: Date, required: true },
    // The character's last save as Blizzard reports it, shared by every section; sent back as If-Modified-Since.
    modifiedAt: Date,
    achievementPoints: Number, achievementCount: Number,
    records: { type: Schema.Types.Mixed, default: {} },
    achievements: { type: [new Schema({ id: Number, name: String, completedAt: Date }, { _id: false })], default: [] },
    bosses: { type: [bossSchema], default: [] },
    // Raid encounter criteria first seen complete, dated to the check window that saw them.
    // Raid full-clear (and Onyxia) achievements with their exact completion times.
    raidClears: { type: [new Schema({ id: Number, name: String, completedAt: Date }, { _id: false })], default: [] },
    raidCriteria: { type: [new Schema({ id: { type: Number, required: true }, seenAt: { type: Date, required: true }, after: Date }, { _id: false })], default: [] },
  }, { _id: false }) },
}, { timestamps: true, collection: "forever_character_details" });
detailSchema.index({ region: 1, slug: 1 });

// One row per item ID. Item data never changes, so a resolved level is permanent;
// IDs missing from every catalog are retried weekly as Blizzard publishes new items.
// `effects` are the item's effect lines from Wowhead (see forever-wowhead.ts), read once on the same terms.
const itemSchema = new Schema({
  _id: { type: Number, required: true }, level: Number, name: String, namespace: String,
  checkedAt: Date, nextCheckAt: Date, misses: { type: Number, default: 0 },
  // From Wowhead (forever-wowhead.ts): effect lines, and the item level used where `level` is unknown.
  effects: { type: [String], default: undefined }, wowheadLevel: Number, effectsCheckedAt: Date, effectsNextCheckAt: Date, effectsMisses: Number,
}, { collection: "forever_items" });
itemSchema.index({ nextCheckAt: 1, _id: 1 }, { partialFilterExpression: { nextCheckAt: { $type: "date" } } });
itemSchema.index({ effectsNextCheckAt: 1, _id: 1 }, { partialFilterExpression: { effectsNextCheckAt: { $type: "date" } } });

// Icon URLs keyed by `<media kind>:<id>` (item, spell, playable-specialization, profession, achievement). Icons never
// change, so each is read once; IDs without media are retried weekly.
const mediaSchema = new Schema({
  _id: { type: String, required: true }, icon: String, checkedAt: Date, nextCheckAt: Date, misses: { type: Number, default: 0 },
}, { collection: "forever_media" });
mediaSchema.index({ nextCheckAt: 1, _id: 1 }, { partialFilterExpression: { nextCheckAt: { $type: "date" } } });

// Every wearable item appearance in Forever's game tables, keyed by its item modified appearance ID (the ID Blizzard
// names a transmog by) and replaced daily (forever-appearance.ts). `own` marks the look an item has untransmogrified.
// Display 0 draws nothing; the "Hidden" transmogs use it.
const appearanceSchema = new Schema({
  _id: { type: Number, required: true }, item: { type: Number, required: true }, own: { type: Boolean, required: true },
  displayId: { type: Number, required: true }, inventoryType: { type: Number, required: true }, sheatheType: { type: Number, required: true },
}, { collection: "forever_appearances" });
appearanceSchema.index({ item: 1 }, { partialFilterExpression: { own: true } });

// Account-wide achievement completions per character (`<achievement id>:<epoch ms>`), keyed by the character's
// ID. Characters on one account show the same completion times, which is how alts are told apart.
const accountSignalSchema = new Schema({
  _id: { type: Schema.Types.ObjectId, required: true },
  region: { type: String, enum: ["eu", "us"], required: true },
  tokens: { type: [String], default: [] },
  readAt: { type: Date, required: true },
}, { collection: "forever_account_signals" });
accountSignalSchema.index({ tokens: 1 });

// One class's talent trees as the talent calculator lays them out, keyed by Forever's trait tree ID and replaced
// daily from the game tables (forever-talents.ts). `definitions` are Blizzard's talent IDs on the tree, which is how
// a character's learned talents find it. `spell` is the talent's spell, which Wowhead's talent pages are addressed by.
const talentEntrySchema = new Schema({ definition: Number, spell: Number, name: String, icon: Number, maxRanks: Number }, { _id: false });
const talentTreeSchema = new Schema({
  _id: { type: Number, required: true },
  definitions: { type: [Number], default: [] },
  tabs: { type: [new Schema({
    columns: Number, rows: Number,
    nodes: { type: [new Schema({ col: Number, row: Number, entries: { type: [talentEntrySchema], default: [] } }, { _id: false })], default: [] },
    // Prerequisite arrows as [from, to] indexes into `nodes`.
    edges: { type: [[Number]], default: [] },
  }, { _id: false })], default: [] },
}, { collection: "forever_talent_trees" });
talentTreeSchema.index({ definitions: 1 });

// Wowhead's talent calculator data for one talent tree, keyed by Wowhead's tree ID and replaced daily (forever-wowhead.ts):
// each talent's description at every rank, in the order Wowhead's build links list them, and the version those links
// start with.
const wowheadTalentTreeSchema = new Schema({
  _id: { type: Number, required: true }, version: { type: String, required: true },
  talents: { type: [new Schema({ definition: Number, descriptions: [String] }, { _id: false })], default: [] },
}, { collection: "forever_wowhead_talent_trees" });
wowheadTalentTreeSchema.index({ "talents.definition": 1 });

// Where one of our guilds logs on Warcraft Logs (forever-logs.worker.ts). The `_id` is our guild's slug.
const logGuildSchema = new Schema({
  _id: { type: String, required: true },
  /** Warcraft Logs guild IDs: its namesake there, and any guild its own raids were logged under. */
  ids: { type: [Number], default: [] },
  /** Warcraft Logs users whose personal logs its raids were in. */
  uploaders: { type: [Number], default: [] },
  nextListAt: Date,
  /** Guilds of the same name on Classic realms, once looked up. Listed only in searches, as most are other guilds. */
  namesakes: { type: [Number], default: undefined },
  /** The last search for logs through its raiders, the first one since a new unlogged boss kill, and the kills it was for. */
  searchedAt: Date, searchingSince: Date, searchedFor: { type: [String], default: [] },
  /** Its place among all guilds in the world in each raid, by progress, as Warcraft Logs ranks it. */
  worldRanks: { type: [new Schema({ raid: { type: String, required: true }, rank: { type: Number, required: true } }, { _id: false })], default: [] },
}, { collection: "forever_log_guilds", versionKey: false });
logGuildSchema.index({ nextListAt: 1 }, { partialFilterExpression: { nextListAt: { $type: "date" } } });

// Every report found for our guilds, with when to read it next.
const logReportSchema = new Schema({
  _id: { type: String, required: true },
  /** Filed under a raid on Warcraft Logs. Raids logged together with dungeons can be filed under the dungeons. */
  raid: { type: Boolean, required: true },
  /** The report's latest event; it moves while the raid is being logged live. */
  endTime: { type: Date, required: true },
  readAt: Date, nextReadAt: Date, failures: { type: Number, default: 0 },
  /** Kill IDs we did not recognize at read time, including those in mixed dungeon reports. */
  unmappedEncounters: { type: [Number], default: undefined },
  recoverAt: Date,
}, { collection: "forever_log_reports", versionKey: false });
logReportSchema.index({ nextReadAt: 1, _id: 1 }, { partialFilterExpression: { nextReadAt: { $type: "date" } } });

// One raid boss kill in one report. Several raiders can log the same kill (mergeLogKills joins them). Every player is
// kept, so characters tracked later still find their kills; `guildSlug` is a tracked player's guild when it was read.
const logKillSchema = new Schema({
  report: { type: String, required: true }, fight: { type: Number, required: true },
  bossKey: { type: String, required: true }, at: { type: Date, required: true },
  players: { type: [new Schema({ slug: { type: String, required: true }, guildSlug: String }, { _id: false })], default: [] },
}, { collection: "forever_log_kills", versionKey: false });
logKillSchema.index({ report: 1, fight: 1 }, { unique: true });
logKillSchema.index({ "players.slug": 1 });

export const ForeverLogGuild = mongoose.model("ForeverLogGuild", logGuildSchema);
export const ForeverLogReport = mongoose.model("ForeverLogReport", logReportSchema);
export const ForeverLogKill = mongoose.model("ForeverLogKill", logKillSchema);
export const ForeverCharacterDetail = mongoose.model("ForeverCharacterDetail", detailSchema);
export const ForeverAccountSignal = mongoose.model("ForeverAccountSignal", accountSignalSchema);
export const ForeverItem = mongoose.model("ForeverItem", itemSchema);
export const ForeverAppearance = mongoose.model("ForeverAppearance", appearanceSchema);
export const ForeverMedia = mongoose.model("ForeverMedia", mediaSchema);
export const ForeverTalentTree = mongoose.model("ForeverTalentTree", talentTreeSchema);
export const ForeverWowheadTalentTree = mongoose.model("ForeverWowheadTalentTree", wowheadTalentTreeSchema);
