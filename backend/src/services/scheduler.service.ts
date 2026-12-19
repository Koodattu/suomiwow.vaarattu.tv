import cron, { type TaskFn } from "node-cron";
import mongoose from "mongoose";
import Guild, { IGuild, type IRaidSchedule } from "../models/Guild";
import Raid from "../models/Raid";
import guildService from "./guild.service";
import twitchService, { StreamStatus } from "./twitch.service";
import tierListService from "./tierlist.service";
import characterService from "./character.service";
import characterMechanicsService from "./character-mechanics.service";
import characterTierListService from "./character-tierlist.service";
import raidAnalyticsService from "./raid-analytics.service";
import avoidableDamageService from "./avoidable-damage.service";
import guildNetworkService from "./guild-network.service";
import guildProfileHighlightsService from "./guild-profile-highlights.service";
import cacheService from "./cache.service";
import cacheWarmerService from "./cache-warmer.service";
import taskTracker from "./task-tracker.service";
import fightVodService from "./fight-vod.service";
import characterAchievementService from "./character-achievement.service";
import characterRankingBackfillService from "./character-ranking-backfill.service";
import mythicPlusService from "./mythic-plus.service";
import characterMediaService, {
  CHARACTER_MEDIA_DISCOVERY_TASK_NAME,
  CHARACTER_MEDIA_REFRESH_TASK_NAME,
} from "./character-media.service";
import characterWclIdentityAuditService from "./character-wcl-identity-audit.service";
import ccgRaidRunner from "./ccg-snapshot-runner.service";
import ccgService from "./ccg.service";
import ccgLeaderboardRunner from "./ccg-leaderboard-runner.service";
import ccgCommunityService from "./ccg-community.service";
import FullHistoryRefresh from "../models/FullHistoryRefresh";
import { CURRENT_RAID_IDS, PRIMARY_RAID_ID, TIER_TRANSITION_PREVIOUS_RAID_IDS, TRACKED_RAIDS } from "../config/guilds";
import {
  CCG_FEATURE_ENABLED,
  CCG_LEADERBOARD_FULL_SCHEDULE,
  CCG_LEADERBOARD_INCREMENTAL_SCHEDULE,
  CCG_WEEKLY_AUTOMATION_ENABLED,
  CCG_WEEKLY_PUBLICATION_SCHEDULE,
  CCG_WEEKLY_SNAPSHOT_SCHEDULE,
} from "../config/ccg";
import logger from "../utils/logger";

// Polling intervals from environment (in minutes), with sensible defaults
const POLLING_ACTIVE_GUILDS_MS = parseInt(process.env.POLLING_ACTIVE_GUILDS_MINUTES || "5", 10) * 60 * 1000;
const POLLING_RAIDING_GUILDS_MS = parseInt(process.env.POLLING_RAIDING_GUILDS_MINUTES || "3", 10) * 60 * 1000;
const POLLING_KNOWN_SCHEDULE_NOT_TODAY_MS = 30 * 60 * 1000; // 30 minutes
const POLLING_TIER_TRANSITION_GUILDS_MS = 15 * 60 * 1000; // 15 minutes
const POLLING_TIER_TRANSITION_UNSCHEDULED_MS = 60 * 60 * 1000; // 1 hour
const POLLING_TIER_TRANSITION_RIO_MS = 60 * 60 * 1000; // 1 hour
const POLLING_OFF_HOURS_ACTIVE_MS = 60 * 60 * 1000; // 1 hour
const POLLING_TWITCH_MS = 15 * 60 * 1000; // 15 minutes
const POLLING_FIGHT_VODS_MS = 30 * 60 * 1000; // 30 minutes
const MYTHIC_PLUS_RECOVERY_MS = 5 * 60 * 1000; // 5 minutes
const CHARACTER_RANKING_RECOVERY_MS = 5 * 60 * 1000; // 5 minutes
const CHARACTER_WCL_IDENTITY_AUDIT_NIGHTLY_ENABLED = process.env.CHARACTER_WCL_IDENTITY_AUDIT_NIGHTLY_ENABLED !== "false";
const ACTIVITY_STATUS_ACTIVE_DAYS = 14;
const TIER_TRANSITION_DISCOVERY_DAYS = 14;
const TIER_TRANSITION_SCHEDULED_LIMIT = 25;
const TIER_TRANSITION_UNSCHEDULED_LIMIT = 5;
const TIER_TRANSITION_RIO_LIMIT = 25;
const SCHEDULE_POLLING_WINDOW_BEFORE_HOURS = 1;
const SCHEDULE_POLLING_WINDOW_AFTER_HOURS = 1;
const HOURS_PER_WEEK = 7 * 24;

const HELSINKI_TIME_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Helsinki",
  weekday: "long",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const WEEKDAY_INDEX: Record<string, number> = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
};

interface TierTransitionScheduleCandidate {
  raidSchedule?: IRaidSchedule;
  lastFetched?: Date;
}

export function isTierTransitionDiscoveryActive(raidStart: Date | null | undefined, now: Date, discoveryDays: number = TIER_TRANSITION_DISCOVERY_DAYS): boolean {
  const raidStartMs = raidStart?.getTime();
  if (raidStartMs === undefined || !Number.isFinite(raidStartMs)) return false;
  const discoveryEndMs = raidStartMs + discoveryDays * 24 * 60 * 60 * 1000;
  return now.getTime() >= raidStartMs && now.getTime() < discoveryEndMs;
}

export function isWithinRaidSchedulePollingWindow(
  raidSchedule: IRaidSchedule | undefined,
  weekday: string,
  hour: number,
  beforeHours: number = SCHEDULE_POLLING_WINDOW_BEFORE_HOURS,
  afterHours: number = SCHEDULE_POLLING_WINDOW_AFTER_HOURS,
): boolean {
  const currentDayIndex = WEEKDAY_INDEX[weekday];
  if (currentDayIndex === undefined) return false;

  const currentHourOfWeek = currentDayIndex * 24 + hour;
  return (
    raidSchedule?.days?.some((day) => {
      const scheduleDayIndex = WEEKDAY_INDEX[day.day];
      if (scheduleDayIndex === undefined) return false;

      const scheduleDayStart = scheduleDayIndex * 24;
      const windowStart = scheduleDayStart + day.startHour - beforeHours;
      let windowEnd = scheduleDayStart + day.endHour;
      if (day.endHour < day.startHour) windowEnd += 24;
      windowEnd += afterHours;

      return [currentHourOfWeek, currentHourOfWeek + HOURS_PER_WEEK, currentHourOfWeek - HOURS_PER_WEEK].some(
        (candidateHour) => candidateHour >= windowStart && candidateHour <= windowEnd,
      );
    }) ?? false
  );
}

export function selectTierTransitionScheduledCandidates<T extends TierTransitionScheduleCandidate>(
  guilds: readonly T[],
  currentTime: { weekday: string; hour: number },
  now: Date,
  pollingIntervalMs: number = POLLING_TIER_TRANSITION_GUILDS_MS,
  limit: number = TIER_TRANSITION_SCHEDULED_LIMIT,
): T[] {
  const dueBeforeMs = now.getTime() - pollingIntervalMs;
  return guilds
    .filter((guild) => isWithinRaidSchedulePollingWindow(guild.raidSchedule, currentTime.weekday, currentTime.hour))
    .filter((guild) => !guild.lastFetched || guild.lastFetched.getTime() <= dueBeforeMs)
    .sort((a, b) => (a.lastFetched?.getTime() ?? 0) - (b.lastFetched?.getTime() ?? 0))
    .slice(0, limit);
}

/**
 * Yield to the event loop to prevent blocking.
 * Use this in loops to allow request handling.
 */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * Add a delay between operations to reduce CPU pressure.
 * @param ms - Milliseconds to wait
 */
function throttleDelay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function updateStreamerStatusFields(guildId: mongoose.Types.ObjectId, channelName: string, statusFields: Record<string, unknown>): Promise<void> {
  const setFields: Record<string, unknown> = {};
  const unsetFields: Record<string, ""> = {};

  for (const [field, value] of Object.entries(statusFields)) {
    const path = `streamers.$[streamer].${field}`;
    if (value === undefined) {
      unsetFields[path] = "";
    } else {
      setFields[path] = value;
    }
  }

  await Guild.updateOne(
    { _id: guildId, "streamers.channelName": channelName },
    {
      $set: setFields,
      ...(Object.keys(unsetFields).length > 0 ? { $unset: unsetFields } : {}),
    },
    { arrayFilters: [{ "streamer.channelName": channelName }] },
  );
}

/** Minimum interval between cache warming operations (in ms) */
const CACHE_WARM_DEBOUNCE_MS = 5 * 60 * 1000; // 5 minutes
const HOME_CACHE_REFRESH_MS = parseInt(process.env.HOME_CACHE_REFRESH_MINUTES || "4", 10) * 60 * 1000;

interface GuildBatchUpdateStats {
  attempted: number;
  skipped: number;
  succeeded: number;
  failed: number;
  withNewData: number;
  raidingStatusChanged: number;
}

// Polling needs only identity and schedule; full guild documents carry megabytes of pull history.
const GUILD_POLLING_FIELDS = "name raidSchedule lastFetched";
type GuildPollingCandidate = Pick<IGuild, "_id" | "name" | "raidSchedule" | "lastFetched">;

interface HotActiveGuildBuckets {
  scheduledWindow: GuildPollingCandidate[];
  scheduledWindowDeferred: GuildPollingCandidate[];
  scheduledTodayOutsideWindowDue: GuildPollingCandidate[];
  scheduledTodayOutsideWindowDeferred: GuildPollingCandidate[];
  unknownSchedule: GuildPollingCandidate[];
  unknownScheduleDeferred: GuildPollingCandidate[];
  knownScheduleNotTodayDue: GuildPollingCandidate[];
  knownScheduleNotTodayDeferred: GuildPollingCandidate[];
}

interface TierTransitionContext {
  currentRaidSlug: string;
  previousRaidSlugs: string[];
}

class UpdateScheduler {
  private hotHoursActiveInterval: NodeJS.Timeout | null = null;
  private hotHoursRaidingInterval: NodeJS.Timeout | null = null;
  private hotHoursTierTransitionInterval: NodeJS.Timeout | null = null;
  private hotHoursTwitchInterval: NodeJS.Timeout | null = null;
  private fightVodResolverInterval: NodeJS.Timeout | null = null;
  private mythicPlusRecoveryInterval: NodeJS.Timeout | null = null;
  private mythicPlusCacheInterval: NodeJS.Timeout | null = null;
  private isRefreshingMythicPlusCache = false;
  private mechanicCacheInterval: NodeJS.Timeout | null = null;
  private isRefreshingMechanicCache = false;
  private characterRankingRecoveryInterval: NodeJS.Timeout | null = null;
  private homeCacheRefreshInterval: NodeJS.Timeout | null = null;
  private offHoursActiveInterval: NodeJS.Timeout | null = null;
  private offHoursDailyInterval: NodeJS.Timeout | null = null;
  private isUpdatingHotActive: boolean = false;
  private isUpdatingHotRaiding: boolean = false;
  private isUpdatingTierTransitionDiscovery: boolean = false;
  private isUpdatingTwitchStreams: boolean = false;
  private isResolvingFightVodLinks: boolean = false;
  private isRefreshingHomeCache: boolean = false;
  private isBackfillingFightVodLinks: boolean = false;
  private isCleaningFightVodLinks: boolean = false;
  private isUpdatingOffActive: boolean = false;
  private isUpdatingOffInactive: boolean = false;
  private isUpdatingNightlyWorldRanks: boolean = false;
  private isUpdatingGuildCrests: boolean = false;
  private isUpdatingRefetchRecentReports: boolean = false;
  private isUpdatingTierLists: boolean = false;
  private isUpdatingCharacterRankings: boolean = false;
  private isUpdatingCharacterMechanics: boolean = false;
  private isRebuildingCharacterTierLists: boolean = false;
  private characterMechanicsRebuildPending: boolean = false;
  private isQueueingDeathEventBackfill: boolean = false;
  private isQueueingAvoidableDamage: boolean = false;
  private isQueueingReportCharacterBackfill: boolean = false;
  private isQueueingCharacterAchievementBackfill: boolean = false;
  private isUpdatingCharacterRaidParticipations: boolean = false;
  private isRebuildingGuildNetworkSnapshot: boolean = false;
  private isRebuildingGuildProfileHighlights: boolean = false;
  private isUpdatingRaidAnalytics: boolean = false;
  private isCheckingHiatus: boolean = false;
  private isUpdatingRaiderIOGuilds: boolean = false;
  private isRefreshingRaidDates: boolean = false;
  private isUpdatingMythicPlusCurrentSeason: boolean = false;
  private isRepairingMythicPlusHistoricalScores: boolean = false;
  private isProcessingCcgPackAnalytics: boolean = false;
  private isDiscoveringCcgMedia: boolean = false;
  private isRefreshingCcgMedia: boolean = false;
  private isRecoveringCcgMedia: boolean = false;
  private lastCacheWarmTime: number = 0;
  private lastTierTransitionUnscheduledSampleTime: number = 0;
  private lastTierTransitionRioSampleTime: number = 0;

  private scheduleCronTask(name: string, expression: string, taskFn: TaskFn): void {
    const task = cron.createTask(expression, taskFn, {
      name,
      timezone: "Europe/Helsinki",
    });

    task.on("execution:missed", ({ date, triggeredAt }) => {
      const delayMs = Math.max(0, triggeredAt.getTime() - date.getTime());
      logger.warn(`[Cron] Missed execution "${name}" scheduled for ${date.toISOString()} (detected ${delayMs}ms late)`);
    });

    void task.start();
  }

  private getBlockingDatabaseMaintenanceJob(): string | null {
    if (this.isUpdatingCharacterRaidParticipations) return "character raid participation rebuild";
    if (this.isRebuildingGuildNetworkSnapshot) return "guild network snapshot rebuild";
    if (this.isUpdatingCharacterRankings) return "character rankings refresh";
    if (this.isUpdatingCharacterMechanics) return "character mechanics leaderboard rebuild";
    return null;
  }

