import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type Cache from "../models/Cache";
import type CacheRefreshLease from "../models/CacheRefreshLease";
import logger from "../utils/logger";

const LEASE_MS = 2 * 60 * 1000;
const REFRESH_TIMEOUT_MS = 5 * 60 * 1000;
type Build<T> = (loadPrevious: () => Promise<NoInfer<T> | undefined>) => Promise<T>;

/** Shared snapshots bypass L1 so API processes see worker refreshes immediately. */
export class SharedSnapshotCacheService {
  private pending = new Map<string, Promise<unknown>>();
  private readonly storage: { cache: typeof Cache; leases: typeof CacheRefreshLease };

  constructor(
    private readonly logLabel: string,
    private readonly staleWindowMs: (key: string) => number = () => 60 * 60 * 1000,
    storage?: { cache: typeof Cache; leases: typeof CacheRefreshLease },
  ) {
    this.storage = storage || { cache: require("../models/Cache").default, leases: require("../models/CacheRefreshLease").default };
  }

  /** `build` receives a loader for the snapshot it replaces, so builds that ignore it never read it. */
  async get<T>(key: string, build: Build<T>, ttl: number, warm = false): Promise<T> {
    // Dates decide whether to serve or rebuild. Snapshots can be megabytes, so data is read only to serve it.
    const entry = await this.storage.cache.findOne({ key }).select("-data").lean();
    const now = Date.now();
    const usable = entry && entry.staleExpiresAt && new Date(entry.staleExpiresAt).getTime() > now;
    // Scheduled warming refreshes ahead of expiry and skips snapshots still fresh enough.
    const refreshAhead = warm ? Math.min(ttl / 2, 10 * 60 * 1000) : 0;
    const serve = async () => {
      const stored = await this.readData(key, entry!.cachedAt);
      // Replaced or removed since its dates were read: decide again from the current entry.
      return stored ? stored.data as T : this.get(key, build, ttl, warm);
    };
    if (usable && new Date(entry.expiresAt).getTime() > now + refreshAhead) return serve();

    const refresh = this.refresh(key, build, ttl, entry ? new Date(entry.cachedAt).getTime() : 0);
    if (usable && !warm) {
      void refresh.catch((error) => logger.error(`[${this.logLabel}] Background refresh failed for ${key}:`, error));
      return serve();
    }
    return refresh;
  }

  private readData(key: string, cachedAt: Date) {
    return this.storage.cache.findOne({ key, cachedAt }).select("data").lean();
  }

  private refresh<T>(key: string, build: Build<T>, ttl: number, previousCachedAt: number): Promise<T> {
    const existing = this.pending.get(key);
    if (existing) return existing as Promise<T>;
    const promise = this.buildWithLease(key, build, ttl, previousCachedAt).finally(() => this.pending.delete(key));
    this.pending.set(key, promise);
    return promise;
  }

  private async buildWithLease<T>(key: string, build: Build<T>, ttl: number, previousCachedAt: number): Promise<T> {
    const owner = randomUUID();
    const deadline = Date.now() + REFRESH_TIMEOUT_MS;
    while (Date.now() < deadline) {
      // Another process may have published between our initial read and lease acquisition.
      const latest = await this.storage.cache.findOne({ key, cachedAt: { $gt: new Date(previousCachedAt) }, expiresAt: { $gt: new Date() } }).lean();
      if (latest) return latest.data as T;
      let acquired = false;
      try {
        acquired = !!await this.storage.leases.findOneAndUpdate(
          { _id: key, expiresAt: { $lte: new Date() } },
          { $set: { owner, expiresAt: new Date(Date.now() + LEASE_MS) } },
          { upsert: true, returnDocument: "after" },
        );
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
      }
      if (!acquired) {
        await delay(1000);
        continue;
      }

      const startedAt = Date.now();
      let leaseLost = false;
      const heartbeat = setInterval(() => {
        void this.storage.leases.updateOne({ _id: key, owner }, { $set: { expiresAt: new Date(Date.now() + LEASE_MS) } })
          .then((result) => { if (!result.matchedCount) leaseLost = true; })
          .catch((error) => {
            leaseLost = true;
            logger.error(`[${this.logLabel}] Lease renewal failed for ${key}:`, error);
          });
      }, LEASE_MS / 3);
      heartbeat.unref();
      logger.info(`[${this.logLabel}] Building ${key}`);
      try {
        const published = await this.storage.cache.findOne({ key, cachedAt: { $gt: new Date(previousCachedAt) }, expiresAt: { $gt: new Date() } }).lean();
        if (published) return published.data as T;
        // The exact version this refresh replaces, read only if the build asks for it.
        let previous: Promise<T | undefined> | undefined;
        const data = await build(() => previous ??= previousCachedAt
          ? this.readData(key, new Date(previousCachedAt)).then(stored => stored?.data as T | undefined)
          : Promise.resolve(undefined));
        const previousData = await previous;
        if (leaseLost || !await this.storage.leases.exists({ _id: key, owner, expiresAt: { $gt: new Date() } })) {
          throw new Error(`Cache refresh lease lost for ${key}`);
        }
        const now = new Date();
        const expiresAt = new Date(now.getTime() + ttl);
        // Preserve a last-good result through short worker outages and slow refreshes.
        const dates = { cachedAt: now, expiresAt, staleExpiresAt: new Date(expiresAt.getTime() + this.staleWindowMs(key)) };
        // An unchanged snapshot only renews its dates. Restore the full entry if TTL
        // cleanup or an invalidation removed the version we originally read.
        const renewed = previousData !== undefined && data === previousData &&
          await this.storage.cache.updateOne({ key, cachedAt: new Date(previousCachedAt) }, { $set: dates });
        // updateOne, because findOneAndUpdate would send the whole replaced snapshot back.
        if (!renewed || !renewed.matchedCount) await this.storage.cache.updateOne({ key }, {
          $set: { ...dates, data, ttlMs: ttl, endpoint: key.split(":").slice(0, 2).join(":") },
        }, { upsert: true });
        logger.info(`[${this.logLabel}] Published ${key} in ${Date.now() - startedAt}ms`);
        return data;
      } finally {
        clearInterval(heartbeat);
        await this.storage.leases.deleteOne({ _id: key, owner }).catch((error) => logger.error(`[${this.logLabel}] Lease release failed for ${key}:`, error));
      }
    }
    throw new Error(`Timed out waiting for cache refresh: ${key}`);
  }

  async markStale(key: string, minAgeMs = 0): Promise<void> {
    // Retain the snapshot; the next scheduled refresh or reader replaces it in place.
    await this.storage.cache.updateOne({ key, cachedAt: { $lte: new Date(Date.now() - minAgeMs) } }, { $set: { expiresAt: new Date() } });
  }
}
