import mongoose, { Schema } from "mongoose";
import Character from "../models/Character";
import Guild from "../models/Guild";
import { ForeverCharacter, ForeverGuild } from "../features/forever/forever.models";
import { foreverVisibility } from "../features/forever/forever-visibility";

const surfaces = ["guild", "character", "forever_guild", "forever_character"] as const;
type Surface = (typeof surfaces)[number];
const threshold = 5;
const detailThreshold = 10;
const sources = ["entry", "directory", "search", "guild", "character", "standings", "other"] as const;
const schema = new Schema({
  _id: String, timestamp: { type: Date, required: true }, surface: { type: String, enum: surfaces, required: true },
  via: { type: String, enum: sources, required: true },
  profile: { type: Schema.Types.ObjectId, required: true }, visitor: { type: String, required: true },
}, { collection: "profile_views", versionKey: false });
schema.index({ timestamp: 1 }, { expireAfterSeconds: 90 * 86400 });
export const ProfileView = mongoose.model("ProfileView", schema);

// Check publication both when accepting a load and when resolving aggregate labels.
// Retail characters use the public Warcraft Logs ID and class pair.
async function publicProfiles(surface: Surface, ids: string[], lookupByWcl = false) {
  const match = { _id: { $in: ids } };
  switch (surface) {
    case "guild":
      return Guild.find(match).select("name realm region").lean();
    case "character": {
      const [wclCanonicalCharacterId, classID] = ids[0].split(":").map(Number);
      const identity = lookupByWcl ? { wclCanonicalCharacterId, classID } : match;
      return Character.find({ ...identity, wclProfileHidden: { $ne: true } }).select("name realm region").lean();
    }
    case "forever_guild":
      return ForeverGuild.find({ ...match, status: "approved", hidden: { $ne: true } }).select("name region").lean();
    case "forever_character": {
      const rows = await ForeverCharacter.find({ ...match, status: "tracked" }).select("name region slug source independentlyTracked guild.slug").lean();
      const policy = await foreverVisibility(rows);
      return rows.filter(row => policy.includes(row));
    }
  }
}

export async function recordProfile(body: Record<string, unknown>, hash: (scope: string) => string) {
  const { surface, key, eventId, via } = body;
  if (Object.keys(body).length !== 4 || !sources.some(source => source === via) || !surfaces.includes(surface as Surface) || typeof key !== "string" ||
    typeof eventId !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(eventId)) return 400;
  if (surface === "character" ? !/^[1-9]\d{0,14}:[1-9]\d?$/.test(key) : !/^[a-f0-9]{24}$/.test(key)) return 400;
  const [visible] = await publicProfiles(surface as Surface, [key], true);
  if (!visible) return 204;
  const profile = visible._id;
  const visitor = hash(`profile:${surface}:${profile}`);
  const _id = hash(`profile-event:${visitor}:${eventId}`);
  await ProfileView.updateOne({ _id }, { $setOnInsert: { timestamp: new Date(), surface, profile, visitor, via } }, { upsert: true });
  return 204;
}

export async function profileReport(since: Date) {
  const windowMs = Date.now() - since.getTime();
  const compare = windowMs <= 45 * 86400000;
  const start = compare ? new Date(since.getTime() - windowMs) : since;
  const rows = await ProfileView.aggregate<{ surface: Surface; profile: string; visitors: number; prior: number; views: number; sources: number[] }>([
    { $match: { timestamp: { $gte: start } } },
    { $group: {
      _id: { surface: "$surface", profile: "$profile", visitor: "$visitor" },
      views: { $sum: { $cond: [{ $gte: ["$timestamp", since] }, 1, 0] } },
      sources: { $addToSet: { $cond: [{ $gte: ["$timestamp", since] }, "$via", null] } },
      prior: { $max: { $cond: [{ $lt: ["$timestamp", since] }, 1, 0] } },
    } },
    { $group: {
      _id: { surface: "$_id.surface", profile: "$_id.profile" },
      visitors: { $sum: { $cond: [{ $gt: ["$views", 0] }, 1, 0] } },
      ...Object.fromEntries(sources.map(source => [source, { $sum: { $cond: [{ $in: [source, "$sources"] }, 1, 0] } }])),
      prior: { $sum: "$prior" }, views: { $sum: "$views" },
    } },
    { $match: { visitors: { $gte: threshold } } },
    { $project: { _id: 0, surface: "$_id.surface", profile: { $toString: "$_id.profile" }, visitors: 1, prior: 1, views: 1, sources: sources.map(source => "$" + source) } },
    { $sort: { visitors: -1, views: -1, profile: 1 } },
  ]).allowDiskUse(true);
  const groups = await Promise.all(surfaces.map(async surface => {
    const ranked = rows.filter(row => row.surface === surface);
    if (!ranked.length) return { surface, entries: [] };
    const profiles = await publicProfiles(surface, ranked.map(row => row.profile));
    const labels = new Map(profiles.map(row => [String(row._id),
      row.name && [row.name, "realm" in row && row.realm, row.region?.toUpperCase()].filter(Boolean).join(" · ")]));
    const entries = ranked.flatMap(({ profile, visitors, prior, views, sources: counts }) => {
      const label = labels.get(profile);
      const paths = sources.flatMap((source, i) => counts[i] >= detailThreshold ? [{ source, visitors: counts[i] }] : []);
      return label ? [{ label, visitors, previous: visitors >= detailThreshold && prior >= detailThreshold ? prior : null, views, paths }] : [];
    });
    return { surface, entries: entries.slice(0, 25) };
  }));
  return { threshold, detailThreshold, groups };
}