  private async refreshMythicPlusCache(): Promise<void> {
    if (this.isRefreshingMythicPlusCache || this.getBlockingDatabaseMaintenanceJob()) return;
    this.isRefreshingMythicPlusCache = true;
    try {
      await mythicPlusService.warmLeaderboardCaches();
    } catch (error) {
      logger.error("[Mythic+ Cache] Scheduled refresh failed:", error);
    } finally {
      this.isRefreshingMythicPlusCache = false;
    }
  }

  private async refreshMechanicCache(): Promise<void> {
    if (this.isRefreshingMechanicCache || this.getBlockingDatabaseMaintenanceJob()) return;
    this.isRefreshingMechanicCache = true;
    try {
      await avoidableDamageService.warmLeaderboardCaches();
    } catch (error) {
      logger.error("[Mechanics Cache] Scheduled refresh failed:", error);
    } finally {
      this.isRefreshingMechanicCache = false;
    }
  }

  private async updateGuildProgressBatch(guilds: Array<Pick<IGuild, "_id" | "name">>, logPrefix: string, throttleMs: number, yieldEvery: number = 1): Promise<GuildBatchUpdateStats> {
    const stats: GuildBatchUpdateStats = {
      attempted: 0,
      skipped: 0,
      succeeded: 0,
      failed: 0,
      withNewData: 0,
      raidingStatusChanged: 0,
    };

    for (let i = 0; i < guilds.length; i++) {
      const blockingJob = this.getBlockingDatabaseMaintenanceJob();
      if (blockingJob) {
        stats.skipped = guilds.length - i;
        logger.info(`${logPrefix} Deferring ${stats.skipped} guild(s) while ${blockingJob} is running`);
        break;
      }

      const guild = guilds[i];
      logger.info(`${logPrefix} Guild ${i + 1}/${guilds.length}: ${guild.name}`);
      stats.attempted++;

      try {
        const result = await guildService.updateGuildProgress((guild._id as mongoose.Types.ObjectId).toString());

        if (!result) {
          stats.failed++;
        } else {
          stats.succeeded++;
          if (result.hasNewData) stats.withNewData++;
          if (result.raidingStatusChanged) stats.raidingStatusChanged++;
        }
      } catch (error) {
        stats.failed++;
        logger.error(`${logPrefix} Guild ${guild.name} failed:`, error);
      }

      if (yieldEvery > 0 && (i + 1) % yieldEvery === 0) {
        await yieldToEventLoop();
      }

      if (i < guilds.length - 1 && throttleMs > 0) {
        await throttleDelay(throttleMs);
      }
    }

    return stats;
  }

  private shouldWarmCachesAfterUpdate(stats: GuildBatchUpdateStats): boolean {
    return stats.withNewData > 0 || stats.raidingStatusChanged > 0;
  }

  private getHelsinkiTime(): { weekday: string; hour: number } {
    const parts = HELSINKI_TIME_FORMATTER.formatToParts(new Date());
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const hours = parseInt(values.hour, 10) % 24;
    const minutes = parseInt(values.minute, 10);

    return {
      weekday: values.weekday,
      hour: hours + minutes / 60,
    };
  }

  private hasKnownSchedule(guild: GuildPollingCandidate): boolean {
    return (guild.raidSchedule?.days?.length ?? 0) > 0;
  }

  private isScheduledOnDay(guild: GuildPollingCandidate, dayName: string): boolean {
    return guild.raidSchedule?.days?.some((day) => day.day === dayName) ?? false;
  }

  private isWithinSchedulePollingWindow(guild: GuildPollingCandidate, weekday: string, hour: number): boolean {
    return isWithinRaidSchedulePollingWindow(guild.raidSchedule, weekday, hour);
  }

  private isDueForUpdate(guild: GuildPollingCandidate, intervalMs: number): boolean {
    if (!guild.lastFetched) return true;
    return guild.lastFetched.getTime() <= Date.now() - intervalMs;
  }

  private bucketHotActiveGuilds(guilds: GuildPollingCandidate[], currentTime: { weekday: string; hour: number }): HotActiveGuildBuckets {
    const buckets: HotActiveGuildBuckets = {
      scheduledWindow: [],
      scheduledWindowDeferred: [],
      scheduledTodayOutsideWindowDue: [],
      scheduledTodayOutsideWindowDeferred: [],
      unknownSchedule: [],
      unknownScheduleDeferred: [],
      knownScheduleNotTodayDue: [],
      knownScheduleNotTodayDeferred: [],
    };

    for (const guild of guilds) {
      if (!this.hasKnownSchedule(guild)) {
        if (this.isDueForUpdate(guild, POLLING_ACTIVE_GUILDS_MS)) {
          buckets.unknownSchedule.push(guild);
        } else {
          buckets.unknownScheduleDeferred.push(guild);
        }
        continue;
      }

      if (this.isWithinSchedulePollingWindow(guild, currentTime.weekday, currentTime.hour)) {
        if (this.isDueForUpdate(guild, POLLING_ACTIVE_GUILDS_MS)) {
          buckets.scheduledWindow.push(guild);
        } else {
          buckets.scheduledWindowDeferred.push(guild);
        }
        continue;
      }

      if (this.isScheduledOnDay(guild, currentTime.weekday)) {
        if (this.isDueForUpdate(guild, POLLING_KNOWN_SCHEDULE_NOT_TODAY_MS)) {
          buckets.scheduledTodayOutsideWindowDue.push(guild);
        } else {
          buckets.scheduledTodayOutsideWindowDeferred.push(guild);
        }
        continue;
      }

      if (this.isDueForUpdate(guild, POLLING_KNOWN_SCHEDULE_NOT_TODAY_MS)) {
        buckets.knownScheduleNotTodayDue.push(guild);
      } else {
        buckets.knownScheduleNotTodayDeferred.push(guild);
      }
    }

    return buckets;
  }

  // Finnish timezone offset check
  private isHotHours(): boolean {
    // Finnish time is EET (UTC+2) or EEST (UTC+3) in summer
    // Hot hours: 16:00 - 01:00 (4 PM - 1 AM Finnish time)
    const now = new Date();

    // Convert to Finnish time (using Europe/Helsinki timezone)
    const finnishTime = new Date(now.toLocaleString("en-US", { timeZone: "Europe/Helsinki" }));

    const hour = finnishTime.getHours();

    // Hot hours: 16:00 (4 PM) to 01:00 (1 AM)
    // This means: hour >= 16 OR hour < 1
    return hour >= 16 || hour < 1;
  }

