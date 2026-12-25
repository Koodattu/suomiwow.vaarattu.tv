import mongoose, { ClientSession } from "mongoose";
import { randomUUID } from "node:crypto";
import logger from "../../utils/logger";
import { ForeverCharacter, ForeverGuild, ForeverRequestLimit, ForeverWorker } from "./forever.models";
import { ArmoryError, fetchForeverCharacter, fetchForeverGuild, fetchForeverRoster, ForeverGuildData, ForeverIdentity, ForeverProfile, ForeverRoster } from "./forever-armory";
import { armoryQueueHealth, failureDelay, lowLevelCharacters, LOW_LEVEL_RECHECK_INTERVAL, MIN_PROFILE_LEVEL, nextRosterFetchAt, profileFetchEligibility, refreshDelay, validateProgress } from "./forever-policy";
import { visibleForeverCharacters } from "./forever-visibility";
import { applyApprovedRoster, releaseRosterCoverage, retireMissingCharacters, scheduleUncoveredLowLevels } from "./forever-roster-sync";
import { foreverSeedRecords } from "./forever-seed";
import { ForeverAccountSignal, ForeverCharacterDetail, ForeverItem, ForeverLogGuild, ForeverLogKill, ForeverLogReport, ForeverMedia } from "./forever-details.models";
import { seedAccountSignals } from "./forever-accounts";
import { recordOnline } from "./forever-analytics-timeline";

// One request start every 250 ms at most: about a tenth of the API's per-second limit.
const SPACING_MS = 250;
const GUILD_INFO_INTERVAL = 7 * 24 * 3600_000;
// Many guilds make their crest only weeks after they are founded.
const CRESTLESS_INFO_INTERVAL = 24 * 3600_000;
const IDLE_MS = 5_000;
const LEASE_MS = 90_000;
const COVERAGE_SWEEP_MS = 30_000;
/** Only one process (the worker) does maintenance: it drops indexes the schemas no longer define, so they cannot
 * steer query plans, and then repairs queue state. Another process querying while an index is dropped would fail,
 * so API processes only ensure the indexes exist. */
