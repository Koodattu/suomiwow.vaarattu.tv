import { randomUUID } from "node:crypto";
import logger from "../../utils/logger";
import rateLimitService from "../../services/rate-limit.service";
import warcraftLogsService from "../../services/warcraftlogs.service";
import { creditedGuild } from "./forever-details";
import { FOREVER_RAIDS, raidEncounter } from "./forever-raid-catalog";
import { parseLogReport, type LogReportPayload } from "./forever-log-kills";
import { buildForeverRaids } from "./forever-raids";
import { ForeverLogGuild, ForeverLogKill, ForeverLogReport } from "./forever-details.models";
import { ForeverCharacter, ForeverGuild, ForeverWorker } from "./forever.models";

// Reads our guilds' raid logs from Warcraft Logs' Forever site, which dates each boss kill and names everyone in it;
// Blizzard shows most kills only after the players log out, and without a time.
//
// Only the logs of our own guilds with enough level 60s to raid are read, so the cost follows their number and not how many
// log in Europe.
// A guild's logs are found under the Warcraft Logs guild of the same name and ruleset. Some log under the page they had in
// Classic, under another name, or as a player's personal log. So when Blizzard shows a guild's kill that no log explains,
// the logs of its namesakes on Classic realms and the recent logs of its raiders there are looked up. Wherever a guild's
// raid was logged, that Warcraft Logs guild, or the player whose personal log it was, is listed from then on.
//
// The hourly points are shared with the retail guild updates. Roughly: a name lookup 0.03 points, one guild's list of
// reports 1, one player's less, one character's 1, reading a report 2, or 1 for its kills alone, and one guild's world
// ranks 1.5.
const INTERVAL = 15_000;
const MINUTE = 60_000, HOUR = 60 * MINUTE;
const MATCH_INTERVAL = 10 * MINUTE;
const NAMES_PER_REQUEST = 100;
const GUILDS_PER_TURN = 25;
// One guild can have many WCL pages and uploaders. At 500 complexity per
// 100-report list, 90 lists leave room below the 50,000 per-query limit.
const REPORT_LISTS_PER_REQUEST = 90;
const READS_PER_TURN = 5;
const LIST_INTERVAL = 10 * MINUTE;
// Without new events for this long, a report is taken as finished.
const SETTLED = 30 * MINUTE;
const SEARCH_INTERVAL = 10 * MINUTE;
// Logs are often uploaded hours after the raid, so an unexplained kill is searched for again, waiting twice as long each time.
const SEARCH_AGAIN = HOUR;
// A whole raid: those who were there may have raided in several groups, only one of which logged.
const SEARCHED_RAIDERS = 40;
const SEARCHES_PER_TURN = 5;
const RANKS_INTERVAL = HOUR;
const CATALOG_INTERVAL = 24 * HOUR;
const RECOVERY_INTERVAL = 5 * MINUTE;
/** This many of those raiders must share a report for it to be read as their guild's raid. */
const SHARED_BY = 3;
const MAX_FAILURES = 5;
const LEASE = 10 * MINUTE;
/** Points left for everything else; below this the worker waits for the next hour. */
const MIN_CAPACITY = 0.3;
const RANKED_RAIDS = FOREVER_RAIDS.flatMap(({ key, zone }) => zone ? [{ key, zone }] : []);
const RAID_ZONES = new Set(RANKED_RAIDS.map(raid => raid.zone));
const ENCOUNTERS = FOREVER_RAIDS.flatMap(raid => raid.bosses.flatMap(boss => boss.encounter ? [boss.encounter] : []));
const OPENED = Math.min(...FOREVER_RAIDS.flatMap(raid => raid.opensAt ? [Date.parse(raid.opensAt)] : []));

/** The smallest raids take ten players. */
const MIN_LEVEL_60 = 10;
const RAIDING_GUILDS = { region: "eu", status: "approved", hidden: { $ne: true },
  $expr: { $gte: [{ $size: { $filter: { input: { $ifNull: ["$roster", []] }, cond: { $eq: ["$$this.level", 60] } } } }, MIN_LEVEL_60] } } as const;