  // Start the background update process
  start(): void {
    logger.info("Starting intelligent background update scheduler...");
    logger.info("Finnish time hot hours: 16:00 - 01:00 (4 PM - 1 AM)");
    logger.info("Off hours: 01:00 - 16:00 (1 AM - 4 PM)");

    void characterWclIdentityAuditService.resumeInterrupted().catch((error) => {
      logger.error("[CharacterWclIdentityAudit] Failed to resume pending audit work on startup:", error);
    });

    void this.resumeCharacterRankingBackfill("startup");

    // HOT HOURS - Active guilds: Check at configured interval
    this.hotHoursActiveInterval = setInterval(async () => {
      if (!this.isHotHours()) return; // Skip if not hot hours

      if (this.isUpdatingHotActive) {
        logger.info("[Hot/Active] Previous update still in progress, skipping...");
        return;
      }
      await this.updateActiveGuilds();
    }, POLLING_ACTIVE_GUILDS_MS);

    // HOT HOURS - Currently raiding guilds: Check at configured interval
    this.hotHoursRaidingInterval = setInterval(async () => {
      if (!this.isHotHours()) return; // Skip if not hot hours

      if (this.isUpdatingHotRaiding) {
        logger.info("[Hot/Raiding] Previous update still in progress, skipping...");
        return;
      }
      await this.updateRaidingGuilds();
    }, POLLING_RAIDING_GUILDS_MS);

    this.hotHoursTierTransitionInterval = setInterval(async () => {
      if (!this.isHotHours()) return;
      await this.updateTierTransitionDiscovery();
    }, POLLING_TIER_TRANSITION_GUILDS_MS);

    // HOT HOURS - Twitch stream status: Check every 15 minutes
    this.hotHoursTwitchInterval = setInterval(async () => {
      if (!this.isHotHours()) {
        // Outside hot hours, set all streams to offline
        await this.setAllStreamsOffline();
        return;
      }

      if (this.isUpdatingTwitchStreams) {
        logger.info("[Hot/Twitch] Previous update still in progress, skipping...");
        return;
      }
      await this.updateTwitchStreamStatus();
    }, POLLING_TWITCH_MS);

    this.fightVodResolverInterval = setInterval(async () => {
      if (this.isResolvingFightVodLinks) {
        logger.info("[FightVOD] Previous resolver run still in progress, skipping...");
        return;
      }
      await this.resolveFightVodLinks();
    }, POLLING_FIGHT_VODS_MS);

    this.mythicPlusRecoveryInterval = setInterval(() => {
      void this.resumeMythicPlusCrawler("watchdog");
    }, MYTHIC_PLUS_RECOVERY_MS);

    void this.refreshMythicPlusCache();
    this.mythicPlusCacheInterval = setInterval(() => {
      void this.refreshMythicPlusCache();
    }, 2 * 60 * 1000);

    void this.refreshMechanicCache();
    // Snapshots live 30 minutes and refresh 10 minutes early; each check reads every stored snapshot.
    this.mechanicCacheInterval = setInterval(() => {
      void this.refreshMechanicCache();
    }, 5 * 60 * 1000);

    this.characterRankingRecoveryInterval = setInterval(() => {
      void this.resumeCharacterRankingBackfill("watchdog");
    }, CHARACTER_RANKING_RECOVERY_MS);

    this.homeCacheRefreshInterval = setInterval(async () => {
      const blockingJob = this.getBlockingDatabaseMaintenanceJob();
      if (blockingJob) {
        logger.info(`[HomeCache] Skipping refresh while ${blockingJob} is running`);
        return;
      }

      if (this.isRefreshingHomeCache) {
        logger.info("[HomeCache] Previous refresh still in progress, skipping...");
        return;
      }

      this.isRefreshingHomeCache = true;
      const taskId = await taskTracker.start("Refresh Home Cache");
      try {
        await cacheWarmerService.warmHomeCacheData();
        await taskTracker.complete(taskId);
      } catch (error) {
        logger.error("[HomeCache] Error refreshing home cache:", error);
        await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
      } finally {
        this.isRefreshingHomeCache = false;
      }
    }, HOME_CACHE_REFRESH_MS);

    // OFF HOURS - Active guilds: Check every hour
    this.offHoursActiveInterval = setInterval(async () => {
      if (this.isHotHours()) return; // Skip if hot hours

      if (this.isUpdatingOffActive) {
        logger.info("[Off/Active] Previous update still in progress, skipping...");
        return;
      }
      await this.updateActiveGuildsOffHours();
    }, POLLING_OFF_HOURS_ACTIVE_MS);

    // OFF HOURS - Inactive guilds: Check once per day (at 10 AM Finnish time)
    this.scheduleCronTask(
      "daily-inactive-guilds",
      "0 10 * * *",
      async () => {
        if (this.isUpdatingOffInactive) {
          logger.info("[Daily/Inactive] Previous update still in progress, skipping...");
          return;
        }
        await this.updateInactiveGuilds();
      },
    );

    // NIGHTLY: Queue fight spec and death-event backfill (at 00:30 Finnish time)
    // The queued jobs skip fights whose death events and CombatantInfo are already fetched.
    // Uses lower priority than report-character backfill so later maintenance can overtake it.
    this.scheduleCronTask(
      "death-event-backfill",
      "30 0 * * *",
      async () => {
        if (this.isQueueingDeathEventBackfill) {
          logger.info("[Nightly/DeathEventBackfill] Previous queueing run still in progress, skipping...");
          return;
        }
        await this.queueDeathEventBackfill();
      },
    );

    // Independent of report discovery and deaths; historical work uses spare WCL budget.
    this.scheduleCronTask("avoidable-damage-backfill", "30 1 * * *", async () => {
      if (this.isQueueingAvoidableDamage) return;
      this.isQueueingAvoidableDamage = true;
      const taskId = await taskTracker.start("Queue Avoidable Damage Backfill");
      try {
        await taskTracker.complete(taskId, await avoidableDamageService.queueBackfill());
      } catch (error) {
        logger.error("[AvoidableDamage] Could not queue nightly backfill", error);
        await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
      } finally {
        this.isQueueingAvoidableDamage = false;
      }
    });

    // NIGHTLY: Queue report-level character backfill (at 1 AM Finnish time)
    // The queued jobs skip reports already marked charactersFetchStatus="fetched".
    this.scheduleCronTask(
      "report-character-backfill",
      "0 1 * * *",
      async () => {
        if (this.isQueueingReportCharacterBackfill) {
          logger.info("[Nightly/ReportCharacterBackfill] Previous queueing run still in progress, skipping...");
          return;
        }
        await this.queueReportCharacterBackfill();
      },
    );

    if (CHARACTER_WCL_IDENTITY_AUDIT_NIGHTLY_ENABLED) {
      // NIGHTLY: Check recent raiders and same-account/class rename candidates.
      // Discovery uses indexed activity; historical Armory backfill is explicit.
      this.scheduleCronTask(
        "character-wcl-identity-audit",
        "15 1 * * *",
        async () => {
          try {
            const result = await characterWclIdentityAuditService.triggerNightly();
            logger.info(
              `[Nightly/CharacterWclIdentityAudit] Queued ${result.enqueue.queued} character(s), `
              + `requeued=${result.enqueue.requeued}, existing=${result.enqueue.existing}, processorStarted=${result.started}`,
            );
          } catch (error) {
            logger.error("[Nightly/CharacterWclIdentityAudit] Failed to queue character identity checks:", error);
          }
        },
      );
    }

    if (CCG_FEATURE_ENABLED) {
      this.scheduleCronTask("ccg-supporter-status", "* * * * *", async () => {
        try { await (await import("./ccg-supporter-status.service")).default.reconcile(); }
        catch { logger.warn("[CCG/Supporter] Scheduled verification will retry"); }
      });
      this.scheduleCronTask("ccg-supporter-media-cleanup", "17 * * * *", async () => {
        await (await import("./ccg-supporter-media.service")).default.cleanup();
      });
      void this.processPendingCcgPackAnalytics();
      void this.triggerCcgLeaderboardRefresh("incremental", "startup");

      this.scheduleCronTask(
        "ccg-pack-analytics",
        "* * * * *",
        async () => {
          if (!this.isProcessingCcgPackAnalytics) await this.processPendingCcgPackAnalytics();
        },
      );

      this.scheduleCronTask(
        "ccg-leaderboard-full",
        CCG_LEADERBOARD_FULL_SCHEDULE.cron,
        async () => this.triggerCcgLeaderboardRefresh("full", "cron"),
      );

      this.scheduleCronTask(
        "ccg-leaderboard-incremental",
        CCG_LEADERBOARD_INCREMENTAL_SCHEDULE.cron,
        async () => this.triggerCcgLeaderboardRefresh("incremental", "cron"),
      );

      this.scheduleCronTask(
        "ccg-media-discovery",
        "30 1 * * *",
        async () => {
          if (this.isDiscoveringCcgMedia) {
            logger.warn("[CCG/MediaDiscovery] Previous nightly discovery is still running; skipping this run");
            return;
          }
          await this.discoverCcgMedia();
        },
      );

      this.scheduleCronTask(
        "ccg-media-refresh",
        "50 1 * * *",
        async () => {
          if (!this.isRefreshingCcgMedia) await this.refreshCcgMedia();
        },
      );

      this.scheduleCronTask(
        "ccg-media-recovery",
        "*/15 * * * *",
        async () => {
          if (!this.isRecoveringCcgMedia) await this.recoverCcgMedia();
        },
      );

      if (CCG_WEEKLY_AUTOMATION_ENABLED) {
        this.scheduleCronTask(
          "ccg-weekly-snapshot",
          CCG_WEEKLY_SNAPSHOT_SCHEDULE.cron,
          async () => {
            if (await FullHistoryRefresh.exists({ key: "all-raids", status: "running" })) {
              logger.info("[CCG/Snapshot] Full-history refresh is running; deferring the scheduled snapshot");
              return;
            }
            if (!ccgRaidRunner.triggerSnapshot("cron")) {
              logger.warn("[CCG/Snapshot] Another CCG snapshot or publication run is still running; skipping this run");
            }
          },
        );

        this.scheduleCronTask(
          "ccg-weekly-publication",
          CCG_WEEKLY_PUBLICATION_SCHEDULE.cron,
          async () => {
            if (await FullHistoryRefresh.exists({ key: "all-raids", status: "running" })) {
              logger.info("[CCG/Publication] Full-history refresh is running; deferring the scheduled publication");
              return;
            }
            if (!ccgRaidRunner.triggerPublication("cron")) {
              logger.warn("[CCG/Publication] Another CCG snapshot or publication run is still running; skipping this run");
            }
          },
        );
      }
    }

    // NIGHTLY: Queue character achievement fingerprints for account matching (at 1:30 AM Finnish time)
    this.scheduleCronTask(
      "character-achievement-backfill",
      "30 1 * * *",
      async () => {
        if (this.isQueueingCharacterAchievementBackfill) {
          logger.info("[Nightly/CharacterAchievementBackfill] Previous queueing run still in progress, skipping...");
          return;
        }
        await this.queueCharacterAchievementBackfill();
      },
    );

    // NIGHTLY: Replace Discord avatars that were changed since the owner's last login (at 4:40 AM Finnish time,
    // before the full CCG leaderboard rebuild reads them)
    this.scheduleCronTask("discord-avatar-refresh", "40 4 * * *", async () => {
      try {
        await (await import("./discord-avatar-refresh.service")).refreshStaleDiscordAvatars();
      } catch (error) {
        logger.error("[Discord/Avatars] Scheduled avatar refresh failed:", error);
      }
    });

    // NIGHTLY: Refresh current-season Mythic+ scores and dungeon runs for active/stale characters (at 2 AM Finnish time)
    this.scheduleCronTask(
      "mythic-plus-current-season",
      "0 2 * * *",
      async () => {
        if (this.isUpdatingMythicPlusCurrentSeason || mythicPlusService.isProcessing()) {
          logger.info("[Nightly/MythicPlus] Previous crawler run still in progress, skipping...");
          return;
        }
        await this.refreshMythicPlusCurrentSeason();
      },
    );

    // WEEKLY: Refresh current raid start/end dates from Raider.IO (Monday at 02:15 Finnish time)
    this.scheduleCronTask(
      "current-raid-dates",
      "15 2 * * 1",
      async () => {
        if (this.isRefreshingRaidDates) {
          logger.info("[Weekly/RaidDates] Previous refresh still in progress, skipping...");
          return;
        }
        await this.refreshCurrentRaidDates();
      },
    );

    // NIGHTLY: Repair Mythic+ identity drift and missing historical score rows before the weekly CCG snapshot (at 00:45 Finnish time)
    this.scheduleCronTask(
      "mythic-plus-historical-repair",
      "45 0 * * *",
      async () => {
        if (this.isRepairingMythicPlusHistoricalScores || mythicPlusService.isProcessing()) {
          logger.info("[Nightly/MythicPlusRepair] Mythic+ crawler is still running, skipping historical and identity score repair...");
          return;
        }
        await this.repairMythicPlusHistoricalScores();
      },
    );

    // NIGHTLY: Update all guilds' world ranks for current raid (at 4 AM Finnish time)
    // WCL sometimes updates world ranks with a delay, so this ensures we catch those updates
    this.scheduleCronTask(
      "world-ranks",
      "0 4 * * *",
      async () => {
        if (this.isUpdatingNightlyWorldRanks) {
          logger.info("[Nightly/WorldRanks] Previous update still in progress, skipping...");
          return;
        }
        await this.updateAllGuildsWorldRanks();
      },
    );

    // NIGHTLY: Refetch 3 most recent reports for all active guilds (at 3 AM Finnish time)
    // This catches any fights that might have been missed during live polling or uploaded late
    this.scheduleCronTask(
      "recent-reports-refetch",
      "0 3 * * *",
      async () => {
        if (this.isUpdatingRefetchRecentReports) {
          logger.info("[Nightly/RefetchReports] Previous update still in progress, skipping...");
          return;
        }
        await this.refetchRecentReportsForAllActiveGuilds();
      },
    );

    // NIGHTLY: Remove stale Twitch VOD references before normal reporting jobs.
    this.scheduleCronTask(
      "fight-vod-cleanup",
      "30 2 * * *",
      async () => {
        if (this.isCleaningFightVodLinks) {
          logger.info("[Nightly/FightVODCleanup] Previous cleanup still in progress, skipping...");
          return;
        }
        await this.cleanupExpiredFightVodLinks();
      },
    );

    // NIGHTLY: Update Raider.IO-only guilds (at 5 AM Finnish time)
    // Fetches raid progress from Raider.IO for guilds not found on WarcraftLogs
    // Runs before tier lists and analytics so RIO guild data is included in calculations
    this.scheduleCronTask(
      "raiderio-guilds",
      "0 5 * * *",
      async () => {
        if (this.isUpdatingRaiderIOGuilds) {
          logger.info("[Nightly/RaiderIO] Previous update still in progress, skipping...");
          return;
        }
        await this.updateRaiderIOGuilds();
      },
    );

    // NIGHTLY: Calculate tier lists (at 6 AM Finnish time)
    // Runs after world ranks + RIO updates so tier lists use all fresh data
    this.scheduleCronTask(
      "tier-lists",
      "0 6 * * *",
      async () => {
        if (this.isUpdatingTierLists) {
          logger.info("[Nightly/TierLists] Previous update still in progress, skipping...");
          return;
        }
        await this.calculateTierLists();
      },
    );

    // NIGHTLY: Calculate raid analytics (at 7 AM Finnish time, after tier lists)
    // Provides aggregated statistics across all guilds for each raid
    this.scheduleCronTask(
      "raid-analytics",
      "0 7 * * *",
      async () => {
        if (this.isUpdatingRaidAnalytics) {
          logger.info("[Nightly/RaidAnalytics] Previous update still in progress, skipping...");
          return;
        }
        await this.calculateRaidAnalytics();
      },
    );

    // NIGHTLY: Rebuild materialized character raid participation data (at 8 AM Finnish time)
    this.scheduleCronTask(
      "character-raid-participation",
      "0 8 * * *",
      async () => {
        if (this.isUpdatingCharacterRaidParticipations) {
          logger.info("[Nightly/CharacterRaidParticipation] Previous rebuild still in progress, skipping...");
          return;
        }
        await this.rebuildCharacterRaidParticipations().catch(() => undefined);
      },
    );

    // NIGHTLY: Refresh character rankings (at 08:30 Finnish time)
    // Updates zone rankings and encounter rankings for eligible tracked characters
    // Then rebuilds the materialized leaderboard after character identities have been repaired.
    this.scheduleCronTask(
      "character-rankings",
      "30 8 * * *",
      async () => {
        if (this.isUpdatingCharacterRankings) {
          logger.info("[Nightly/CharacterRankings] Previous update still in progress, skipping...");
          return;
        }
        await this.refreshCharacterRankings();
      },
    );

    // NIGHTLY: Rebuild mechanics leaderboard after death backfill and character rankings are done (at 09:15 Finnish time)
    this.scheduleCronTask(
      "character-mechanics",
      "15 9 * * *",
      async () => {
        if (this.isUpdatingCharacterMechanics) {
          logger.info("[Nightly/CharacterMechanics] Previous rebuild still in progress, skipping...");
          return;
        }
        await this.refreshCharacterMechanicsLeaderboards();
      },
    );

    // Retry the mechanics rebuild during off-hours if rankings finished before the death queue.
    this.scheduleCronTask(
      "character-mechanics-pending-retry",
      "*/30 9-15 * * *",
      async () => {
        if (!this.characterMechanicsRebuildPending) return;
        await this.refreshCharacterMechanicsLeaderboards();
      },
    );

    // NIGHTLY: Update all guild crests (at 9:30 AM Finnish time)
    // Guild crests can be changed by guilds or sometimes fail to fetch initially
    // Independent of other data; keep it off the 08:00 maintenance window.
    this.scheduleCronTask(
      "guild-crests",
      "30 9 * * *",
      async () => {
        if (this.isUpdatingGuildCrests) {
          logger.info("[Nightly/GuildCrests] Previous update still in progress, skipping...");
          return;
        }
        await this.updateAllGuildCrests();
      },
    );

    // NIGHTLY: Check for hiatus events (at 9 AM Finnish time)
    // Detects guilds that have stopped raiding for 7, 14, or 30 days
    this.scheduleCronTask(
      "hiatus-events",
      "0 9 * * *",
      async () => {
        if (this.isCheckingHiatus) {
          logger.info("[Nightly/Hiatus] Previous check still in progress, skipping...");
          return;
        }
        await this.checkHiatusEvents();
      },
    );

    // NIGHTLY: Full cache warmup at 11:00 Finnish time (after all other nightly jobs)
    // Runs last to ensure all caches are warmed with the freshest data
    this.scheduleCronTask(
      "cache-warmup",
      "0 11 * * *",
      async () => {
        const taskId = await taskTracker.start("Nightly Cache Warmup");
        logger.info("[Nightly/CacheWarmup] Starting full cache warm-up...");
        try {
          await cacheWarmerService.warmAllCaches();
          logger.info("[Nightly/CacheWarmup] Full cache warm-up completed");
          await taskTracker.complete(taskId);
        } catch (error) {
          logger.error("[Nightly/CacheWarmup] Error:", error);
          await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
        }
      },
    );

    logger.info("Background scheduler started:");
    logger.info("  - Hot hours (16:00-01:00):");
    logger.info(`    * Active guilds: every ${POLLING_ACTIVE_GUILDS_MS / 60000} minutes`);
    logger.info(`    * Raiding guilds: every ${POLLING_RAIDING_GUILDS_MS / 60000} minutes`);
    logger.info(
      `    * Tier-transition discovery: every ${POLLING_TIER_TRANSITION_GUILDS_MS / 60000} minutes for ${TIER_TRANSITION_DISCOVERY_DAYS} days `
      + `(previous raid IDs: ${TIER_TRANSITION_PREVIOUS_RAID_IDS.join(", ")})`,
    );
    logger.info(`    * Known schedule, not today: every ${POLLING_KNOWN_SCHEDULE_NOT_TODAY_MS / 60000} minutes`);
    logger.info("    * Twitch streams: every 15 minutes");
    logger.info("  - Off hours (01:00-16:00):");
    logger.info("    * Active guilds: every 60 minutes");
    logger.info("    * Inactive guilds: once daily at 10:00");
    logger.info("    * Twitch streams: all marked offline");
    logger.info("  - Fight VOD resolver: every 30 minutes");
    logger.info("  - Nightly jobs (Europe/Helsinki):");
    logger.info("    * Report character backfill queue: daily at 01:00");
    logger.info(
      CHARACTER_WCL_IDENTITY_AUDIT_NIGHTLY_ENABLED
        ? "    * WCL recovery for Armory-missing characters: daily at 01:15"
        : "    * WCL recovery for Armory-missing characters: disabled",
    );
    logger.info("    * Character achievement account matching backfill: daily at 01:30");
    logger.info("    * Mythic+ current season refresh: daily at 02:00");
    logger.info("    * Current raid dates refresh: Monday at 02:15");
    logger.info("    * Mythic+ historical and identity score repair: daily at 00:45");
    logger.info("    * Fight VOD cleanup: daily at 02:30");
    logger.info("    * Refetch recent reports: daily at 03:00");
    logger.info("    * World ranks update: daily at 04:00");
    logger.info("    * Raider.IO guilds update: daily at 05:00");
    logger.info("    * Tier lists calculation: daily at 06:00");
    logger.info("    * Raid analytics calculation: daily at 07:00");
    logger.info("    * Character raid participation rebuild: daily at 08:00");
    logger.info("    * Guild crests update: daily at 09:30");
    logger.info("    * Character rankings refresh + leaderboard rebuild: daily at 08:30");
    logger.info("    * Character mechanics leaderboard rebuild: daily at 09:15");
    logger.info("    * Character mechanics pending retry: every 30 minutes from 09:00-15:30");
    logger.info("    * Hiatus event check: daily at 09:00");
    logger.info("    * Full cache warmup: daily at 11:00");
    if (CCG_FEATURE_ENABLED) {
      logger.info("  - SuomiWoW CCG jobs (Europe/Helsinki):");
      logger.info("    * Guest expiry reconciliation: daily at 00:15");
      logger.info("    * Collection leaderboard incremental refresh: every 15 minutes on the quarter-hour");
      logger.info(`    * Collection leaderboard full rebuild: daily at ${CCG_LEADERBOARD_FULL_SCHEDULE.localTime}`);
      logger.info("    * New-character media discovery: daily at 01:30");
      logger.info("    * Stored character media validation: daily at 01:50");
      logger.info("    * Media queue recovery: every 15 minutes");
      if (CCG_WEEKLY_AUTOMATION_ENABLED) {
        logger.info("    * Current snapshot: Wednesday at 03:00");
        logger.info("    * Current publication: Wednesday at 04:30");
      } else {
        logger.info("    * Weekly snapshot and publication automation: disabled");
      }
      characterMediaService.startProcessing();
    }

    characterAchievementService
      .resumeInterruptedBackfill()
      .then((started) => {
        if (started) {
          logger.info("[CharacterAchievementBackfill] Startup resume started processor");
        }
      })
      .catch((error) => logger.error("[CharacterAchievementBackfill] Startup resume failed:", error));

    void this.resumeMythicPlusCrawler("startup");

    // Do an initial update based on current time
    if (this.isHotHours()) {
      logger.info("Currently HOT HOURS - starting initial active guild check");
      this.updateActiveGuilds();
      void this.updateTierTransitionDiscovery();
    } else {
      logger.info("Currently OFF HOURS - starting initial active guild check");
      this.updateActiveGuildsOffHours();
    }
  }

