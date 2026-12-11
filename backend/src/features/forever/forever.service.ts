import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { guildsReadyForLanguageAssessment } from "./forever-guild-language";
import { ForeverCharacter, ForeverGuild, ForeverRequestLimit, ForeverWorker } from "./forever.models";
import { ArmoryError, armoryUrl, normalizeSlug, parseArmoryInput } from "./forever-armory";
import { mayFetchProfile, MINUTE, profileFetchEligibility, REFRESH_COOLDOWN, REFRESHES_PER_HOUR, REFRESHES_PER_VISITOR, refreshState } from "./forever-policy";
import { normalizeTwitchChannel } from "./forever-twitch";
import { foreverVisibility, visibleForeverCharacters } from "./forever-visibility";
import foreverRunner from "./forever.worker";
import { ForeverCharacterDetail } from "./forever-details.models";
import { averageItemLevel, detailMediaKeys, gearTooltip, type ForeverCustomization, type ForeverGearItem, type ForeverProfession, type ForeverSpec, type StoredBoss } from "./forever-details";
import { foreverCharacterRanks, itemLevels, mediaIcons, specIconKey } from "./forever-records";
import { itemEffects } from "./forever-wowhead";
import { characterModel, storedLooks, type ModelCharacter } from "./forever-appearance";
import { characterTalentTree } from "./forever-talents";
import { characterLogKills, characterRaidProgress } from "./forever-raids";
import { raidFor } from "./forever-raid-catalog";
import { releaseRosterCoverage } from "./forever-roster-sync";
import { accountCharacters } from "./forever-accounts";

import { ForeverError } from "./forever-errors";
import { FOREVER_PUBLIC_FIELDS as publicFields, foreverLevel60Placing, invalidateForeverLeaderboard } from "./forever-leaderboard";
export { ForeverError } from "./forever-errors";
export { leaderboard } from "./forever-leaderboard";
export function objectId(value: unknown): mongoose.Types.ObjectId {
  if (typeof value !== "string" || !/^[a-f\d]{24}$/i.test(value)) throw new ForeverError("not_found", 404);
  return new mongoose.Types.ObjectId(value);
}

export async function consumeLimit(userId: string, action: string, max: number, now = Date.now()): Promise<void> {
  const hour = Math.floor(now / (60 * MINUTE));
  const hash = createHash("sha256").update(`${userId}:${action}:${hour}`).digest("hex");
  try {
    const result = await ForeverRequestLimit.findOneAndUpdate({ _id: hash, count: { $lt: max } }, {
      $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((hour + 2) * 60 * MINUTE) },
    }, { upsert: true, returnDocument: "after" });
    if (!result) throw new ForeverError("rate_limited", 429);
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      // Another request may have created the bucket after our upsert matched nothing.
      // Retry only the bounded increment; a full bucket still cannot exceed max.
      const result = await ForeverRequestLimit.findOneAndUpdate({ _id: hash, count: { $lt: max } }, { $inc: { count: 1 } }, { returnDocument: "after" });
      if (result) return;
      throw new ForeverError("rate_limited", 429);
    }
    throw error;
  }
}

function twitchChannelInput(value: unknown) {
  try { return normalizeTwitchChannel(value); } catch { throw new ForeverError("invalid_twitch"); }
}

export async function setCharacterTwitch(id: unknown, value: unknown) {
  const twitchChannel = twitchChannelInput(value);
  const result = await ForeverCharacter.updateOne({ _id: objectId(id) }, {
    ...(twitchChannel ? { $set: { twitchChannel } } : {}),
    $unset: { twitchIsLive: 1, twitchCheckedAt: 1, twitchNextCheckAt: 1, ...(!twitchChannel ? { twitchChannel: 1 } : {}) },
  });
  if (!result.matchedCount) throw new ForeverError("not_found", 404);
  await invalidateForeverLeaderboard();
}

