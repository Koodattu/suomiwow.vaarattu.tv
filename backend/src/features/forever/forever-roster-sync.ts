import { AnyBulkWriteOperation, ClientSession, InferSchemaType } from "mongoose";
import { characterRenders, ForeverRegion, ForeverRoster } from "./forever-armory";
import { ForeverCharacter } from "./forever.models";
import { coveredMemberSchedule, lowLevelCharacters, missingCharacters, nextLowLevelRecheckAt, profileFetchEligibility, ROSTER_COVERAGE } from "./forever-policy";
import { linkRenamedMembers } from "./forever-renames";

// Bulk updates contain plain history entries and nullable (unscheduled) queue deadlines.
type StoredCharacter = Omit<InferSchemaType<typeof ForeverCharacter.schema>, "history" | "nextFetchAt"> & {
  nextFetchAt?: Date | null;
  history: { level: number; observedAt: Date; sourceUpdatedAt?: Date; source?: "character" | "roster" }[];
};

// An expired or withdrawn roster must not leave members unscheduled. Keep
// individual errors/backoffs and explicit pauses intact. Covered members below 60
// have no deadline at all, which `$min` would keep, so the deadline is set explicitly.
export async function releaseRosterCoverage(filter: Record<string, unknown>, now: Date, session?: ClientSession) {
  await ForeverCharacter.updateMany({ $and: [filter, profileFetchEligibility, { status: "tracked", failures: 0, rosterCoverageUntil: { $ne: null } },
    { $or: [{ nextFetchAt: null }, { nextFetchAt: { $gt: now } }] }] }, { $set: { nextFetchAt: now } }, { session });
  await ForeverCharacter.updateMany(filter, { $unset: { rosterCoverageUntil: 1 } }, { session });
}

/** A historical sub-10 level is not permanent proof that a departed character
 * is still below 10. Only uncovered characters enter this slow discovery lane, and each of its misses
 * counts as a failure, so a character that stays unpublished is retired as missing after a week. */
export async function scheduleUncoveredLowLevels(now: Date) {
  const characters = await ForeverCharacter.find({ $and: [lowLevelCharacters, { status: "tracked", lowLevelRecheck: { $ne: true }, rosterCoverageUntil: null }] })
    .select("region slug nextFetchAt failures").lean();
  if (!characters.length) return;
  await ForeverCharacter.bulkWrite(characters.map(character => ({ updateOne: {
    filter: { _id: character._id, status: "tracked", lowLevelRecheck: { $ne: true }, rosterCoverageUntil: null },
    update: { $set: { lowLevelRecheck: true, nextFetchAt: new Date(Math.max(nextLowLevelRecheckAt(character, now.getTime()).getTime(),
      character.failures ? character.nextFetchAt?.getTime() || 0 : 0)) } },
  } })));
}

/** Pauses characters that have gone missing (see `missingCharacters`). Their history stays; a roster resumes them. */
export async function retireMissingCharacters(now: Date) {
  const result = await ForeverCharacter.updateMany(missingCharacters(now), { $set: { status: "paused", retiredAt: now } });
  return result.modifiedCount;
}

/**
 * Applies an approved guild's roster. The roster is the authority for its members' level, class,
 * race, faction and guild, and the guild supplies their ruleset. Members below 60 then need no
 * individual profile request, except one for their gender; level 60s keep their own profile schedule for gear
 * and statistics.
 */
