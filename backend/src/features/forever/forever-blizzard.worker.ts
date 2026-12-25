import { randomUUID } from "node:crypto";
import logger from "../../utils/logger";
import { ArmoryError, FOREVER_MEDIA_KINDS, fetchForeverAchievements, fetchForeverItem, fetchForeverMedia, fetchForeverPageSections,
  fetchForeverSection, type ForeverIdentity, type ForeverItemData, type ForeverMediaKind, type ForeverPageSections, type ForeverProfileSection } from "./forever-armory";
import { detailMediaKeys, mergeBossKills, mergeRaidCriteria, parseAchievements, parseAppearance, parseCharacterMedia, parseEquipment, parseProfessions,
  parsePvpSummary, parseSpecializations, parseStatistics, type ForeverCustomization, type RaidCriterionSeen, type StoredBoss } from "./forever-details";
import { ForeverCharacterDetail, ForeverItem, ForeverMedia } from "./forever-details.models";
import { accountTokens, saveAccountTokens } from "./forever-accounts";
import { level60Classes, level60Estimate, level60Window } from "./forever-level60";
import { ForeverCharacter, ForeverWorker } from "./forever.models";
import { DETAIL_TIERS, detailRecheckDelay, detailTierLevels, ITEM_RECHECK, MIN_PROFILE_LEVEL } from "./forever-policy";
import { visibleForeverCharacters } from "./forever-visibility";

// Profile details from the official profile API, for every character from level 10 (see DETAIL_TIERS). The
// profile worker marks a level 60 due whenever Blizzard reports a new save, so an idle 60 costs nothing here;
// below 60, an unchanged profile answers 304 to the first request. Each four-second turn reads one character,
// then resolves up to two item levels and four new icons; icons are permanent once found, and item levels are read
// again every ITEM_RECHECK.
// Characters go first so a backlog of new items never delays raid kill tracking. A turn with no character due
// re-reads the equipment of one profile whose gear predates the tooltip parts (see upgradeGear). Turns also bring up to
// date the image addresses of characters last read before the media section was (see readOldImages).
const INTERVAL = 4_000;
const HOUR = 3600_000;
const LOOKUP_RETRY = 7 * 24 * HOUR;
const ITEMS_PER_TURN = 2;
const MEDIA_PER_TURN = 4;
const IMAGES_PER_TURN = 4;
// Read after the achievements document, which comes first and tells whether anything changed. The appearance and media
// sections follow them (see optional).
const SECTIONS: readonly ForeverProfileSection[] = ["equipment", "specializations", "professions", "pvp-summary", "achievements/statistics"];
const pausesWorker = (failure: ArmoryError) => !!failure.retryAfterMs || [429, 401, 403].includes(failure.status);

type Fetchers = {
  section: (identity: ForeverIdentity, section: ForeverProfileSection) => Promise<unknown>;
  item: (id: number, expectedName?: string | null) => Promise<ForeverItemData | null>;
  media: (kind: ForeverMediaKind, id: number) => Promise<string | null>;
  achievements: (identity: ForeverIdentity, since: Date | null) => Promise<{ body: unknown; modifiedAt: Date | null } | null>;
  /** Optional so tests of other behavior read no Armory pages. */
  pageSections?: (identity: ForeverIdentity, notFound: ArmoryError) => Promise<ForeverPageSections>;
};

type DueCharacter = NonNullable<Awaited<ReturnType<ForeverBlizzardRunner["dueCharacter"]>>>;

