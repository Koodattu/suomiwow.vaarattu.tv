import { randomUUID } from "node:crypto";
import logger from "../../utils/logger";
import rateLimitService from "../../services/rate-limit.service";
import warcraftLogsService from "../../services/warcraftlogs.service";
import { FOREVER_RAIDS } from "./forever-raid-catalog";
import { parseLogReport, type LogReportPayload } from "./forever-log-kills";
import { ForeverLogKill, ForeverLogReport } from "./forever-details.models";
import { ForeverCharacter, ForeverWorker } from "./forever.models";

// Reads public raid reports from Warcraft Logs' Forever site, which dates each boss kill and names everyone in it;
// Blizzard shows most kills only after the players log out, and without a time. Few guilds here have claimed a guild
// page there, so reports are matched by character instead of by guild: every ten minutes the site's recently updated
// reports are listed, and the EU ones are read for our characters.
//
// The hourly points are shared with the retail guild updates. Listing costs up to two points per hundred reports and
// reading one report about two. Asking for fights in the list would cost several points per report, so it never does.
const INTERVAL = 15_000;
const MINUTE = 60_000, HOUR = 60 * MINUTE;
const LIST_INTERVAL = 10 * MINUTE;
const READS_PER_TURN = 5;
// Listing starts over this far before the last one, so clock differences hide no report.
const LIST_OVERLAP = 5 * MINUTE;
// After a longer gap (or on the first run) reports are listed by start time instead, one slice per turn.
const CATCH_UP_AFTER = 2 * HOUR;
const CATCH_UP_SLICE = 30 * MINUTE;
// A raid can have been logged for this long before the gap began.
const CATCH_UP_LEAD = 4 * HOUR;
// Warcraft Logs refuses to go further into any list. The site's busiest hours hold far more reports than this.
const MAX_PAGES = 25;
// Without new events for this long, a report is taken as finished.
const SETTLED = 30 * MINUTE;
// A live raid without our characters is looked at again this often: they may not have been in combat yet.
const RECHECK = HOUR;
const MAX_FAILURES = 5;
const LEASE = 10 * MINUTE;
/** Points left for everything else; below this the worker waits for the next hour. */
const MIN_CAPACITY = 0.3;
const RAID_ZONES = new Set([3001, 3002, 3003]);
const opened = Math.min(...FOREVER_RAIDS.flatMap(raid => raid.opensAt ? [Date.parse(raid.opensAt)] : []));

export interface ListedReport { code: string; endTime: number; region: { slug: string } | null; zone: { id: number } | null }
export interface LogsSource {
  list: (page: number, between?: { start: number; end: number }) => Promise<{ reports: ListedReport[]; more: boolean }>;
  report: (code: string) => Promise<LogReportPayload | null>;
  /** Whether the shared hourly points leave room for this worker. */
  hasBudget: () => Promise<boolean>;
}
/** Warcraft Logs refused the request for lack of points; nothing is wrong with the report. */
export class LogsRateLimited extends Error {}

const tracking = (estimatedPoints: number) => ({ site: "forever" as const, estimatedPoints, sampleRateLimit: true,
  onRateLimit: (): never => { throw new LogsRateLimited("Warcraft Logs points used up"); } });
const warcraftLogs: LogsSource = {
  async list(page, between) {
    const { reportData: { reports } } = await warcraftLogsService.query<{ reportData: { reports: { data: ListedReport[]; has_more_pages: boolean } } }>(
      `query($page: Int, $start: Float, $end: Float) { reportData { reports(limit: 100, page: $page, startTime: $start, endTime: $end) {
        has_more_pages data { code endTime region { slug } zone { id } } } } }`,
      { page, start: between?.start, end: between?.end }, false, 2, tracking(2));
    return { reports: reports.data, more: reports.has_more_pages };
  },
  async report(code) {
    const { reportData } = await warcraftLogsService.query<{ reportData: { report: LogReportPayload | null } }>(
      `query($code: String) { reportData { report(code: $code) { startTime
        fights(killType: Kills) { id encounterID endTime friendlyPlayers } masterData { actors(type: "Player") { id name } } } } }`,
      { code }, false, 2, tracking(3));
    return reportData.report;
  },
  async hasBudget() {
    await rateLimitService.refreshSharedState("client");
    return rateLimitService.canProceedBackground("client")
      && rateLimitService.getBackgroundCapacity("client") >= rateLimitService.getStatus("client").pointsMax * MIN_CAPACITY;
  },
};