export async function addCharacter(url: unknown, source: "admin" | "proposal", userId: string, twitch?: unknown) {
  const twitchChannel = source === "admin" && twitch !== undefined ? twitchChannelInput(twitch) : undefined;
  let identity;
  try { identity = parseArmoryInput(url); } catch (error) {
    if (error instanceof ArmoryError) throw new ForeverError("invalid_url");
    throw error;
  }
  if (source === "proposal") await consumeLimit(userId, "proposal", 5);
  try {
    await ForeverCharacter.updateOne(identity, { $setOnInsert: {
      ...identity, source, proposedBy: userId, status: "pending", nextFetchAt: new Date(),
    } }, { upsert: true });
  } catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
  if (source === "admin") {
    // Explicit admin action may resume a paused/rejected character. Existing retry deadlines remain intact.
    await ForeverCharacter.updateOne(identity, { $set: { status: "tracked", independentlyTracked: true, failures: 0 }, $unset: { retiredAt: 1 } });
  }
  const character = await ForeverCharacter.findOne(identity).select("status").lean();
  if (twitchChannel !== undefined) await setCharacterTwitch(String(character!._id), twitchChannel);
  else if (source === "admin") await invalidateForeverLeaderboard();
  return { id: String(character!._id), status: character!.status };
}

export async function addGuild(input: unknown, source: "admin" | "proposal", userId: string) {
  let identity;
  try { identity = parseArmoryInput(input, "guild"); } catch { throw new ForeverError("invalid_url"); }
  if (source === "proposal") await consumeLimit(userId, "proposal", 5);
  const name = typeof input === "string" && !/^https?:/i.test(input.trim()) ? input.trim() : identity.slug.replace(/-/g, " ");
  try {
    await ForeverGuild.updateOne(identity, { $setOnInsert: {
      ...identity, name, proposedBy: userId, status: source === "proposal" ? "proposed" : "pending", nextFetchAt: new Date(),
    } }, { upsert: true });
  } catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
  // Admin additions queue a preview. Reopening a rejected guild stays under manual review.
  if (source === "admin") await ForeverGuild.updateOne({ ...identity, status: { $in: ["proposed", "rejected"] } }, { $set: { status: "pending", nextFetchAt: new Date(), manualReviewAt: new Date() } });
  const guild = await ForeverGuild.findOne(identity).select("status").lean();
  return { id: String(guild!._id), status: guild!.status };
}

export async function setGuildVisibility(id: unknown, hidden: unknown) {
  if (typeof hidden !== "boolean") throw new ForeverError("invalid_input");
  const result = await ForeverGuild.updateOne({ _id: objectId(id) }, { $set: { hidden, manualReviewAt: new Date() } });
  if (!result.matchedCount) throw new ForeverError("not_found", 404);
  await invalidateForeverLeaderboard();
  if (hidden) {
    const guild = await ForeverGuild.findById(objectId(id)).select("region slug").lean();
    await releaseRosterCoverage({ region: guild!.region, rosterGuildSlug: guild!.slug }, new Date());
  }
}

export async function setCharacterStatus(id: unknown, status: unknown) {
  if (!["tracked", "paused", "rejected"].includes(String(status))) throw new ForeverError("invalid_input");
  // An admin's decision replaces the worker's missing-character pause, which a roster would undo.
  // A resumed character gets a fresh run of attempts before it can count as missing again.
  const result = await ForeverCharacter.updateOne({ _id: objectId(id) }, { $set: { status, ...(status === "tracked" ? { independentlyTracked: true, failures: 0 } : {}) },
    $unset: { retiredAt: 1 } });
  if (!result.matchedCount) throw new ForeverError("not_found", 404);
  await invalidateForeverLeaderboard();
}

