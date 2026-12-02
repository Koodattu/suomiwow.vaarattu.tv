import type { TestContext } from "node:test";
import Cache from "../../src/models/Cache";
import CacheRefreshLease from "../../src/models/CacheRefreshLease";
import logger from "../../src/utils/logger";

export interface SnapshotEntry {
  key: string;
  data: unknown;
  cachedAt: Date;
  expiresAt: Date;
  staleExpiresAt: Date;
  ttlMs?: number;
}

/** Model boundary fixture; separate cache instances share storage but not in-flight work. */
export function mockSnapshotStorage(t: TestContext, storage = { cache: Cache, leases: CacheRefreshLease }) {
  t.mock.method(logger, "info", () => logger);
  const entries = new Map<string, SnapshotEntry>();
  const leases = new Map<string, { _id: string; owner: string; expiresAt: Date }>();
  type Filter = { key?: string; _id?: string; owner?: string; cachedAt?: Date | Range; expiresAt?: Range };
  type Range = { $gt?: Date; $gte?: Date; $lte?: Date };
  const matches = (entry: { cachedAt?: Date; expiresAt: Date; owner?: string }, filter: Filter) => {
    const cachedAt: Range = filter.cachedAt instanceof Date ? { $gte: filter.cachedAt, $lte: filter.cachedAt } : filter.cachedAt ?? {};
    return (!filter.owner || filter.owner === entry.owner) &&
      (!cachedAt.$gt || !!entry.cachedAt && entry.cachedAt > cachedAt.$gt) &&
      (!cachedAt.$gte || !!entry.cachedAt && entry.cachedAt >= cachedAt.$gte) &&
      (!cachedAt.$lte || !!entry.cachedAt && entry.cachedAt <= cachedAt.$lte) &&
      (!filter.expiresAt?.$gt || entry.expiresAt > filter.expiresAt.$gt) &&
      (!filter.expiresAt?.$lte || entry.expiresAt <= filter.expiresAt.$lte);
  };

  // Counts reads that return snapshot data, which can be megabytes in production.
  const dataReads: string[] = [];
  t.mock.method(storage.cache, "findOne", ((filter: Filter) => {
    let projection: string | undefined;
    const query = {
      select(fields: string) { projection = fields; return query; },
      lean: async () => {
        const entry = entries.get(filter.key!);
        if (!entry || !matches(entry, filter)) return null;
        const { data, ...dates } = structuredClone(entry);
        if (projection === "-data") return dates;
        dataReads.push(entry.key);
        return projection === "data" ? { data } : { ...dates, data };
      },
    };
    return query;
  }) as unknown as typeof Cache.findOne);
  t.mock.method(storage.cache, "updateOne", (async (filter: Filter, update: { $set: Partial<SnapshotEntry> }, options?: { upsert?: boolean }) => {
    const entry = entries.get(filter.key!);
    if (!entry || !matches(entry, filter)) {
      if (!options?.upsert) return { matchedCount: 0 };
      entries.set(filter.key!, structuredClone({ ...update.$set, key: filter.key! } as SnapshotEntry));
      return { matchedCount: 0, upsertedCount: 1 };
    }
    entries.set(entry.key, { ...entry, ...update.$set });
    return { matchedCount: 1 };
  }) as unknown as typeof Cache.updateOne);
  t.mock.method(storage.leases, "findOneAndUpdate", (async (filter: Filter, update: { $set: { owner: string; expiresAt: Date } }) => {
    const lease = leases.get(filter._id!);
    if (lease && !matches(lease, filter)) throw Object.assign(new Error("duplicate lease"), { code: 11000 });
    const next = { _id: filter._id!, ...update.$set };
    leases.set(next._id, next);
    return next;
  }) as unknown as typeof CacheRefreshLease.findOneAndUpdate);
  t.mock.method(storage.leases, "exists", (async (filter: Filter) => {
    const lease = leases.get(filter._id!);
    return lease && matches(lease, filter) ? { _id: lease._id } : null;
  }) as unknown as typeof CacheRefreshLease.exists);
  t.mock.method(storage.leases, "deleteOne", (async (filter: Filter) => {
    const lease = leases.get(filter._id!);
    return { deletedCount: lease && matches(lease, filter) && leases.delete(lease._id) ? 1 : 0 };
  }) as unknown as typeof CacheRefreshLease.deleteOne);
  t.mock.method(storage.leases, "updateOne", (async (filter: Filter, update: { $set: { expiresAt: Date } }) => {
    const lease = leases.get(filter._id!);
    if (!lease || !matches(lease, filter)) return { matchedCount: 0 };
    leases.set(lease._id, { ...lease, ...update.$set });
    return { matchedCount: 1 };
  }) as unknown as typeof CacheRefreshLease.updateOne);
  return { entries, leases, dataReads };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