type StoredReport = { raid: boolean; endTime: Date; readAt?: Date | null; followed?: boolean | null };
/** When a report that has grown should be read: at once for our raids and new raids, otherwise when it is finished. */
export function nextLogRead(report: StoredReport, now: number): Date {
  if (report.followed || (report.raid && !report.readAt)) return new Date(now);
  const finished = report.endTime.getTime() + SETTLED;
  const recheck = report.raid && report.readAt ? report.readAt.getTime() + RECHECK : Infinity;
  return new Date(Math.max(now, Math.min(finished, recheck)));
}

export class ForeverLogsRunner {
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  constructor(private readonly source: LogsSource = warcraftLogs) {}

  start() {
    if (this.timer || !process.env.WCL_CLIENT_ID || !process.env.WCL_CLIENT_SECRET) return;
    const poll = () => {
      if (this.active) return;
      this.active = this.tick().catch(error => { logger.error("[Forever] Warcraft Logs check failed", error); })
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
      _id: "logs", nextRequestAt: { $lte: now }, $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
    }, { $set: { leaseToken: token, leaseUntil: new Date(now.getTime() + LEASE), lastTickAt: now } });
    if (!lease) return;
    let nextRequestAt = now;
    try {
      if (!await this.source.hasBudget()) { nextRequestAt = new Date(now.getTime() + 5 * MINUTE); return; }
      const listedAt = lease.logsListedAt?.getTime();
      const save = (update: object) => ForeverWorker.updateOne({ _id: "logs", leaseToken: token }, update);
      if (lease.logsCatchUp) await this.catchUp(lease.logsCatchUp, save);
      else if (!listedAt || now.getTime() - listedAt >= LIST_INTERVAL) {
        const since = listedAt ?? opened;
        if (now.getTime() - since <= CATCH_UP_AFTER && await this.listNewest(since, now.getTime())) await save({ $set: { logsListedAt: now } });
        else await this.catchUp({ from: new Date(since - CATCH_UP_LEAD), startedAt: now }, save);
      }
      const due = await ForeverLogReport.find({ nextReadAt: { $type: "date", $lte: now } }).sort({ raid: -1, nextReadAt: 1, _id: 1 }).limit(READS_PER_TURN).lean();
      for (const report of due) await this.readReport(report);
      await ForeverWorker.updateOne({ _id: "logs", leaseToken: token }, { $set: { lastSuccessAt: new Date() }, $unset: { errorCode: 1 } });
    } catch (error) {
      nextRequestAt = new Date(Date.now() + 5 * MINUTE);
      await ForeverWorker.updateOne({ _id: "logs", leaseToken: token }, { $set: { errorCode: error instanceof LogsRateLimited ? "rate_limited" : "unavailable" } });
      if (!(error instanceof LogsRateLimited)) throw error;
    } finally {
      await ForeverWorker.updateOne({ _id: "logs", leaseToken: token }, { $max: { nextRequestAt }, $unset: { leaseToken: 1, leaseUntil: 1 } });
    }
  }

  /** Lists reports updated since `since`. False when there are too many to reach them all this way. */
  private async listNewest(since: number, now: number): Promise<boolean> {
    // The most recently updated reports come first, and none can end after its last update. So a page where
    // every report ended before the last listing has nothing new, and neither have the pages after it.
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { reports, more } = await this.source.list(page);
      await this.saveListed(reports, now);
      if (!more || reports.every(report => report.endTime < since - LIST_OVERLAP)) return true;
    }
    return false;
  }

  /** Lists the next slice of a catch-up and saves how far it got, so running out of points loses no progress. */
  private async catchUp({ from, startedAt }: { from: Date; startedAt: Date }, save: (update: object) => Promise<unknown>) {
    const end = from.getTime() + CATCH_UP_SLICE;
    await this.listBetween(from.getTime(), end);
    // Reports updated while this ran are found by the next ordinary listing, which goes back to its start.
    await save(end < startedAt.getTime() ? { $set: { logsCatchUp: { from: new Date(end), startedAt } } }
      : { $set: { logsListedAt: startedAt }, $unset: { logsCatchUp: 1 } });
  }

  /** Lists every report that started between two times, halving the time until it fits in the pages allowed. */
  private async listBetween(start: number, end: number): Promise<void> {
    if (end - start > MINUTE && (await this.source.list(MAX_PAGES, { start, end })).more) {
      const middle = Math.floor((start + end) / 2);
      await this.listBetween(start, middle);
      return this.listBetween(middle, end);
    }
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { reports, more } = await this.source.list(page, { start, end });
      await this.saveListed(reports, Date.now());
      if (!more) return;
    }
  }

  /** Schedules EU reports that are new or have grown since they were last listed. */
  private async saveListed(listed: ListedReport[], now: number) {
    const reports = listed.filter(report => report.region?.slug?.toLowerCase() === "eu" && report.endTime > opened);
    const stored = new Map((await ForeverLogReport.find({ _id: { $in: reports.map(report => report.code) } }).lean()).map(report => [report._id, report]));
    const writes = reports.flatMap(report => {
      const known = stored.get(report.code), endTime = new Date(report.endTime);
      if (known && known.endTime.getTime() >= report.endTime) return [];
      const raid = !!report.zone && RAID_ZONES.has(report.zone.id);
      const nextReadAt = nextLogRead({ raid, endTime, readAt: known?.readAt, followed: known?.followed }, now);
      return [{ updateOne: { filter: { _id: report.code }, update: { $set: { raid, endTime, nextReadAt, failures: 0 } }, upsert: true } }];
    });
    if (writes.length) await ForeverLogReport.bulkWrite(writes, { ordered: false });
  }

  private async readReport(report: { _id: string; raid: boolean; endTime: Date; failures?: number | null }) {
    // Events that arrive while this runs move `endTime` in the next listing, which schedules another read.
    const done = { _id: report._id, endTime: report.endTime };
    let payload: LogReportPayload | null;
    try { payload = await this.source.report(report._id); }
    catch (error) {
      if (error instanceof LogsRateLimited) throw error;
      // Deleted or made private since it was listed, or the site failed: try a few times, then let it go.
      const failures = (report.failures ?? 0) + 1;
      logger.warn(`[Forever] Warcraft Logs report ${report._id} could not be read (${failures}/${MAX_FAILURES}): ${error instanceof Error ? error.message : error}`);
      await ForeverLogReport.updateOne(done, { $set: { failures, nextReadAt: failures >= MAX_FAILURES ? null : new Date(Date.now() + 10 * MINUTE * 2 ** failures) } });
      return;
    }
    const readAt = new Date();
    if (!payload) { await ForeverLogReport.updateOne(done, { $set: { readAt, nextReadAt: null } }); return; }
    const { players, kills } = parseLogReport(report._id, payload, readAt.getTime());
    const ours = new Map((await ForeverCharacter.find({ region: "eu", status: "tracked", slug: { $in: players } }).select("slug guild.slug").lean())
      .map(character => [character.slug, character.guild?.slug ?? null]));
    // A kill never changes, so a later read keeps the guilds its players had when it was first seen.
    if (kills.length) await ForeverLogKill.bulkWrite(kills.map(kill => ({ updateOne: { filter: { report: kill.report, fight: kill.fight },
      update: { $setOnInsert: { bossKey: kill.bossKey, at: kill.at, players: kill.players.map(player => ({ slug: player.slug,
        ...(ours.get(player.slug) ? { guildSlug: ours.get(player.slug)! } : {}) })) } }, upsert: true } })), { ordered: false });
    await ForeverLogReport.updateOne(done, { $set: { readAt, nextReadAt: null, failures: 0, followed: ours.size > 0 && (report.raid || kills.length > 0) } });
  }
}

export default new ForeverLogsRunner();
