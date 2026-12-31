import type { Server } from "node:http";
import ingestionLeases from "./services/ingestion-lease.service";
// Load environment variables
import dotenv from "dotenv";
dotenv.config();

import express, { Application, Request, Response } from "express";
import cors from "cors";
import { requireWriteOrigin, sessionSecret } from "./middleware/session-security";
import { checkTokenEncryptionKey } from "./utils/token-encryption";
import cookieParser from "cookie-parser";
import session from "express-session";
import MongoStore from "connect-mongo";
import path from "path";
import logger from "./utils/logger";
import connectDB from "./config/database";
import guildService from "./services/guild.service";
import blizzardService from "./services/blizzard.service";
import scheduler from "./services/scheduler.service";
import guildsRouter from "./routes/guilds";
import progressRouter from "./routes/progress";
import homeRouter from "./routes/home";
import eventsRouter from "./routes/events";
import raidsRouter from "./routes/raids";
import tierlistsRouter from "./routes/tierlists";
import analyticsRouter from "./routes/analytics";
import { frontendApiRouter } from "./routes/frontend-api";
import raidAnalyticsRouter from "./routes/raid-analytics";
import avoidableDamageRouter from "./routes/avoidable-damage";
import adminAvoidableDamageRouter from "./routes/admin-avoidable-damage";
import compareRouter from "./routes/compare";
import authRouter from "./routes/auth";
import adminRouter from "./routes/admin";
import { aiUsageRouter } from "./features/ai-usage/ai-usage.routes";
import characterRankingsRouter from "./routes/character-rankings";
import characterMechanicsRouter from "./routes/character-mechanics";
import characterTierListsRouter from "./routes/character-tierlists";
import charactersRouter from "./routes/characters";
import mythicPlusRouter from "./routes/mythic-plus";
import accountsRouter from "./routes/accounts";
import searchRouter from "./routes/search";
import pickemsRouter from "./routes/pickems";
import discordRouter from "./routes/discord";
import guildNetworkRouter from "./routes/guild-network";
import ccgRouter from "./routes/ccg";
import adminCcgRouter from "./routes/admin-ccg";
import twitchEventSubRouter from "./routes/twitch-eventsub";
import twitchCcgOverlayRouter from "./routes/twitch-ccg-overlay";
import funGameRouter from "./features/fun/fun-game.routes";
import discordBotService from "./services/discord-bot.service";
import twitchChatBotService from "./services/twitch-chat-bot.service";
import backgroundGuildProcessor from "./services/background-guild-processor.service";
import fullHistoryRefreshService from "./services/full-history-refresh.service";
import taskTracker from "./services/task-tracker.service";
import { analyticsMiddleware, flushAnalytics } from "./middleware/analytics.middleware";
import telemetryRouter from "./routes/telemetry";
import { initializeSiteAnalytics } from "./services/site-analytics.service";
import { apiCrawlerClassifier } from "./services/crawler-classification";
import cacheService from "./services/cache.service";
import cacheWarmerService from "./services/cache-warmer.service";
import avoidableDamageService from "./services/avoidable-damage.service";
import guildLogSourceService from "./services/guild-log-source.service";
import ccgPublisherService from "./services/ccg-publisher.service";
import { ensurePersistentCcgGuests } from "./services/ccg-guest-persistence-migration.service";
import { ensureCcgSeriesOwnershipMigration } from "./services/ccg-ownership-migration.service";
import { ensureBossPullHistoryMigration } from "./services/boss-pull-history.service";
import { assertCcgUnifiedPacksReady } from "./services/ccg-pack-migration.service";
import { assertCcgAntorusFinishReady } from "./services/ccg-antorus-finish-migration.service";
import ccgCharacterIdentityService from "./services/ccg-character-identity.service";
import { CCG_FEATURE_ENABLED } from "./config/ccg";
import pickemService from "./services/pickem.service";
import reporterRouter from "./features/reporter/reporter.routes";
import reporterAdminRouter from "./features/reporter/reporter-admin.routes";
import reporterTriggerRouter from "./features/reporter/reporter-trigger.routes";
import reporterScheduler from "./features/reporter/reporter-scheduler.service";
import { foreverRouter, foreverAdminRouter } from "./features/forever/forever.routes";
import foreverWorker, { initializeForever } from "./features/forever/forever.worker";
import foreverTwitchWorker from "./features/forever/forever-twitch";
import foreverBlizzardWorker from "./features/forever/forever-blizzard.worker";
import foreverLogsWorker from "./features/forever/forever-logs.worker";
import foreverWowheadWorker from "./features/forever/forever-wowhead";
import foreverAppearanceWorker from "./features/forever/forever-appearance";
import guildLanguageWorker from "./features/forever/forever-guild-language.worker";
import namegameWorker from "./features/forever/forever-namegame.worker";
import { startForeverPageCaches, stopForeverPageCaches } from "./features/forever/forever-cache-warmer";