export async function initializeForever({ maintenance = true } = {}) {
  await Promise.all([ForeverCharacter, ForeverGuild, ForeverRequestLimit, ForeverWorker, ForeverCharacterDetail, ForeverItem, ForeverMedia,
    ForeverAccountSignal, ForeverLogGuild, ForeverLogReport, ForeverLogKill].map(model => maintenance ? model.syncIndexes() : model.init()));
  if (!maintenance) return;
  for (const id of ["armory", "twitch", "namegame", "blizzard", "wowhead", "logs"]) {
    try { await ForeverWorker.updateOne({ _id: id }, { $setOnInsert: { nextRequestAt: new Date() } }, { upsert: true }); }
    catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
  }
  // Existing seed names can have been imported by a guild before seeding.
  // Mark their independent provenance without resuming pauses or changing history.
  await ForeverCharacter.updateMany({ region: "eu", slug: { $in: foreverSeedRecords().map(record => record.slug) }, independentlyTracked: { $ne: true } },
    { $set: { independentlyTracked: true } }, { timestamps: false });
  await ForeverCharacter.updateMany({ source: "proposal", status: "tracked", independentlyTracked: { $exists: false } },
    { $set: { independentlyTracked: true } }, { timestamps: false });
  await ForeverCharacter.updateMany({ $and: [lowLevelCharacters, { rosterCoverageUntil: { $gt: new Date() } }] },
    { $set: { nextFetchAt: null, failures: 0 }, $unset: { errorCode: 1, refreshRequestedAt: 1, refreshQueuedAt: 1, lowLevelRecheck: 1 } }, { timestamps: false });
  const legacyGuilds = await ForeverGuild.find({ status: "approved", hidden: { $ne: true }, failures: 0, rosterPollingVersion: { $ne: 1 } }).select("region slug").lean();
  for (const guild of legacyGuilds) await ForeverGuild.updateOne({ _id: guild._id, failures: 0, rosterPollingVersion: { $ne: 1 } },
    { $set: { rosterPollingVersion: 1, nextFetchAt: nextRosterFetchAt(guild) } });
  // Guild rulesets now come from Blizzard's guild API; drop the bookkeeping of the former inference
  // and website roster comparisons (through the driver: the schemas no longer name these fields).
  // Members below 60 under a roster need no individual schedule, except a queued read for their gender.
  await ForeverCharacter.collection.updateMany({ rulesetInferredFromGuild: { $exists: true } }, { $unset: { rulesetInferredFromGuild: "" } });
  const formerGuildFields = ["crestCheckedAt", "profileComparisons", "profileAheadCount", "rosterAheadCount", "lastComparedAt", "rosterLaggingMembers"];
  await ForeverGuild.collection.updateMany({ $or: [...formerGuildFields, "roster.isOutdated"].map(field => ({ [field]: { $exists: true } })) },
    { $unset: { ...Object.fromEntries(formerGuildFields.map(field => [field, ""])), "roster.$[].isOutdated": "" } });
  await ForeverCharacter.updateMany({ status: "tracked", level: { $lt: 60 }, rosterCoverageUntil: { $gt: new Date() }, nextFetchAt: { $ne: null },
    $nor: [{ gender: null, genderRequestedAt: { $ne: null } }] },
    { $set: { nextFetchAt: null, failures: 0 }, $unset: { errorCode: 1, refreshRequestedAt: 1, refreshQueuedAt: 1 } }, { timestamps: false });
  // Items stored before Wowhead effects were read join that queue once.
  await ForeverItem.updateMany({ effectsNextCheckAt: { $exists: false } }, { $set: { effectsNextCheckAt: new Date() } });
  // Items read when a lookup was still final are read again: Forever's own first, as Blizzard rarely changes the rest.
  // The times are spread out so that new items need not wait behind them.
  const within = (from: number, hours: number) => ({ $dateAdd: { startDate: "$$NOW", unit: "second",
    amount: { $floor: { $multiply: [{ $add: [from, { $multiply: [{ $rand: {} }, hours] }] }, 3600] } } } });
  const classic = /^static-classic1x/;
  await ForeverItem.updateMany({ effectsNextCheckAt: null, namespace: { $not: classic } }, [{ $set: { effectsNextCheckAt: within(0, 4) } }], { updatePipeline: true });
  await ForeverItem.updateMany({ effectsNextCheckAt: null }, [{ $set: { effectsNextCheckAt: within(4, 4) } }], { updatePipeline: true });
  await ForeverItem.updateMany({ nextCheckAt: null, level: { $ne: null } }, [{ $set: { nextCheckAt: within(0, 6) } }], { updatePipeline: true });
  await ForeverWorker.deleteOne({ _id: "level60" });
  await ForeverWorker.updateOne({ _id: "armory", onlineSince: { $exists: false } }, { $set: { onlineSince: new Date() } });
  // Items shown with a random suffix ("… of the Tiger") failed the name check against their base name before it
  // allowed one; both item lookups try them again once.
  const suffixes = await ForeverWorker.updateOne({ _id: "armory", suffixItemsRequeuedAt: { $exists: false } }, { $set: { suffixItemsRequeuedAt: new Date() } });
  if (suffixes.modifiedCount) {
    const now = new Date(), suffixed = / of /;
    await ForeverItem.updateMany({ name: suffixed, level: null, misses: { $gt: 0 } }, { $set: { nextCheckAt: now } });
    await ForeverItem.updateMany({ name: suffixed, effects: { $exists: false }, effectsMisses: { $gt: 0 } }, { $set: { effectsNextCheckAt: now } });
  }
  await seedAccountSignals();
}

