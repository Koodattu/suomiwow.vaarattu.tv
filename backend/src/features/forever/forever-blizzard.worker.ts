import { randomUUID } from "node:crypto";
import logger from "../../utils/logger";
import { ArmoryError, characterRenders, FOREVER_MEDIA_KINDS, fetchForeverAchievements, fetchForeverItem, fetchForeverMedia, fetchForeverSection,
  type ForeverIdentity, type ForeverItemData, type ForeverMediaKind, type ForeverProfileSection } from "./forever-armory";
import { detailMediaKeys, mergeBossKills, mergeRaidCriteria, parseAchievements, parseEquipment, parseProfessions, parsePvpSummary,
  parseSpecializations, parseStatistics, type RaidCriterionSeen, type StoredBoss } from "./forever-details";
import { ForeverAccountSignal, ForeverCharacterDetail, ForeverItem, ForeverMedia } from "./forever-details.models";
import { accountTokens, saveAccountTokens } from "./forever-accounts";
import { level60Classes, level60Estimate, level60Window } from "./forever-level60";
import { ForeverCharacter, ForeverWorker } from "./forever.models";
import { ACCOUNT_MIN_LEVEL } from "./forever-policy";
import { visibleForeverCharacters } from "./forever-visibility";

// Level 60 profile details from the official profile API. The profile worker marks a character due
// whenever Blizzard reports a new save, so an idle character costs nothing here. Each four-second turn
// reads one character's six sections, then one alt's achievements, then resolves up to two new item levels
// and four new icons; item levels and icons are permanent once found. Characters go first so a backlog of
// new items never delays raid kill tracking.
const INTERVAL = 4_000;
const HOUR = 3600_000;
const LOOKUP_RETRY = 7 * 24 * HOUR;
// An alt's achievements change only when it is played; an unchanged document answers 304.
const ACCOUNT_RECHECK = 24 * HOUR;
const ITEMS_PER_TURN = 2;
const MEDIA_PER_TURN = 4;
const SECTIONS: readonly ForeverProfileSection[] = ["equipment", "specializations", "professions", "pvp-summary", "achievements", "achievements/statistics"];

type Fetchers = {
  section: (identity: ForeverIdentity, section: ForeverProfileSection) => Promise<unknown>;
  item: (id: number, expectedName?: string | null) => Promise<ForeverItemData | null>;
  media: (kind: ForeverMediaKind, id: number) => Promise<string | null>;
  achievements: (identity: ForeverIdentity, since: Date | null) => Promise<{ body: unknown; modifiedAt: Date | null } | null>;
};

export class ForeverBlizzardRunner {
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  constructor(private readonly fetch: Fetchers = { section: fetchForeverSection, item: fetchForeverItem, media: fetchForeverMedia,
    achievements: fetchForeverAchievements }) {}

  start() {
    if (this.timer || !process.env.BLIZZARD_CLIENT_ID || !process.env.BLIZZARD_CLIENT_SECRET) return;
    const poll = () => {
      if (this.active) return;
      this.active = this.tick().catch(error => { logger.error("[Forever] Blizzard profile data check failed", error); })
        .finally(() => { this.active = undefined; });
    };
    this.timer = setInterval(poll, INTERVAL);
    poll();
  }