export interface ListedReport { code: string; endTime: number; zone: { id: number } | null }
export interface LoggedName { name: string; ruleset: string }
export interface WorldRank { raid: string; rank: number }
export interface LogsSource {
  encounters: () => Promise<{ zone: number; id: number; name: string }[]>;
  /** The Warcraft Logs guild with each name, if there is one. */
  guildIds: (guilds: LoggedName[]) => Promise<(number | null)[]>;
  /** Each guild's reports, most recently updated first. */
  guildReports: (ids: number[]) => Promise<ListedReport[][]>;
  /** The personal logs of each Warcraft Logs user, most recently updated first. */
  uploaderReports: (ids: number[]) => Promise<ListedReport[][]>;
  /** Guilds of this name on the EU realms of Classic, whose pages can hold Forever logs too. */
  classicGuildIds: (name: string) => Promise<number[]>;
  /** Each character's recent reports. Logs filed under a Classic guild are missing from them. */
  characterReports: (characters: LoggedName[]) => Promise<ListedReport[][]>;
  report: (code: string) => Promise<LogReportPayload | null>;
  /** The encounters killed in a report, for half the points of reading it. */
  killed: (code: string) => Promise<number[]>;
  /** Each guild's world ranks, in the raids it has one in. */
  worldRanks: (ids: number[]) => Promise<WorldRank[][]>;
  /** Whether the shared hourly points leave room for this worker. */
  hasBudget: () => Promise<boolean>;
}
/** Warcraft Logs refused the request for lack of points; nothing is wrong with the report. */
export class LogsRateLimited extends Error {}

// Between them these know every Classic realm: "classic" the progressing and Anniversary ones, "vanilla" Era and Season of Discovery.
const CLASSIC_SITES = ["classic", "vanilla"] as const;
type Site = "forever" | typeof CLASSIC_SITES[number];
const tracking = (estimatedPoints: number, site: Site = "forever") => ({ site, estimatedPoints, sampleRateLimit: true,
  onRateLimit: (): never => { throw new LogsRateLimited("Warcraft Logs points used up"); } });
/** Asks for the same thing about many guilds or characters in one request. */
async function each<T>(root: string, fields: string[], estimatedPoints: number, site?: Site): Promise<(T | null)[]> {
  if (!fields.length) return [];
  const data = await warcraftLogsService.query<Record<string, Record<string, T | null>>>(
    `{ ${root} { ${fields.map((field, index) => `n${index}: ${field}`).join(" ")} } }`, {}, false, 2, tracking(estimatedPoints, site));
  return fields.map((_, index) => data[root][`n${index}`] ?? null);
}
/** Warcraft Logs' Forever servers are the rulesets ("Roleplay PvP" is "roleplay-pvp"). */
const identity = ({ name, ruleset }: LoggedName) =>
  `name: ${JSON.stringify(name)}, serverSlug: ${JSON.stringify(ruleset.toLowerCase().replace(/\s+/g, "-"))}, serverRegion: "eu"`;
const classicRealms = new Map<Site, string[]>();
async function euRealms(site: Site): Promise<string[]> {
  const known = classicRealms.get(site);
  if (known) return known;
  const { worldData } = await warcraftLogsService.query<{ worldData: { regions: { slug: string; servers: { data: { slug: string }[] } }[] } }>(
    "{ worldData { regions { slug servers(limit: 100) { data { slug } } } } }", {}, false, 2, tracking(3, site));
  const realms = worldData.regions.find(region => region.slug.toLowerCase() === "eu")?.servers.data.map(server => server.slug) ?? [];
  classicRealms.set(site, realms);
  return realms;
}
const REPORTS = "data { code endTime zone { id } }";
async function listReports(source: "guildID" | "userID", ids: number[]): Promise<ListedReport[][]> {
  const lists: ListedReport[][] = [];
  for (let start = 0; start < ids.length; start += REPORT_LISTS_PER_REQUEST) {
    const batch = ids.slice(start, start + REPORT_LISTS_PER_REQUEST);
    const reports = await each<{ data: ListedReport[] }>("reportData",
      batch.map(id => `reports(${source}: ${id}, limit: 100) { ${REPORTS} }`), source === "guildID" ? batch.length + 1 : 2);
    for (const list of reports) lists.push(list?.data ?? []);
  }
  return lists;
}