export async function adminCharacterAction(ids: unknown, action: unknown) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 || !["tracked", "paused", "rejected", "retry"].includes(String(action))) throw new ForeverError("invalid_input");
  const uniqueIds = [...new Set(ids.map((id) => String(objectId(id))))];
  const filter: Record<string, unknown> = { _id: { $in: uniqueIds } };
  if (action === "retry") {
    filter.status = "tracked";
    filter.$and = [profileFetchEligibility];
    filter.$or = [{ lastAttemptAt: { $exists: false } }, { lastAttemptAt: { $lte: new Date(Date.now() - 5 * MINUTE) } }];
  } else if (action === "paused") filter.status = "tracked";
  else if (action === "rejected") filter.status = "pending";
  else filter.$or = [{ status: { $ne: "tracked" } }, { independentlyTracked: { $ne: true } }];
  // Admin retries override an individual backoff, never the shared Retry-After pause.
  const result = await ForeverCharacter.updateMany(filter, action === "retry" ? { $set: { nextFetchAt: new Date(), refreshQueuedAt: new Date() } }
    : { $set: { status: action, ...(action === "tracked" ? { independentlyTracked: true, failures: 0 } : {}) }, $unset: { retiredAt: 1 } });
  if (result.modifiedCount && action !== "retry") await invalidateForeverLeaderboard();
  return { updated: result.modifiedCount, skipped: uniqueIds.length - result.modifiedCount };
}

export async function adminRefreshNow(id: unknown) {
  const requestedAt = new Date();
  const characterId = objectId(id);
  const existing = await ForeverCharacter.findById(characterId).select("level rosterLevel").lean();
  if (existing && !mayFetchProfile(existing.level, existing.rosterLevel)) throw new ForeverError("below_armory_level");
  const result = await ForeverCharacter.updateOne({ ...await visibleForeverCharacters(), _id: characterId, status: "tracked" }, {
    $set: { refreshRequestedAt: requestedAt, nextFetchAt: requestedAt },
  });
  if (!result.matchedCount) throw new ForeverError("not_found", 404);
  // Try immediately using the same distributed lease and rate limits as the worker.
  // If it is busy, the persisted priority request is picked up on its next tick.
  await foreverRunner.tick();
  const character = await ForeverCharacter.findById(characterId).select("refreshRequestedAt lastAttemptAt errorCode").lean();
  const attempted = !character?.refreshRequestedAt && character?.lastAttemptAt && character.lastAttemptAt >= requestedAt;
  if (attempted) await invalidateForeverLeaderboard();
  return { refreshState: attempted ? (character.errorCode ? "failed" : "refreshed") : "prioritized" };
}

const refreshFields = "refreshRequestedAt detailsRequestedAt refreshCooldownUntil errorCode statsFailures";
async function refreshableCharacter(id: mongoose.Types.ObjectId) {
  const character = await ForeverCharacter.findOne({ ...await visibleForeverCharacters(), _id: id, status: "tracked" })
    .select(`${refreshFields} region level rosterLevel failures`).lean();
  if (!character) throw new ForeverError("not_found", 404);
  return character;
}

/** How a character's refresh is going; its page asks every few seconds while one is under way. */
export async function refreshStatus(id: unknown) {
  return refreshState(await refreshableCharacter(objectId(id)));
}

/** Puts a character first in line for both its profile and its details. `visitor` is an account or a guest's network. */
export async function requestRefresh(id: unknown, visitor: string) {
  const characterId = objectId(id);
  const character = await refreshableCharacter(characterId);
  if (!mayFetchProfile(character.level, character.rosterLevel)) throw new ForeverError("below_armory_level");
  // A failed character waits for its own retry.
  if (character.failures) throw new ForeverError("unavailable", 409);
  const state = refreshState(character);
  // Joining a refresh under way, or asking again too soon, costs the visitor nothing.
  if (state.pending || state.availableAt) return state;
  await consumeLimit(visitor, "refresh", REFRESHES_PER_VISITOR);
  await consumeLimit("everyone", "refresh", REFRESHES_PER_HOUR);
  const now = new Date();
  // Of simultaneous requests only one starts; the others see its state.
  await ForeverCharacter.updateOne({ _id: characterId, status: "tracked", failures: 0, refreshRequestedAt: null, detailsRequestedAt: null,
    $or: [{ refreshCooldownUntil: null }, { refreshCooldownUntil: { $lte: now } }] },
  { $set: { refreshRequestedAt: now, refreshCooldownUntil: new Date(now.getTime() + REFRESH_COOLDOWN),
    // Without a known level there are no details to read yet; the first profile queues them.
    ...(character.region === "eu" && character.level != null ? { detailsRequestedAt: now } : {}) } });
  return refreshStatus(id);
}