// ============================================================================
// WORKER MODE CONFIGURATION
// ============================================================================
// WORKER_MODE controls what this process does:
//   "api"    — Serve HTTP requests and warm mechanic caches. No scheduled jobs.
//   "worker" — Only run background jobs (scheduler, processor, cache warming).
//              No Express server. Keeps API responsive by running heavy work
//              in a separate process.
//   "both"   — Run everything in one process (legacy / dev default).
const WORKER_MODE = (process.env.WORKER_MODE || "both").toLowerCase() as "api" | "worker" | "both";
const isApiProcess = WORKER_MODE === "api" || WORKER_MODE === "both";
const isWorkerProcess = WORKER_MODE === "worker" || WORKER_MODE === "both";

const app: Application = express();
const httpServers: Server[] = [];
let crawlerRefresh: NodeJS.Timeout | undefined;
const PORT = process.env.PORT || 3001;
const WORKER_PORT = process.env.WORKER_PORT || 3002;

// Trust first proxy (nginx) in production for secure cookies
if (process.env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
}

// ============================================================================
// STARTUP STATE TRACKING
// ============================================================================
interface StartupState {
  status: "starting" | "initializing" | "ready" | "error";
  startedAt: Date;
  readyAt: Date | null;
  currentTask: string | null;
  completedTasks: string[];
  failedTasks: { task: string; error: string }[];
  errors: string[];
}

const startupState: StartupState = {
  status: "starting",
  startedAt: new Date(),
  readyAt: null,
  currentTask: null,
  completedTasks: [],
  failedTasks: [],
  errors: [],
};

/**
 * Update startup state and log progress
 */
function setStartupTask(task: string): void {
  startupState.currentTask = task;
  logger.info(`[Startup] Starting: ${task}`);
}

/**
 * Mark a startup task as complete
 */
function completeStartupTask(task: string): void {
  startupState.completedTasks.push(task);
  startupState.currentTask = null;
  logger.info(`[Startup] Completed: ${task}`);
}

/**
 * Mark a startup task as failed (non-fatal)
 */
function failStartupTask(task: string, error: unknown): void {
  const errorMessage = error instanceof Error ? error.message : String(error);
  startupState.failedTasks.push({ task, error: errorMessage });
  startupState.currentTask = null;
  logger.error(`[Startup] Failed: ${task} - ${errorMessage}`);
}

// ============================================================================
// MIDDLEWARE CONFIGURATION
// ============================================================================
app.use(
  cors({
    origin: process.env.NODE_ENV === "production" ? "https://suomiwow.vaarattu.tv" : "http://localhost:3000",
    credentials: true,
  }),
);

// Session configuration with MongoDB store
const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