const warcraftLogs: LogsSource = {
  async encounters() {
    const zones = await each<{ id: number; encounters: { id: number; name: string }[] }>("worldData",
      RANKED_RAIDS.map(({ zone }) => `zone(id: ${zone}) { id encounters { id name } }`), RANKED_RAIDS.length);
    if (zones.some(zone => !zone?.encounters?.length)) throw new Error("Incomplete Forever raid catalog");
    return zones.flatMap(zone => zone!.encounters.map(boss => ({ zone: zone!.id, ...boss })));
  },
  async guildIds(guilds) {
    return (await each<{ id: number }>("guildData", guilds.map(guild => `guild(${identity(guild)}) { id }`), 4)).map(guild => guild?.id ?? null);
  },
  guildReports: ids => listReports("guildID", ids),
  uploaderReports: ids => listReports("userID", ids),
  async classicGuildIds(name) {
    const ids = new Set<number>();
    for (const site of CLASSIC_SITES) {
      const guilds = await each<{ id: number }>("guildData", (await euRealms(site)).map(realm =>
        `guild(name: ${JSON.stringify(name)}, serverSlug: ${JSON.stringify(realm)}, serverRegion: "eu") { id }`), 3, site);
      for (const guild of guilds) if (guild) ids.add(guild.id);
    }
    return [...ids];
  },
  async characterReports(characters) {
    return (await each<{ recentReports: { data: ListedReport[] } | null }>("characterData",
      characters.map(character => `character(${identity(character)}) { recentReports(limit: 10) { ${REPORTS} } }`), characters.length + 1))
      .map(character => character?.recentReports?.data ?? []);
  },
  async report(code) {
    const { reportData } = await warcraftLogsService.query<{ reportData: { report: LogReportPayload | null } }>(
      `query($code: String) { reportData { report(code: $code) { startTime guild { id } owner { id }
        fights(killType: Kills) { id encounterID endTime friendlyPlayers } masterData { actors(type: "Player") { id name } } } } }`,
      { code }, false, 2, tracking(3));
    return reportData.report;
  },
  async killed(code) {
    const { reportData } = await warcraftLogsService.query<{ reportData: { report: { fights: { encounterID: number }[] | null } | null } }>(
      `query($code: String) { reportData { report(code: $code) { fights(killType: Kills) { encounterID } } } }`, { code }, false, 2, tracking(2));
    return (reportData.report?.fights ?? []).map(fight => fight.encounterID);
  },
  async worldRanks(ids) {
    type Ranking = { progress: { worldRank: { number: number } | null } | null } | null;
    const zones = RANKED_RAIDS.map(({ zone }) => `z${zone}: zoneRanking(zoneId: ${zone}) { progress { worldRank { number } } }`).join(" ");
    return (await each<Record<string, Ranking>>("guildData", ids.map(id => `guild(id: ${id}) { ${zones} }`), Math.ceil(ids.length * 1.5)))
      .map(guild => RANKED_RAIDS.flatMap(({ key, zone }) => {
        const rank = guild?.[`z${zone}`]?.progress?.worldRank?.number;
        return rank ? [{ raid: key, rank }] : [];
      }));
  },
  async hasBudget() {
    await rateLimitService.refreshSharedState("client");
    return rateLimitService.canProceedBackground("client")
      && rateLimitService.getBackgroundCapacity("client") >= rateLimitService.getStatus("client").pointsMax * MIN_CAPACITY;
  },
};