export class ForeverBlizzardRunner {
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  /** Set once no gear in the old format is left; every read since writes the new one. */
  private gearUpgraded = false;
  /** Characters whose image addresses are out of date, highest level last. */
  private oldImages?: { _id: unknown; region: string; slug: string }[];
  constructor(private readonly fetch: Fetchers = { section: fetchForeverSection, item: fetchForeverItem, media: fetchForeverMedia,
    achievements: fetchForeverAchievements, pageSections: fetchForeverPageSections }) {}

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
      const character = await this.dueCharacter(now);
      failure = character ? await this.checkCharacter(character) : await this.upgradeGear();
      // Read or failed, the visitor's refresh is over.
      if (character?.detailsRequestedAt) await ForeverCharacter.updateOne({ _id: character._id, detailsRequestedAt: character.detailsRequestedAt },
        { $unset: { detailsRequestedAt: 1 } });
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
      if (!failure) failure = await this.readOldImages();
      if (failure && pausesWorker(failure)) {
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
        ? { $set: { level: data.level, namespace: data.namespace, checkedAt, nextCheckAt: new Date(checkedAt.getTime() + ITEM_RECHECK), misses: 0 } }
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

  /** The next character to read: refreshes visitors asked for, once their profile is read, then due level 60s, then each lower tier in turn. */
  private async dueCharacter(now: Date) {
    const visible = await visibleForeverCharacters();
    const fields = "region slug level guild statsFailures className history lastLevelAt profileLevel sourceUpdatedAt estimatedLevel60At level60NextCheckAt detailsRequestedAt";
    const requested = await ForeverCharacter.findOne({ ...visible, region: "eu", status: "tracked", detailsRequestedAt: { $type: "date" }, refreshRequestedAt: null })
      .sort({ detailsRequestedAt: 1, _id: 1 }).select(fields).lean();
    if (requested) return requested;
    for (const level of [60, ...DETAIL_TIERS.map(detailTierLevels)]) {
      // Missing means never read; null means a level 60 read since its last save.
      const character = await ForeverCharacter.findOne({ region: "eu", status: "tracked", level, ...visible,
        $or: [{ statsNextCheckAt: { $exists: false } }, { statsNextCheckAt: { $lte: now } }],
      }).sort({ statsNextCheckAt: 1, _id: 1 })
        .select(fields).lean();
      if (character) return character;
    }
    return null;
  }

  /**
   * Gear saved before tooltip parts were kept is flattened text (`lines`), without durability, set pieces, classes
   * or sell price. One such profile has its equipment read again: one request, only in a turn no character needs.
   * Characters no longer shown are skipped, and a failed read is not repeated.
   */
  private async upgradeGear(): Promise<ArmoryError | undefined> {
    if (this.gearUpgraded) return undefined;
    const old = { "armory.gear.lines": { $exists: true }, "armory.gearUpgradeFailedAt": { $exists: false } };
    const detail = await ForeverCharacterDetail.findOne(old).sort({ _id: 1 }).select("region slug").lean();
    if (!detail) { this.gearUpgraded = true; return undefined; }
    const skip = () => ForeverCharacterDetail.updateOne({ _id: detail._id }, { $set: { "armory.gearUpgradeFailedAt": new Date() } });
    if (!await ForeverCharacter.exists({ _id: detail._id, region: "eu", status: "tracked", ...await visibleForeverCharacters() })) {
      await skip();
      return undefined;
    }
    try {
      const gear = parseEquipment(await this.fetch.section({ region: detail.region, slug: detail.slug } as ForeverIdentity, "equipment"), detail.slug);
      // A full read since then already wrote the new format.
      await ForeverCharacterDetail.updateOne({ _id: detail._id, "armory.gear.lines": { $exists: true } }, { $set: { "armory.gear": gear } });
      await queueLookups(gear, detailMediaKeys({ gear, specs: [], professions: [], achievements: [] }), new Date());
      return undefined;
    } catch (error) {
      const failure = error instanceof ArmoryError ? error : new ArmoryError("unavailable");
      // Rate limits and authorization errors pause the worker and leave the profile queued; anything else skips it.
      if (!pausesWorker(failure)) await skip();
      return failure.status === 404 ? undefined : failure;
    }
  }

  /**
   * Since early December 2026 Blizzard files new images under an address only its media section names; until then we
   * worked the address out from the character's ID. Characters not read since then still have those addresses, whose
   * files no longer change. A failed read is tried again after a restart, unless the character's details are read first.
   */
  private async readOldImages(): Promise<ArmoryError | undefined> {
    this.oldImages ??= await ForeverCharacter.find({ ...await visibleForeverCharacters(), region: "eu", status: "tracked",
      level: { $gte: MIN_PROFILE_LEVEL }, imagesReadAt: null }).sort({ level: 1 }).select("region slug").lean();
    for (let index = 0; index < IMAGES_PER_TURN; index++) {
      const character = this.oldImages.pop();
      if (!character) break;
      const identity = { region: character.region, slug: character.slug } as ForeverIdentity, readAt = new Date();
      try {
        const { avatarUrl, renderUrl } = parseCharacterMedia(await this.fetch.section(identity, "character-media"), identity, readAt);
        await ForeverCharacter.updateOne({ _id: character._id }, { $set: { imagesReadAt: readAt, ...(avatarUrl ? { avatarUrl } : {}) } });
        if (renderUrl) await ForeverCharacterDetail.updateOne({ _id: character._id, armory: { $type: "object" } }, { $set: { "armory.renderUrl": renderUrl } });
      } catch (error) {
        const failure = error instanceof ArmoryError ? error : new ArmoryError("unavailable");
        if (failure.status !== 404) return failure;
        await ForeverCharacter.updateOne({ _id: character._id }, { $set: { imagesReadAt: readAt } });
      }
    }
    return undefined;
  }

  /** Gear and images from the public Armory page, saved as the profile API's would be; the other sections are kept. */
  private async savePageSections(character: DueCharacter, identity: ForeverIdentity, sections: ForeverPageSections) {
    const gear = parseEquipment(sections.equipment, character.slug);
    const fetchedAt = new Date();
    const { avatarUrl, renderUrl } = parseCharacterMedia(sections.media, identity, fetchedAt);
    await ForeverCharacterDetail.updateOne({ _id: character._id }, { $set: { region: identity.region, slug: character.slug,
      "armory.fetchedAt": fetchedAt, "armory.sourceUpdatedAt": character.sourceUpdatedAt, "armory.gear": gear,
      ...(renderUrl ? { "armory.renderUrl": renderUrl } : {}) } }, { upsert: true });
    await ForeverCharacter.updateOne({ _id: character._id }, { $set: { imagesReadAt: fetchedAt, ...(avatarUrl ? { avatarUrl } : {}) } });
    await queueLookups(gear, detailMediaKeys({ gear, specs: [], professions: [], achievements: [] }), fetchedAt);
  }

  /**
   * Reads what raid tracking should not wait for: the look, which only the 3D model uses, and the images. A failed read
   * gives nothing, so the last one is kept; rate limits and authorization errors still pause the worker.
   */
  private async optional<T>(read: () => Promise<T>): Promise<T | undefined> {
    try { return await read(); }
    catch (error) {
      if (error instanceof ArmoryError && pausesWorker(error)) throw error;
      return undefined;
    }
  }

  private async checkCharacter(character: DueCharacter): Promise<ArmoryError | undefined> {
    const identity = { region: character.region, slug: character.slug } as ForeverIdentity;
    const capped = character.level === 60;
    // Level 60s are read after each save; below 60 the next check is scheduled.
    const nextCheck = () => capped ? null : new Date(Date.now() + detailRecheckDelay(character.level!));
    try {
      const previous = await ForeverCharacterDetail.findById(character._id)
        .select("armory.renderUrl armory.customizations blizzard.bosses blizzard.raidCriteria blizzard.fetchedAt blizzard.modifiedAt").lean();
      // Every section shares the character's last save time, so an unchanged achievements document means an
      // unchanged profile. A level 60 is only due after a new save, so it is read unconditionally, as is a refresh.
      const first = await this.fetch.achievements(identity, capped || character.detailsRequestedAt ? null : previous?.blizzard?.modifiedAt ?? null);
      if (!first) {
        await ForeverCharacter.updateOne({ _id: character._id }, { $set: { statsNextCheckAt: nextCheck(), statsFailures: 0 } });
        return undefined;
      }
      const payloads = new Map<ForeverProfileSection, unknown>([["achievements", first.body]]);
      for (const section of SECTIONS) payloads.set(section, await this.fetch.section(identity, section));
      const customizations = await this.optional(async () => parseAppearance(await this.fetch.section(identity, "appearance"), identity.slug))
        ?? previous?.armory?.customizations as ForeverCustomization[] | undefined;
      const images = await this.optional(async () => parseCharacterMedia(await this.fetch.section(identity, "character-media"), identity, new Date()));
      const gear = parseEquipment(payloads.get("equipment"), character.slug);
      const specs = parseSpecializations(payloads.get("specializations"), character.slug);
      const professions = parseProfessions(payloads.get("professions"), character.slug);
      const pvp = parsePvpSummary(payloads.get("pvp-summary"), character.slug);
      const achievementPayload = payloads.get("achievements");
      const achievements = parseAchievements(achievementPayload, character.slug);
      const statistics = parseStatistics(payloads.get("achievements/statistics"), character.slug);
      const fetchedAt = new Date();
      const bosses = mergeBossKills((previous?.blizzard?.bosses ?? []) as StoredBoss[], statistics.bosses, character.guild?.slug ?? null);
      const raidCriteria = mergeRaidCriteria((previous?.blizzard?.raidCriteria ?? []) as RaidCriterionSeen[], achievements.raidCriteria,
        fetchedAt, previous?.blizzard?.fetchedAt ?? null);
      const renderUrl = images?.renderUrl ?? previous?.armory?.renderUrl ?? null;
      await ForeverCharacterDetail.updateOne({ _id: character._id }, { $set: { region: identity.region, slug: character.slug,
        armory: { fetchedAt, sourceUpdatedAt: character.sourceUpdatedAt, gear, specs, professions, ...pvp, renderUrl, ...(customizations ? { customizations } : {}) },
        blizzard: { fetchedAt, modifiedAt: first.modifiedAt, achievementPoints: achievements.points, achievementCount: achievements.achievements.length, records: statistics.records,
          achievements: achievements.achievements, bosses, raidCriteria, raidClears: achievements.raidClears },
      } }, { upsert: true });
      await saveAccountTokens(character._id, identity.region, accountTokens(achievementPayload, character.slug), fetchedAt);
      await queueLookups(gear, detailMediaKeys({ gear, specs, professions, achievements: achievements.achievements }), fetchedAt);
      await ForeverCharacter.updateOne({ _id: character._id }, { $set: { statsNextCheckAt: nextCheck(), statsFailures: 0,
        ...(images ? { imagesReadAt: fetchedAt } : {}), ...(images?.avatarUrl ? { avatarUrl: images.avatarUrl } : {}) } });
      if (capped) await settleLevel60(character, achievementPayload);
      return undefined;
    } catch (error) {
      let failure = error instanceof ArmoryError ? error : new ArmoryError("unavailable");
      // The profile API answers 404 for some characters the public Armory page still shows (see fetchForeverCharacter).
      // Their gear and images are read from the page; talents, professions, PvP, achievements and statistics stay as last read.
      if (failure.status === 404 && this.fetch.pageSections) {
        try {
          await this.savePageSections(character, identity, await this.fetch.pageSections(identity, failure));
          await ForeverCharacter.updateOne({ _id: character._id }, { $set: { statsNextCheckAt: nextCheck(), statsFailures: 0 } });
          return undefined;
        } catch (pageError) {
          // A rate-limited page pauses the worker; otherwise the API's 404 schedules the retry.
          if (pageError instanceof ArmoryError && (pageError.status === 429 || pageError.retryAfterMs)) failure = pageError;
        }
      }
      const failures = (character.statsFailures ?? 0) + 1;
      // A missing profile (renamed, transferred or not yet published) waits a day; other errors back off from an hour.
      const delay = failure.status === 404 ? 24 * HOUR : Math.min(24 * HOUR, Math.max(failure.retryAfterMs, HOUR * 2 ** Math.min(failures - 1, 5)));
      await ForeverCharacter.updateOne({ _id: character._id }, { $set: { statsNextCheckAt: new Date(Date.now() + delay), statsFailures: failures } });
      return failure.status === 404 ? undefined : failure;
    }
  }
}

/** Unseen item IDs get one item-level and one Wowhead effects lookup, and unseen icons one media lookup. */
async function queueLookups(gear: { id: number; name: string }[], mediaKeys: string[], at: Date) {
  const items = new Map(gear.map(item => [item.id, item.name]));
  if (items.size) await ForeverItem.bulkWrite([...items].map(([_id, name]) => ({ updateOne: { filter: { _id },
    update: { $setOnInsert: { name, nextCheckAt: at, misses: 0, effectsNextCheckAt: at } }, upsert: true } })), { ordered: false });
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
