import { normalizeSlug } from "./forever-armory";
import { raidBossKey, raidEncounter } from "./forever-raid-catalog";

// Raid kills from Warcraft Logs. Pure, so it can be tested against captured reports.

/** The parts of a report the worker asks for. Fight times are milliseconds from the report's start. */
export interface LogReportPayload {
  startTime: number;
  fights: { id: number; encounterID: number; endTime: number; friendlyPlayers: (number | null)[] | null }[] | null;
  masterData: { actors: { id: number; name: string }[] | null } | null;
}
export interface LogPlayer { slug: string; guildSlug?: string | null }
export interface LogKill { report: string; fight: number; bossKey: string; at: Date; players: LogPlayer[] }

/** Warcraft Logs shows Forever characters by full name, as Blizzard does; names are unique in the region. */
function playerSlug(name: string): string | null {
  try { return normalizeSlug(name.trim().replace(/\s+/g, "-")); } catch { return null; }
}

/** Every player in the report, and its raid boss kills with the players in each fight. `fights` must hold kills only. */
export function parseLogReport(code: string, report: LogReportPayload, now = Date.now()): { players: string[]; kills: LogKill[] } {
  const slugs = new Map((report.masterData?.actors ?? []).flatMap(actor => {
    const slug = playerSlug(actor.name);
    return slug ? [[actor.id, slug] as const] : [];
  }));
  const kills = (report.fights ?? []).flatMap(fight => {
    const encounter = raidEncounter(fight.encounterID), at = report.startTime + fight.endTime;
    // A logger's clock can be wrong; a kill from the future is not a usable time.
    if (!encounter || at > now + 5 * 60_000) return [];
    const players = [...new Set((fight.friendlyPlayers ?? []).flatMap(id => (id !== null && slugs.get(id)) || []))];
    return players.length ? [{ report: code, fight: fight.id, bossKey: raidBossKey(encounter.raid, encounter.boss), at: new Date(at),
      players: players.map(slug => ({ slug })) }] : [];
  });
  return { players: [...new Set(slugs.values())], kills };
}

/** One kill, however many raiders logged it. */
export interface MergedLogKill { bossKey: string; at: number; players: Map<string, string | null>; report: string; fight: number }

// Log times come from each raider's own computer: two logs of one kill have been two minutes apart.
export const LOG_CLOCK_MARGIN = 15 * 60_000;
/**
 * Joins logs of the same kill: the same boss within the margin, sharing at least half of the smaller group. Raid
 * lockouts rule out a second kill by the same players that soon, and two groups of one guild share no players.
 * The earliest log gives the time.
 */
export function mergeLogKills(kills: readonly LogKill[]): MergedLogKill[] {
  const merged: MergedLogKill[] = [], latest = new Map<string, MergedLogKill[]>();
  for (const kill of [...kills].sort((a, b) => a.at.getTime() - b.at.getTime() || a.report.localeCompare(b.report))) {
    const at = kill.at.getTime();
    const open = (latest.get(kill.bossKey) ?? []).filter(group => at - group.at <= LOG_CLOCK_MARGIN);
    const same = open.find(group => kill.players.filter(player => group.players.has(player.slug)).length * 2 >= Math.min(kill.players.length, group.players.size));
    if (same) for (const player of kill.players) same.players.set(player.slug, same.players.get(player.slug) ?? player.guildSlug ?? null);
    else {
      const group = { bossKey: kill.bossKey, at, players: new Map(kill.players.map(player => [player.slug, player.guildSlug ?? null])),
        report: kill.report, fight: kill.fight };
      merged.push(group); open.push(group);
    }
    latest.set(kill.bossKey, open);
  }
  return merged;
}
