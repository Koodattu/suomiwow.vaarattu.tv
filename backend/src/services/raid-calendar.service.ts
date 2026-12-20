import Fight from "../models/Fight";
import Guild, { type IGuild } from "../models/Guild";
import Raid from "../models/Raid";
import { DIFFICULTIES, TRACKED_RAIDS } from "../config/guilds";
import { groupSortedPulls, pullStartTime, PULL_IDENTITY_PROJECTION, type PullIdentity } from "../utils/fight-deduplication";
import { getHelsinkiDateKey } from "../utils/helsinki-time";

const DAY_MS = 24 * 60 * 60 * 1000;
// Pulls after midnight belong to the evening the raid started on.
const RAID_DAY_START_MS = 6 * 60 * 60 * 1000;

export interface RaidNightBoss {
  id: number;
  difficulty: number;
  pulls: number;
  kills: number;
  firstKill?: true; // The guild's first Mythic kill of the boss
}

export interface RaidNight {
  guildId: string;
  date: string; // YYYY-MM-DD in Helsinki
  start: number;
  end: number;
  reportCode: string; // The report that recorded the most of the night
  bosses: RaidNightBoss[]; // In the order they were first pulled
}

const raidDate = (time: number) => getHelsinkiDateKey(new Date(time - RAID_DAY_START_MS));

/** The whole weeks, Monday to Sunday, that a month's calendar page shows. */
export function calendarRange(month: string): { first: string; last: string } {
  const [year, monthNumber] = month.split("-").map(Number);
  const first = new Date(Date.UTC(year, monthNumber - 1, 1));
  const last = new Date(Date.UTC(year, monthNumber, 0));
  first.setUTCDate(first.getUTCDate() - ((first.getUTCDay() + 6) % 7));
  last.setUTCDate(last.getUTCDate() + ((7 - last.getUTCDay()) % 7));
  return { first: first.toISOString().slice(0, 10), last: last.toISOString().slice(0, 10) };
}

/** Groups chronological recordings into one entry per guild and evening, counting each physical pull once. */
export async function collectRaidNights(recordings: AsyncIterable<PullIdentity>, range: { first: string; last: string }): Promise<RaidNight[]> {
  const nights = new Map<string, RaidNight & { recorded: Map<string, number> }>();

  for await (const group of groupSortedPulls(recordings)) {
    const [pull] = group;
    const start = pullStartTime(pull);
    if (!Number.isFinite(start)) continue;
    const date = raidDate(start);
    if (date < range.first || date > range.last) continue;

    const guildId = String(pull.guildId);
    const key = `${guildId}:${date}`;
    let night = nights.get(key);
    if (!night) nights.set(key, (night = { guildId, date, start, end: start, reportCode: pull.reportCode, bosses: [], recorded: new Map() }));
    night.start = Math.min(night.start, start);
    night.end = Math.max(night.end, start + pull.duration);
    for (const { reportCode } of group) night.recorded.set(reportCode, (night.recorded.get(reportCode) ?? 0) + 1);

    let boss = night.bosses.find((entry) => entry.id === pull.encounterID && entry.difficulty === pull.difficulty);
    if (!boss) night.bosses.push((boss = { id: pull.encounterID!, difficulty: pull.difficulty!, pulls: 0, kills: 0 }));
    boss.pulls += 1;
    if (pull.isKill) boss.kills += 1;
  }

  return [...nights.values()].map(({ recorded, ...night }) => ({
    ...night,
    reportCode: [...recorded].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0],
  }));
}

/** Marks the nights of each guild's first Mythic kills, as dated by its progress statistics. */
export function markFirstKills(nights: RaidNight[], guilds: Pick<IGuild, "_id" | "progress" | "lairProgress">[]): void {
  const firstKillDates = new Map<string, string>();
  for (const { _id, progress = [], lairProgress = [] } of guilds) {
    for (const raid of [...progress, ...lairProgress]) {
      if (raid.difficulty !== "mythic") continue;
      for (const { bossId, firstKillTime } of raid.bosses) {
        if (firstKillTime) firstKillDates.set(`${_id}:${bossId}`, raidDate(firstKillTime.getTime()));
      }
    }
  }
  for (const night of nights) {
    for (const boss of night.bosses) {
      if (boss.kills > 0 && boss.difficulty === DIFFICULTIES.MYTHIC && firstKillDates.get(`${night.guildId}:${boss.id}`) === night.date) boss.firstKill = true;
    }
  }
}

export async function getRaidCalendar(month: string) {
  const range = calendarRange(month);
  const raidFights = { zoneId: { $in: TRACKED_RAIDS }, difficulty: { $in: [DIFFICULTIES.NORMAL, DIFFICULTIES.HEROIC, DIFFICULTIES.MYTHIC] }, encounterID: { $gt: 0 } };
  // A day of padding covers the Helsinki offset and the late-night cutoff; collectRaidNights trims to the exact days.
  const recordings = Fight.find({
    ...raidFights,
    timestamp: { $gte: new Date(Date.parse(range.first) - DAY_MS), $lt: new Date(Date.parse(range.last) + 2 * DAY_MS) },
  })
    .select(PULL_IDENTITY_PROJECTION)
    .sort({ timestamp: 1 })
    .lean<PullIdentity[]>()
    .cursor();

  const killFields = ["difficulty", "bosses.bossId", "bosses.firstKillTime"];
  const guilds = await Guild.find()
    .select(["name", "realm", "parent_guild", "crest", "excludedRaidIds", ...killFields.map((field) => `progress.${field}`), ...killFields.map((field) => `lairProgress.${field}`)])
    .lean();
  const excludedRaids = new Map(guilds.map((guild) => [String(guild._id), new Set(guild.excludedRaidIds ?? [])]));
  async function* includedRecordings(): AsyncGenerator<PullIdentity> {
    for await (const fight of recordings as AsyncIterable<PullIdentity>) {
      const excluded = excludedRaids.get(String(fight.guildId));
      if (excluded && !excluded.has(fight.zoneId!)) yield fight;
    }
  }

  const [nights, firstFight] = await Promise.all([
    collectRaidNights(includedRecordings(), range),
    Fight.findOne(raidFights).sort({ timestamp: 1 }).select("timestamp").lean(),
  ]);

  markFirstKills(nights, guilds);
  const guildIds = new Set(nights.map((night) => night.guildId));
  const bossIds = new Set(nights.flatMap((night) => night.bosses.map((boss) => boss.id)));
  const raids = await Raid.find({ "bosses.id": { $in: [...bossIds] } }).select("bosses.id bosses.name bosses.iconUrl").lean();

  return {
    month,
    firstMonth: firstFight ? getHelsinkiDateKey(firstFight.timestamp).slice(0, 7) : month,
    guilds: guilds
      .filter((guild) => guildIds.has(String(guild._id)))
      .map(({ _id, name, realm, parent_guild, crest }) => ({ _id: String(_id), name, realm, parent_guild, crest })),
    bosses: raids.flatMap((raid) => raid.bosses.filter((boss) => bossIds.has(boss.id)).map(({ id, name, iconUrl }) => ({ id, name, iconUrl }))),
    nights,
  };
}