checkTokenEncryptionKey();
const sessionConfig: any = {
  secret: sessionSecret(),
  resave: false,
  saveUninitialized: false,
  rolling: true,
  store: MongoStore.create({
    mongoUrl: process.env.MONGODB_URI || "mongodb://localhost:27017/wow_guild_tracker",
    collectionName: "sessions",
    ttl: SESSION_MAX_AGE_MS / 1000,
  }),
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: SESSION_MAX_AGE_MS,
    path: "/",
  },
};

app.use(requireWriteOrigin);
app.use(session(sessionConfig));
app.use(cookieParser());

// Analytics middleware - tracks all requests automatically
app.use(analyticsMiddleware);

app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: string }).rawBody = buf.toString("utf8");
    },
  }),
);

// Serve runtime-downloaded icons first, then bundled icons copied into the image.
const bundledIconsDir = path.join(__dirname, "../public/icons");
const runtimeIconsDir = process.env.ICON_CACHE_DIR;
if (runtimeIconsDir && runtimeIconsDir !== bundledIconsDir) {
  app.use("/icons", express.static(runtimeIconsDir));
}
app.use("/icons", express.static(bundledIconsDir));

// ============================================================================
// ROUTES
// ============================================================================
app.use("/api", frontendApiRouter());
app.use("/api/guilds", guildsRouter);
app.use("/api/forever", foreverRouter);
app.use("/api/admin/forever", foreverAdminRouter);
app.use("/api/admin/ai-usage", aiUsageRouter);
app.use("/api/progress", progressRouter);
app.use("/api/home", homeRouter);
app.use("/api/events", eventsRouter);
app.use("/api/raids", raidsRouter);
app.use("/api/tierlists", tierlistsRouter);
app.use("/api/analytics", analyticsRouter);
app.use("/api/telemetry", telemetryRouter);
app.use("/api/raid-analytics", raidAnalyticsRouter);
app.use("/api/avoidable-damage", avoidableDamageRouter);
app.use("/api/admin/avoidable-damage", adminAvoidableDamageRouter);
app.use("/api/compare", compareRouter);
app.use("/api/auth", authRouter);
app.use("/api/ccg", ccgRouter);
app.use("/api/twitch/eventsub", twitchEventSubRouter);
app.use("/api/twitch/ccg-overlay", twitchCcgOverlayRouter);
app.use("/api/reporter", reporterRouter);
app.use("/api/admin/reporter", reporterAdminRouter);
app.use("/api/admin/trigger/reporter", reporterTriggerRouter);
app.use("/api/admin/ccg", adminCcgRouter);
app.use("/api/admin", adminRouter);
app.use("/api/pickems", pickemsRouter);
app.use("/api/character-rankings", characterRankingsRouter);
app.use("/api/character-mechanics", characterMechanicsRouter);
app.use("/api/character-tierlists", characterTierListsRouter);
app.use("/api/characters", charactersRouter);
app.use("/api/mythic-plus", mythicPlusRouter);
app.use("/api/accounts", accountsRouter);
app.use("/api/search", searchRouter);
app.use("/api/discord", discordRouter);
app.use("/api/guild-network", guildNetworkRouter);
app.use("/api/fun", funGameRouter);

// ============================================================================
// HEALTH CHECK WITH STARTUP STATUS
// ============================================================================
app.get("/health", (req: Request, res: Response) => {
  const isReady = startupState.status === "ready";
  const uptime = Date.now() - startupState.startedAt.getTime();

  const response = {
    status: isReady ? "ok" : "initializing",
    startupStatus: startupState.status,
    timestamp: new Date(),
    uptime: `${Math.floor(uptime / 1000)}s`,
    currentTask: startupState.currentTask,
    completedTasks: startupState.completedTasks.length,
    failedTasks: startupState.failedTasks.length,
    ...(startupState.readyAt && {
      initializationTime: `${Math.floor((startupState.readyAt.getTime() - startupState.startedAt.getTime()) / 1000)}s`,
    }),
  };

  // Return 503 if still initializing (useful for load balancers)
  // But also check query param to allow 200 for basic liveness checks
  if (!isReady && req.query.strict === "true") {
    res.status(503).json(response);
  } else {
    res.json(response);
  }
});

