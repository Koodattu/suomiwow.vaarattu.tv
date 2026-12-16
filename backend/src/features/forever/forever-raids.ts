import { creditedGuild, groupKills, type KillEntry, type RaidCriterionSeen, type StoredBoss } from "./forever-details";
import { accountGroups } from "./forever-accounts";
import { ForeverAccountSignal, ForeverCharacterDetail, ForeverLogGuild, ForeverLogKill } from "./forever-details.models";
import { LOG_CLOCK_MARGIN, mergeLogKills, type LogKill, type MergedLogKill } from "./forever-log-kills";
import { ForeverCharacter, ForeverGuild } from "./forever.models";
import { foreverVisibility } from "./forever-visibility";
import { ForeverSnapshotCache } from "./forever-snapshot";
import type { ForeverGuildCrest } from "./forever-armory";
import { bossIcon, bossNames, FOREVER_RAIDS, raidBossKey as key, raidClearAchievement, raidCriterion, raidFor, type ForeverRaidDefinition } from "./forever-raid-catalog";

// Only catalog raids are tracked. Dungeon kills, including Forever's new dungeons, are left out.
const RECENT_PER_RAID = 15;
// Achievement criteria carry no time. A guild is credited once half a raid of its tracked members show the boss,
// dated to the check that saw the third of them: one or two may have killed it with another group.
const DATING_CRITERIA_MEMBER = 3;

type PublicGuild = { id: string | null; name: string; slug: string; crest: ForeverGuildCrest | null; faction: string | null };
/** A public Warcraft Logs report of a kill. */
type KillLog = { report: string; fight: number };
/** A boss kill or full clear by a guild. Kills no guild is credited with (pickup groups) are not shown. */
export interface ForeverKillEvent {
  boss: string; instance: string; raidKey: string; clear: boolean; at: string; guild: PublicGuild; icon: string | null;
  log: KillLog | null;
}
export interface ForeverBossCredit { guild: PublicGuild; at: string; approximate: boolean; participants: number; log: KillLog | null }
export interface ForeverGuildProgress {
  guild: PublicGuild; killed: number; reachedAt: string; approximate: boolean; clearedAt: string | null; clearApproximate: boolean;
  bosses: { name: string; at: string; approximate: boolean; log: KillLog | null; rank: number }[];
}
/** A guild's bosses killed in all current raids together, and when it reached that count. */
export interface ForeverOverallProgress { guild: PublicGuild; killed: number; reachedAt: string; approximate: boolean }
export interface ForeverRaidSummary {
  key: string; instance: string; size: number | null; opensAt: string | null; legacy: boolean; icon: string | null;
  bossCount: number; bosses: { name: string; icon: string | null; first: ForeverBossCredit | null }[];
  firstClear: ForeverBossCredit | null; guilds: ForeverGuildProgress[];
}
export interface ForeverRaidsSnapshot { raids: ForeverRaidSummary[]; overall: ForeverOverallProgress[]; recent: ForeverKillEvent[]; trackedCharacters: number }
type StoredRaids = ForeverRaidsSnapshot & {
  /** Guilds whose kills of these bosses only Blizzard shows, with members who were there: the logs worker looks for their logs. */
  unlogged: Record<string, { bosses: string[]; raiders: string[] }> };

type Credit = { at: number; approximate: boolean; participants: number; log: KillLog | null };
type DetailRow = { _id: unknown; blizzard?: { bosses?: StoredBoss[]; raidCriteria?: RaidCriterionSeen[];
  raidClears?: { id: number; completedAt: Date }[] } | null };

