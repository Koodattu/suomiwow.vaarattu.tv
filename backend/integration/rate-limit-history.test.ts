import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import mongoose from "mongoose";
import RateLimitSample from "../src/models/RateLimitSample";
import { getRateLimitHistory, recordRateLimitSample } from "../src/services/rate-limit-history.service";

// Disposable local MongoDB only. Never load deployment configuration.
const database = `rate_limit_history_test_${process.pid}`;
const bucket = "warcraftlogs:shared";
const at = (iso: string) => new Date(iso);

before(async () => {
  await mongoose.connect(`mongodb://127.0.0.1:27140/${database}?directConnection=true`, { serverSelectionTimeoutMS: 5000 });
  await RateLimitSample.init();
});
after(async () => {
  if (mongoose.connection.name === database) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
beforeEach(async () => {
  await RateLimitSample.deleteMany({});
});

test("readings in one minute fold into one row: most points used, fewest requests left", async () => {
  // The first reading carries no request cap, as when a response lacks the headers.
  await recordRateLimitSample(bucket, { pointsUsed: 120, pointsMax: 9000, requestCap: null }, at("2026-12-09T10:00:05Z"));
  await recordRateLimitSample(bucket, { pointsUsed: 150, pointsMax: 9000, requestCap: { limit: 800, remaining: 640 } }, at("2026-12-09T10:00:20Z"));
  await recordRateLimitSample(bucket, { pointsUsed: 140, pointsMax: 9000, requestCap: { limit: 800, remaining: 655 } }, at("2026-12-09T10:00:50Z"));
  await recordRateLimitSample(bucket, { pointsUsed: 160, pointsMax: 9000, requestCap: { limit: 800, remaining: 630 } }, at("2026-12-09T10:01:10Z"));

  const rows = await RateLimitSample.find({ bucket }).sort({ at: 1 }).lean();
  assert.deepEqual(rows.map(({ at, pointsUsed, pointsMax, requestsRemaining, requestsLimit }) =>
    ({ at: at.toISOString(), pointsUsed, pointsMax, requestsRemaining, requestsLimit })), [
    { at: "2026-12-09T10:00:00.000Z", pointsUsed: 150, pointsMax: 9000, requestsRemaining: 640, requestsLimit: 800 },
    { at: "2026-12-09T10:01:00.000Z", pointsUsed: 160, pointsMax: 9000, requestsRemaining: 630, requestsLimit: 800 },
  ]);
});

test("processes writing the same new minute at once share one row", async () => {
  const time = at("2026-12-09T11:00:00Z");
  await Promise.all([
    recordRateLimitSample(bucket, { pointsUsed: 10, pointsMax: 9000, requestCap: { limit: 800, remaining: 700 } }, time),
    recordRateLimitSample(bucket, { pointsUsed: 30, pointsMax: 9000, requestCap: { limit: 800, remaining: 720 } }, time),
    recordRateLimitSample(bucket, { pointsUsed: 20, pointsMax: 9000, requestCap: { limit: 800, remaining: 690 } }, time),
  ]);

  const rows = await RateLimitSample.find({ bucket }).lean();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].pointsUsed, 30);
  assert.equal(rows[0].requestsRemaining, 690);
});

test("history keeps the range and merges minutes into the range's bins", async () => {
  const now = at("2026-12-09T12:00:00Z");
  await RateLimitSample.insertMany([
    // Outside 24 hours.
    { bucket, at: at("2026-12-08T11:00:00Z"), pointsUsed: 9000, pointsMax: 9000, requestsRemaining: 0, requestsLimit: 800 },
    // One five-minute bin, 11:00 to 11:05.
    { bucket, at: at("2026-12-09T11:00:00Z"), pointsUsed: 100, pointsMax: 9000, requestsRemaining: 700, requestsLimit: 800 },
    { bucket, at: at("2026-12-09T11:03:00Z"), pointsUsed: 300, pointsMax: 9000, requestsRemaining: 750, requestsLimit: 800 },
    // The next bin has no request cap reading.
    { bucket, at: at("2026-12-09T11:05:00Z"), pointsUsed: 320, pointsMax: 9000 },
    { bucket: "warcraftlogs:user", at: at("2026-12-09T11:01:00Z"), pointsUsed: 5, pointsMax: 3600 },
  ]);

  const history = await getRateLimitHistory("24h", now);
  assert.equal(history.binMinutes, 5);
  assert.deepEqual(history.buckets, [
    { bucket: "warcraftlogs:shared", samples: [
      { at: "2026-12-09T11:00:00.000Z", pointsUsed: 300, pointsMax: 9000, requestsRemaining: 700, requestsLimit: 800 },
      { at: "2026-12-09T11:05:00.000Z", pointsUsed: 320, pointsMax: 9000, requestsRemaining: null, requestsLimit: null },
    ] },
    { bucket: "warcraftlogs:user", samples: [
      { at: "2026-12-09T11:00:00.000Z", pointsUsed: 5, pointsMax: 3600, requestsRemaining: null, requestsLimit: null },
    ] },
  ]);
});