// Detailed startup status endpoint for debugging
app.get("/health/startup", (req: Request, res: Response) => {
  res.json({
    ...startupState,
    uptime: `${Math.floor((Date.now() - startupState.startedAt.getTime()) / 1000)}s`,
  });
});

// ============================================================================
// ASYNC INITIALIZATION TASKS (run in background after server starts)
// ============================================================================

/**
 * Run a startup task with error handling and state tracking.
 * Non-fatal errors are logged but don't stop other tasks.
 */
async function runStartupTask(taskName: string, task: () => Promise<void>): Promise<boolean> {
  setStartupTask(taskName);
  const taskId = await taskTracker.start(`Startup: ${taskName}`);
  try {
    await task();
    completeStartupTask(taskName);
    await taskTracker.complete(taskId);
    return true;
  } catch (error) {
    failStartupTask(taskName, error);
    await taskTracker.fail(taskId, error instanceof Error ? error.message : String(error));
    return false;
  }
}

/**
 * Run all background initialization tasks.
 * These tasks are non-blocking and run after the API is already serving.
 */
async function runBackgroundInitialization(): Promise<void> {
  startupState.status = "initializing";
  const startTime = Date.now();

  logger.info("=".repeat(60));
  logger.info("[Startup] Beginning background initialization...");
  logger.info("=".repeat(60));

  // -------------------------------------------------------------------------
  // Phase 1: Core data initialization (sequential - dependencies exist)
  // -------------------------------------------------------------------------

  // Progress recalculation and scheduled jobs expect pull history in its own collection.
  if (!(await runStartupTask("Move pull history out of guilds", ensureBossPullHistoryMigration))) {
    throw new Error("Pull history migration failed; background jobs were not started");
  }

  // Initialize Blizzard API (check if achievements exist)
  await runStartupTask("Initialize Blizzard API (achievements, crest components)", async () => {
    await blizzardService.initializeIfNeeded();
  });

  // Sync raid data from WarcraftLogs (zones, bosses, etc.)
  await runStartupTask("Sync raid data from WarcraftLogs", async () => {
    await guildService.syncRaidsFromWCL();
  });

  // Retry matching boss icons for bosses that have no icon
  const retryBossIcons = process.env.RETRY_MISSING_BOSS_ICONS_ON_STARTUP !== "false";
  if (retryBossIcons) {
    await runStartupTask("Retry missing boss icons", async () => {
      await blizzardService.retryMissingBossIcons();
    });
  } else {
    logger.info("RETRY_MISSING_BOSS_ICONS_ON_STARTUP is disabled, skipping boss icon re-matching");
  }

  // Initialize guilds from config
  await runStartupTask("Initialize guilds from config", async () => {
    await guildService.initializeGuilds();
  });

  // Sync guild config data that remains config-owned.
  // Streamers are seeded for new guilds only and then managed in the admin panel.
  await runStartupTask("Sync guild config data", async () => {
    await guildService.syncGuildConfigData();
  });

  await runStartupTask("Initialize guild log sources", async () => {
    await guildLogSourceService.ensurePrimarySourcesForAllGuilds();
  });

  // -------------------------------------------------------------------------
  // Phase 2: Statistics and migrations (conditional)
  // -------------------------------------------------------------------------

  const calculateOnStartup = process.env.CALCULATE_GUILD_STATISTICS_ON_STARTUP !== "false";
  const currentTierOnly = process.env.CURRENT_TIER_ONLY !== "false";

  if (calculateOnStartup) {
    logger.info("CALCULATE_GUILD_STATISTICS_ON_STARTUP is enabled");

    await runStartupTask("Recalculate guild statistics", async () => {
      await guildService.recalculateExistingGuildStatistics(currentTierOnly);
    });

    await runStartupTask("Migrate guilds (WarcraftLogs ID)", async () => {
      await guildService.migrateGuildsWarcraftLogsId();
    });
  } else {
    logger.info("CALCULATE_GUILD_STATISTICS_ON_STARTUP is disabled, skipping statistics recalculation");
  }

  // -------------------------------------------------------------------------
  // Phase 3: Start scheduler and optional startup tasks
  // -------------------------------------------------------------------------

  // Start background scheduler (fast - just sets up timers)
  await runStartupTask("Start background scheduler", async () => {
    scheduler.start();
  });

  await runStartupTask("Start Reporter scheduler", async () => {
    reporterScheduler.start();
  });

  // Start background guild processor (handles initial data fetch for new guilds)
  await runStartupTask("Start background guild processor", async () => {
    backgroundGuildProcessor.start();
  });

  await runStartupTask("Start full-history refresh monitor", async () => {
    fullHistoryRefreshService.start();
  });

  await runStartupTask("Start Discord event publisher", async () => {
    discordBotService.startEventPublisher();
  });

  await runStartupTask("Start Twitch chat bot", async () => {
    twitchChatBotService.start();
  });

  // Log death events fetching status
  const fetchDeathEvents = process.env.FETCH_DEATH_EVENTS === "true";
  if (fetchDeathEvents) {
    logger.info("FETCH_DEATH_EVENTS is enabled; death events and Mythic CombatantInfo will be fetched for fights");
  } else {
    logger.info("FETCH_DEATH_EVENTS is disabled (default); live imports will fetch Mythic CombatantInfo without death events");
  }

  // -------------------------------------------------------------------------
  // Phase 4: Optional startup tasks (can run in parallel)
  // -------------------------------------------------------------------------

  const optionalTasks: Promise<void>[] = [];

  // Check Twitch stream status on startup
  if (process.env.CHECK_TWITCH_STREAMS_ON_STARTUP === "true") {
    logger.info("CHECK_TWITCH_STREAMS_ON_STARTUP is enabled");
    optionalTasks.push(
      runStartupTask("Check Twitch streams", async () => {
        await scheduler.checkStreamsOnStartup();
      }).then(() => {}),
    );
  } else {
    logger.info("CHECK_TWITCH_STREAMS_ON_STARTUP is disabled, skipping startup stream check");
  }

  // Update inactive guilds on startup
  if (process.env.UPDATE_INACTIVE_GUILDS_ON_STARTUP === "true") {
    logger.info("UPDATE_INACTIVE_GUILDS_ON_STARTUP is enabled");
    optionalTasks.push(
      runStartupTask("Update inactive guilds", async () => {
        await scheduler.updateInactiveGuildsOnStartup();
      }).then(() => {}),
    );
  } else {
    logger.info("UPDATE_INACTIVE_GUILDS_ON_STARTUP is disabled, skipping startup inactive guilds update");
  }

  // Update world ranks on startup
  if (process.env.UPDATE_WORLD_RANKS_ON_STARTUP === "true") {
    logger.info("UPDATE_WORLD_RANKS_ON_STARTUP is enabled");
    optionalTasks.push(
      runStartupTask("Update world ranks", async () => {
        await scheduler.updateWorldRanksOnStartup();
      }).then(() => {}),
    );
  } else {
    logger.info("UPDATE_WORLD_RANKS_ON_STARTUP is disabled, skipping startup world ranks update");
  }

  // Update guild crests on startup
  if (process.env.UPDATE_GUILD_CRESTS_ON_STARTUP === "true") {
    logger.info("UPDATE_GUILD_CRESTS_ON_STARTUP is enabled");
    optionalTasks.push(
      runStartupTask("Update guild crests", async () => {
        await scheduler.updateGuildCrestsOnStartup();
      }).then(() => {}),
    );
  } else {
    logger.info("UPDATE_GUILD_CRESTS_ON_STARTUP is disabled, skipping startup guild crests update");
  }

  // Refetch recent reports on startup
  if (process.env.REFETCH_RECENT_REPORTS_ON_STARTUP === "true") {
    logger.info("REFETCH_RECENT_REPORTS_ON_STARTUP is enabled");
    optionalTasks.push(
      runStartupTask("Refetch recent reports", async () => {
        await scheduler.refetchRecentReportsOnStartup();
      }).then(() => {}),
    );
  } else {
    logger.info("REFETCH_RECENT_REPORTS_ON_STARTUP is disabled, skipping startup recent reports refetch");
  }

  // Refresh character rankings on startup
  if (process.env.REFRESH_CHARACTER_RANKINGS_ON_STARTUP === "true") {
    logger.info("REFRESH_CHARACTER_RANKINGS_ON_STARTUP is enabled");
    optionalTasks.push(
      runStartupTask("Refresh character rankings", async () => {
        await scheduler.refreshCharacterRankingsOnStartup();
      }).then(() => {}),
    );
  } else {
    logger.info("REFRESH_CHARACTER_RANKINGS_ON_STARTUP is disabled, skipping startup character rankings refresh");
  }

  // Calculate tier lists on startup
  if (process.env.CALCULATE_TIER_LISTS_ON_STARTUP === "true") {
    logger.info("CALCULATE_TIER_LISTS_ON_STARTUP is enabled");
    optionalTasks.push(
      runStartupTask("Calculate tier lists", async () => {
        await scheduler.calculateTierListsOnStartup();
      }).then(() => {}),
    );
  } else {
    logger.info("CALCULATE_TIER_LISTS_ON_STARTUP is disabled, skipping startup tier list calculation");
  }

  // Calculate raid analytics on startup
  if (process.env.CALCULATE_RAID_ANALYTICS_ON_STARTUP === "true") {
    logger.info("CALCULATE_RAID_ANALYTICS_ON_STARTUP is enabled");
    optionalTasks.push(
      runStartupTask("Calculate raid analytics", async () => {
        await scheduler.calculateRaidAnalyticsOnStartup();
      }).then(() => {}),
    );
  } else {
    logger.info("CALCULATE_RAID_ANALYTICS_ON_STARTUP is disabled, skipping startup raid analytics calculation");
  }

  // Ensure the public guild network page has an active snapshot after deploy.
  if (process.env.ENSURE_GUILD_NETWORK_SNAPSHOT_ON_STARTUP !== "false") {
    logger.info("ENSURE_GUILD_NETWORK_SNAPSHOT_ON_STARTUP is enabled");
    optionalTasks.push(
      runStartupTask("Ensure guild network snapshot", async () => {
        await scheduler.ensureGuildNetworkSnapshotOnStartup();
      }).then(() => {}),
    );
  } else {
    logger.info("ENSURE_GUILD_NETWORK_SNAPSHOT_ON_STARTUP is disabled, skipping startup guild network snapshot check");
  }

  // Wait for all optional tasks to complete
  if (optionalTasks.length > 0) {
    await Promise.all(optionalTasks);
  }

  // -------------------------------------------------------------------------
  // Phase 5: Cache warming (always runs last)
  // -------------------------------------------------------------------------

  await runStartupTask("Warm API caches", async () => {
    await cacheWarmerService.warmAllCaches();
  });

  // -------------------------------------------------------------------------
  // Initialization complete
  // -------------------------------------------------------------------------

  const duration = Math.floor((Date.now() - startTime) / 1000);
  startupState.status = "ready";
  startupState.readyAt = new Date();
  startupState.currentTask = null;

  logger.info("=".repeat(60));
  logger.info(`[Startup] Background initialization complete in ${duration}s`);
  logger.info(`[Startup] Completed tasks: ${startupState.completedTasks.length}`);
  logger.info(`[Startup] Failed tasks: ${startupState.failedTasks.length}`);
  if (startupState.failedTasks.length > 0) {
    logger.warn(`[Startup] Failed tasks: ${startupState.failedTasks.map((t) => t.task).join(", ")}`);
  }
  logger.info("=".repeat(60));
}