export async function setGuildStatus(id: unknown, status: unknown) {
  if (!["approved", "paused", "rejected"].includes(String(status))) throw new ForeverError("invalid_input");
  const result = await ForeverGuild.updateOne({ _id: objectId(id) }, { $set: {
    status, ...(status === "rejected" ? { hidden: true } : {}), manualReviewAt: new Date(),
  } });
  if (!result.matchedCount) throw new ForeverError("not_found", 404);
  await invalidateForeverLeaderboard();
  // Approval queues a fresh roster. Pausing stops expansion; already tracked members remain tracked.
  if (status === "approved") await ForeverGuild.updateOne({ _id: objectId(id), failures: 0 }, { $set: { nextFetchAt: new Date() } });
  else {
    const guild = await ForeverGuild.findById(objectId(id)).select("region slug").lean();
    await releaseRosterCoverage({ region: guild!.region, rosterGuildSlug: guild!.slug }, new Date());
  }
}

export async function refreshGuild(id: unknown) {
  const guild = await ForeverGuild.findById(objectId(id)).lean();
  if (!guild) throw new ForeverError("not_found", 404);
  const now = new Date();
  const result = await ForeverGuild.updateOne({ _id: guild._id, status: { $in: ["proposed", "pending", "approved"] }, hidden: { $ne: true },
    $or: [{ lastAttemptAt: { $exists: false } }, { lastAttemptAt: { $lte: new Date(now.getTime() - 5 * MINUTE) } }],
  }, { $set: { nextFetchAt: now, ...(guild.status === "proposed" ? { previewRequestedAt: now } : {}) } });
  return { updated: result.modifiedCount, skipped: 1 - result.modifiedCount };
}

export async function characterDetail(id: unknown) {
  let identity: Record<string, unknown>;
  if (typeof id === "string" && /^[a-f\d]{24}$/i.test(id)) identity = { _id: objectId(id) };
  else {
    try { identity = { region: "eu", slug: normalizeSlug(id) }; }
    catch { throw new ForeverError("not_found", 404); }
  }
  // One indexed lookup, then the visibility policy for this character alone: the full filter is far larger than the query.
  const found = await ForeverCharacter.findOne({ ...identity, status: "tracked" }).select(`${publicFields} history source independentlyTracked gender ${refreshFields}`).lean();
  if (!found || !(await foreverVisibility([found])).includes(found)) throw new ForeverError("not_found", 404);
  const { source: _source, independentlyTracked: _independent, gender, refreshRequestedAt, detailsRequestedAt, refreshCooldownUntil, statsFailures, ...character } = found;
  const alts = await accountCharacters(character._id);
  const [profile, guild, ranks, level60] = await Promise.all([characterProfile(character._id, character.region, character.level, alts.map(alt => alt.slug), { race: character.race, gender, className: character.className }),
    character.guild?.slug ? ForeverGuild.findOne({ region: character.guild.region, slug: character.guild.slug, status: "approved", hidden: { $ne: true } }).select("crest").lean() : null,
    foreverCharacterRanks(String(character._id)), foreverLevel60Placing(String(character._id))]);
  return { ...character, armoryUrl: armoryUrl(character as { region: "eu" | "us"; slug: string }), profile, guildCrest: guild?.crest ?? null, ranks, level60, alts,
    refresh: refreshState({ refreshRequestedAt, detailsRequestedAt, refreshCooldownUntil, statsFailures, errorCode: character.errorCode }) };
}

