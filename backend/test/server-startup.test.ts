import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test, { TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import express, { RequestHandler } from "express";
import ts from "typescript";
import { deferred } from "./helpers/snapshot-cache";

const entrypoint = path.join(__dirname, "../src/index.ts");
const compiled = ts.transpileModule(readFileSync(entrypoint, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText;

// Exercise the real entrypoint and HTTP health routes without opening database
// connections, loading local credentials, or starting external background jobs.
function boot(t: TestContext, mode: "api" | "both", failWarmup = false) {
  const warmup = deferred<void>();
  const warmupStarted = deferred<void>();
  const warmupFinished = deferred<"completed" | "failed">();
  const backgroundFinished = deferred<void>();
  const drain = deferred<boolean>();
  const drainStarted = deferred<void>();
  const exited = deferred<number>();
  const signals = new Map<string, () => void>();
  const lifecycle: string[] = [];
  // Hourly background refreshes (crawler ranges) must not outlive shutdown.
  const intervals = new Set<object>();
  let signalled = false;
  const servers: Server[] = [];
  const errors: unknown[][] = [];
  let listeningWhenWarmupStarted = false;
  let warmupRuns = 0;
  let analyticsInitialized = false;
  const foreverMaintenance: boolean[] = [];
  const noop = async () => {};
  const middleware: RequestHandler = (_req, _res, next) => next();
  const expressFactory = Object.assign(() => {
    const app = express();
    const listen = app.listen.bind(app);
    app.listen = ((_port: unknown, callback: () => void) => {
      assert.equal(analyticsInitialized, true, "audience indexes must be ready before serving requests");
      const server = listen(0, "127.0.0.1", callback);
      servers.push(server);
      return server;
    }) as typeof app.listen;
    return app;
  }, express);
  const dependencies: Record<string, unknown> = {
    dotenv: { config() {} },
    express: expressFactory,
    cors: () => middleware,
    "cookie-parser": () => middleware,
    "express-session": () => middleware,
    "connect-mongo": { create() {} },
    path,
    "./utils/logger": {
      info(message: string) {
        if (message.includes("Background initialization complete")) backgroundFinished.resolve();
      },
      warn() {},
      error(...args: unknown[]) { errors.push(args); },
    },
    "./config/database": noop,
    "./config/ccg": { CCG_FEATURE_ENABLED: false },
    "./services/cache.service": { initialize: noop },
    "./services/crawler-classification": { apiCrawlerClassifier: { refresh: noop, classify: () => "other" } },
    "./services/ingestion-lease.service": {
      beginShutdown() { lifecycle.push("reject-new-work"); },
      async drain() {
        assert.ok(servers.every((server) => !server.listening));
        lifecycle.push("drain");
        drainStarted.resolve();
        return drain.promise;
      },
    },
    "./services/pickem.service": { ensureStreakRules: noop, ensureCcgRewardDefaults: noop },
    "./services/ccg-guest-persistence-migration.service": { ensurePersistentCcgGuests: noop },
    "./services/ccg-ownership-migration.service": { ensureCcgSeriesOwnershipMigration: noop },
    "./services/boss-pull-history.service": { ensureBossPullHistoryMigration: noop },
    "./services/ccg-pack-migration.service": { assertCcgUnifiedPacksReady: noop },
    "./services/ccg-antorus-finish-migration.service": { assertCcgAntorusFinishReady: noop },
    "./services/ccg-character-identity.service": { reconcileAll: noop },
    "./services/ccg-publisher.service": { ensureConfiguredSets: noop },
    "./middleware/analytics.middleware": { analyticsMiddleware: middleware, flushAnalytics: noop },
    "./middleware/session-security": { requireWriteOrigin: middleware, sessionSecret: () => "test-session-secret" },
    "./utils/token-encryption": { checkTokenEncryptionKey: () => undefined },
    "./routes/frontend-api": { frontendApiRouter: () => express.Router() },
    "./services/site-analytics.service": { async initializeSiteAnalytics() { analyticsInitialized = true; } },
    "./features/forever/forever.worker": { initializeForever: async (options?: { maintenance?: boolean }) => { foreverMaintenance.push(options?.maintenance !== false); }, start() {}, stop() {} },
    "./features/forever/forever-blizzard.worker": { start() {}, stop() {} },
    "./features/forever/forever-wowhead": { start() {}, stop() {} },
    "./features/forever/forever-logs.worker": { start() {}, stop() {} },
    "./features/forever/forever-namegame.worker": { start() {}, stop() {} },
    "./features/forever/forever-guild-language.worker": { start() {}, stop() {} },
    "./features/forever/forever-cache-warmer": { startForeverPageCaches() {}, stopForeverPageCaches() {} },
    "./features/forever/forever-twitch": { start() {}, stop() {} },
    "./features/forever/forever-appearance": { start() {}, stop() {} },
    "./features/ai-usage/ai-usage.routes": { aiUsageRouter: express.Router() },
    "./features/forever/forever.routes": { foreverRouter: express.Router(), foreverAdminRouter: express.Router() },
    "./services/avoidable-damage.service": {
      async warmLeaderboardCaches() {
        warmupRuns++;
        listeningWhenWarmupStarted = servers.some((server) => server.listening);
        warmupStarted.resolve();
        await warmup.promise;
        if (failWarmup) throw new Error("fixture warmup failure");
      },
    },
    "./services/task-tracker.service": {
      async start(task: string) { return task; },
      async complete(task: string) {
        if (task === "Startup: Warm mechanic caches") warmupFinished.resolve("completed");
      },
      async fail(task: string) {
        if (task === "Startup: Warm mechanic caches") warmupFinished.resolve("failed");
      },
    },
    "./services/blizzard.service": { initializeIfNeeded: noop, retryMissingBossIcons: noop },
    "./services/guild.service": {
      syncRaidsFromWCL: noop, initializeGuilds: noop, syncGuildConfigData: noop,
      recalculateExistingGuildStatistics: noop, migrateGuildsWarcraftLogsId: noop,
    },
    "./services/guild-log-source.service": { ensurePrimarySourcesForAllGuilds: noop },
    "./services/scheduler.service": { start() {}, stop() { lifecycle.push("stop-scheduler"); }, ensureGuildNetworkSnapshotOnStartup: noop },
    "./features/reporter/reporter-scheduler.service": { start() {}, stop() {} },
    "./services/background-guild-processor.service": { start() {}, stop() { lifecycle.push("stop-processor"); } },
    "./services/full-history-refresh.service": { start() {} },
    "./services/discord-bot.service": { registerCommands: noop, startEventPublisher() {}, stopEventPublisher() {} },
    "./services/twitch-chat-bot.service": { start() {}, stop: noop },
    "./services/cache-warmer.service": { warmAllCaches: () => warmup.promise },
  };
  const startup = runInNewContext(compiled, {
    exports: {},
    __dirname: path.dirname(entrypoint),
    process: {
      env: { WORKER_MODE: mode, NODE_ENV: "test" },
      on(signal: string, handler: () => void) { signals.set(signal, handler); },
      exit(code: number) {
        if (!signalled) assert.fail(`Startup exited with ${code}: ${errors.flat().join(" ")}`);
        assert.equal(intervals.size, 0, "shutdown clears background intervals");
        lifecycle.push("exit");
        exited.resolve(code);
      },
    },
    setInterval() { const timer = { unref: () => timer }; intervals.add(timer); return timer; },
    clearInterval(timer?: object) { if (timer) intervals.delete(timer); },
    require(name: string) {
      if (Object.prototype.hasOwnProperty.call(dependencies, name)) return dependencies[name];
      if (name.startsWith("./routes/") || name.endsWith(".routes")) return express.Router();
      throw new Error(`Unexpected startup dependency: ${name}`);
    },
  }, { filename: entrypoint }) as Promise<void>;
  t.after(async () => {
    warmup.resolve();
    await startup;
    if (mode === "both") await backgroundFinished.promise;
    await Promise.all(servers.filter((server) => server.listening).map((server) => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    })));
  });
  return {
    startup, warmup, warmupStarted, warmupFinished, backgroundFinished, errors,
    drain, drainStarted, exited, lifecycle, foreverMaintenance,
    signal(name: string) { signalled = true; signals.get(name)!(); },
    get warmupRuns() { return warmupRuns; },
    get listeningWhenWarmupStarted() { return listeningWhenWarmupStarted; },
    get url() { return `http://127.0.0.1:${(servers[0].address() as AddressInfo).port}`; },
  };
}

for (const mode of ["api", "both"] as const) {
  test(`${mode} mode serves HTTP while startup mechanic warming is still pending`, { timeout: 5000 }, async (t) => {
    const server = boot(t, mode);
    await server.warmupStarted.promise;
    assert.equal(server.listeningWhenWarmupStarted, true, "warmup must start after the HTTP listener");
    await server.startup;

    const health = await fetch(`${server.url}/health${mode === "api" ? "?strict=true" : ""}`);
    assert.equal(health.status, 200, "pending warmup must not prevent HTTP service or API-only readiness");
    const timeout = health.headers.get("keep-alive")?.match(/timeout=(\d+)/);
    assert.ok(timeout && Number(timeout[1]) > 60, "the API must keep idle connections open longer than nginx reuses them");
    assert.equal((await health.json() as { startupStatus: string }).startupStatus, mode === "api" ? "ready" : "initializing");
    const pending = await fetch(`${server.url}/health/startup`).then((response) => response.json()) as { completedTasks: string[] };
    assert.ok(!pending.completedTasks.includes("Warm mechanic caches"));

    server.warmup.resolve();
    assert.equal(await server.warmupFinished.promise, "completed");
    if (mode === "both") await server.backgroundFinished.promise;
    const ready = await fetch(`${server.url}/health?strict=true`);
    assert.equal(ready.status, 200);
    await ready.json();
    const completed = await fetch(`${server.url}/health/startup`).then((response) => response.json()) as { completedTasks: string[] };
    assert.ok(completed.completedTasks.includes("Warm mechanic caches"));
    assert.equal(server.warmupRuns, 1);
    // Only the worker drops outdated Forever indexes and repairs queue state; an API query running during a drop would fail.
    assert.deepEqual(server.foreverMaintenance, [mode === "both"]);
    assert.deepEqual(server.errors, []);
  });
}

test("a background mechanic warmup failure is recorded without taking the API out of service", { timeout: 5000 }, async (t) => {
  const server = boot(t, "api", true);
  await server.warmupStarted.promise;
  await server.startup;
  server.warmup.resolve();
  assert.equal(await server.warmupFinished.promise, "failed");
  const health = await fetch(`${server.url}/health?strict=true`);
  assert.equal(health.status, 200);
  await health.json();
  const status = await fetch(`${server.url}/health/startup`).then((response) => response.json()) as {
    failedTasks: { task: string; error: string }[];
  };
  assert.equal(status.failedTasks.length, 1);
  assert.equal(status.failedTasks[0].task, "Warm mechanic caches");
  assert.match(status.failedTasks[0].error, /fixture warmup failure/);
  assert.ok(server.errors.some((args) => String(args[0]).includes("fixture warmup failure")));
});

for (const finishes of [true, false]) {
  test(`shutdown ${finishes ? "drains imports" : "exits after the drain budget"} before exiting`, { timeout: 5000 }, async (t) => {
    const server = boot(t, "both");
    await server.warmupStarted.promise;
    server.warmup.resolve();
    await server.backgroundFinished.promise;
    server.signal("SIGTERM");
    await server.drainStarted.promise;
    assert.deepEqual(server.lifecycle, ["reject-new-work", "stop-scheduler", "stop-processor", "drain"]);
    server.signal("SIGINT");
    assert.equal(server.lifecycle.filter((item) => item === "drain").length, 1);
    server.drain.resolve(finishes);
    assert.equal(await server.exited.promise, 0);
    assert.equal(server.lifecycle[server.lifecycle.length - 1], "exit");
  });
}
