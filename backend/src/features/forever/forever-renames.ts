import { ClientSession, Types } from "mongoose";
import { ForeverMember, ForeverRegion } from "./forever-armory";
import { recordOnline } from "./forever-analytics-timeline";
import { ForeverCharacterDetail } from "./forever-details.models";
import { ForeverCharacter, ForeverGuild } from "./forever.models";

type HistoryPoint = { level: number; observedAt: Date; sourceUpdatedAt?: Date | null; source?: "character" | "roster" | null };

/** Both histories in time order, keeping only the first observation of each higher level. */
export function mergeHistory(...histories: HistoryPoint[][]): HistoryPoint[] {
  const merged: HistoryPoint[] = [];
  for (const point of histories.flat().sort((a, b) => a.observedAt.getTime() - b.observedAt.getTime() || a.level - b.level)) {
    if (point.level > (merged[merged.length - 1]?.level ?? 0)) merged.push(point);
  }
  return merged;
}

function mergeOnlineDays(...days: Date[][]): Date[] {
  let merged: Date[] = [];
  for (const day of days.flat().sort((a, b) => a.getTime() - b.getTime())) merged = recordOnline(merged, day) ?? merged;
  return merged;
}

/**
 * Folds two records of one character into `targetId`, for a rename the target was already tracked under.
 * The target keeps its current name and roster data; the source adds its earlier history, online days,
 * Twitch channel, profile details and the guilds it led to, and is then deleted so its old name is free for another character.
 */
export async function mergeForeverCharacter(sourceId: Types.ObjectId, targetId: Types.ObjectId, session?: ClientSession) {
  // Sequential: concurrent first operations cannot share a new transaction.
  const source = await ForeverCharacter.findById(sourceId).session(session ?? null).lean();
  const target = await ForeverCharacter.findById(targetId).session(session ?? null).lean();
  if (!source || !target || source.region !== target.region) throw new Error("A Forever merge needs two characters of one region");
  const region = source.region as ForeverRegion;
  const history = mergeHistory(source.history, target.history);
  const set: Record<string, unknown> = { history };
  // Ranks order equal levels by when they were reached, which the old name may have seen first.
  const reached = history.find(point => point.level === target.level)?.observedAt;
  if (reached && (!target.lastLevelAt || reached < target.lastLevelAt)) set.lastLevelAt = reached;
  const onlineDays = mergeOnlineDays(source.onlineDays ?? [], target.onlineDays ?? []);
  if (onlineDays.length) set.onlineDays = onlineDays;
  if (!target.twitchChannel && source.twitchChannel) Object.assign(set, { twitchChannel: source.twitchChannel, twitchNextCheckAt: new Date() });
  if (source.independentlyTracked) set.independentlyTracked = true;
  if (!target.blizzardId && source.blizzardId) Object.assign(set, { blizzardId: source.blizzardId, avatarUrl: source.avatarUrl });
  if (!target.estimatedLevel60At && source.estimatedLevel60At) set.estimatedLevel60At = source.estimatedLevel60At;
  await ForeverCharacter.updateOne({ _id: target._id }, { $set: set }, { session });
  if (!await ForeverCharacterDetail.exists({ region, slug: target.slug }).session(session ?? null)) {
    await ForeverCharacterDetail.updateMany({ region, slug: source.slug }, { $set: { slug: target.slug } }, { session });
  }
  await ForeverCharacterDetail.deleteMany({ region, slug: source.slug }, { session });
  await ForeverGuild.updateMany({ foundBy: source._id }, { $set: { foundBy: target._id } }, { session });
  await ForeverCharacter.deleteOne({ _id: source._id }, { session });
}

/**
 * A character keeps its Blizzard ID through a rename, so a roster member whose ID we know under another
 * name is that character renamed. The record moves to the new name with its history, Twitch channel and
 * details; the old name's rating no longer applies. Returns whether any record moved.
 */
export async function linkRenamedMembers(region: ForeverRegion, roster: ForeverMember[], session?: ClientSession) {
  const members = new Map(roster.flatMap(member => member.blizzardId ? [[member.blizzardId, member] as const] : []));
  if (!members.size) return false;
  const renamed = await ForeverCharacter.find({ region, blizzardId: { $in: [...members.keys()] }, slug: { $nin: roster.map(member => member.slug) } })
    .select("slug blizzardId").session(session ?? null).lean();
  for (const previous of renamed) {
    const member = members.get(previous.blizzardId!)!;
    const current = await ForeverCharacter.findOne({ region, slug: member.slug }).select("_id").session(session ?? null).lean();
    if (current) {
      await mergeForeverCharacter(previous._id, current._id, session);
      continue;
    }
    // Details left under the new name belong to whoever held it before.
    await ForeverCharacterDetail.deleteMany({ region, slug: member.slug }, { session });
    await ForeverCharacterDetail.updateMany({ region, slug: previous.slug }, { $set: { slug: member.slug } }, { session });
    await ForeverCharacter.updateOne({ _id: previous._id }, { $set: { slug: member.slug, name: member.name },
      $unset: { nameRating: 1, namegameBatch: 1 } }, { session });
  }
  return renamed.length > 0;
}