  async stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.active;
  }

  async tick() {
    const now = new Date(), token = randomUUID();
    const lease = await ForeverWorker.findOneAndUpdate({
      _id: "blizzard", nextRequestAt: { $lte: now }, $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
    }, { $set: { leaseToken: token, leaseUntil: new Date(now.getTime() + 90_000), lastTickAt: now } });
    if (!lease) return;
    let nextRequestAt = new Date(now.getTime() + INTERVAL);
    let failure: ArmoryError | undefined;
    try {
      failure = await this.checkCharacter(now);
      if (!failure) failure = await this.checkAccount(now);
      for (let index = 0; index < ITEMS_PER_TURN && !failure; index++) {
        const item = await ForeverItem.findOne({ nextCheckAt: { $type: "date", $lte: now } }).sort({ nextCheckAt: 1, _id: 1 }).lean();
        if (!item) break;
        failure = await this.resolveItem(item._id as number, item.name ?? null, item.misses ?? 0);
      }
      for (let index = 0; index < MEDIA_PER_TURN && !failure; index++) {
        const media = await ForeverMedia.findOne({ nextCheckAt: { $type: "date", $lte: now } }).sort({ nextCheckAt: 1, _id: 1 }).lean();
        if (!media) break;
        failure = await this.resolveMedia(media._id, media.misses ?? 0);
      }
      if (failure && (failure.retryAfterMs || [429, 401, 403].includes(failure.status))) {
        nextRequestAt = new Date(Date.now() + Math.max(failure.retryAfterMs, 2 * 60_000));
      }
      await ForeverWorker.updateOne({ _id: "blizzard", leaseToken: token },
        failure ? { $set: { errorCode: failure.code } } : { $set: { lastSuccessAt: new Date() }, $unset: { errorCode: 1 } });
    } finally {
      await ForeverWorker.updateOne({ _id: "blizzard", leaseToken: token }, { $max: { nextRequestAt }, $unset: { leaseToken: 1, leaseUntil: 1 } });
    }
  }

  private async resolveItem(id: number, name: string | null, misses: number): Promise<ArmoryError | undefined> {
    try {
      const data = await this.fetch.item(id, name);
      const checkedAt = new Date();
      await ForeverItem.updateOne({ _id: id }, data
        ? { $set: { level: data.level, namespace: data.namespace, checkedAt, nextCheckAt: null, misses: 0 } }
        : { $set: { checkedAt, nextCheckAt: new Date(checkedAt.getTime() + LOOKUP_RETRY) }, $inc: { misses: 1 } });
      return undefined;
    } catch (error) {
      const failure = error instanceof ArmoryError ? error : new ArmoryError("unavailable");
      await ForeverItem.updateOne({ _id: id }, { $set: { nextCheckAt: new Date(Date.now() + Math.min(LOOKUP_RETRY, HOUR * 2 ** Math.min(misses, 6))) },
        $inc: { misses: 1 } });
      return failure;
    }
  }

  private async resolveMedia(key: string, misses: number): Promise<ArmoryError | undefined> {
    const [kind, value] = key.split(":");
    const id = Number(value);
    if (!FOREVER_MEDIA_KINDS.includes(kind as ForeverMediaKind) || !Number.isSafeInteger(id)) {
      await ForeverMedia.updateOne({ _id: key }, { $set: { nextCheckAt: null } });
      return undefined;
    }
    try {
      const icon = await this.fetch.media(kind as ForeverMediaKind, id);
      const checkedAt = new Date();
      await ForeverMedia.updateOne({ _id: key }, icon
        ? { $set: { icon, checkedAt, nextCheckAt: null, misses: 0 } }
        : { $set: { checkedAt, nextCheckAt: new Date(checkedAt.getTime() + LOOKUP_RETRY) }, $inc: { misses: 1 } });
      return undefined;
    } catch (error) {
      const failure = error instanceof ArmoryError ? error : new ArmoryError("unavailable");
      await ForeverMedia.updateOne({ _id: key }, { $set: { nextCheckAt: new Date(Date.now() + Math.min(LOOKUP_RETRY, HOUR * 2 ** Math.min(misses, 6))) },
        $inc: { misses: 1 } });
      return failure;
    }
  }

  private async checkCharacter(now: Date): Promise<ArmoryError | undefined> {
    const eligible = { region: "eu", status: "tracked", level: 60 } as const;
    // Missing means never read; null means read since the last save.
    const character = await ForeverCharacter.findOne({ ...eligible, ...await visibleForeverCharacters(),
      $or: [{ statsNextCheckAt: { $exists: false } }, { statsNextCheckAt: { $lte: now } }],
    }).sort({ statsNextCheckAt: 1, _id: 1 })
      .select("region slug guild blizzardId statsFailures className history lastLevelAt profileLevel sourceUpdatedAt estimatedLevel60At level60NextCheckAt").lean();
    if (!character) return undefined;
    const identity = { region: character.region, slug: character.slug } as ForeverIdentity;
    try {
      const payloads = new Map<ForeverProfileSection, unknown>();
      for (const section of SECTIONS) payloads.set(section, await this.fetch.section(identity, section));
      const gear = parseEquipment(payloads.get("equipment"), character.slug);
      const specs = parseSpecializations(payloads.get("specializations"), character.slug);
      const professions = parseProfessions(payloads.get("professions"), character.slug);
      const pvp = parsePvpSummary(payloads.get("pvp-summary"), character.slug);
      const achievementPayload = payloads.get("achievements");
      const achievements = parseAchievements(achievementPayload, character.slug);
      const statistics = parseStatistics(payloads.get("achievements/statistics"), character.slug);
      const fetchedAt = new Date();
      const previous = await ForeverCharacterDetail.findById(character._id)
        .select("armory.renderUrl blizzard.bosses blizzard.raidCriteria blizzard.fetchedAt").lean();
      const bosses = mergeBossKills((previous?.blizzard?.bosses ?? []) as StoredBoss[], statistics.bosses, character.guild?.slug ?? null);
      const raidCriteria = mergeRaidCriteria((previous?.blizzard?.raidCriteria ?? []) as RaidCriterionSeen[], achievements.raidCriteria,
        fetchedAt, previous?.blizzard?.fetchedAt ?? null);
      const renderUrl = character.blizzardId ? characterRenders(identity.region, character.blizzardId).renderUrl : previous?.armory?.renderUrl ?? null;
      await ForeverCharacterDetail.updateOne({ _id: character._id }, { $set: { region: identity.region, slug: character.slug,
        armory: { fetchedAt, sourceUpdatedAt: character.sourceUpdatedAt, gear, specs, professions, ...pvp, renderUrl },
        blizzard: { fetchedAt, achievementPoints: achievements.points, achievementCount: achievements.achievements.length, records: statistics.records,
          achievements: achievements.achievements, bosses, raidCriteria, raidClears: achievements.raidClears },
      } }, { upsert: true });
      await saveAccountTokens(character._id, identity.region, accountTokens(achievementPayload, character.slug), fetchedAt);
      await queueLookups(gear, detailMediaKeys({ gear, specs, professions }), fetchedAt);
      await ForeverCharacter.updateOne({ _id: character._id }, { $set: { statsNextCheckAt: null, statsFailures: 0 } });
      await settleLevel60(character, achievementPayload);
      return undefined;
    } catch (error) {
      const failure = error instanceof ArmoryError ? error : new ArmoryError("unavailable");
      const failures = (character.statsFailures ?? 0) + 1;
      // A missing profile (renamed, transferred or not yet published) waits a day; other errors back off from an hour.
      const delay = failure.status === 404 ? 24 * HOUR : Math.min(24 * HOUR, Math.max(failure.retryAfterMs, HOUR * 2 ** Math.min(failures - 1, 5)));
      await ForeverCharacter.updateOne({ _id: character._id }, { $set: { statsNextCheckAt: new Date(Date.now() + delay), statsFailures: failures } });
      return failure.status === 404 ? undefined : failure;
    }
  }

  /** Reads the achievements of one alt below 60 so it can be matched to its account. */
  private async checkAccount(now: Date): Promise<ArmoryError | undefined> {
    const character = await ForeverCharacter.findOne({ region: "eu", status: "tracked", level: { $gte: ACCOUNT_MIN_LEVEL, $lt: 60 },
      ...await visibleForeverCharacters(), $or: [{ accountNextCheckAt: { $exists: false } }, { accountNextCheckAt: { $lte: now } }],
    }).sort({ accountNextCheckAt: 1, _id: 1 }).select("region slug").lean();
    if (!character) return undefined;
    const identity = { region: character.region, slug: character.slug } as ForeverIdentity;
    try {
      const previous = await ForeverAccountSignal.findById(character._id).select("modifiedAt").lean();
      const document = await this.fetch.achievements(identity, previous?.modifiedAt ?? null);
      const readAt = new Date();
      if (document) await saveAccountTokens(character._id, identity.region, accountTokens(document.body, character.slug), readAt, document.modifiedAt);
      else await ForeverAccountSignal.updateOne({ _id: character._id }, { $set: { readAt } });
      await ForeverCharacter.updateOne({ _id: character._id }, { $set: { accountNextCheckAt: new Date(readAt.getTime() + ACCOUNT_RECHECK) } });
      return undefined;
    } catch (error) {
      const failure = error instanceof ArmoryError ? error : new ArmoryError("unavailable");
      // A missing profile (renamed, transferred or deleted) waits a week; other errors retry in an hour.
      await ForeverCharacter.updateOne({ _id: character._id }, { $set: { accountNextCheckAt: new Date(Date.now() + (failure.status === 404 ? 7 * 24 * HOUR : HOUR)) } });
      return failure.status === 404 ? undefined : failure;
    }
  }
}