export async function applyApprovedRoster(
  guild: { region: string; slug: string; name: string; ruleset?: string | null },
  { members: roster, modifiedAt }: ForeverRoster, now: Date, session: ClientSession,
) {
  const identity = { region: guild.region, slug: guild.slug };
  const slugs = roster.map(member => member.slug);
  await releaseRosterCoverage({ region: guild.region, rosterGuildSlug: guild.slug, slug: { $nin: slugs } }, now, session);
  if (!roster.length) return false;

  const renamed = await linkRenamedMembers(guild.region as ForeverRegion, roster, session);
  await ForeverCharacter.bulkWrite<StoredCharacter>(roster.map(member => ({ updateOne: {
    filter: { region: member.region, slug: member.slug },
    update: { $setOnInsert: { region: member.region, slug: member.slug, source: "guild", status: "tracked", nextFetchAt: null } }, upsert: true,
  } })), { session });
  const promoted = await ForeverCharacter.updateMany({ region: guild.region, slug: { $in: slugs }, status: "pending" },
    { $set: { status: "tracked", independentlyTracked: false } }, { session });
  const resumed = await ForeverCharacter.updateMany({ region: guild.region, slug: { $in: slugs }, status: "paused", retiredAt: { $ne: null } },
    { $set: { status: "tracked", failures: 0, nextFetchAt: now }, $unset: { retiredAt: 1, errorCode: 1 } }, { session });
  const characters = await ForeverCharacter.find({ region: guild.region, slug: { $in: slugs }, status: "tracked" })
    .select("region slug level guild nameRating nextFetchAt sourceUpdatedAt rosterGuildSlug gender genderRequestedAt lastAttemptAt").session(session).lean();
  const members = new Map(roster.map(member => [member.slug, member]));

  // Blizzard caches rosters for hours. A character saved since this roster was built, and then
  // in another guild or none, has left: the roster neither claims nor covers it.
  const departed = characters.filter(character => modifiedAt && character.sourceUpdatedAt && character.sourceUpdatedAt > modifiedAt &&
    character.guild?.slug !== guild.slug);
  if (departed.length) await releaseRosterCoverage({ _id: { $in: departed.map(character => character._id) }, rosterGuildSlug: guild.slug }, now, session);

  let ratingMembershipChanged = renamed || promoted.modifiedCount > 0 || resumed.modifiedCount > 0;
  const writes: AnyBulkWriteOperation<StoredCharacter>[] = characters.filter(character => !departed.includes(character)).map(character => {
    const member = members.get(character.slug)!;
    // Levels only rise; history keeps the first observation of each.
    const changed = member.level > (character.level ?? 0);
    const level = Math.max(member.level, character.level ?? 0);
    if (character.nameRating && character.guild?.slug !== guild.slug) ratingMembershipChanged = true;
    const set: Record<string, unknown> = {
      name: member.name, level, className: member.className,
      ...(member.race ? { race: member.race } : {}), ...(member.faction ? { faction: member.faction } : {}),
      ...(guild.ruleset ? { ruleset: guild.ruleset } : {}),
      ...(member.blizzardId ? { blizzardId: member.blizzardId, avatarUrl: characterRenders(guild.region as ForeverRegion, member.blizzardId).avatarUrl } : {}),
      guild: { ...identity, name: guild.name }, lastFetchedAt: now,
      rosterObservedAt: now, rosterLevel: member.level, rosterGuildSlug: guild.slug,
      rosterCoverageUntil: new Date(now.getTime() + ROSTER_COVERAGE),
      ...(changed ? { lastLevelAt: now } : {}),
    };
    const unset: Record<string, 1> = { lowLevelRecheck: 1 };
    if (level < 60) {
      // The roster supplies everything shown below 60 but the gender; requests and errors no longer apply.
      Object.assign(set, coveredMemberSchedule(character, level, now.getTime()), { failures: 0 });
      Object.assign(unset, { errorCode: 1, refreshRequestedAt: 1, refreshQueuedAt: 1 });
    } else if (!character.nextFetchAt) set.nextFetchAt = now;
    return { updateOne: { filter: { _id: character._id }, update: {
      $set: set, $unset: unset,
      ...(changed ? { $push: { history: { level: member.level, observedAt: now, source: "roster" as const } } } : {}),
    } } };
  });
  if (writes.length) await ForeverCharacter.bulkWrite<StoredCharacter>(writes, { session });
  return ratingMembershipChanged;
}