// Raid achievements and their boss progress are account-wide: alts of a raider show them too. Statistics and logs
// belong to the character that was there, so a one-boss raid's achievement, which says no more, is not used.
/** Kills that Blizzard's boss statistics date to the second. */
function statisticKills(detail: DetailRow): KillEntry[] {
  const characterId = String(detail._id), entries: KillEntry[] = [];
  for (const stored of detail.blizzard?.bosses ?? []) {
    const raid = raidFor(stored.instance, stored.boss);
    if (!raid) continue;
    // A boss Blizzard names differently from the catalog still counts under its own name.
    const named = bossNames(raid).find(name => key(raid, name) === key(raid, stored.boss));
    const bossKey = key(raid, named || stored.boss);
    for (const kill of stored.kills ?? []) entries.push({ bossKey, boss: named || stored.boss, instance: raid.instance,
      at: kill.at.getTime(), characterId, guildSlug: kill.guildSlug ?? null });
  }
  return entries;
}
/** The time by which the guild completed the achievement's criteria. */
function achievementClears(detail: DetailRow): KillEntry[] {
  const characterId = String(detail._id), entries: KillEntry[] = [];
  for (const clear of detail.blizzard?.raidClears ?? []) {
    const raid = raidClearAchievement(clear.id);
    if (!raid || raid.bosses.length === 1 || !clear.completedAt) continue;
    entries.push({ bossKey: `${raid.key}:clear`, boss: "", instance: raid.instance, at: clear.completedAt.getTime(), characterId, guildSlug: null });
  }
  return entries;
}

const bossByKey = new Map(FOREVER_RAIDS.flatMap(raid => bossNames(raid).map(boss => [key(raid, boss), { raid, boss }] as const)));
const sizeOf = (bossKey: string) => FOREVER_RAIDS.find(raid => bossKey.startsWith(`${raid.key}:`))?.size ?? 0;