/** Unseen item IDs get one item-level lookup, and unseen icons one media lookup. */
async function queueLookups(gear: { id: number; name: string }[], mediaKeys: string[], at: Date) {
  const items = new Map(gear.map(item => [item.id, item.name]));
  if (items.size) await ForeverItem.bulkWrite([...items].map(([_id, name]) => ({ updateOne: { filter: { _id },
    update: { $setOnInsert: { name, nextCheckAt: at, misses: 0 } }, upsert: true } })), { ordered: false });
  if (mediaKeys.length) await ForeverMedia.bulkWrite(mediaKeys.map(_id => ({ updateOne: { filter: { _id },
    update: { $setOnInsert: { nextCheckAt: at, misses: 0 } }, upsert: true } })), { ordered: false });
}

type Level60Candidate = {
  _id: unknown; slug: string; className?: string | null; history: { level: number; observedAt: Date; sourceUpdatedAt?: Date | null }[];
  lastLevelAt?: Date | null; profileLevel?: number | null; sourceUpdatedAt?: Date | null;
  estimatedLevel60At?: Date | null; level60NextCheckAt?: Date | null;
};
/**
 * Dates the finish of a new level 60 from the account's class Master achievement, read in the same pass.
 * `level60NextCheckAt` is missing or a date while undecided and null once settled. An achievement not yet
 * published is checked again with the next save.
 */
async function settleLevel60(character: Level60Candidate, achievements: unknown) {
  if (character.estimatedLevel60At || character.level60NextCheckAt === null || !level60Classes.includes(character.className ?? "")) return;
  const window = character.lastLevelAt && level60Window(character.history, character.lastLevelAt, character);
  const estimate = window ? level60Estimate(achievements, character.slug, character.className!, window) : null;
  if (estimate === undefined) return;
  // Leave the character alone if its level evidence changed while the API was read.
  await ForeverCharacter.updateOne({ _id: character._id, level: 60, lastLevelAt: character.lastLevelAt,
    profileLevel: character.profileLevel ?? null, sourceUpdatedAt: character.sourceUpdatedAt ?? null },
  { $set: { level60NextCheckAt: null, ...(estimate ? { estimatedLevel60At: estimate } : {}) } });
}

export default new ForeverBlizzardRunner();
