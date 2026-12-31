import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import { mongo } from "mongoose";
import { SharedSnapshotCacheService } from "../../services/shared-snapshot-cache.service";
import logger from "../../utils/logger";
import { ForeverWorker } from "./forever.models";
import { ForeverLeaderboardCache, ForeverLeaderboardLease } from "./forever-leaderboard.models";

const FRESH_MS = 60_000;
const MIB = 1024 * 1024;
const compress = promisify(gzip);
const decompress = promisify(gunzip);
type Snapshot<T> = { generatedAt: string; sourceRevision?: number; builtAt?: number; data: T };
type StoredSnapshot<T> = Snapshot<T> | { gzip: Uint8Array | mongo.Binary };

// Keep one atomic cache entry below MongoDB's 16 MiB limit. BSON preserves dates and ObjectIds.
async function encode<T>(snapshot: Snapshot<T>): Promise<StoredSnapshot<T>> {
  const size = mongo.BSON.calculateObjectSize(snapshot);
  if (size < 8 * MIB) return snapshot;
  // The BSON serializer's default scratch buffer is itself only 17 MiB.
  mongo.BSON.setInternalBufferSize(Math.ceil(size / MIB) * MIB);
  return { gzip: await compress(mongo.BSON.serialize(snapshot), { level: 1 }) };
}

async function decode<T>(stored: StoredSnapshot<T>): Promise<Snapshot<T>> {
  if (!("gzip" in stored)) return stored;
  const bytes = stored.gzip instanceof mongo.Binary ? stored.gzip.value() : stored.gzip;
  return mongo.BSON.deserialize(await decompress(bytes)) as Snapshot<T>;
}

/** Public page snapshots share storage and moderation revisions with the leaderboard. */
export class ForeverSnapshotCache<T> {
  private readonly shared = new SharedSnapshotCacheService("Forever pages", () => 0,
    { cache: ForeverLeaderboardCache, leases: ForeverLeaderboardLease });
  private local?: { key: string; snapshot: Snapshot<T> };
  private readonly pending = new Map<string, Promise<Snapshot<T>>>();
  private timer?: ReturnType<typeof setInterval>;
  private warming?: Promise<void>;

  /** `freshMs` suits each page's source: pages fed by twice-daily profile checks can rebuild less often. */
  constructor(private readonly keyPrefix: string, private readonly build: () => Promise<T>, private readonly revisionField?: "namegameRevision",
    private readonly freshMs = FRESH_MS) {}

  async get(warm = false): Promise<T> {
    // Never reuse a pre-moderation snapshot, including while an older build is in flight.
    const worker = await ForeverWorker.findById("armory").select(this.revisionField ? `leaderboardRevision ${this.revisionField}` : "leaderboardRevision").lean();
    // Older processes cannot decode compressed entries during a rolling deployment.
    const key = `${this.keyPrefix}:gzip1:${worker?.leaderboardRevision || 0}`;
    const age = this.local?.key === key ? Date.now() - Date.parse(this.local.snapshot.generatedAt) : Infinity;
    if (age < (warm ? this.freshMs / 2 : this.freshMs)) return this.local!.snapshot.data;
    const promise = this.load(key, worker, warm);
    // Readers keep the same public view while a refresh runs, unless it has been idle long enough to be outdated.
    if (!warm && age < 2 * this.freshMs) {
      promise.catch(error => { logger.error(`[Forever] ${this.keyPrefix} refresh failed`, error); });
      return this.local!.snapshot.data;
    }
    return (await promise).data;
  }

  private load(key: string, worker: { leaderboardRevision?: number; namegameRevision?: number } | null, warm: boolean) {
    let promise = this.pending.get(key);
    if (!promise) {
      const sourceRevision = this.revisionField ? worker?.[this.revisionField] ?? 0 : undefined;
      let built: Snapshot<T> | undefined;
      promise = this.shared.get<StoredSnapshot<T>>(key, async loadPrevious => {
        // Only revision-tracked pages can reuse the snapshot they replace; the rest never read it.
        const stored = warm && sourceRevision !== undefined ? await loadPrevious() : undefined;
        const previous = stored && await decode(stored);
        // Periodically reconcile direct database repairs and mixed-version deployments.
        const reusable = !!previous && previous.sourceRevision === sourceRevision
          && Date.parse(previous.generatedAt) > Date.now() - this.freshMs
          && (previous.builtAt ?? 0) > Date.now() - 15 * 60_000;
        const data = reusable ? previous.data : await this.build();
        built = { generatedAt: new Date().toISOString(), ...(sourceRevision !== undefined ? { sourceRevision, builtAt: reusable ? previous.builtAt : Date.now() } : {}), data };
        return encode(built);
      }, this.freshMs, warm).then(async stored => {
        const snapshot = built ?? await decode(stored);
        this.local = { key, snapshot };
        return snapshot;
      }).finally(() => { this.pending.delete(key); });
      this.pending.set(key, promise);
    }
    return promise;
  }

  start() {
    if (this.timer) return;
    const warm = () => {
      if (this.warming) return;
      this.warming = this.get(true).then(() => undefined,
        error => { logger.error(`[Forever] ${this.keyPrefix} warm-up failed`, error); })
        .finally(() => { this.warming = undefined; });
    };
    warm();
    // Check more often than the refresh-ahead window so build time cannot push
    // the next eligible tick right up against expiry.
    this.timer = setInterval(warm, this.freshMs / 4);
    this.timer.unref();
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.warming;
    await Promise.allSettled(this.pending.values());
    this.local = undefined;
  }
}