export async function buildForeverRaids(): Promise<StoredRaids> {
  const visibility = await foreverVisibility();
  const characters = (await ForeverCharacter.find({ region: "eu", status: "tracked", level: { $gte: 40 } })
    .select("slug name className guild source independentlyTracked region").lean()).filter(visibility.includes);
  const byId = new Map(characters.map(character => [String(character._id), character]));
  const details = await ForeverCharacterDetail.find({ _id: { $in: characters.map(character => character._id) },
    $or: [{ "blizzard.bosses.0": { $exists: true } }, { "blizzard.raidCriteria.0": { $exists: true } }, { "blizzard.raidClears.0": { $exists: true } }] })
    .select("blizzard.bosses blizzard.raidCriteria blizzard.raidClears").lean<DetailRow[]>();
  const guilds = await ForeverGuild.find({ region: "eu", status: "approved", hidden: { $ne: true } }).select("name slug crest faction").lean();
  const guildBySlug = new Map(guilds.map(guild => [guild.slug, { id: String(guild._id), name: guild.name, slug: guild.slug,
    crest: (guild.crest as ForeverGuildCrest | undefined) ?? null, faction: guild.faction ?? null }]));
  // Achievements don't say which guild a player was in; use the guild they're in now.
  const currentGuild = (characterId: string) => byId.get(characterId)?.guild?.slug ?? null;

  // Logs come first: they name the whole group. Blizzard's dated kills then set the second of the kill they match, whose
  // log ran on a raider's own clock, and form groups of their own where there is no public log.
  const idBySlug = new Map(characters.map(character => [character.slug, String(character._id)]));
  const logKills = mergeLogKills(await ForeverLogKill.find({ "players.slug": { $in: [...idBySlug.keys()] } }).select("-_id").lean<LogKill[]>())
    .filter(kill => bossByKey.has(kill.bossKey));
  const logsOf = new Map<string, MergedLogKill[]>();
  for (const kill of logKills) for (const slug of kill.players.keys()) {
    const characterId = idBySlug.get(slug);
    if (characterId) logsOf.set(`${characterId}|${kill.bossKey}`, [...logsOf.get(`${characterId}|${kill.bossKey}`) ?? [], kill]);
  }
  const dated = new Set<MergedLogKill>();
  const unlogged = details.flatMap(statisticKills).filter(entry => {
    const kill = logsOf.get(`${entry.characterId}|${entry.bossKey}`)?.find(log => Math.abs(log.at - entry.at) <= LOG_CLOCK_MARGIN);
    if (kill && !dated.has(kill)) { kill.at = entry.at; dated.add(kill); }
    return !kill;
  });

  // Account-wide evidence counts once per account, and not at all where a kill already shows who was there.
  const accounts = accountGroups((await ForeverAccountSignal.find({ _id: { $in: [...byId.keys()] } }).select("tokens").lean())
    .map(signal => ({ id: String(signal._id), tokens: signal.tokens })));
  const accountOf = (characterId: string) => accounts.get(characterId) ?? characterId;
  const witnessed = new Map<string, number>();
  const note = (characterId: string, bossKey: string, at: number) => {
    const id = `${accountOf(characterId)}|${bossKey}`;
    witnessed.set(id, Math.min(at, witnessed.get(id) ?? Infinity));
  };
  for (const kill of logKills) for (const slug of kill.players.keys()) if (idBySlug.has(slug)) note(idBySlug.get(slug)!, kill.bossKey, kill.at);
  for (const entry of unlogged) note(entry.characterId, entry.bossKey, entry.at);
  const clears = new Map<string, KillEntry>();
  for (const entry of details.flatMap(achievementClears)) {
    const id = `${accountOf(entry.characterId)}|${entry.bossKey}`;
    if (!clears.has(id)) clears.set(id, entry);
  }

  const withGuild = (entry: KillEntry): KillEntry => ({ ...entry, guildSlug: entry.guildSlug ?? currentGuild(entry.characterId) });
  const groups = [
    ...logKills.map(kill => {
      const { raid, boss } = bossByKey.get(kill.bossKey)!;
      const entries = [...kill.players].flatMap(([slug, guildSlug]) => {
        const characterId = idBySlug.get(slug);
        return characterId ? [withGuild({ bossKey: kill.bossKey, boss, instance: raid.instance, at: kill.at, characterId, guildSlug })] : [];
      });
      return { bossKey: kill.bossKey, boss, instance: raid.instance, at: kill.at, entries, size: kill.players.size, log: { report: kill.report, fight: kill.fight } };
    }),
    ...groupKills(unlogged.map(withGuild)).map(group => ({ ...group, size: sizeOf(group.bossKey), log: null })),
  ];
  const kills = groups.flatMap(group => {
    const guild = guildBySlug.get(creditedGuild(group.entries, group.size) ?? "");
    if (!guild) return [];
    const raid = FOREVER_RAIDS.find(entry => group.bossKey.startsWith(`${entry.key}:`))!;
    return [{ group, event: {
      boss: group.boss, instance: group.instance, raidKey: raid.key, clear: false,
      at: new Date(group.at).toISOString(), guild, icon: bossIcon(raid, group.boss), log: group.log,
    } satisfies ForeverKillEvent }];
  });

  // Credits per encounter key, per guild: the earliest exact group kill, else criteria evidence.
  const credits = new Map<string, Map<string, Credit>>();
  const credit = (bossKey: string, slug: string, value: Credit) => {
    const byGuild = credits.get(bossKey) ?? new Map<string, Credit>();
    const known = byGuild.get(slug);
    if (!known || (known.approximate && !value.approximate) || (known.approximate === value.approximate && value.at < known.at)) byGuild.set(slug, value);
    credits.set(bossKey, byGuild);
  };
  const unloggedRaiders = new Map<string, { bosses: Set<string>; raiders: Set<string> }>();
  const noteUnlogged = (bossKey: string, slug: string, characterIds: Iterable<string>) => {
    const entry = unloggedRaiders.get(slug) ?? { bosses: new Set<string>(), raiders: new Set<string>() };
    entry.bosses.add(bossKey);
    for (const id of characterIds) entry.raiders.add(byId.get(id)!.slug);
    unloggedRaiders.set(slug, entry);
  };
  for (const { group, event } of kills) if (!group.log) {
    noteUnlogged(group.bossKey, event.guild.slug, group.entries.filter(entry => entry.guildSlug === event.guild.slug).map(entry => entry.characterId));
  }
  for (const { group, event } of kills) credit(group.bossKey, event.guild.slug, { at: group.at, approximate: false, participants: group.entries.length, log: group.log });
  const seen = new Map<string, Map<string, { at: number; characterId: string }>>();
  for (const detail of details) {
    const characterId = String(detail._id), slug = currentGuild(characterId);
    if (!slug || !guildBySlug.has(slug)) continue;
    for (const criterion of detail.blizzard?.raidCriteria ?? []) {
      const match = raidCriterion(criterion.id);
      if (!match) continue;
      const bossKey = key(match.raid, match.boss), seenAt = criterion.seenAt.getTime();
      const account = accountOf(characterId);
      if ((witnessed.get(`${account}|${bossKey}`) ?? Infinity) - LOG_CLOCK_MARGIN <= seenAt) continue;
      // One entry per account, though both versions of a raid's achievement and every alt can list the boss.
      const byAccount = seen.get(`${bossKey}|${slug}`) ?? new Map<string, { at: number; characterId: string }>();
      if (seenAt < (byAccount.get(account)?.at ?? Infinity)) byAccount.set(account, { at: seenAt, characterId });
      seen.set(`${bossKey}|${slug}`, byAccount);
    }
  }
  for (const [id, byAccount] of seen) {
    const [bossKey, slug] = id.split("|"), times = [...byAccount.values()].map(entry => entry.at);
    if (times.length < DATING_CRITERIA_MEMBER || times.length * 2 < sizeOf(bossKey)) continue;
    // Even when another of the guild's groups logged this boss: this one may have been first.
    noteUnlogged(bossKey, slug, [...byAccount.values()].map(entry => entry.characterId));
    credit(bossKey, slug, { at: times.sort((a, b) => a - b)[DATING_CRITERIA_MEMBER - 1], approximate: true, participants: times.length, log: null });
  }

  // The achievement can date a criterion seen on a later profile check. It cannot date an
  // unlisted boss like Umbrinoth or override a later, independently dated kill.
  const completed = new Map<string, number>();
  for (const group of groupKills([...clears.values()].map(withGuild))) {
    const slug = creditedGuild(group.entries, sizeOf(group.bossKey));
    const id = `${group.bossKey}|${slug}`;
    if (slug) completed.set(id, Math.min(group.at, completed.get(id) ?? Infinity));
  }
  for (const raid of FOREVER_RAIDS) if (!raid.legacy && raid.bosses.length > 1) for (const slug of guildBySlug.keys()) {
    const by = completed.get(`${raid.key}:clear|${slug}`);
    const firsts = raid.bosses.map(boss => {
      const kill = credits.get(key(raid, boss.name))?.get(slug);
      return kill?.approximate && boss.criteria.length && by && by <= kill.at ? { ...kill, at: by, approximate: false } : kill;
    });
    if (firsts.every(value => !!value)) credit(`${raid.key}:clear`, slug, firsts.reduce((a, b) => b.at > a.at ? b : a));
  }
  const fullClears = FOREVER_RAIDS.flatMap(raid => [...credits.get(`${raid.key}:clear`) ?? []].filter(([, value]) => !value.approximate).map(([slug, { at }]) => ({
    group: { at, bossKey: `${raid.key}:clear` }, event: { boss: "", instance: raid.instance, raidKey: raid.key, clear: true, at: new Date(at).toISOString(),
      guild: guildBySlug.get(slug)!, icon: raid.icon ?? null, log: null } satisfies ForeverKillEvent })));
  // A clear is listed above the kill that completed it.
  const events = [...kills, ...fullClears].sort((a, b) => b.group.at - a.group.at || Number(b.event.clear) - Number(a.event.clear)
    || a.group.bossKey.localeCompare(b.group.bossKey));

  const toCredit = (slug: string, value: Credit): ForeverBossCredit => ({ guild: guildBySlug.get(slug)!, at: new Date(value.at).toISOString(),
    approximate: value.approximate, participants: value.participants, log: value.log });
  const ranked = (bossKey: string) => [...credits.get(bossKey) ?? []].sort((a, b) => a[1].at - b[1].at);
  const summarize = (raid: ForeverRaidDefinition, names: string[]): ForeverRaidSummary => {
    const progress = new Map<string, ForeverGuildProgress>();
    const bosses = names.map(name => {
      const kills = ranked(key(raid, name));
      let rank = 1;
      for (const [index, [slug, value]] of kills.entries()) {
        if (index && value.at !== kills[index - 1][1].at) rank = index + 1;
        const row = progress.get(slug) ?? { guild: guildBySlug.get(slug)!, killed: 0, reachedAt: "", approximate: false, clearedAt: null, clearApproximate: false, bosses: [] };
        const at = new Date(value.at).toISOString();
        row.bosses.push({ name, at, approximate: value.approximate, log: value.log, rank });
        row.killed++; row.approximate ||= value.approximate;
        if (at > row.reachedAt) row.reachedAt = at;
        progress.set(slug, row);
      }
      return { name, icon: bossIcon(raid, name), first: kills.length ? toCredit(...kills[0]) : null };
    });
    for (const [slug, value] of credits.get(`${raid.key}:clear`) ?? []) {
      const row = progress.get(slug);
      if (row) { row.clearedAt = new Date(value.at).toISOString(); row.clearApproximate = value.approximate; }
    }
    const [winner] = ranked(`${raid.key}:clear`);
    const clear = winner ? toCredit(...winner) : names.length === 1 ? bosses[0].first : null;
    return { key: raid.key, instance: raid.instance, size: raid.size, opensAt: raid.opensAt, legacy: !!raid.legacy, icon: raid.icon ?? null,
      bossCount: raid.bosses.length, bosses, firstClear: clear,
      guilds: [...progress.values()].filter(row => row.guild)
        .sort((a, b) => b.killed - a.killed || (a.clearedAt ?? "~").localeCompare(b.clearedAt ?? "~") || a.reachedAt.localeCompare(b.reachedAt)) };
  };

  // Legacy raids learn their bosses from the kills themselves, in first-kill order.
  const killedNames = (instance: string) => [...new Map(events.filter(({ event }) => event.instance === instance && !event.clear)
    .sort((a, b) => a.group.at - b.group.at).map(({ event }) => [event.boss, event.boss])).values()];
  const raids = [
    ...FOREVER_RAIDS.filter(raid => !raid.legacy).map(raid => summarize(raid, bossNames(raid))),
    ...FOREVER_RAIDS.filter(raid => raid.legacy && killedNames(raid.instance).length).map(raid => summarize(raid, killedNames(raid.instance))),
  ];
  const recent = raids.flatMap(raid => events.filter(({ event }) => event.raidKey === raid.key).slice(0, RECENT_PER_RAID))
    .sort((a, b) => b.group.at - a.group.at).map(({ event }) => event);
  // The guild with the most bosses leads, and of two with as many, the one that got there first.
  const totals = new Map<string, ForeverOverallProgress>();
  for (const raid of raids) if (!raid.legacy) for (const { guild, killed, reachedAt, approximate } of raid.guilds) {
    const row = totals.get(guild.slug) ?? { guild, killed: 0, reachedAt: "", approximate: false };
    row.killed += killed; row.approximate ||= approximate;
    if (reachedAt > row.reachedAt) row.reachedAt = reachedAt;
    totals.set(guild.slug, row);
  }
  const overall = [...totals.values()].sort((a, b) => b.killed - a.killed || a.reachedAt.localeCompare(b.reachedAt));
  const toSearch = Object.fromEntries([...unloggedRaiders].map(([slug, entry]) => [slug, { bosses: [...entry.bosses].sort(), raiders: [...entry.raiders] }]));
  return { raids, overall, recent, unlogged: toSearch, trackedCharacters: details.length };
}