  // Check Twitch stream status on startup (if enabled)
  async checkStreamsOnStartup(): Promise<void> {
    if (!twitchService.isEnabled()) {
      logger.info("Twitch integration is disabled, skipping startup stream check");
      return;
    }

    logger.info("Checking Twitch stream status on startup...");
    if (this.isHotHours()) {
      await this.updateTwitchStreamStatus();
    } else {
      await this.setAllStreamsOffline();
    }
    logger.info("Startup stream check completed");
  }

  // Update inactive guilds on startup (if enabled)
  async updateInactiveGuildsOnStartup(): Promise<void> {
    logger.info("Updating inactive guilds on startup...");
    await this.updateInactiveGuilds();
    logger.info("Startup inactive guilds update completed");
  }

  // Update world ranks on startup (if enabled)
  async updateWorldRanksOnStartup(): Promise<void> {
    logger.info("Updating world ranks on startup...");
    await this.updateAllGuildsWorldRanks();
    logger.info("Startup world ranks update completed");
  }

  // Update guild crests on startup (if enabled)
  async updateGuildCrestsOnStartup(): Promise<void> {
    logger.info("Updating guild crests on startup...");
    await this.updateAllGuildCrests();
    logger.info("Startup guild crests update completed");
  }

  // Refetch recent reports on startup (if enabled)
  async refetchRecentReportsOnStartup(): Promise<void> {
    logger.info("Refetching recent reports on startup...");
    await this.refetchRecentReportsForAllActiveGuilds();
    logger.info("Startup recent reports refetch completed");
  }

  // Refresh character rankings on startup (if enabled)
  async refreshCharacterRankingsOnStartup(): Promise<void> {
    logger.info("Refreshing character rankings on startup...");
    await this.refreshCharacterRankings();
    logger.info("Startup character rankings refresh completed");
  }

  // Trigger Raider.IO guilds update from admin panel (returns false if already running)
  triggerRaiderIOGuildsUpdate(): boolean {
    if (this.isUpdatingRaiderIOGuilds) {
      return false;
    }
    this.updateRaiderIOGuilds()
      .then(() => logger.info("[Admin] Raider.IO guilds update completed"))
      .catch((err) => logger.error("[Admin] Raider.IO guilds update failed:", err));
    return true;
  }

  triggerRaidDatesRefresh(raidIds: number[]): boolean {
    if (this.isRefreshingRaidDates) {
      return false;
    }
    void this.refreshRaidDates(raidIds, "Admin");
    return true;
  }

  // Trigger character rankings refresh from admin panel (returns false if already running)
  triggerCharacterRankingsRefresh(): boolean {
    if (this.isUpdatingCharacterRankings) {
      return false;
    }
    this.refreshCharacterRankings()
      .then(() => logger.info("[Admin] Character rankings refresh completed"))
      .catch((err) => logger.error("[Admin] Character rankings refresh failed:", err));
    return true;
  }

  private async processPendingCcgPackAnalytics(): Promise<void> {
    this.isProcessingCcgPackAnalytics = true;
    try {
      const processed = await ccgService.processPendingPackOpeningAnalytics();
      if (processed > 0) logger.info(`[CCG/Analytics] Recorded ${processed} pending pack opening(s)`);
    } catch (error) {
      logger.error("[CCG/Analytics] Error processing pending pack openings:", error);
    } finally {
      this.isProcessingCcgPackAnalytics = false;
    }
  }

  private async triggerCcgLeaderboardRefresh(mode: "full" | "incremental", source: "cron" | "startup"): Promise<void> {
    try {
      if (!await ccgLeaderboardRunner.trigger(mode, source)) {
        logger.info(`[CCG/Leaderboard] ${mode} refresh skipped because another refresh is already running`);
      }
    } catch (error) {
      logger.error(`[CCG/Leaderboard] Failed to start ${mode} refresh:`, error);
    }
  }