// ============================================================================
// SERVER STARTUP
// ============================================================================

/**
 * Start the server with async initialization.
 * Prepare required data before accepting requests.
 * Mechanic cache warming and worker initialization run in the background.
 */
const startServer = async () => {
  try {
    logger.info("=".repeat(60));
    logger.info(`[Startup] Starting in ${WORKER_MODE.toUpperCase()} mode...`);
    logger.info("=".repeat(60));

    // Connect to MongoDB - required by all modes
    setStartupTask("Connect to MongoDB");
    await connectDB();
    await initializeSiteAnalytics();
    void apiCrawlerClassifier.refresh();
    crawlerRefresh = setInterval(() => void apiCrawlerClassifier.refresh(), 60 * 60_000).unref();
    await initializeForever({ maintenance: isWorkerProcess });
    if (isWorkerProcess) startForeverPageCaches();
    completeStartupTask("Connect to MongoDB");

    setStartupTask("Initialize Pickem streak rules");
    await pickemService.ensureStreakRules();
    completeStartupTask("Initialize Pickem streak rules");

    setStartupTask("Initialize Pickem CCG rewards");
    await pickemService.ensureCcgRewardDefaults();
    completeStartupTask("Initialize Pickem CCG rewards");

    setStartupTask("Preserve CCG guest collections");
    await ensurePersistentCcgGuests();
    completeStartupTask("Preserve CCG guest collections");

    // Initialize cache service (requires MongoDB connection)
    setStartupTask("Initialize cache service");
    await cacheService.initialize();
    completeStartupTask("Initialize cache service");

    if (CCG_FEATURE_ENABLED) {
      setStartupTask("Verify CCG unified packs");
      await assertCcgUnifiedPacksReady();
      completeStartupTask("Verify CCG unified packs");

      setStartupTask("Verify CCG Antorus finish");
      await assertCcgAntorusFinishReady();
      completeStartupTask("Verify CCG Antorus finish");

      setStartupTask("Migrate CCG collection ownership");
      await ensureCcgSeriesOwnershipMigration();
      completeStartupTask("Migrate CCG collection ownership");

      if (isApiProcess) {
        setStartupTask("Reconcile CCG character identities");
        try {
          const reconciliation = await ccgCharacterIdentityService.reconcileAll();
          logger.info("[CCG] Character identity reconciliation completed", reconciliation);
          completeStartupTask("Reconcile CCG character identities");
        } catch (error) {
          failStartupTask("Reconcile CCG character identities", error);
        }
      }

      setStartupTask("Reconcile CCG set configuration");
      try {
        await ccgPublisherService.ensureConfiguredSets();
        completeStartupTask("Reconcile CCG set configuration");
      } catch (error) {
        failStartupTask("Reconcile CCG set configuration", error);
      }
    }

    if (isApiProcess) {
      httpServers.push(app.listen(PORT, () => {
        logger.info(`[Startup] Server running on port ${PORT}`);
        logger.info(`[Startup] API available at http://localhost:${PORT}/api`);
        logger.info(`[Startup] Health check: http://localhost:${PORT}/health`);
        logger.info("[Startup] API is now accepting requests");

        // Warm every mechanic after listening, including in API-only mode.
        // Persisted snapshots remain available and shared leases prevent duplicate builds.
        void runStartupTask("Warm mechanic caches", () => avoidableDamageService.warmLeaderboardCaches())
          .catch((error) => logger.error("[Startup] Mechanic cache warm-up failed:", error));
      }));

      void discordBotService.registerCommands();
    }

    if (isWorkerProcess && WORKER_MODE === "worker") {
      // In worker-only mode, start a lightweight Express server on a separate
      // port so nginx can route admin trigger requests here. This server only
      // mounts the admin routes (which need session auth) and a health check.
      const workerApp: Application = express();
      if (process.env.NODE_ENV === "production") {
        workerApp.set("trust proxy", 1);
      }
      workerApp.use(
        cors({
          origin: process.env.NODE_ENV === "production" ? "https://suomiwow.vaarattu.tv" : "http://localhost:3000",
          credentials: true,
        }),
      );
      workerApp.use(requireWriteOrigin);
      workerApp.use(session(sessionConfig));
      workerApp.use(analyticsMiddleware);
      workerApp.use(express.json());
      workerApp.use("/api/admin/reporter", reporterAdminRouter);
      workerApp.use("/api/admin/trigger/reporter", reporterTriggerRouter);
      workerApp.use("/api/admin/ccg", adminCcgRouter);
      workerApp.use("/api/admin", adminRouter);
      workerApp.get("/health", (_req: Request, res: Response) => {
        res.json({ status: "ok", mode: "worker" });
      });

      httpServers.push(workerApp.listen(WORKER_PORT, () => {
        logger.info(`[Startup] Worker admin API running on port ${WORKER_PORT}`);
      }));
    }

    // Let nginx retire idle upstream connections first (60s). A reset during reuse
    // can lose a POST that the proxy cannot safely retry, such as opening a pack.
    for (const server of httpServers) server.keepAliveTimeout = 65_000;

    if (isWorkerProcess) {
      foreverWorker.start();
      foreverTwitchWorker.start();
      foreverBlizzardWorker.start();
      foreverWowheadWorker.start();
      foreverLogsWorker.start();
      foreverAppearanceWorker.start();
      guildLanguageWorker.start();
      namegameWorker.start();
      // Run background initialization (scheduler, processor, cache warming, etc.)
      // In "both" mode this is fire-and-forget so the API is available immediately.
      // In "worker" mode we await it so the process stays alive.
      const bgPromise = runBackgroundInitialization().catch((error) => {
        startupState.status = "error";
        startupState.errors.push(error instanceof Error ? error.message : String(error));
        logger.error("[Startup] Fatal error during background initialization:", error);
      });

      if (WORKER_MODE === "worker") {
        await bgPromise;
        logger.info("[Startup] Worker initialization complete, background jobs running");
      }
    } else {
      // API-only mode: readiness does not wait for background cache warming.
      startupState.status = "ready";
      startupState.readyAt = new Date();
      logger.info("[Startup] API-only mode ready (mechanic caches warm in the background)");
    }
  } catch (error) {
    startupState.status = "error";
    logger.error("Failed to start server:", error);
    process.exit(1);
  }
};

// Stop new acquisitions before draining existing imports. Hard exits are handled
// by lease expiry; never release a lock while its owner may still be writing.
let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(crawlerRefresh);
  ingestionLeases.beginShutdown();
  for (const server of httpServers) server.close();
  await stopForeverPageCaches();
  logger.info("Shutting down; draining active ingestion...");
  if (isWorkerProcess) {
    await Promise.all([foreverWorker.stop(), foreverTwitchWorker.stop(), foreverBlizzardWorker.stop(), foreverWowheadWorker.stop(), foreverLogsWorker.stop(), foreverAppearanceWorker.stop(), guildLanguageWorker.stop(), namegameWorker.stop()]);
    scheduler.stop();
    reporterScheduler.stop();
    backgroundGuildProcessor.stop();
    discordBotService.stopEventPublisher();
  }
  if (!(await ingestionLeases.drain())) {
    logger.warn("Ingestion drain timed out; unfinished leases will expire automatically");
  }
  if (isWorkerProcess) await twitchChatBotService.stop();
  await flushAnalytics();
  process.exit(0);
}
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void shutdown().catch((error) => {
      logger.error("Shutdown failed; unfinished ingestion leases will expire", error);
      process.exit(1);
    });
  });
}

startServer();