// Logs are listed every ten minutes; five minutes keeps the page current without rescanning every tracked character's
// kill history twice a minute.
export const foreverRaidsCache = new ForeverSnapshotCache("forever:raids:v9", buildForeverRaids, undefined, 5 * 60_000);
export async function foreverRaids(): Promise<ForeverRaidsSnapshot> {
  const { unlogged: _unlogged, ...page } = await foreverRaidsCache.get();
  return page;
}

/** A guild's place among `rows`, best first, or null when it is not among them. */
const placeOf = (rows: readonly { guild: PublicGuild }[], slug: string) => rows.findIndex(row => row.guild.slug === slug) + 1 || null;
/** A guild's own progress and ranks in every current raid, and in the older ones it has credit in; its rank in all current raids together; and its Warcraft Logs guild. */
export async function foreverGuildRaids(slug: string) {
  const [{ raids, overall }, logs] = await Promise.all([foreverRaidsCache.get(), ForeverLogGuild.findById(slug).select("ids worldRanks").lean()]);
  return { raidRank: placeOf(overall, slug), warcraftLogsId: logs?.ids[0] ?? null, raids: raids.flatMap(raid => {
    const row = raid.guilds.find(entry => entry.guild.slug === slug);
    if (!row && raid.legacy) return [];
    const killed = new Map(row?.bosses.map(entry => [entry.name, entry]) ?? []);
    return [{ key: raid.key, instance: raid.instance, size: raid.size, icon: raid.icon, opensAt: raid.opensAt, bossCount: raid.bossCount, killed: row?.killed ?? 0,
      clearedAt: row?.clearedAt ?? null, clearApproximate: row?.clearApproximate ?? false, rank: placeOf(raid.guilds, slug),
      // Warcraft Logs also ranks guilds that have only tried the bosses.
      worldRank: row ? logs?.worldRanks.find(entry => entry.raid === raid.key)?.rank ?? null : null,
      bosses: raid.bosses.map(entry => ({ name: entry.name, icon: entry.icon, kill: killed.get(entry.name) ?? null })) }];
  }) };
}

