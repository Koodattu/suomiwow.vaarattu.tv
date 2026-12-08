import RateLimitSample from "../models/RateLimitSample";
import logger from "../utils/logger";

const MINUTE_MS = 60_000;

export interface RequestCap { limit: number; remaining: number }
export interface RateLimitReading { pointsUsed: number; pointsMax: number; requestCap: RequestCap | null }

/** WCL's request cap headers, or null when a response doesn't carry both. */
export function parseRequestCap(headers: { get(name: string): string | null }): RequestCap | null {
  const read = (name: string) => {
    const value = headers.get(name)?.trim();
    return value ? Number(value) : NaN;
  };
  const limit = read("x-ratelimit-limit"), remaining = read("x-ratelimit-remaining");
  return Number.isFinite(limit) && Number.isFinite(remaining) ? { limit, remaining } : null;
}

/**
 * Folds a reading into its bucket's row for the current minute: the highest points used and the
 * lowest requests remaining. Every process writes to the same row, so the chart sees all of them.
 */
export async function recordRateLimitSample(bucket: string, reading: RateLimitReading, now = new Date()): Promise<void> {
  const at = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
  const cap = reading.requestCap;
  const update = {
    $max: { pointsUsed: reading.pointsUsed },
    $set: cap ? { pointsMax: reading.pointsMax, requestsLimit: cap.limit } : { pointsMax: reading.pointsMax },
    ...(cap ? { $min: { requestsRemaining: cap.remaining } } : {}),
  };
  const write = () => RateLimitSample.updateOne({ bucket, at }, update, { upsert: true });
  try {
    await write();
  } catch (error) {
    // Two processes can insert the same minute at once; the loser's retry updates the winner's row.
    if ((error as { code?: number }).code !== 11000) {
      logger.warn("[RateLimit] Failed to record rate-limit sample:", error);
      return;
    }
    await write().catch((retryError) => logger.warn("[RateLimit] Failed to record rate-limit sample:", retryError));
  }
}

const RANGES = {
  "6h": { hours: 6, binMinutes: 1 },
  "24h": { hours: 24, binMinutes: 5 },
  "7d": { hours: 7 * 24, binMinutes: 30 },
  "30d": { hours: 30 * 24, binMinutes: 120 },
} as const;
export type RateLimitHistoryRange = keyof typeof RANGES;
export const isRateLimitHistoryRange = (value: unknown): value is RateLimitHistoryRange =>
  typeof value === "string" && Object.keys(RANGES).includes(value);

export interface RateLimitHistoryPoint {
  at: string; pointsUsed: number; pointsMax: number; requestsRemaining: number | null; requestsLimit: number | null;
}

/** Samples per bucket, merged into bins so every range charts a few hundred points at most. */
export async function getRateLimitHistory(range: RateLimitHistoryRange, now = new Date()) {
  const { hours, binMinutes } = RANGES[range];
  const rows = await RateLimitSample.aggregate<{
    _id: { bucket: string; at: Date }; pointsUsed: number; pointsMax: number; requestsRemaining: number | null; requestsLimit: number | null;
  }>([
    { $match: { at: { $gte: new Date(now.getTime() - hours * 60 * MINUTE_MS) } } },
    { $group: {
      _id: { bucket: "$bucket", at: { $dateTrunc: { date: "$at", unit: "minute", binSize: binMinutes } } },
      pointsUsed: { $max: "$pointsUsed" },
      pointsMax: { $max: "$pointsMax" },
      requestsRemaining: { $min: "$requestsRemaining" },
      requestsLimit: { $max: "$requestsLimit" },
    } },
    { $sort: { "_id.bucket": 1, "_id.at": 1 } },
  ]);

  const buckets = new Map<string, RateLimitHistoryPoint[]>();
  for (const row of rows) {
    const points = buckets.get(row._id.bucket) ?? [];
    points.push({ at: row._id.at.toISOString(), pointsUsed: row.pointsUsed, pointsMax: row.pointsMax,
      requestsRemaining: row.requestsRemaining ?? null, requestsLimit: row.requestsLimit ?? null });
    buckets.set(row._id.bucket, points);
  }
  return { range, binMinutes, buckets: [...buckets].map(([bucket, samples]) => ({ bucket, samples })) };
}