async function fence(token: string, session: ClientSession) {
  const result = await ForeverWorker.updateOne({ _id: "armory", leaseToken: token, leaseUntil: { $gt: new Date() } },
    { $set: { leaseUntil: new Date(Date.now() + LEASE_MS) } }, { session });
  if (!result.matchedCount) throw new Error("Forever worker lease lost");
}

// Dependency boundary also lets tests exercise retries and approvals against a real database.
export class ForeverRunner {
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private stopped = true;
  private nextCoverageSweep = 0;
  constructor(private readonly source: {
    character: (identity: ForeverIdentity, since?: Date | null) => Promise<ForeverProfile | null>;
    roster: (identity: ForeverIdentity) => Promise<ForeverRoster>;
    /** Optional so tests of other behavior make no guild requests. */
    guild?: (identity: ForeverIdentity) => Promise<ForeverGuildData>;
  } = { character: fetchForeverCharacter, roster: fetchForeverRoster, guild: fetchForeverGuild }) {}

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    const schedule = (delay = 0) => {
      if (this.stopped) return;
      this.timer = setTimeout(() => {
        let nextDelay = IDLE_MS;
        this.active = this.tick().then((wait) => { nextDelay = wait; })
          .catch(() => { logger.error("[Forever] Worker tick failed; persisted queue retained"); })
          .finally(() => { this.active = undefined; schedule(nextDelay); });
      }, delay);
    };
    schedule();
  }
  async stop() { this.stopped = true; clearTimeout(this.timer); await this.active; }

  async tick(): Promise<number> {
    const now = new Date(), token = randomUUID();
    const lease = await ForeverWorker.findOneAndUpdate({ _id: "armory", nextRequestAt: { $lte: now },
      $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }],
    }, { $set: { leaseToken: token, leaseUntil: new Date(now.getTime() + LEASE_MS), lastTickAt: now } }, { returnDocument: "after" });
    if (!lease) return IDLE_MS;
    let nextRequestAt = new Date(Date.now() + SPACING_MS);
    try {
      const due = { $lte: now, $ne: null };
      // Roster writes handle departures immediately. Poll for expired coverage and
      // unscheduled legacy records independently of the Armory request rate.
      if (now.getTime() >= this.nextCoverageSweep) {
        await releaseRosterCoverage({ rosterCoverageUntil: { $lte: now, $ne: null } }, now);
        await scheduleUncoveredLowLevels(now);
        // Failures during an outage say nothing about single characters.
        if (lease.lastSuccessAt && now.getTime() - lease.lastSuccessAt.getTime() < 10 * 60_000) await retireMissingCharacters(now);
        this.nextCoverageSweep = now.getTime() + COVERAGE_SWEEP_MS;
      }
      const visible = await visibleForeverCharacters();
      const baseCharacterDue = { ...visible, status: "tracked" as const, nextFetchAt: due };
      const characterDue = { ...baseCharacterDue, ...profileFetchEligibility };
      // A roster member's read for its gender is routine work, not a newcomer's first profile.
      const firstProfile = { profileFetchedAt: null, sourceUpdatedAt: null, genderRequestedAt: null };
      const guildDue = { hidden: { $ne: true }, nextFetchAt: due, $or: [
        { status: { $in: ["pending", "approved"] as const } }, { status: "proposed" as const, previewRequestedAt: { $ne: null } },
      ] };
      // Follow the scheduler's priority order. Once a lane supplies this turn,
      // candidates from lower-priority lanes would only be discarded.
      const selectionFields = "region slug failures refreshRequestedAt refreshQueuedAt lowLevelRecheck level profileLevel profileFetchedAt sourceUpdatedAt rosterObservedAt blizzardId gender";
      const priorityCharacter = await ForeverCharacter.findOne({ ...visible, ...profileFetchEligibility,
        status: "tracked", refreshRequestedAt: { $ne: null } }).sort({ refreshRequestedAt: 1, _id: 1 }).select(selectionFields).lean();
      const newCharacterTurns = lease.consecutiveNewCharacters ?? 0;
      const nextCharacter = async () => {
        const first = () => ForeverCharacter.findOne({ ...characterDue, ...firstProfile }).sort({ nextFetchAt: 1, _id: 1 }).select(selectionFields).lean();
        const regular = () => ForeverCharacter.findOne({ $and: [baseCharacterDue, { $or: [
          { $and: [profileFetchEligibility, { $or: [{ profileFetchedAt: { $ne: null } }, { sourceUpdatedAt: { $ne: null } }, { genderRequestedAt: { $ne: null } }] }] },
          { lowLevelRecheck: true, rosterCoverageUntil: null },
        ] }] }).sort({ nextFetchAt: 1, _id: 1 }).select(selectionFields).lean();
        return newCharacterTurns >= 3 ? await regular() ?? await first() : await first() ?? await regular();
      };
      const nextGuild = async () => {
        const fields = "region slug failures lastFetchedAt guildCheckedAt crest";
        const first = () => ForeverGuild.findOne({ ...guildDue, lastFetchedAt: null }).sort({ nextFetchAt: 1, _id: 1 }).select(fields).lean();
        const regular = () => ForeverGuild.findOne({ ...guildDue, lastFetchedAt: { $ne: null } }).sort({ nextFetchAt: 1, _id: 1 }).select(fields).lean();
        return (lease.consecutiveNewGuilds ?? 0) < 3 ? await first() ?? await regular() : await regular() ?? await first();
      };
      let character = priorityCharacter;
      let guild = null;
      if (!character) {
        if ((lease.consecutiveGuilds ?? 0) < 3) {
          guild = await nextGuild();
          if (!guild) character = await nextCharacter();
        } else {
          character = await nextCharacter();
          if (!character) guild = await nextGuild();
        }
      }
      const useGuild = guild !== null;
      const job = useGuild ? guild : character;
      if (!job) {
        nextRequestAt = new Date(Date.now() + IDLE_MS);
        return IDLE_MS;
      }
      let profile: ForeverProfile | null | undefined, roster: ForeverRoster | undefined, info: ForeverGuildData | undefined;
      let failure: ArmoryError | undefined;
      try {
        const identity = { region: job.region, slug: job.slug } as ForeverIdentity;
        // Space request starts, without adding another delay after a slow response.
        nextRequestAt = new Date(Date.now() + SPACING_MS);
        if (useGuild) {
          // The guild's ruleset applies to every member, so it is read before the first roster and weekly after, or daily
          // while it has no crest.
          if (this.source.guild && (!guild!.guildCheckedAt || guild!.guildCheckedAt.getTime() <= now.getTime() - (guild!.crest ? GUILD_INFO_INTERVAL : CRESTLESS_INFO_INTERVAL))) {
            info = await this.source.guild(identity);
          }
          roster = await this.source.roster(identity);
        } else {
          // Blizzard answers 304 while the character is unsaved since our copy. The first API read is
          // unconditional, so it records the character ID that portraits and renders derive from, and the gender
          // that picks the 3D model.
          profile = await this.source.character(identity, character!.blizzardId && character!.gender && !character!.lowLevelRecheck ? character!.sourceUpdatedAt : null);
          if (profile && character!.lowLevelRecheck && profile.level < MIN_PROFILE_LEVEL) throw new ArmoryError("not_found", 404);
          if (profile) validateProgress({ level: character!.profileLevel ?? (character!.rosterObservedAt ? undefined : character!.level),
            sourceUpdatedAt: character!.sourceUpdatedAt }, profile);
        }
      } catch (error) { failure = error instanceof ArmoryError ? error : new ArmoryError("unavailable"); }
      const completedAt = new Date();
      const delay = failure ? Math.max(failureDelay(job.failures, failure),
        !useGuild && character!.lowLevelRecheck ? LOW_LEVEL_RECHECK_INTERVAL : 0) : 0;
      const health = armoryQueueHealth(lease, `${useGuild ? "guild" : "character"}:${job._id}`, failure, completedAt.getTime());
      if (health.pauseMs) nextRequestAt = new Date(completedAt.getTime() + health.pauseMs);

      await mongoose.connection.transaction(async (session) => {
        await fence(token, session);
        let namegameChanged = false;
        const updateFailure = { $set: { lastAttemptAt: completedAt, errorCode: failure?.code,
          nextFetchAt: new Date(completedAt.getTime() + delay) }, $inc: { failures: 1 } };
        if (useGuild) {
          const current = await ForeverGuild.findById(job._id).session(session);
          if (current && !current.hidden && (["pending", "approved"].includes(current.status) || (current.status === "proposed" && current.previewRequestedAt))) {
            if (failure) await ForeverGuild.updateOne({ _id: job._id }, updateFailure, { session });
            else {
              const guildInfo = info ? { ...(info.name ? { name: info.name } : {}), faction: info.faction, ruleset: info.ruleset,
                crest: info.crest, foundedAt: info.foundedAt, guildCheckedAt: completedAt } : {};
              await ForeverGuild.updateOne({ _id: job._id }, { $set: { roster: roster!.members, lastAttemptAt: completedAt, lastFetchedAt: completedAt,
                failures: 0, rosterPollingVersion: 1, ...guildInfo,
                nextFetchAt: current.status === "approved" ? nextRosterFetchAt(current, completedAt.getTime()) : null },
                $unset: { errorCode: 1, previewRequestedAt: 1 } }, { session });
              if (current.status === "approved") {
                const changedMembers = await applyApprovedRoster({ region: current.region, slug: current.slug,
                  name: info?.name ?? current.name, ruleset: info ? info.ruleset : current.ruleset }, roster!, completedAt, session);
                const oldSlugs = new Set(current.roster.map(member => member.slug));
                const newSlugs = new Set(roster!.members.map(member => member.slug));
                namegameChanged = changedMembers || !current.lastFetchedAt || oldSlugs.size !== newSlugs.size
                  || [...newSlugs].some(slug => !oldSlugs.has(slug));
              }
            }
          }
        } else {
          // Clear only the request this fetch serves; a new request arriving in flight stays first.
          if (character?.refreshRequestedAt) await ForeverCharacter.updateOne({
            _id: job._id, refreshRequestedAt: character.refreshRequestedAt,
          }, { $unset: { refreshRequestedAt: 1 } }, { session });
          if (character?.refreshQueuedAt) await ForeverCharacter.updateOne({ _id: job._id, refreshQueuedAt: character.refreshQueuedAt },
            { $unset: { refreshQueuedAt: 1 } }, { session });
          const current = await ForeverCharacter.findOne({ _id: job._id, ...await visibleForeverCharacters() }).session(session);
          if (current?.status === "tracked") {
            // A refresh ends with its profile read when that fails; the details stay as they are.
            if (failure) await ForeverCharacter.updateOne({ _id: job._id }, { ...updateFailure,
              ...(character?.refreshRequestedAt ? { $unset: { detailsRequestedAt: 1 } } : {}) }, { session });
            else {
              const covered = !!current.rosterCoverageUntil && current.rosterCoverageUntil > completedAt &&
                (!profile || current.rosterGuildSlug === profile.guild?.slug);
              const schedule = (level: number, lastLevelAt: Date) => {
                // A request that arrived during this fetch runs next.
                if (current.refreshRequestedAt || current.refreshQueuedAt) return completedAt;
                const delay = refreshDelay(level, lastLevelAt, covered, completedAt.getTime());
                return delay === null ? null : new Date(completedAt.getTime() + delay);
              };
              if (!profile) {
                // Not saved since our copy: nothing changed.
                await ForeverCharacter.updateOne({ _id: job._id }, { $set: { lastAttemptAt: completedAt, lastFetchedAt: completedAt, failures: 0,
                  nextFetchAt: schedule(current.level ?? 0, current.lastLevelAt ?? completedAt) }, $unset: { errorCode: 1 } }, { session });
              } else {
                validateProgress({ level: current.profileLevel ?? (current.rosterObservedAt ? undefined : current.level), sourceUpdatedAt: current.sourceUpdatedAt }, profile);
                namegameChanged = !!current.nameRating && current.guild?.slug !== profile.guild?.slug;
                const level = Math.max(profile.level, current.level ?? 0);
                const changed = profile.level > (current.level ?? 0);
                const lastLevelAt = changed ? completedAt : current.lastLevelAt || completedAt;
                // A lagging profile can arrive after the roster reported 60.
                // Its dated level can disprove an already published Legacy estimate.
                const estimate = current.estimatedLevel60At;
                const disproved = estimate && (profile.level < 60 ? profile.sourceUpdatedAt >= estimate : profile.sourceUpdatedAt < estimate);
                // Blizzard saves a character while it is online, so a level 60's save time is when it was last online.
                const onlineDays = level === 60 ? recordOnline(current.onlineDays ?? [], profile.sourceUpdatedAt) : null;
                await ForeverCharacter.updateOne({ _id: job._id }, { $set: { ...profile,
                  level, profileLevel: profile.level, profileFetchedAt: completedAt,
                  lastLevelAt, lastAttemptAt: completedAt, lastFetchedAt: completedAt, failures: 0, nextFetchAt: schedule(level, lastLevelAt),
                  // A new save of a level 60 brings its gear, talents and statistics up to date.
                  ...(level === 60 ? { statsNextCheckAt: completedAt } : {}), ...(onlineDays ? { onlineDays } : {}),
                }, $unset: { errorCode: 1, lowLevelRecheck: 1, ...(disproved ? { estimatedLevel60At: 1 } : {}),
                  ...(!covered ? { rosterCoverageUntil: 1 } : {}) }, ...(changed ? { $push: { history: {
                  level: profile.level, observedAt: completedAt, sourceUpdatedAt: profile.sourceUpdatedAt, source: "character",
                } } } : {}) }, { session });
                if (profile.guild) await ForeverGuild.updateOne({ region: profile.guild.region, slug: profile.guild.slug },
                  { $set: { name: profile.guild.name }, $setOnInsert: { status: "pending", nextFetchAt: completedAt, foundBy: job._id } }, { upsert: true, session });
              }
            }
          }
        }
        await ForeverWorker.updateOne({ _id: "armory", leaseToken: token }, {
          ...(namegameChanged ? { $inc: { namegameRevision: 1 } } : {}),
          $set: { nextRequestAt, failedJobs: health.failedJobs, failureWindowStartedAt: health.failureWindowStartedAt,
            consecutiveGuilds: useGuild ? Math.min(3, (lease.consecutiveGuilds ?? 0) + 1) : 0,
            ...(!useGuild && !priorityCharacter ? { consecutiveNewCharacters: character!.lowLevelRecheck || character!.profileFetchedAt || character!.sourceUpdatedAt
              ? 0 : Math.min(3, newCharacterTurns + 1) } : {}),
            ...(useGuild ? { consecutiveNewGuilds: guild!.lastFetchedAt ? 0 : Math.min(3, (lease.consecutiveNewGuilds ?? 0) + 1) } : {}),
            ...(!failure ? { lastSuccessAt: completedAt } : {}),
            ...(health.pauseMs ? { errorCode: failure!.code } : {}),
          },
          ...(!health.pauseMs ? { $unset: { errorCode: 1 } } : {}),
        }, { session });
      });
    } finally {
      await ForeverWorker.updateOne({ _id: "armory", leaseToken: token }, {
        $max: { nextRequestAt }, $unset: { leaseToken: 1, leaseUntil: 1 },
      });
    }
    return Math.max(0, nextRequestAt.getTime() - Date.now());
  }
}
export default new ForeverRunner();