/** The publicly logged raid boss kills with any of these characters. */
export async function characterLogKills(slugs: readonly string[]): Promise<MergedLogKill[]> {
  return mergeLogKills(await ForeverLogKill.find({ "players.slug": { $in: slugs } }).select("-_id").lean<LogKill[]>());
}

/**
 * One character's raid progress: exact kill times from statistics or logs, or the check that first saw the boss.
 * `logs` also holds the kills of its alts: a boss an alt is known to have killed is not shown as this character's.
 */
export function characterRaidProgress(detail: (DetailRow & { slug?: string }) | null, logs: readonly MergedLogKill[] = []) {
  const bosses = detail?.blizzard?.bosses ?? [], criteria = detail?.blizzard?.raidCriteria ?? [], clears = detail?.blizzard?.raidClears ?? [];
  return FOREVER_RAIDS.filter(raid => !raid.legacy).map(raid => {
    const entries = bossNames(raid).map(name => {
      const stat = bosses.find(entry => raidFor(entry.instance, entry.boss) === raid && key(raid, entry.boss) === key(raid, name));
      const ofAccount = logs.filter(kill => kill.bossKey === key(raid, name)), logged = ofAccount.filter(kill => kill.players.has(detail?.slug ?? ""));
      const exact = stat ? stat.firstKillAt ?? null : logged.length ? new Date(Math.min(...logged.map(kill => kill.at))) : null;
      const seen = criteria.filter(entry => raidCriterion(entry.id)?.raid === raid && raidCriterion(entry.id)?.boss === name
        && !ofAccount.some(kill => kill.at - LOG_CLOCK_MARGIN <= entry.seenAt.getTime()))
        .sort((a, b) => a.seenAt.getTime() - b.seenAt.getTime())[0];
      const killed = !!stat || !!exact || !!seen;
      return { name, icon: bossIcon(raid, name), killed, count: stat?.count ?? (killed ? Math.max(1, logged.length) : 0),
        firstKillAt: exact, seenAt: !exact && seen ? seen.seenAt : null, seenAfter: !exact && seen ? seen.after : null,
        beforeTracking: !!stat && !stat.firstKillAt };
    });
    const by = clears.filter(clear => raidClearAchievement(clear.id) === raid).map(clear => clear.completedAt)
      .sort((a, b) => a.getTime() - b.getTime())[0];
    // Lockouts can be joined in progress. The last first kill need not be the last boss in the list.
    const times = entries.map(({ firstKillAt, seenAt }) => firstKillAt ?? (seenAt && by && by <= seenAt ? by : seenAt));
    const clearedAt = times.every(time => !!time) ? times.reduce((a, b) => a > b ? a : b) : null;
    const clearApproximate = !!clearedAt && entries.some(entry => entry.seenAt === clearedAt);
    return { key: raid.key, instance: raid.instance, size: raid.size, opensAt: raid.opensAt, icon: raid.icon ?? null,
      clearedAt, clearApproximate, bosses: entries };
  });
}