type Save = (update: object) => Promise<unknown>;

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
    const save: Save = update => ForeverWorker.updateOne({ _id: "logs", leaseToken: token }, update);
    const due = (last: Date | null | undefined, interval: number) => !last || now.getTime() - last.getTime() >= interval;
    let nextRequestAt = now;
    try {
      if (!await this.source.hasBudget()) { nextRequestAt = new Date(now.getTime() + 5 * MINUTE); return; }
      if (due(lease.logGuildsMatchedAt, MATCH_INTERVAL)) {
        await this.matchGuilds(now);
        await save({ $set: { logGuildsMatchedAt: now } });
      }
      await this.listGuilds(now);
      for (const report of await ForeverLogReport.find({ nextReadAt: { $type: "date", $lte: now } }).sort({ nextReadAt: 1, _id: 1 }).limit(READS_PER_TURN).lean()) {
        await this.readReport(report);
      }
      // Reading first leaves fewer kills unexplained.
      if (due(lease.logsSearchedAt, SEARCH_INTERVAL) && !await ForeverLogReport.exists({ nextReadAt: { $type: "date", $lte: now } })) {
        await this.searchUnlogged(now);
        await save({ $set: { logsSearchedAt: now } });
      }
      if (due(lease.logRanksReadAt, RANKS_INTERVAL)) {
        // Marked first: ranks that cannot be read wait for the next hour instead of holding up the logs.
        await save({ $set: { logRanksReadAt: now } });
        await this.readWorldRanks();
      }
      if (due(lease.logCatalogCheckedAt, CATALOG_INTERVAL) && await this.source.hasBudget()) {
        await save({ $set: { logCatalogCheckedAt: now } });
        const unknown = (await this.source.encounters()).filter(boss => boss.id > 0 && raidEncounter(boss.id)?.raid.zone !== boss.zone);
        for (const boss of unknown) if (!lease.logUnknownEncounters?.includes(boss.id)) {
          logger.warn(`[Forever] New Warcraft Logs encounter in zone ${boss.zone}: ${boss.name} (${boss.id}). Review the raid catalog.`);
        }
        await save({ $set: { logUnknownEncounters: unknown.map(boss => boss.id) } });
      }
      if (due(lease.logRecoveryCheckedAt, RECOVERY_INTERVAL) && !await ForeverLogReport.exists({ nextReadAt: { $type: "date", $lte: now } })) {
        if (!lease.logRecoveryCheckedAt) {
          // Before we recorded unrecognized IDs, only reports with Sonya are known candidates for Umbrinoth.
          const sonya = await ForeverLogKill.distinct("report", { bossKey: "barrow-deeps:sonya darkhallow" });
          const known = await ForeverLogKill.distinct("report", { bossKey: "barrow-deeps:umbrinoth" });
          await ForeverLogReport.updateMany({ _id: { $in: sonya, $nin: known }, unmappedEncounters: null, nextReadAt: null, failures: 0 },
            { $set: { recoverAt: now } });
        }
        await save({ $set: { logRecoveryCheckedAt: now } });
        const report = await ForeverLogReport.findOne({ nextReadAt: null, failures: { $lt: MAX_FAILURES },
          $or: [{ recoverAt: { $lte: now } }, { recoverAt: null, unmappedEncounters: { $in: ENCOUNTERS } }] }).sort({ _id: 1 }).lean();
        if (report && await this.source.hasBudget()) await this.readReport(report, true);
      }
      await save({ $set: { lastSuccessAt: new Date() }, $unset: { errorCode: 1 } });
    } catch (error) {
      nextRequestAt = new Date(Date.now() + 5 * MINUTE);
      await save({ $set: { errorCode: error instanceof LogsRateLimited ? "rate_limited" : "unavailable" } });
      if (!(error instanceof LogsRateLimited)) throw error;
    } finally {
      await save({ $max: { nextRequestAt }, $unset: { leaseToken: 1, leaseUntil: 1 } });
    }
  }

  /** Finds our guilds' namesakes on Warcraft Logs. A guild can create its page there at any time. */
  private async matchGuilds(now: Date) {
    const guilds = await ForeverGuild.find(RAIDING_GUILDS).select("slug name ruleset").lean();
    await ForeverLogGuild.deleteMany({ _id: { $nin: guilds.map(guild => guild.slug) } });
    const named = guilds.flatMap(guild => guild.ruleset ? [{ slug: guild.slug, name: guild.name, ruleset: guild.ruleset }] : []);
    for (let start = 0; start < named.length; start += NAMES_PER_REQUEST) {
      const batch = named.slice(start, start + NAMES_PER_REQUEST), ids = await this.source.guildIds(batch);
      for (const [index, guild] of batch.entries()) if (ids[index]) await this.follow(guild.slug, { ids: ids[index]! }, now);
    }
  }

  /** Lists a Warcraft Logs guild's reports, or a player's personal ones, for one of our guilds from now on. */
  private async follow(slug: string, source: { ids: number } | { uploaders: number }, now: Date) {
    await ForeverLogGuild.updateOne({ _id: slug }, { $setOnInsert: { _id: slug } }, { upsert: true });
    await ForeverLogGuild.updateOne({ _id: slug, $nor: [source] }, { $push: source, $set: { nextListAt: now } });
  }

  private async listGuilds(now: Date) {
    const guilds = await ForeverLogGuild.find({ nextListAt: { $type: "date", $lte: now } }).sort({ nextListAt: 1, _id: 1 }).limit(GUILDS_PER_TURN).lean();
    const ids = [...new Set(guilds.flatMap(guild => guild.ids))], uploaders = [...new Set(guilds.flatMap(guild => guild.uploaders ?? []))];
    if (ids.length) await this.saveListed((await this.source.guildReports(ids)).flat(), now.getTime());
    if (uploaders.length) await this.saveListed((await this.source.uploaderReports(uploaders)).flat(), now.getTime());
    await ForeverLogGuild.updateMany({ _id: { $in: guilds.map(guild => guild._id) } }, { $set: { nextListAt: new Date(now.getTime() + LIST_INTERVAL) } });
  }

  private async readWorldRanks() {
    const guilds = await ForeverLogGuild.find({ "ids.0": { $exists: true } }).select("ids").sort({ _id: 1 }).lean();
    for (let start = 0; start < guilds.length; start += GUILDS_PER_TURN) {
      const batch = guilds.slice(start, start + GUILDS_PER_TURN), ids = [...new Set(batch.flatMap(guild => guild.ids))];
      const ranks = new Map((await this.source.worldRanks(ids)).map((ranks, index) => [ids[index], ranks]));
      await ForeverLogGuild.bulkWrite(batch.map(guild => {
        // A guild can log under several pages; the one followed first counts where more than one has a rank.
        const worldRanks = RANKED_RAIDS.flatMap(({ key }) => guild.ids.flatMap(id => ranks.get(id)!.filter(entry => entry.raid === key)).slice(0, 1));
        return { updateOne: { filter: { _id: guild._id }, update: { $set: { worldRanks } } } };
      }), { ordered: false });
    }
  }

  /** Looks for the logs of guild kills that only Blizzard shows, under the guild's old pages and through the raiders who were there. */
  private async searchUnlogged(now: Date) {
    const unlogged = Object.entries((await buildForeverRaids()).unlogged);
    const searched = new Map((await ForeverLogGuild.find({ _id: { $in: unlogged.map(([slug]) => slug) } }).lean()).map(guild => [guild._id, guild]));
    const names = new Map((await ForeverGuild.find({ ...RAIDING_GUILDS, slug: { $in: unlogged.map(([slug]) => slug) } }).select("slug name").lean()).map(guild => [guild.slug, guild.name]));
    const isNew = (slug: string, bosses: string[]) => bosses.some(boss => !searched.get(slug)?.searchedFor.includes(boss));
    const due = unlogged.filter(([slug, { bosses }]) => {
      if (!names.has(slug)) return false;
      const { searchedAt, searchingSince } = searched.get(slug) ?? {};
      if (!searchedAt || isNew(slug, bosses)) return true;
      const searchedFor = searchedAt.getTime() - (searchingSince ?? searchedAt).getTime();
      return now.getTime() - searchedAt.getTime() >= Math.max(SEARCH_AGAIN, searchedFor);
    }).slice(0, SEARCHES_PER_TURN);
    for (const [slug, { bosses, raiders }] of due) {
      const namesakes = searched.get(slug)?.namesakes ?? await this.source.classicGuildIds(names.get(slug)!);
      if (namesakes.length) await this.saveListed((await this.source.guildReports(namesakes)).flat(), now.getTime());
      const characters = (await ForeverCharacter.find({ region: "eu", status: "tracked", slug: { $in: raiders }, ruleset: { $type: "string" } }).select("name ruleset")
        .sort({ slug: 1 }).limit(SEARCHED_RAIDERS).lean()).flatMap(character => character.name ? [{ name: character.name, ruleset: character.ruleset! }] : []);
      const shared = new Map<string, { report: ListedReport; raiders: number }>();
      for (const reports of await this.source.characterReports(characters)) for (const report of reports) {
        shared.set(report.code, { report, raiders: (shared.get(report.code)?.raiders ?? 0) + 1 });
      }
      await this.saveListed([...shared.values()].filter(entry => entry.raiders >= SHARED_BY).map(entry => entry.report), now.getTime());
      const searchingSince = isNew(slug, bosses) ? now : searched.get(slug)?.searchingSince ?? now;
      await ForeverLogGuild.updateOne({ _id: slug }, { $set: { searchedAt: now, searchingSince, searchedFor: bosses, namesakes } }, { upsert: true });
    }
  }

  /** Schedules reports that are new or have grown: raids at once, others when they have ended. */
  private async saveListed(listed: ListedReport[], now: number) {
    // One log can run for a whole day of dungeons and raids, so what counts is when it ended.
    const reports = listed.filter(report => report.endTime > OPENED);
    const stored = new Map((await ForeverLogReport.find({ _id: { $in: reports.map(report => report.code) } }).lean()).map(report => [report._id, report]));
    const writes = reports.flatMap(report => {
      const known = stored.get(report.code);
      if (known && known.endTime.getTime() >= report.endTime) return [];
      const raid = !!report.zone && RAID_ZONES.has(report.zone.id);
      return [{ updateOne: { filter: { _id: report.code }, update: { $set: { raid, endTime: new Date(report.endTime), failures: 0,
        nextReadAt: new Date(raid ? now : Math.max(now, report.endTime + SETTLED)) } }, upsert: true } }];
    });
    if (writes.length) await ForeverLogReport.bulkWrite(writes, { ordered: false });
  }

  private async readReport(report: { _id: string; raid: boolean; endTime: Date; failures?: number | null }, recovery = false) {
    // Events that arrive while this runs move `endTime` in the next listing, which schedules another read.
    const done = { _id: report._id, endTime: report.endTime };
    let payload: LogReportPayload | null;
    let encounters: number[] = [];
    try {
      // A raid logged together with dungeons can be filed under them, but most such reports hold no raid boss.
      if (!report.raid && !recovery) encounters = await this.source.killed(report._id);
      const read = recovery || report.raid || encounters.some(encounter => raidEncounter(encounter));
      payload = read ? await this.source.report(report._id) : null;
      if (recovery && !payload?.fights) throw new Error("Historical report unavailable");
      if (payload?.fights) encounters = payload.fights.map(fight => fight.encounterID);
    } catch (error) {
      if (error instanceof LogsRateLimited) throw error;
      // Deleted or made private since it was listed, or the site failed: try a few times, then let it go.
      const failures = (report.failures ?? 0) + 1;
      logger.warn(`[Forever] Warcraft Logs report ${report._id} could not be read (${failures}/${MAX_FAILURES}): ${error instanceof Error ? error.message : error}`);
      await ForeverLogReport.updateOne(done, { $set: { failures,
        [recovery ? "recoverAt" : "nextReadAt"]: failures >= MAX_FAILURES ? null : new Date(Date.now() + 10 * MINUTE * 2 ** failures) } });
      return;
    }
    const readAt = new Date(), kills = payload ? parseLogReport(report._id, payload, readAt.getTime()) : [];
    const guildOf = new Map((await ForeverCharacter.find({ region: "eu", status: "tracked", slug: { $in: [...new Set(kills.flatMap(kill => kill.players.map(player => player.slug)))] } })
      .select("slug guild.slug").lean()).map(character => [character.slug, character.guild?.slug ?? null]));
    for (const kill of kills) kill.players = kill.players.map(({ slug }) => ({ slug, ...(guildOf.get(slug) ? { guildSlug: guildOf.get(slug)! } : {}) }));
    // A kill never changes, so a later read keeps the guilds its players had when it was first seen.
    if (kills.length) await ForeverLogKill.bulkWrite(kills.map(({ report: code, fight, ...kill }) => ({ updateOne: { filter: { report: code, fight },
      update: { $setOnInsert: kill }, upsert: true } })), { ordered: false });
    const source = payload?.guild ? { ids: payload.guild.id } : payload?.owner ? { uploaders: payload.owner.id } : null;
    if (source) for (const slug of new Set(kills.map(kill => creditedGuild(kill.players.map(player => ({ guildSlug: player.guildSlug ?? null })), kill.players.length)))) {
      if (slug && await ForeverGuild.exists({ ...RAIDING_GUILDS, slug })) await this.follow(slug, source, readAt);
    }
    const unmappedEncounters = [...new Set(encounters.filter(id => id > 0 && !raidEncounter(id)))];
    await ForeverLogReport.updateOne(done, { $set: { readAt, unmappedEncounters, nextReadAt: null, recoverAt: null, failures: 0 } });
  }
}

export default new ForeverLogsRunner();