  private async discoverCcgMedia(): Promise<void> {
    this.isDiscoveringCcgMedia = true;
    const taskId = await taskTracker.start(CHARACTER_MEDIA_DISCOVERY_TASK_NAME, { source: "scheduler" });
    try {
      const result = await characterMediaService.enqueueMissing();
      await taskTracker.complete(taskId, result);
    } catch (error) {
      logger.error("[CCG/MediaDiscovery] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isDiscoveringCcgMedia = false;
    }
  }

  private async refreshCcgMedia(): Promise<void> {
    this.isRefreshingCcgMedia = true;
    const taskId = await taskTracker.start(CHARACTER_MEDIA_REFRESH_TASK_NAME, { source: "scheduler" });
    try {
      const result = await characterMediaService.enqueueActiveCurrent();
      const community = await ccgCommunityService.refreshDueRenders();
      await taskTracker.complete(taskId, { ...result, community });
    } catch (error) {
      logger.error("[CCG/MediaRefresh] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isRefreshingCcgMedia = false;
    }
  }

  private async recoverCcgMedia(): Promise<void> {
    this.isRecoveringCcgMedia = true;
    try {
      const recovered = await characterMediaService.recoverStaleProcessing();
      if (recovered > 0) logger.info(`[CCG/MediaRecovery] Recovered ${recovered} stale item(s)`);
    } catch (error) {
      logger.error("[CCG/MediaRecovery] Error:", error);
    } finally {
      this.isRecoveringCcgMedia = false;
    }
  }

  triggerCharacterMechanicsLeaderboardRefresh(): boolean {
    if (this.isUpdatingCharacterMechanics) {
      return false;
    }
    this.refreshCharacterMechanicsLeaderboards()
      .then(() => logger.info("[Admin] Character mechanics leaderboard rebuild completed"))
      .catch((err) => logger.error("[Admin] Character mechanics leaderboard rebuild failed:", err));
    return true;
  }

  async queueReportCharacterBackfill(): Promise<void> {
    this.isQueueingReportCharacterBackfill = true;
    const taskId = await taskTracker.start("Queue Report Character Backfill");

    try {
      const result = await guildService.queueAllGuildsForReportCharacterBackfill();
      logger.info(`[Nightly/ReportCharacterBackfill] Queued ${result.queued} guild(s), skipped ${result.skipped}`);
      await taskTracker.complete(taskId, result);
    } catch (error) {
      logger.error("[Nightly/ReportCharacterBackfill] Error queueing jobs:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isQueueingReportCharacterBackfill = false;
    }
  }

  async queueDeathEventBackfill(): Promise<void> {
    this.isQueueingDeathEventBackfill = true;
    const taskId = await taskTracker.start("Queue Fight Details Backfill");

    try {
      const result = await guildService.queueAllGuildsForDeathRescan(25, CURRENT_RAID_IDS);
      logger.info(`[Nightly/DeathEventBackfill] Queued ${result.queued} guild(s), skipped ${result.skipped}`);
      await taskTracker.complete(taskId, result);
    } catch (error) {
      logger.error("[Nightly/DeathEventBackfill] Error queueing jobs:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isQueueingDeathEventBackfill = false;
    }
  }

  async queueCharacterAchievementBackfill(): Promise<void> {
    this.isQueueingCharacterAchievementBackfill = true;
    const taskId = await taskTracker.start("Schedule Character Achievement Backfill");

    try {
      const result = await characterAchievementService.triggerBackfill();
      logger.info(
        `[Nightly/CharacterAchievementBackfill] Queued ${result.enqueue.queued} new character(s), updated ${result.enqueue.updated}, existing ${result.enqueue.existing}, processorStarted=${result.started}`,
      );
      await taskTracker.complete(taskId, {
        queued: result.enqueue.queued,
        updated: result.enqueue.updated,
        existing: result.enqueue.existing,
        skippedWithFingerprint: result.enqueue.skippedWithFingerprint,
        processorStarted: result.started,
      });
    } catch (error) {
      logger.error("[Nightly/CharacterAchievementBackfill] Error queueing jobs:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isQueueingCharacterAchievementBackfill = false;
    }
  }

  async refreshMythicPlusCurrentSeason(): Promise<void> {
    if (mythicPlusService.isProcessing()) {
      logger.info("[Nightly/MythicPlus] Mythic+ crawler is already running, skipping current-season refresh");
      return;
    }

    this.isUpdatingMythicPlusCurrentSeason = true;
    const taskId = await taskTracker.start("Refresh Mythic+ Current Season");

    try {
      const result = await mythicPlusService.triggerCurrentSeasonCrawl();
      logger.info(
        `[Nightly/MythicPlus] Current season refresh queued for ${result.enqueue.currentSeason ?? "unknown season"}: ${result.enqueue.profileJobs.candidates} profile candidate(s), ${result.enqueue.detailJobs.candidates} dungeon candidate(s), processorStarted=${result.started}`,
      );
      await taskTracker.complete(taskId, {
        currentSeason: result.enqueue.currentSeason,
        candidates: result.enqueue.candidates,
        profileJobs: result.enqueue.profileJobs,
        detailJobs: result.enqueue.detailJobs,
        processorStarted: result.started,
      });
    } catch (error) {
      logger.error("[Nightly/MythicPlus] Error queueing current-season refresh:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isUpdatingMythicPlusCurrentSeason = false;
    }
  }

  async repairMythicPlusHistoricalScores(): Promise<void> {
    if (mythicPlusService.isProcessing()) {
      logger.info("[Nightly/MythicPlusRepair] Mythic+ crawler is already running, skipping historical and identity score repair");
      return;
    }

    this.isRepairingMythicPlusHistoricalScores = true;
    const taskId = await taskTracker.start("Repair Mythic+ Historical & Identity Scores");

    try {
      const result = await mythicPlusService.triggerHistoricalScoreRepair();
      logger.info(
        `[Nightly/MythicPlusRepair] Queued ${result.enqueue.queued} character(s) covering ${result.enqueue.missingSeasonPairs} missing character-season score row(s) and ${result.enqueue.identityRepair.processedCharacters} identity repair(s); processorStarted=${result.started}`,
      );
      await taskTracker.complete(taskId, {
        candidates: result.enqueue.candidates,
        queued: result.enqueue.queued,
        missingSeasonPairs: result.enqueue.missingSeasonPairs,
        identityRepairs: result.enqueue.identityRepair.processedCharacters,
        staleScoreRows: result.enqueue.identityRepair.staleScoreRows,
        staleDungeonRuns: result.enqueue.identityRepair.staleDungeonRuns,
        processorStarted: result.started,
      });
    } catch (error) {
      logger.error("[Nightly/MythicPlusRepair] Error queueing historical score repair:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isRepairingMythicPlusHistoricalScores = false;
    }
  }

  private reportCorrectionRefreshPending = false;
  private isRefreshingReportCorrections = false;
  private reportCorrectionRetryTimer: NodeJS.Timeout | null = null;

  triggerReportCorrectionRefresh(): void {
    this.reportCorrectionRefreshPending = true;
    void this.refreshReportCorrections();
  }

  private async refreshReportCorrections(): Promise<void> {
    if (!this.reportCorrectionRefreshPending || this.isRefreshingReportCorrections) return;
    if (this.isUpdatingCharacterRaidParticipations || this.isUpdatingCharacterMechanics || this.isUpdatingCharacterRankings || this.isRebuildingCharacterTierLists || this.isRebuildingGuildProfileHighlights || this.isRebuildingGuildNetworkSnapshot) {
      if (!this.reportCorrectionRetryTimer) {
        this.reportCorrectionRetryTimer = setTimeout(() => {
          this.reportCorrectionRetryTimer = null;
          void this.refreshReportCorrections();
        }, 5000);
        this.reportCorrectionRetryTimer.unref();
      }
      return;
    }
    this.reportCorrectionRefreshPending = false;
    this.isRefreshingReportCorrections = true;
    const taskId = await taskTracker.start("Refresh Report Corrections");
    try {
      await this.rebuildCharacterRaidParticipations();
      await characterMechanicsService.buildMechanicsLeaderboards(TRACKED_RAIDS);
      await this.rebuildCharacterTierLists(TRACKED_RAIDS);
      await this.rebuildGuildProfileHighlights();
      await tierListService.calculateTierLists();
      await cacheService.invalidateAllGuildCaches();
      await cacheService.invalidateCharacterTierListCaches();
      await taskTracker.complete(taskId);
    } catch (error) {
      logger.error("Report correction derived-data refresh failed:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isRefreshingReportCorrections = false;
      if (this.reportCorrectionRefreshPending) void this.refreshReportCorrections();
    }
  }

  // Trigger character raid participation rebuild from admin panel (returns false if already running)
  triggerCharacterRaidParticipationRebuild(): boolean {
    if (this.isUpdatingCharacterRaidParticipations) {
      return false;
    }
    this.rebuildCharacterRaidParticipations()
      .then(() => logger.info("[Admin] Character raid participation rebuild completed"))
      .catch((err) => logger.error("[Admin] Character raid participation rebuild failed:", err));
    return true;
  }

  triggerGuildNetworkSnapshotRebuild(): boolean {
    if (this.isRebuildingGuildNetworkSnapshot) {
      return false;
    }
    this.rebuildGuildNetworkSnapshot()
      .then(() => logger.info("[Admin] Guild network snapshot rebuild completed"))
      .catch((err) => logger.error("[Admin] Guild network snapshot rebuild failed:", err));
    return true;
  }

  async ensureGuildNetworkSnapshotOnStartup(): Promise<void> {
    const existing = await guildNetworkService.getActiveMeta();
    if (existing?.movementReady) {
      logger.info(`[GuildNetwork] Active snapshot already exists (${existing.characterCount} characters, generated ${existing.generatedAt.toISOString()})`);
      return;
    }

    logger.info(existing ? "[GuildNetwork] Active snapshot has no movement data; rebuilding" : "[GuildNetwork] No active snapshot found; building initial snapshot");
    await this.rebuildGuildNetworkSnapshot();
  }

  // Calculate tier lists on startup (if enabled)
  async calculateTierListsOnStartup(): Promise<void> {
    logger.info("Calculating tier lists on startup...");
    await this.calculateTierLists();
    logger.info("Startup tier lists calculation completed");
  }

  // Calculate raid analytics on startup (if enabled)
  async calculateRaidAnalyticsOnStartup(): Promise<void> {
    logger.info("Calculating raid analytics on startup...");
    await this.calculateRaidAnalytics();
    logger.info("Startup raid analytics calculation completed");
  }

  // NIGHTLY: Calculate tier lists
  async calculateTierLists(raidId?: number): Promise<void> {
    this.isUpdatingTierLists = true;
    const taskId = await taskTracker.start("Calculate Tier Lists", raidId ? { raidId } : undefined);

    try {
      if (raidId) {
        logger.info(`[Admin/TierLists] Starting tier list calculation for raid ${raidId}...`);
      } else {
        logger.info("[Nightly/TierLists] Starting tier list calculation...");
      }
      // Tier lists are always calculated for all raids since the overall ranking depends on all data.
      // The raidId parameter is logged for context but the full recalculation runs regardless.
      await tierListService.calculateTierLists();

      // Invalidate tier list caches and warm them with fresh data
      await cacheService.invalidateTierListCaches();
      await cacheWarmerService.warmTierListCaches();

      logger.info("[Nightly/TierLists] Tier list calculation completed");
      await taskTracker.complete(taskId);
    } catch (error) {
      logger.error("[Nightly/TierLists] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isUpdatingTierLists = false;
    }
  }

  // NIGHTLY: Calculate raid analytics
  async calculateRaidAnalytics(raidId?: number): Promise<void> {
    this.isUpdatingRaidAnalytics = true;
    const taskId = await taskTracker.start("Calculate Raid Analytics", raidId ? { raidId } : undefined);

    try {
      if (raidId) {
        logger.info(`[Admin/RaidAnalytics] Starting raid analytics calculation for raid ${raidId}...`);
        await raidAnalyticsService.calculateRaidAnalytics(raidId);
      } else {
        logger.info("[Nightly/RaidAnalytics] Starting raid analytics calculation...");
        await raidAnalyticsService.calculateAllRaidAnalytics();
      }

      // Invalidate raid analytics caches and warm them with fresh data
      await cacheService.invalidateRaidAnalyticsCaches();
      await cacheWarmerService.warmRaidAnalyticsCaches();

      logger.info("[Nightly/RaidAnalytics] Raid analytics calculation completed");
      await taskTracker.complete(taskId);
    } catch (error) {
      logger.error("[Nightly/RaidAnalytics] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isUpdatingRaidAnalytics = false;
    }
  }

  // NIGHTLY: Check for hiatus events
  async checkHiatusEvents(): Promise<void> {
    this.isCheckingHiatus = true;
    const taskId = await taskTracker.start("Check Hiatus Events");

    try {
      logger.info("[Nightly/Hiatus] Starting hiatus event check...");
      await guildService.checkForHiatusEvents();
      logger.info("[Nightly/Hiatus] Hiatus event check completed");
      await taskTracker.complete(taskId);
    } catch (error) {
      logger.error("[Nightly/Hiatus] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isCheckingHiatus = false;
    }
  }

  // Stop the background process
  stop(): void {
    if (this.hotHoursActiveInterval) {
      clearInterval(this.hotHoursActiveInterval);
      this.hotHoursActiveInterval = null;
    }
    if (this.hotHoursRaidingInterval) {
      clearInterval(this.hotHoursRaidingInterval);
      this.hotHoursRaidingInterval = null;
    }
    if (this.hotHoursTierTransitionInterval) {
      clearInterval(this.hotHoursTierTransitionInterval);
      this.hotHoursTierTransitionInterval = null;
    }
    if (this.hotHoursTwitchInterval) {
      clearInterval(this.hotHoursTwitchInterval);
      this.hotHoursTwitchInterval = null;
    }
    if (this.fightVodResolverInterval) {
      clearInterval(this.fightVodResolverInterval);
      this.fightVodResolverInterval = null;
    }
    if (this.mythicPlusRecoveryInterval) {
      clearInterval(this.mythicPlusRecoveryInterval);
      this.mythicPlusRecoveryInterval = null;
    }
    if (this.mythicPlusCacheInterval) {
      clearInterval(this.mythicPlusCacheInterval);
      this.mythicPlusCacheInterval = null;
    }
    if (this.mechanicCacheInterval) {
      clearInterval(this.mechanicCacheInterval);
      this.mechanicCacheInterval = null;
    }
    if (this.characterRankingRecoveryInterval) {
      clearInterval(this.characterRankingRecoveryInterval);
      this.characterRankingRecoveryInterval = null;
    }
    if (this.homeCacheRefreshInterval) {
      clearInterval(this.homeCacheRefreshInterval);
      this.homeCacheRefreshInterval = null;
    }
    if (this.offHoursActiveInterval) {
      clearInterval(this.offHoursActiveInterval);
      this.offHoursActiveInterval = null;
    }
    logger.info("Background scheduler stopped");
  }

  async refreshCurrentRaidDates(): Promise<void> {
    await this.refreshRaidDates(CURRENT_RAID_IDS, "Weekly");
  }

  private async refreshRaidDates(raidIds: number[], source: "Weekly" | "Admin"): Promise<void> {
    this.isRefreshingRaidDates = true;
    const taskId = await taskTracker.start("Refresh Raid Dates", { raidIds, source: source.toLowerCase() });

    try {
      const result = await guildService.refreshRaidDates(raidIds);

      if (result.requested > 0 && result.matched === 0) {
        throw new Error("Raider.IO returned no matches for the requested raids");
      }

      if (result.updatedRaidIds.length > 0) {
        await Promise.all(result.updatedRaidIds.map((raidId) => cacheService.invalidate(cacheService.getRaidDatesKey(raidId))));
        await cacheWarmerService.warmHomeCacheData();
      }

      logger.info(
        `[${source}/RaidDates] Checked ${result.requested} raid(s); matched ${result.matched}, updated ${result.updatedRaidIds.length}`,
      );
      await taskTracker.complete(taskId, { ...result });
    } catch (error) {
      logger.error(`[${source}/RaidDates] Error:`, error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isRefreshingRaidDates = false;
    }
  }

  private async resumeMythicPlusCrawler(source: "startup" | "watchdog"): Promise<void> {
    try {
      const started = await mythicPlusService.resumeInterruptedCrawl();
      if (started) logger.info(`[MythicPlus] ${source} recovery started the crawler`);
    } catch (error) {
      logger.error(`[MythicPlus] ${source} recovery failed:`, error);
    }
  }

  private async resumeCharacterRankingBackfill(source: "startup" | "watchdog"): Promise<void> {
    try {
      const activeFullHistoryRun = await FullHistoryRefresh.findOne({ key: "all-raids", status: "running" }).select("stage -_id").lean();
      if (activeFullHistoryRun && activeFullHistoryRun.stage !== "rankings") return;

      const started = await characterRankingBackfillService.resumeInterruptedBackfill(source === "startup" ? 0 : undefined);
      if (started) logger.info(`[CharacterRankingBackfill] ${source} recovery started processor`);
    } catch (error) {
      logger.error(`[CharacterRankingBackfill] ${source} recovery failed:`, error);
    }
  }

  // Update activity status for all guilds based on their last log time
  // Guilds with recent Raider.IO current-tier progress are also considered active
  private async updateGuildActivityStatus(): Promise<void> {
    try {
      const activeCutoff = new Date();
      activeCutoff.setDate(activeCutoff.getDate() - ACTIVITY_STATUS_ACTIVE_DAYS);

      // Mark guilds as inactive if no WCL logs within the active cutoff
      // Exclude guilds that are RIO-only (wclStatus=not_found) with active RIO status -
      // those are managed by updateRaiderIOGuilds instead
      await Guild.updateMany(
        {
          wclStatus: { $ne: "not_found" },
          $or: [{ lastLogEndTime: { $lt: activeCutoff } }, { lastLogEndTime: { $exists: false } }],
        },
        { $set: { activityStatus: "inactive" } },
      );

      // Mark guilds as active if they have WCL logs within the active cutoff
      await Guild.updateMany({ lastLogEndTime: { $gte: activeCutoff } }, { $set: { activityStatus: "active" } });
    } catch (error) {
      logger.error("[Activity Status] Error updating guild activity status:", error);
    }
  }

  private async updateTierTransitionDiscovery(now: Date = new Date()): Promise<void> {
    if (this.isUpdatingTierTransitionDiscovery) {
      logger.info("[Hot/Transition] Previous discovery pass is still running, skipping...");
      return;
    }

    const blockingJob = this.getBlockingDatabaseMaintenanceJob();
    if (blockingJob) {
      logger.info(`[Hot/Transition] Skipping returning-guild discovery while ${blockingJob} is running`);
      return;
    }

    this.isUpdatingTierTransitionDiscovery = true;
    let taskId = "";

    try {
      const transitionRaidIds = [PRIMARY_RAID_ID, ...TIER_TRANSITION_PREVIOUS_RAID_IDS];
      const transitionRaids = await Raid.find({ id: { $in: transitionRaidIds } }).select("id slug starts -_id").lean();
      const currentRaid = transitionRaids.find((raid) => raid.id === PRIMARY_RAID_ID);
      const raidStart = currentRaid?.starts?.eu ? new Date(currentRaid.starts.eu) : null;

      if (!currentRaid || !isTierTransitionDiscoveryActive(raidStart, now)) {
        return;
      }

      const previousRaidSlugs = transitionRaids
        .filter((raid) => TIER_TRANSITION_PREVIOUS_RAID_IDS.includes(raid.id))
        .map((raid) => raid.slug);
      const context: TierTransitionContext = {
        currentRaidSlug: currentRaid.slug,
        previousRaidSlugs,
      };

      if (context.previousRaidSlugs.length === 0) {
        logger.warn(`[Hot/Transition] No raid metadata found for configured previous raid IDs [${TIER_TRANSITION_PREVIOUS_RAID_IDS.join(", ")}]`);
        return;
      }

      const currentTime = this.getHelsinkiTime();
      const wclCandidateFilter = {
        activityStatus: "inactive" as const,
        isCurrentlyRaiding: { $ne: true },
        wclStatus: { $ne: "not_found" as const },
        excludedRaidIds: { $nin: CURRENT_RAID_IDS },
        "progress.raidId": { $in: TIER_TRANSITION_PREVIOUS_RAID_IDS, $nin: CURRENT_RAID_IDS },
      };

      const scheduledPool = await Guild.find({
        ...wclCandidateFilter,
        "raidSchedule.days.0": { $exists: true },
      }).select(GUILD_POLLING_FIELDS).lean<GuildPollingCandidate[]>();
      const scheduledCandidates = selectTierTransitionScheduledCandidates(
        scheduledPool,
        currentTime,
        now,
        POLLING_TIER_TRANSITION_GUILDS_MS,
        TIER_TRANSITION_SCHEDULED_LIMIT,
      );

      let unscheduledCandidates: GuildPollingCandidate[] = [];
      if (now.getTime() - this.lastTierTransitionUnscheduledSampleTime >= POLLING_TIER_TRANSITION_UNSCHEDULED_MS) {
        this.lastTierTransitionUnscheduledSampleTime = now.getTime();
        const unscheduledDueBefore = new Date(now.getTime() - POLLING_TIER_TRANSITION_UNSCHEDULED_MS);
        unscheduledCandidates = await Guild.find({
          ...wclCandidateFilter,
          "raidSchedule.days.0": { $exists: false },
          $or: [{ lastFetched: { $exists: false } }, { lastFetched: null }, { lastFetched: { $lte: unscheduledDueBefore } }],
        })
          .sort({ lastFetched: 1 })
          .limit(TIER_TRANSITION_UNSCHEDULED_LIMIT)
          .select(GUILD_POLLING_FIELDS)
          .lean<GuildPollingCandidate[]>();
      }

      const positiveProgress = [
        { normalBossesKilled: { $gt: 0 } },
        { heroicBossesKilled: { $gt: 0 } },
        { mythicBossesKilled: { $gt: 0 } },
      ];
      let rioCandidates: Array<Pick<IGuild, "_id" | "name">> = [];
      if (now.getTime() - this.lastTierTransitionRioSampleTime >= POLLING_TIER_TRANSITION_RIO_MS) {
        this.lastTierTransitionRioSampleTime = now.getTime();
        const rioDueBefore = new Date(now.getTime() - POLLING_TIER_TRANSITION_RIO_MS);
        rioCandidates = await Guild.find({
          wclStatus: "not_found",
          initialFetchCompleted: true,
          excludedRaidIds: { $nin: CURRENT_RAID_IDS },
          officialProgress: {
            $elemMatch: {
              raidTierSlug: { $in: context.previousRaidSlugs },
              $or: positiveProgress,
            },
          },
          $nor: [
            {
              officialProgress: {
                $elemMatch: {
                  raidTierSlug: context.currentRaidSlug,
                  $or: positiveProgress,
                },
              },
            },
          ],
          $or: [{ lastRioUpdate: { $exists: false } }, { lastRioUpdate: null }, { lastRioUpdate: { $lte: rioDueBefore } }],
        })
          .sort({ lastRioUpdate: 1 })
          .limit(TIER_TRANSITION_RIO_LIMIT)
          .select("name")
          .lean<Array<Pick<IGuild, "_id" | "name">>>();
      }

      const wclCandidates = [...scheduledCandidates, ...unscheduledCandidates];
      if (wclCandidates.length === 0 && rioCandidates.length === 0) {
        logger.debug(
          `[Hot/Transition] No returning guilds due (scheduled pool=${scheduledPool.length}, weekday=${currentTime.weekday}, hour=${currentTime.hour.toFixed(2)})`,
        );
        return;
      }

      taskId = await taskTracker.start("Discover Returning Guilds (Tier Transition)", {
        currentRaidId: PRIMARY_RAID_ID,
        previousRaidIds: TIER_TRANSITION_PREVIOUS_RAID_IDS,
      });

      const wclStats = await this.updateGuildProgressBatch(wclCandidates, "[Hot/Transition/WCL]", 250);
      let rioAttempted = 0;
      let rioSucceeded = 0;
      let rioWithProgress = 0;

      for (let i = 0; i < rioCandidates.length; i++) {
        const activeBlockingJob = this.getBlockingDatabaseMaintenanceJob();
        if (activeBlockingJob) {
          logger.info(`[Hot/Transition/RIO] Deferring ${rioCandidates.length - i} guild(s) while ${activeBlockingJob} is running`);
          break;
        }

        const guild = rioCandidates[i];
        rioAttempted++;
        try {
          const outcome = await guildService.refreshRaiderIOGuild((guild._id as mongoose.Types.ObjectId).toString());
          if (outcome === "with_progress" || outcome === "without_progress") rioSucceeded++;
          if (outcome === "with_progress") rioWithProgress++;
        } catch (error) {
          logger.error(`[Hot/Transition/RIO] Failed to update ${guild.name}:`, error instanceof Error ? error.message : "Unknown");
        }

        if (i < rioCandidates.length - 1) await throttleDelay(2000);
      }

      if (rioWithProgress > 0) {
        for (const raidId of CURRENT_RAID_IDS) {
          await guildService.calculateGuildRankingsForRaid(raidId);
        }
      }

      if (this.shouldWarmCachesAfterUpdate(wclStats) || rioWithProgress > 0) {
        await this.debouncedWarmCurrentRaidCaches();
      }

      logger.info(
        `[Hot/Transition] Completed: WCL ${wclStats.succeeded}/${wclStats.attempted} `
        + `(scheduled=${scheduledCandidates.length}, sampled=${unscheduledCandidates.length}, newData=${wclStats.withNewData}); `
        + `RIO ${rioSucceeded}/${rioAttempted} (currentProgress=${rioWithProgress})`,
      );
      await taskTracker.complete(taskId, {
        scheduledCandidates: scheduledCandidates.length,
        unscheduledCandidates: unscheduledCandidates.length,
        wclUpdated: wclStats.succeeded,
        wclWithNewData: wclStats.withNewData,
        rioAttempted,
        rioSucceeded,
        rioWithProgress,
      });
    } catch (error) {
      logger.error("[Hot/Transition] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isUpdatingTierTransitionDiscovery = false;
    }
  }

  // HOT HOURS: Update active guilds at the configured interval during 16:00-01:00
  async updateActiveGuilds(): Promise<void> {
    const blockingJob = this.getBlockingDatabaseMaintenanceJob();
    if (blockingJob) {
      logger.info(`[Hot/Active] Skipping active guild update while ${blockingJob} is running`);
      return;
    }

    this.isUpdatingHotActive = true;
    const taskId = await taskTracker.start("Update Active Guilds (Hot Hours)");

    try {
      // First, update activity statuses
      await this.updateGuildActivityStatus();

      // Get active guilds that are NOT currently raiding (raiding guilds handled separately)
      // Skip guilds marked as not found on WarcraftLogs
      const activeGuilds = await Guild.find({
        activityStatus: "active",
        isCurrentlyRaiding: { $ne: true },
        wclStatus: { $ne: "not_found" },
        excludedRaidIds: { $nin: CURRENT_RAID_IDS },
      }).select(GUILD_POLLING_FIELDS).lean<GuildPollingCandidate[]>();

      if (activeGuilds.length === 0) {
        logger.info("[Hot/Active] No active guilds to update");
        await taskTracker.complete(taskId, { guildsUpdated: 0 });
        return;
      }

      const currentTime = this.getHelsinkiTime();
      const buckets = this.bucketHotActiveGuilds(activeGuilds, currentTime);
      const guilds = [...buckets.scheduledWindow, ...buckets.unknownSchedule, ...buckets.scheduledTodayOutsideWindowDue, ...buckets.knownScheduleNotTodayDue];

      if (guilds.length === 0) {
        logger.info(
          `[Hot/Active] No active guilds due for update (${activeGuilds.length} active; deferred: ${buckets.scheduledWindowDeferred.length} in schedule window, ${buckets.unknownScheduleDeferred.length} unknown schedule, ${buckets.scheduledTodayOutsideWindowDeferred.length} scheduled today outside window, ${buckets.knownScheduleNotTodayDeferred.length} known schedule not today; now=${currentTime.weekday} ${currentTime.hour.toFixed(2)})`,
        );
        await taskTracker.complete(taskId, {
          guildsUpdated: 0,
          activeGuilds: activeGuilds.length,
          scheduledWindowDeferred: buckets.scheduledWindowDeferred.length,
          unknownScheduleDeferred: buckets.unknownScheduleDeferred.length,
          scheduledTodayOutsideWindowDeferred: buckets.scheduledTodayOutsideWindowDeferred.length,
          knownScheduleNotTodayDeferred: buckets.knownScheduleNotTodayDeferred.length,
        });
        return;
      }

      logger.info(
        `[Hot/Active] Updating ${guilds.length}/${activeGuilds.length} due active guild(s): ${buckets.scheduledWindow.length} in schedule window, ${buckets.unknownSchedule.length} unknown schedule, ${buckets.scheduledTodayOutsideWindowDue.length} scheduled today outside window, ${buckets.knownScheduleNotTodayDue.length} known schedule not today (deferred: ${buckets.scheduledWindowDeferred.length} in schedule window, ${buckets.unknownScheduleDeferred.length} unknown schedule, ${buckets.scheduledTodayOutsideWindowDeferred.length} scheduled today outside window, ${buckets.knownScheduleNotTodayDeferred.length} known schedule not today; now=${currentTime.weekday} ${currentTime.hour.toFixed(2)})`,
      );

      const stats = await this.updateGuildProgressBatch(guilds, "[Hot/Active]", 100);

      logger.info(
        `[Hot/Active] Completed updating ${stats.succeeded}/${stats.attempted} guild(s), failed ${stats.failed}, skipped ${stats.skipped}, new data ${stats.withNewData}, raiding changes ${stats.raidingStatusChanged}`,
      );

      // Warm current raid caches with fresh data (stale-while-revalidate handles serving old data)
      if (this.shouldWarmCachesAfterUpdate(stats)) {
        await this.debouncedWarmCurrentRaidCaches();
      }
      await taskTracker.complete(taskId, { guildsUpdated: stats.succeeded, guildsFailed: stats.failed, guildsSkipped: stats.skipped, withNewData: stats.withNewData, raidingStatusChanged: stats.raidingStatusChanged });
    } catch (error) {
      logger.error("[Hot/Active] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isUpdatingHotActive = false;
    }
  }

  // HOT HOURS: Update currently raiding guilds at the configured interval during 16:00-01:00
  private async updateRaidingGuilds(): Promise<void> {
    const blockingJob = this.getBlockingDatabaseMaintenanceJob();
    if (blockingJob) {
      logger.info(`[Hot/Raiding] Skipping raiding guild update while ${blockingJob} is running`);
      return;
    }

    this.isUpdatingHotRaiding = true;
    const taskId = await taskTracker.start("Update Raiding Guilds (Hot Hours)");

    try {
      // Get guilds that are currently raiding (excluding guilds not found on WCL)
      const allRaidingGuilds = await guildService.getGuildsCurrentlyRaiding();
      const raidingGuilds = allRaidingGuilds.filter((guild) => guild.wclStatus !== "not_found");

      if (raidingGuilds.length === 0) {
        // No raiding guilds, nothing to do
        await taskTracker.complete(taskId, { guildsUpdated: 0 });
        return;
      }

      logger.info(`[Hot/Raiding] Updating ${raidingGuilds.length} actively raiding guild(s)...`);

      const stats = await this.updateGuildProgressBatch(raidingGuilds, "[Hot/Raiding]", 100);

      logger.info(
        `[Hot/Raiding] Completed updating ${stats.succeeded}/${stats.attempted} guild(s), failed ${stats.failed}, skipped ${stats.skipped}, new data ${stats.withNewData}, raiding changes ${stats.raidingStatusChanged}`,
      );

      // Warm current raid caches with fresh data (stale-while-revalidate handles serving old data)
      if (this.shouldWarmCachesAfterUpdate(stats)) {
        await this.debouncedWarmCurrentRaidCaches();
      }
      await taskTracker.complete(taskId, { guildsUpdated: stats.succeeded, guildsFailed: stats.failed, guildsSkipped: stats.skipped, withNewData: stats.withNewData, raidingStatusChanged: stats.raidingStatusChanged });
    } catch (error) {
      logger.error("[Hot/Raiding] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isUpdatingHotRaiding = false;
    }
  }

  // OFF HOURS: Update active guilds (every hour during 01:00-16:00)
  private async updateActiveGuildsOffHours(): Promise<void> {
    const blockingJob = this.getBlockingDatabaseMaintenanceJob();
    if (blockingJob) {
      logger.info(`[Off/Active] Skipping active guild update while ${blockingJob} is running`);
      return;
    }

    this.isUpdatingOffActive = true;
    const taskId = await taskTracker.start("Update Active Guilds (Off Hours)");

    try {
      // First, update activity statuses
      await this.updateGuildActivityStatus();

      // Get active guilds (not currently raiding during off hours is unlikely, but check anyway)
      // Skip guilds marked as not found on WarcraftLogs
      const guilds = await Guild.find({
        activityStatus: "active",
        isCurrentlyRaiding: { $ne: true },
        wclStatus: { $ne: "not_found" },
      }).select("name").lean<Array<Pick<IGuild, "_id" | "name">>>();

      if (guilds.length === 0) {
        logger.info("[Off/Active] No active guilds to update");
        await taskTracker.complete(taskId, { guildsUpdated: 0 });
        return;
      }

      logger.info(`[Off/Active] Updating ${guilds.length} active guild(s)...`);

      const stats = await this.updateGuildProgressBatch(guilds, "[Off/Active]", 100);

      logger.info(
        `[Off/Active] Completed updating ${stats.succeeded}/${stats.attempted} guild(s), failed ${stats.failed}, skipped ${stats.skipped}, new data ${stats.withNewData}, raiding changes ${stats.raidingStatusChanged}`,
      );

      // Warm current raid caches with fresh data (stale-while-revalidate handles serving old data)
      if (this.shouldWarmCachesAfterUpdate(stats)) {
        await this.debouncedWarmCurrentRaidCaches();
      }
      await taskTracker.complete(taskId, { guildsUpdated: stats.succeeded, guildsFailed: stats.failed, guildsSkipped: stats.skipped, withNewData: stats.withNewData, raidingStatusChanged: stats.raidingStatusChanged });
    } catch (error) {
      logger.error("[Off/Active] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isUpdatingOffActive = false;
    }
  }

  // OFF HOURS: Update inactive guilds (once daily at 10:00)
  async updateInactiveGuilds(): Promise<void> {
    const blockingJob = this.getBlockingDatabaseMaintenanceJob();
    if (blockingJob) {
      logger.info(`[Daily/Inactive] Skipping inactive guild update while ${blockingJob} is running`);
      return;
    }

    this.isUpdatingOffInactive = true;
    const taskId = await taskTracker.start("Update Inactive Guilds (Daily)");

    try {
      // First, update activity statuses
      await this.updateGuildActivityStatus();

      // Get inactive guilds (excluding guilds not found on WCL)
      const guilds = await Guild.find({
        activityStatus: "inactive",
        wclStatus: { $ne: "not_found" },
      });

      if (guilds.length === 0) {
        logger.info("[Daily/Inactive] No inactive guilds to update");
        await taskTracker.complete(taskId, { guildsUpdated: 0 });
        return;
      }

      logger.info(`[Daily/Inactive] Updating ${guilds.length} inactive guild(s)...`);

      const stats = await this.updateGuildProgressBatch(guilds, "[Daily/Inactive]", 2000, 5);

      logger.info(
        `[Daily/Inactive] Completed updating ${stats.succeeded}/${stats.attempted} guild(s), failed ${stats.failed}, skipped ${stats.skipped}, new data ${stats.withNewData}, raiding changes ${stats.raidingStatusChanged}`,
      );

      // Warm current raid caches with fresh data (stale-while-revalidate handles serving old data)
      if (this.shouldWarmCachesAfterUpdate(stats)) {
        await this.debouncedWarmCurrentRaidCaches();
      }
      await taskTracker.complete(taskId, { guildsUpdated: stats.succeeded, guildsFailed: stats.failed, guildsSkipped: stats.skipped, withNewData: stats.withNewData, raidingStatusChanged: stats.raidingStatusChanged });
    } catch (error) {
      logger.error("[Daily/Inactive] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isUpdatingOffInactive = false;
    }
  }

  // Manually trigger update of all guilds
  async updateAllGuilds(): Promise<void> {
    const taskId = await taskTracker.start("Update All Guilds");
    let attempted = 0;
    let succeeded = 0;
    let failed = 0;

    logger.info("Starting full update of all guilds...");
    try {
      const guilds = await Guild.find({ wclStatus: { $ne: "not_found" } });

      for (let i = 0; i < guilds.length; i++) {
        const guild = guilds[i];
        attempted++;
        logger.info(`Updating ${i + 1}/${guilds.length}: ${guild.name}`);

        try {
          await guildService.updateGuildProgress((guild._id as mongoose.Types.ObjectId).toString());
          succeeded++;

          // Yield to event loop periodically (every 5 guilds) to allow request handling
          if ((i + 1) % 5 === 0) {
            await yieldToEventLoop();
          }

          // Small delay between guilds to avoid rate limiting
          await throttleDelay(2000);
        } catch (error) {
          failed++;
          logger.error(`Failed to update ${guild.name}:`, error);
        }
      }

      logger.info("Full update completed");
      await taskTracker.complete(taskId, { attempted, succeeded, failed });
    } catch (error) {
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  // NIGHTLY: Update guilds that only have Raider.IO data (no WarcraftLogs)
  // Fetches raid progress and world rankings from Raider.IO for guilds marked as not_found on WCL
  async updateRaiderIOGuilds(): Promise<void> {
    this.isUpdatingRaiderIOGuilds = true;
    const taskId = await taskTracker.start("Update Raider.IO Guilds");

    try {
      // Get guilds that are not found on WCL and have completed initial fetch
      // (initialFetchCompleted ensures the guild was already attempted on WCL)
      const guilds = await Guild.find({
        wclStatus: "not_found",
        initialFetchCompleted: true,
      });

      if (guilds.length === 0) {
        logger.info("[Nightly/RaiderIO] No RIO-only guilds to update");
        await taskTracker.complete(taskId, { guildsUpdated: 0 });
        return;
      }

      logger.info(`[Nightly/RaiderIO] Updating ${guilds.length} RIO-only guild(s)...`);

      const outcomes = { with_progress: 0, without_progress: 0, not_found: 0, failed: 0 };
      for (let i = 0; i < guilds.length; i++) {
        const guild = guilds[i];
        logger.info(`[Nightly/RaiderIO] Guild ${i + 1}/${guilds.length}: ${guild.name} (${guild.realm})`);

        try {
          const outcome = await guildService.refreshRaiderIOGuild((guild._id as mongoose.Types.ObjectId).toString());
          outcomes[outcome]++;
        } catch (error) {
          outcomes.failed++;
          logger.error(`[Nightly/RaiderIO] Failed to update ${guild.name}:`, error instanceof Error ? error.message : "Unknown");
        }

        // Yield to event loop periodically
        if ((i + 1) % 5 === 0) {
          await yieldToEventLoop();
        }

        // 2 second delay between guilds to respect RIO rate limits
        if (i < guilds.length - 1) {
          await throttleDelay(2000);
        }
      }

      // Recalculate guild rankings for current raids after all RIO updates
      logger.info("[Nightly/RaiderIO] Recalculating guild rankings for current raids...");
      for (const raidId of CURRENT_RAID_IDS) {
        await guildService.calculateGuildRankingsForRaid(raidId);
      }

      // Warm caches with updated data
      await this.debouncedWarmCurrentRaidCaches();

      const guildsUpdated = outcomes.with_progress + outcomes.without_progress;
      logger.info(`[Nightly/RaiderIO] Updated ${guildsUpdated}/${guilds.length} guilds`, outcomes);
      await taskTracker.complete(taskId, { guildsUpdated, withProgress: outcomes.with_progress, notFound: outcomes.not_found, failed: outcomes.failed });
    } catch (error) {
      logger.error("[Nightly/RaiderIO] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isUpdatingRaiderIOGuilds = false;
    }
  }

  // NIGHTLY: Update world ranks for all guilds for the current raid (at 4 AM European time)
  // WCL sometimes updates world ranks with a delay, so this ensures we catch those updates
  async updateAllGuildsWorldRanks(raidId?: number): Promise<void> {
    const targetRaidIds = raidId ? [raidId] : CURRENT_RAID_IDS;
    await this.updateWorldRanksForRaids(targetRaidIds, { refreshCompleted: true });
  }

  // Update world ranks for all guilds for specific raid IDs
  async updateWorldRanksForRaids(raidIds: number[], options: { refreshCompleted?: boolean } = {}): Promise<void> {
    this.isUpdatingNightlyWorldRanks = true;
    const taskId = await taskTracker.start("Update World Ranks", { raidIds });

    try {
      // Get all guilds. WCL-not-found guilds still may have Raider.IO rankings to refresh.
      const guilds = await Guild.find();

      if (guilds.length === 0) {
        logger.info("[Nightly/WorldRanks] No guilds to update");
        this.isUpdatingNightlyWorldRanks = false;
        return;
      }

      logger.info(`[Nightly/WorldRanks] Updating world ranks for raid(s) [${raidIds.join(", ")}] for ${guilds.length} guild(s)...`);

      // Update world ranks for all guilds sequentially with a small delay between each
      for (let i = 0; i < guilds.length; i++) {
        const guild = guilds[i];
        logger.info(`[Nightly/WorldRanks] Guild ${i + 1}/${guilds.length}: ${guild.name}`);

        try {
          await guildService.updateWorldRankingForRaids((guild._id as mongoose.Types.ObjectId).toString(), raidIds, options);

          // Yield to event loop periodically (every 5 guilds) to allow request handling
          if ((i + 1) % 5 === 0) {
            await yieldToEventLoop();
          }

          // Small delay to avoid overwhelming the API (3 seconds between guilds)
          if (i < guilds.length - 1) {
            await throttleDelay(3000);
          }
        } catch (error) {
          logger.error(`[Nightly/WorldRanks] Failed to update world rank for ${guild.name}:`, error);
          // Continue with next guild even if one fails
        }
      }

      // Recalculate guild rankings after all world ranks are updated
      logger.info(`[Nightly/WorldRanks] Recalculating guild rankings for target raids...`);
      for (const id of raidIds) {
        await guildService.calculateGuildRankingsForRaid(id);
      }

      logger.info(`[Nightly/WorldRanks] Completed updating world ranks for ${guilds.length} guild(s)`);
      await taskTracker.complete(taskId, { guildsUpdated: guilds.length });
    } catch (error) {
      logger.error("[Nightly/WorldRanks] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isUpdatingNightlyWorldRanks = false;
    }
  }

  // NIGHTLY: Update all guild crests (at 4 AM Finnish time)
  // Guild crests can be changed by guilds or sometimes fail to fetch initially
  async updateAllGuildCrests(): Promise<void> {
    this.isUpdatingGuildCrests = true;
    const taskId = await taskTracker.start("Update Guild Crests");

    try {
      logger.info("[Nightly/GuildCrests] Starting guild crest update...");
      await guildService.updateAllGuildCrests();
      logger.info("[Nightly/GuildCrests] Guild crest update completed");
      await taskTracker.complete(taskId);
    } catch (error) {
      logger.error("[Nightly/GuildCrests] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isUpdatingGuildCrests = false;
    }
  }

  // NIGHTLY: Refetch 3 most recent reports for all active guilds (at 3 AM Finnish time)
  // This catches any fights that might have been missed during live polling or uploaded late
  async refetchRecentReportsForAllActiveGuilds(): Promise<void> {
    this.isUpdatingRefetchRecentReports = true;
    const taskId = await taskTracker.start("Refetch Recent Reports");

    try {
      await guildService.refetchRecentReportsForAllActiveGuilds();
      await taskTracker.complete(taskId);
    } catch (error) {
      logger.error("[Nightly/RefetchReports] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isUpdatingRefetchRecentReports = false;
    }
  }

  // Refresh character rankings (at 08:30 Finnish time)
  // Updates zone rankings and encounter rankings for eligible tracked characters
  // Then rebuilds the materialized leaderboard collection for fast queries
  private async refreshCharacterRankings(): Promise<void> {
    this.isUpdatingCharacterRankings = true;
    const taskId = await taskTracker.start("Refresh Character Rankings");

    try {
      await guildService.refreshRaidPartitions();
      await characterService.checkAndRefreshCharacterRankings();
      await characterService.buildCharacterLeaderboards();
      await taskTracker.complete(taskId);
      await this.refreshCharacterMechanicsLeaderboards({ invokedAfterRankings: true }).catch((error) => {
        logger.error("[Nightly/CharacterMechanics] Rebuild after character rankings failed:", error);
      });
    } catch (error) {
      logger.error("[Nightly/CharacterRankings] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isUpdatingCharacterRankings = false;
    }
  }

  private async refreshCharacterMechanicsLeaderboards(options: { invokedAfterRankings?: boolean } = {}): Promise<void> {
    if (this.isUpdatingCharacterMechanics) {
      logger.info("[Nightly/CharacterMechanics] Previous rebuild still in progress, skipping...");
      this.characterMechanicsRebuildPending = true;
      return;
    }

    if (!options.invokedAfterRankings && this.isUpdatingCharacterRankings) {
      logger.info("[Nightly/CharacterMechanics] Character rankings refresh is still running, skipping...");
      this.characterMechanicsRebuildPending = true;
      return;
    }

    this.isUpdatingCharacterMechanics = true;
    const taskId = await taskTracker.start("Rebuild Character Mechanics Leaderboard");

    try {
      const result = await characterMechanicsService.buildCurrentRaidMechanicsLeaderboards();
      this.characterMechanicsRebuildPending = false;
      await taskTracker.complete(taskId, result);
      await this.rebuildCharacterTierLists(result.zones.filter((zone) => zone.status === "built").map((zone) => zone.zoneId)).catch((error) => {
        logger.error("[CharacterTierLists] Rebuild after character mechanics failed:", error);
      });
      await this.rebuildGuildProfileHighlights().catch((error) => {
        logger.error("[GuildProfileHighlights] Rebuild after character mechanics failed:", error);
      });
    } catch (error) {
      logger.error("[Nightly/CharacterMechanics] Error:", error);
      this.characterMechanicsRebuildPending = true;
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      this.isUpdatingCharacterMechanics = false;
    }
  }

  private async rebuildCharacterRaidParticipations(): Promise<void> {
    this.isUpdatingCharacterRaidParticipations = true;
    const taskId = await taskTracker.start("Rebuild Character Raid Participations");
    let participationRebuildCompleted = false;

    try {
      const result = await characterService.rebuildCharacterRaidParticipations();
      await taskTracker.complete(taskId, result);
      participationRebuildCompleted = true;
    } catch (error) {
      logger.error("[CharacterRaidParticipation] Rebuild error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      this.isUpdatingCharacterRaidParticipations = false;
      if (this.reportCorrectionRefreshPending) void this.refreshReportCorrections();
    }

    if (participationRebuildCompleted) {
      try {
        await this.rebuildGuildNetworkSnapshot();
      } catch {
        // rebuildGuildNetworkSnapshot records its own task failure; keep the
        // participation rebuild status independent.
      }
    }
  }

  private async rebuildGuildNetworkSnapshot(): Promise<void> {
    this.isRebuildingGuildNetworkSnapshot = true;
    const taskId = await taskTracker.start("Rebuild Guild Network Snapshot");

    try {
      const result = await guildNetworkService.rebuildSnapshot();
      await taskTracker.complete(taskId, result);
    } catch (error) {
      logger.error("[GuildNetwork] Snapshot rebuild error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      this.isRebuildingGuildNetworkSnapshot = false;
    }
  }

  private async rebuildGuildProfileHighlights(): Promise<void> {
    if (this.isRebuildingGuildProfileHighlights) {
      logger.info("[GuildProfileHighlights] Previous rebuild still in progress, skipping...");
      return;
    }

    this.isRebuildingGuildProfileHighlights = true;
    const taskId = await taskTracker.start("Rebuild Guild Profile Highlights");

    try {
      const result = await guildProfileHighlightsService.rebuildHighlights();
      await taskTracker.complete(taskId, result);
    } catch (error) {
      logger.error("[GuildProfileHighlights] Rebuild error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      this.isRebuildingGuildProfileHighlights = false;
    }
  }

  async rebuildCharacterTierLists(zoneIds: number[] = CURRENT_RAID_IDS): Promise<void> {
    if (this.isRebuildingCharacterTierLists) {
      logger.info("[CharacterTierLists] Previous rebuild still in progress, skipping...");
      return;
    }

    this.isRebuildingCharacterTierLists = true;
    const taskId = await taskTracker.start("Rebuild Character Tier Lists", { zoneIds });

    try {
      const result = await characterTierListService.rebuildCharacterTierLists(zoneIds);
      await cacheService.invalidateCharacterTierListCaches();
      await taskTracker.complete(taskId, result);
    } catch (error) {
      logger.error("[CharacterTierLists] Rebuild error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      this.isRebuildingCharacterTierLists = false;
    }
  }

  triggerGuildProfileHighlightsRebuild(): boolean {
    if (this.isRebuildingGuildProfileHighlights) {
      return false;
    }
    this.rebuildGuildProfileHighlights()
      .then(() => logger.info("[Admin] Guild profile highlights rebuild completed"))
      .catch((err) => logger.error("[Admin] Guild profile highlights rebuild failed:", err));
    return true;
  }

  triggerCharacterTierListsRebuild(zoneIds: number[] = CURRENT_RAID_IDS): boolean {
    if (this.isRebuildingCharacterTierLists) {
      return false;
    }
    this.rebuildCharacterTierLists(zoneIds)
      .then(() => logger.info("[Admin] Character tier list rebuild completed"))
      .catch((err) => logger.error("[Admin] Character tier list rebuild failed:", err));
    return true;
  }

  async resolveFightVodLinks(): Promise<void> {
    this.isResolvingFightVodLinks = true;
    const taskId = await taskTracker.start("Resolve Fight VOD Links");

    try {
      const result = await fightVodService.resolvePendingLinks();
      if (result.checked > 0) {
        logger.info(`[FightVOD] Checked ${result.checked} pending link(s), resolved ${result.resolved}, marked unavailable ${result.unavailable}`);
      }
      if (result.resolved > 0) {
        await cacheService.invalidatePattern(/^progress:/);
      }
      await taskTracker.complete(taskId, { ...result });
    } catch (error) {
      logger.error("[FightVOD] Resolver error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isResolvingFightVodLinks = false;
    }
  }

  async backfillFightVodLinks(): Promise<void> {
    if (this.isBackfillingFightVodLinks) {
      logger.info("[FightVOD Backfill] Previous backfill still in progress, skipping...");
      return;
    }

    this.isBackfillingFightVodLinks = true;
    const taskId = await taskTracker.start("Backfill Fight VOD Links");

    try {
      const result = await fightVodService.backfillRecentBestPullLinks();
      logger.info(
        `[FightVOD Backfill] Checked ${result.guildsChecked} guild(s), ${result.streamersChecked} streamer(s), considered ${result.fightsConsidered} fight-streamer pair(s), matched ${result.matched}, existing ${result.skippedExisting}, ambiguous ${result.ambiguous}, no match ${result.noVodMatch}, expired ${result.expired}, errors ${result.errors}`,
      );
      if (result.matched > 0) {
        await cacheService.invalidatePattern(/^progress:/);
      }
      await taskTracker.complete(taskId, { ...result });
    } catch (error) {
      logger.error("[FightVOD Backfill] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isBackfillingFightVodLinks = false;
    }
  }

  async cleanupExpiredFightVodLinks(): Promise<void> {
    this.isCleaningFightVodLinks = true;
    const taskId = await taskTracker.start("Cleanup Fight VOD Links");

    try {
      const result = await fightVodService.cleanupExpiredLinks();
      logger.info(
        `[FightVOD] Availability checked ${result.availability.checked} link(s), still available ${result.availability.stillAvailable}, unavailable ${result.availability.unavailable}, deleted ${result.deleted} stale link(s)`,
      );
      if (result.deleted > 0 || result.availability.unavailable > 0 || result.availability.stillAvailable > 0) {
        await cacheService.invalidatePattern(/^progress:/);
      }
      await taskTracker.complete(taskId, {
        deleted: result.deleted,
        availabilityChecked: result.availability.checked,
        availabilityStillAvailable: result.availability.stillAvailable,
        availabilityUnavailable: result.availability.unavailable,
        availabilityErrors: result.availability.errors,
      });
    } catch (error) {
      logger.error("[FightVOD] Cleanup error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isCleaningFightVodLinks = false;
    }
  }

  // HOT HOURS: Update Twitch stream status (every 15 minutes during 16:00-01:00)
  async updateTwitchStreamStatus(): Promise<void> {
    this.isUpdatingTwitchStreams = true;
    const taskId = await taskTracker.start("Update Twitch Streams");

    try {
      if (!twitchService.isEnabled()) {
        this.isUpdatingTwitchStreams = false;
        await taskTracker.complete(taskId, { skipped: true, reason: "Twitch disabled" });
        return;
      }

      // Get all guilds that have streamers
      const guilds = await Guild.find({
        streamers: { $exists: true, $ne: [] },
      }).select("name realm streamers").lean<Array<Pick<IGuild, "_id" | "name" | "realm" | "streamers">>>();

      if (guilds.length === 0) {
        this.isUpdatingTwitchStreams = false;
        return;
      }

      // Collect all unique channel names
      const allChannelNames = new Set<string>();
      guilds.forEach((guild) => {
        guild.streamers?.forEach((streamer) => {
          allChannelNames.add(streamer.channelName.toLowerCase());
        });
      });

      if (allChannelNames.size === 0) {
        this.isUpdatingTwitchStreams = false;
        return;
      }

      logger.info(`[Hot/Twitch] Checking status for ${allChannelNames.size} streamer(s)...`);

      // Get stream status from Twitch
      const streamStatus = await twitchService.getStreamStatus(Array.from(allChannelNames));

      // Update each guild's streamers
      const now = new Date();
      const changedGuildSummaries: Array<{ realm: string; name: string }> = [];
      for (const guild of guilds) {
        if (!guild.streamers || guild.streamers.length === 0) continue;

        let hasChanges = false;
        const updatedStreamers = guild.streamers.map((streamer) => {
          const channelName = streamer.channelName.toLowerCase();
          const status: StreamStatus = streamStatus.get(channelName) || {
            isLive: false,
            isPlayingWoW: false,
          };
          const streamStartedAt = status.startedAt ? new Date(status.startedAt) : undefined;
          const twitchUserId = status.twitchUserId || streamer.twitchUserId;
          const currentStreamId = status.isLive ? status.streamId : undefined;
          const wasLive = streamer.isLive;
          const lastStreamId = status.isLive ? status.streamId || streamer.lastStreamId : streamer.lastStreamId || streamer.currentStreamId;
          const lastStreamStartedAt = status.isLive ? streamStartedAt || streamer.lastStreamStartedAt : streamer.lastStreamStartedAt || streamer.streamStartedAt;
          const lastStreamEndedAt = status.isLive ? undefined : wasLive ? now : streamer.lastStreamEndedAt;
          const lastLiveAt = status.isLive ? now : streamer.lastLiveAt;

          if (
            streamer.isLive !== status.isLive ||
            streamer.isPlayingWoW !== status.isPlayingWoW ||
            streamer.twitchUserId !== twitchUserId ||
            streamer.currentStreamId !== currentStreamId ||
            (streamer.streamStartedAt?.getTime() || 0) !== (streamStartedAt?.getTime() || 0)
          ) {
            hasChanges = true;
            logger.info(
              `  [${guild.name}] ${streamer.channelName}: ${streamer.isLive ? "live" : "offline"} → ${status.isLive ? "live" : "offline"}${
                status.isLive ? ` (${status.gameName || "unknown game"})` : ""
              }`,
            );
          }

          return {
            channelName: streamer.channelName,
            isLive: status.isLive,
            isPlayingWoW: status.isPlayingWoW,
            gameName: status.gameName,
            twitchUserId,
            currentStreamId,
            streamStartedAt,
            lastStreamId,
            lastStreamStartedAt,
            lastStreamEndedAt,
            lastLiveAt,
            lastChecked: now,
          };
        });

        if (hasChanges) {
          await Promise.all(
            updatedStreamers.map((updatedStreamer) =>
              updateStreamerStatusFields(guild._id, updatedStreamer.channelName, {
                isLive: updatedStreamer.isLive,
                isPlayingWoW: updatedStreamer.isPlayingWoW,
                gameName: updatedStreamer.gameName,
                twitchUserId: updatedStreamer.twitchUserId,
                currentStreamId: updatedStreamer.currentStreamId,
                streamStartedAt: updatedStreamer.streamStartedAt,
                lastStreamId: updatedStreamer.lastStreamId,
                lastStreamStartedAt: updatedStreamer.lastStreamStartedAt,
                lastStreamEndedAt: updatedStreamer.lastStreamEndedAt,
                lastLiveAt: updatedStreamer.lastLiveAt,
                lastChecked: updatedStreamer.lastChecked,
              }),
            ),
          );
          changedGuildSummaries.push({ realm: guild.realm, name: guild.name });
        }
      }

      // Invalidate streamer caches so the next request reflects the updated statuses immediately.
      // Without this, stale "live" data would persist in cache for up to 2 minutes after DB update.
      await cacheService.invalidate(cacheService.getLiveStreamersKey());
      await cacheService.invalidate(cacheService.getHomeKey());
      await Promise.all(
        changedGuildSummaries.map((guild) => cacheService.invalidate(cacheService.getGuildSummaryKey(guild.realm, guild.name))),
      );

      logger.info(`[Hot/Twitch] Completed stream status update`);
      await taskTracker.complete(taskId);
    } catch (error) {
      logger.error("[Hot/Twitch] Error:", error);
      await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    } finally {
      this.isUpdatingTwitchStreams = false;
    }
  }

  // OFF HOURS: Set all streams to offline
  private async setAllStreamsOffline(): Promise<void> {
    try {
      // Get all guilds that have streamers
      const guilds = await Guild.find({
        streamers: { $exists: true, $ne: [] },
      }).select("name realm streamers").lean<Array<Pick<IGuild, "_id" | "name" | "realm" | "streamers">>>();

      if (guilds.length === 0) {
        return;
      }

      // Check if any streams are currently marked as live
      const hasLiveStreams = guilds.some((guild) => guild.streamers?.some((s) => s.isLive));

      if (!hasLiveStreams) {
        // All streams already offline, nothing to do
        return;
      }

      logger.info("[Off/Twitch] Setting all streams to offline (outside hot hours)...");

      // Update all streamers to offline
      const now = new Date();
      const changedGuildSummaries: Array<{ realm: string; name: string }> = [];
      for (const guild of guilds) {
        if (!guild.streamers || guild.streamers.length === 0) continue;

        const hasLive = guild.streamers.some((s) => s.isLive);
        if (!hasLive) continue; // Skip if already all offline

        const updatedStreamers = guild.streamers.map((streamer) => ({
          channelName: streamer.channelName,
          isLive: false,
          isPlayingWoW: false,
          gameName: undefined,
          twitchUserId: streamer.twitchUserId,
          currentStreamId: undefined,
          streamStartedAt: undefined,
          lastStreamId: streamer.lastStreamId || streamer.currentStreamId,
          lastStreamStartedAt: streamer.lastStreamStartedAt || streamer.streamStartedAt,
          lastStreamEndedAt: streamer.isLive ? now : streamer.lastStreamEndedAt,
          lastLiveAt: streamer.lastLiveAt,
          lastChecked: now,
        }));

        await Promise.all(
          updatedStreamers.map((updatedStreamer) =>
            updateStreamerStatusFields(guild._id, updatedStreamer.channelName, {
              isLive: updatedStreamer.isLive,
              isPlayingWoW: updatedStreamer.isPlayingWoW,
              gameName: updatedStreamer.gameName,
              twitchUserId: updatedStreamer.twitchUserId,
              currentStreamId: updatedStreamer.currentStreamId,
              streamStartedAt: updatedStreamer.streamStartedAt,
              lastStreamId: updatedStreamer.lastStreamId,
              lastStreamStartedAt: updatedStreamer.lastStreamStartedAt,
              lastStreamEndedAt: updatedStreamer.lastStreamEndedAt,
              lastLiveAt: updatedStreamer.lastLiveAt,
              lastChecked: updatedStreamer.lastChecked,
            }),
          ),
        );
        changedGuildSummaries.push({ realm: guild.realm, name: guild.name });
      }

      // Invalidate streamer caches so clients immediately see all streams as offline.
      await cacheService.invalidate(cacheService.getLiveStreamersKey());
      await cacheService.invalidate(cacheService.getHomeKey());
      await Promise.all(
        changedGuildSummaries.map((guild) => cacheService.invalidate(cacheService.getGuildSummaryKey(guild.realm, guild.name))),
      );

      logger.info("[Off/Twitch] All streams marked as offline");
    } catch (error) {
      logger.error("[Off/Twitch] Error setting streams offline:", error);
    }
  }

  /**
   * Debounced cache warming for current raid caches.
   * Prevents multiple cache warm operations from running in quick succession.
   * Uses stale-while-revalidate pattern - old data is served while warming.
   */
  private async debouncedWarmCurrentRaidCaches(): Promise<void> {
    const now = Date.now();
    const timeSinceLastWarm = now - this.lastCacheWarmTime;

    if (timeSinceLastWarm < CACHE_WARM_DEBOUNCE_MS) {
      logger.info(`[CacheWarm] Skipping cache warm - last warm was ${Math.round(timeSinceLastWarm / 1000)}s ago (debounce: ${CACHE_WARM_DEBOUNCE_MS / 1000}s)`);
      return;
    }

    this.lastCacheWarmTime = now;
    logger.info("[CacheWarm] Warming current raid caches...");

    try {
      await cacheWarmerService.warmCurrentRaidCaches();
      logger.info("[CacheWarm] Current raid caches warmed successfully");
    } catch (error) {
      logger.error("[CacheWarm] Error warming current raid caches:", error);
    }
  }
}

export default new UpdateScheduler();