/** Gear, talents, professions, records, boss kills and achievements, each with the time Blizzard data was read. */
async function characterProfile(id: unknown, region: string, level: number | null | undefined, alts: string[], appearance: Omit<ModelCharacter, "customizations">) {
  const detail = await ForeverCharacterDetail.findById(id).lean();
  if (!detail) return null;
  const gear = (detail.armory?.gear ?? []) as ForeverGearItem[];
  const specs = (detail.armory?.specs ?? []) as ForeverSpec[], professions = (detail.armory?.professions ?? []) as ForeverProfession[];
  const achievements = detail.blizzard?.achievements ?? [];
  const ids = gear.map(item => item.id);
  const [levels, effects, icons, looks, talentTree, logKills] = await Promise.all([itemLevels(ids), itemEffects(ids),
    mediaIcons(detailMediaKeys({ gear, specs, professions, achievements })), storedLooks(ids, gear.flatMap(item => item.transmog ? [item.transmog] : [])),
    characterTalentTree(specs, region), characterLogKills([detail.slug, ...alts])]);
  const icon = (stored: string | null | undefined, key: string | null) => stored ?? (key ? icons.get(key) : undefined) ?? null;
  const itemLevel = level === 60 ? averageItemLevel(gear, levels) : null;
  // Dungeon boss statistics are kept for kill tracking history, but profiles show raid bosses only.
  const bosses = ((detail.blizzard?.bosses ?? []) as StoredBoss[]).filter(boss => raidFor(boss.instance, boss.boss)).map(boss => ({
    boss: boss.boss, instance: boss.instance, count: boss.count, lastKillAt: boss.lastKillAt, firstKillAt: boss.firstKillAt ?? null,
  }));
  return {
    armoryFetchedAt: detail.armory?.fetchedAt ?? null, statsFetchedAt: detail.blizzard?.fetchedAt ?? null,
    gear: gear.map(item => ({ slot: item.slot, id: item.id, name: item.name, quality: item.quality, icon: icon(item.icon, `item:${item.id}`),
      itemLevel: levels.get(item.id) ?? null, inventoryType: item.inventoryType, subclass: item.subclass, requiredLevel: item.requiredLevel,
      tooltip: gearTooltip(item, effects.get(item.id)) })),
    itemLevel: itemLevel ? { average: itemLevel.average, unknown: itemLevel.unknown } : null,
    specs: specs.map(spec => ({ name: spec.name, points: spec.points, icon: icon(spec.icon, specIconKey(spec)),
      talents: spec.talents.map(talent => ({ id: talent.id, name: talent.name, rank: talent.rank, icon: icon(talent.icon, talent.spellId ? `spell:${talent.spellId}` : null) })) })),
    talentTree,
    professions: professions.map(profession => ({ name: profession.name, skill: profession.skill, max: profession.max, primary: profession.primary,
      icon: icon(profession.icon, profession.id ? `profession:${profession.id}` : null) })),
    honorableKills: detail.armory?.honorableKills ?? null, pvpRank: detail.armory?.pvpRank ?? null,
    renderUrl: detail.armory?.renderUrl ?? null, model: characterModel({ ...appearance, customizations: detail.armory?.customizations as ForeverCustomization[] | undefined }, gear, looks),
    records: detail.blizzard?.records ?? null,
    achievements: achievements.map(({ id, name, completedAt }) => ({ id, name, completedAt, icon: icon(null, `achievement:${id}`) })),
    achievementCount: achievements.length,
    bosses, raids: characterRaidProgress(detail as Parameters<typeof characterRaidProgress>[0], logKills),
  };
}
export async function adminOverview(query: { status?: unknown; characterPage?: unknown; guildPage?: unknown; search?: unknown; health?: unknown; guildHealth?: unknown; guildStatus?: unknown; guildSearch?: unknown; guildSort?: unknown } = {}) {
  const characterPage = Math.min(1000, Math.max(1, Number.parseInt(String(query.characterPage), 10) || 1));
  const guildPage = Math.min(1000, Math.max(1, Number.parseInt(String(query.guildPage), 10) || 1));
  const status = query.status;
  const filter: Record<string, unknown> =
    status === "pending" || status === "tracked" || status === "paused" || status === "rejected" ? { status } : {};
  const searchFilter = (value: unknown, fields: string[]) => {
    if (value === undefined || value === "") return {};
    if (typeof value !== "string" || value.length > 100) throw new ForeverError("invalid_input");
    const escaped = value.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return { $or: fields.map((field) => ({ [field]: { $regex: escaped, $options: "i" } })) };
  };
  // Characters and guilds share the fetch fields: the last Blizzard error and the last successful fetch.
  const healthFilter = (value: unknown) => {
    if (value === "errors") return { errorCode: { $exists: true } };
    if (value === "unfetched") return { lastFetchedAt: { $exists: false } };
    if (value === undefined || value === "all") return {};
    throw new ForeverError("invalid_input");
  };
  Object.assign(filter, searchFilter(query.search, ["name", "slug", "guild.name", "twitchChannel"]), healthFilter(query.health));
  const guildFilter: Record<string, unknown> = { ...searchFilter(query.guildSearch, ["name", "slug"]), ...healthFilter(query.guildHealth) };
  if (["proposed", "pending", "approved", "paused", "rejected"].includes(String(query.guildStatus))) guildFilter.status = query.guildStatus;
  else if (query.guildStatus === "auto-approved") guildFilter["autoReview.action"] = "approved";
  else if (query.guildStatus === "auto-rejected") guildFilter["autoReview.action"] = "rejected";
  else if (query.guildStatus === "auto-reviewed") guildFilter["autoReview.action"] = { $in: ["approved", "rejected"] };
  const guildSort = query.guildSort ?? (guildFilter["autoReview.action"] ? "reviewed-desc" : "name");
  if (typeof guildSort !== "string" || !["name", "reviewed-desc", "structured-desc", "structured-asc", "decision-desc", "decision-asc"].includes(guildSort)) throw new ForeverError("invalid_input");
  let guildSortStages: mongoose.PipelineStage[] = [{ $sort: { name: 1, _id: 1 } }];
  if (guildSort === "reviewed-desc") {
    guildSortStages = [{ $sort: { "autoReview.reviewedAt": -1, name: 1, _id: 1 } }];
  } else if (guildSort !== "name") {
    const direction = guildSort.endsWith("-asc") ? 1 : -1;
    const field = guildSort.startsWith("structured-") ? "$languageAssessment.structured" : "$languageAssessment.decision.percent";
    guildSortStages = [
      { $addFields: { languageSort: { $ifNull: [field, direction === 1 ? 101 : -1] } } },
      { $sort: { languageSort: direction, name: 1, _id: 1 } },
    ];
  }
  const [characters, guilds, worker, totalCharacters, totalGuilds, characterCounts, guildCounts, languagePending] = await Promise.all([
    ForeverCharacter.find(filter).select("-history -proposedBy").sort({ createdAt: -1, _id: -1 }).skip((characterPage - 1) * 50).limit(50).lean(),
    ForeverGuild.aggregate([{ $match: guildFilter }, ...guildSortStages, { $skip: (guildPage - 1) * 50 }, { $limit: 50 },
      { $addFields: { rosterCount: { $size: { $ifNull: ["$roster", []] } } } }, { $project: { roster: 0, languageSort: 0, languageLease: 0, "autoReview.evidence": 0, "languageAssessment.fingerprint": 0, "languageAssessment.plain": 0 } }]),
    ForeverWorker.findById("armory").select("-leaseToken").lean(),
    ForeverCharacter.countDocuments(filter), ForeverGuild.countDocuments(guildFilter),
    ForeverCharacter.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    ForeverGuild.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    process.env.OPENAI_API_KEY?.trim() ? ForeverGuild.countDocuments({ $or: [
      ...guildsReadyForLanguageAssessment(new Date()).$or, { languageLease: { $ne: null } },
    ] }) : 0,
  ]);
  return { characters, guilds, worker, totalCharacters, totalGuilds, languagePending,
    characterCounts: Object.fromEntries(characterCounts.map((entry) => [entry._id, entry.count])),
    guildCounts: Object.fromEntries(guildCounts.map((entry) => [entry._id, entry.count])), enabled: true };
}
export async function guildDetail(id: unknown) {
  const guild = await ForeverGuild.findById(objectId(id)).select("-languageAssessment.fingerprint -languageAssessment.plain -languageLease").lean();
  if (!guild) throw new ForeverError("not_found", 404);
  const characters = await ForeverCharacter.find({ region: guild.region, slug: { $in: guild.roster.map((member) => member.slug) } }).select("slug status").lean();
  const tracked = new Map(characters.map((character) => [character.slug, character]));
  return { ...guild, roster: guild.roster.map((member) => ({ ...member, trackingStatus: tracked.get(member.slug)?.status || "untracked" })) };
}
