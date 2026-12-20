import type { RaidCalendar, RaidCalendarGuild, RaidCalendarNight, RaidCalendarNightBoss } from "@/types";

export interface CalendarEntry {
  night: RaidCalendarNight;
  guild: RaidCalendarGuild;
}

export type GuildKey = Pick<RaidCalendarGuild, "name" | "realm" | "parent_guild">;

const helsinkiDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Helsinki", year: "numeric", month: "2-digit", day: "2-digit" });

/** Today as YYYY-MM-DD in Helsinki, the calendar's time zone. */
export const helsinkiToday = (now = new Date()) => helsinkiDate.format(now);

export function shiftMonth(month: string, offset: number): string {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber - 1 + offset, 1)).toISOString().slice(0, 7);
}

/** The dates of a month's page as Monday-first weeks, completed with days of the neighbouring months. */
export function calendarWeeks(month: string): string[][] {
  const [year, monthNumber] = month.split("-").map(Number);
  const leadingDays = (new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return Array.from({ length: Math.ceil((leadingDays + daysInMonth) / 7) }, (_, week) =>
    Array.from({ length: 7 }, (_, weekday) => new Date(Date.UTC(year, monthNumber - 1, week * 7 + weekday + 1 - leadingDays)).toISOString().slice(0, 10)));
}

export const isSameGuild = (a: GuildKey, b: GuildKey) => a.name === b.name && a.realm === b.realm;

/** The guild chosen in the page address, written as Realm/Name. */
export function parseGuildParam(value: string | null): GuildKey | null {
  const [realm, name] = value?.split("/") ?? [];
  return realm && name ? { realm, name } : null;
}

export const firstKillCount = (night: RaidCalendarNight) => night.bosses.filter((boss) => boss.firstKill).length;

/** A night's bosses with the most telling first: first kills, then the hardest difficulty, then the most pulls. */
export const bossesByImportance = (bosses: RaidCalendarNightBoss[]) =>
  bosses.toSorted((a, b) => Number(b.firstKill ?? false) - Number(a.firstKill ?? false) || b.difficulty - a.difficulty || b.pulls - a.pulls);

/** Each date's raid nights, for every guild or only the chosen one: first Mythic kills on top, then by guild name. */
export function entriesByDate(calendar: RaidCalendar, chosen?: GuildKey | null): Map<string, CalendarEntry[]> {
  const guilds = new Map(calendar.guilds.map((guild) => [guild._id, guild]));
  const days = new Map<string, CalendarEntry[]>();
  for (const night of calendar.nights) {
    const guild = guilds.get(night.guildId);
    if (!guild || (chosen && !isSameGuild(guild, chosen))) continue;
    const day = days.get(night.date);
    if (day) day.push({ night, guild });
    else days.set(night.date, [{ night, guild }]);
  }
  for (const day of days.values()) day.sort((a, b) => Number(firstKillCount(b.night) > 0) - Number(firstKillCount(a.night) > 0) || a.guild.name.localeCompare(b.guild.name, undefined, { sensitivity: "base" }));
  return days;
}

/** Relative weekday widths: the busiest weekday gets up to 2.5 times the room of a quiet one, so full days stay short. */
export function weekdayWeights(weeks: string[][], days: Map<string, CalendarEntry[]>): number[] {
  const busiest = Array.from({ length: 7 }, (_, weekday) => Math.max(...weeks.map((week) => days.get(week[weekday])?.length ?? 0)));
  const most = Math.max(...busiest);
  return busiest.map((count) => (most > 0 ? 1 + (1.5 * count) / most : 1));
}
