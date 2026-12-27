import type { GuildCrest } from "@/types";

/** A visitor's refresh of a character: `availableAt` is when the next may be asked for, null when now. */
export interface ForeverRefresh { pending: boolean; availableAt: string | null; failed: boolean }
export interface ForeverCharacter {
  _id: string; region: string; slug: string; status?: string; source?: string;
  rank?: number; name?: string; level?: number; className?: string; race?: string; faction?: string; ruleset?: string; avatarUrl?: string | null;
  lastLevelAt?: string; estimatedLevel60At?: string;
  twitchChannel?: string; twitchIsLive?: boolean; twitchCheckedAt?: string;
  guild?: { name: string; slug: string; region: string } | null;
  refreshRequestedAt?: string; lastFetchedAt?: string; lastAttemptAt?: string; nextFetchAt?: string; sourceUpdatedAt?: string; errorCode?: string; failures?: number;
  history?: { level: number; observedAt: string; sourceUpdatedAt?: string }[]; armoryUrl?: string;
  profile?: ForeverProfile | null; refresh?: ForeverRefresh;
  guildCrest?: GuildCrest | null;
  ranks?: { board: ForeverRecordBoard; rank: number; total: number; value: number }[];
  /** Place among everyone who reached level 60, in leveling leaderboard order. */
  level60?: { rank: number; total: number; at: string | null } | null;
  /** Other characters on the same account, matched by shared account-wide achievement times. */
  alts?: Pick<ForeverCharacter, "_id" | "region" | "slug" | "name" | "level" | "className" | "race" | "faction" | "guild" | "avatarUrl">[];
}
/** Tooltip parts in the game's order; text is the game's English. */
export interface ForeverItemTooltip {
  head: string[]; armor: string | null; weapon: { damage: string | null; speed: string | null; dps: string | null } | null;
  stats: string[]; enchants: string[]; durability: string | null;
  /** Shown before the level requirement, such as "Classes: Priest". */
  requirements: string[]; effects: string[]; description: string | null;
  set: { name: string; items: { name: string; equipped: boolean }[]; bonuses: { text: string; active: boolean }[] } | null;
  /** In copper. */
  sellPrice: number | null;
}
export interface ForeverGearItem {
  slot: string; id: number; name: string; quality: string; icon: string | null; itemLevel: number | null;
  inventoryType: string | null; subclass: string | null; requiredLevel: number | null; tooltip: ForeverItemTooltip;
}
export type ForeverRecordKey = "questsCompleted" | "dungeonsEntered" | "raidsEntered" | "totalKills" | "totalDeaths" | "battlegroundsWon"
  | "duelsWon" | "epicsEquipped" | "epicsAcquired" | "mounts" | "exalted" | "flightPaths" | "fishCaught";
export interface ForeverBossKill { boss: string; instance: string; count: number; lastKillAt: string; firstKillAt: string | null }
/** Wowhead's character model and the worn items as [inventory type, display ID]. */
export interface ForeverModelWeapon {
  slot: "main" | "off" | "ranged"; displayId: number; inventoryType: number; sheatheType: number;
  /** In hand, or put away on the back or hip. */
  drawn: boolean;
}
export interface ForeverModel {
  modelId: number;
  /** Armour as [inventory type, display ID]. */
  items: [number, number][];
  weapons: ForeverModelWeapon[];
  /** Skin colour, face, hair and the rest; empty draws the default look. */
  customizations: { optionId: number; choiceId: number }[];
}
export interface ForeverProfile {
  armoryFetchedAt: string | null; statsFetchedAt: string | null;
  gear: ForeverGearItem[]; itemLevel: { average: number; unknown: number } | null;
  specs: { name: string; points: number; icon: string | null; talents: { id: number; name: string; rank: number; icon: string | null }[] }[];
  professions: { name: string; icon: string | null; skill: number; max: number; primary: boolean }[];
  honorableKills: number | null; pvpRank: number | null; renderUrl: string | null;
  /** What the 3D viewer draws; null when the character's race or gender is unknown. */
  model: ForeverModel | null;
  /** The class's three talent trees with the character's ranks; null before it has learned any. */
  talentTree: {
    tabs: ForeverTalentTab[];
    /** The build as Wowhead's talent calculator links it (see foreverWowheadBuildUrl); null until Wowhead's data is read. */
    wowheadBuild: string | null;
  } | null;
  records: Partial<Record<ForeverRecordKey, number>> | null;
  achievements: { id: number; name: string; completedAt: string; icon: string | null }[]; achievementCount: number;
  bosses: ForeverBossKill[];
  raids: ForeverCharacterRaid[];
}
export interface ForeverTalentTab {
  /** The spec name, when Blizzard lists one spec per tree. */
  name: string | null; points: number; columns: number; rows: number;
  nodes: {
    col: number; row: number; name: string; maxRanks: number; rank: number; icon: string | null;
    /** Blizzard's talent ID and the talent's spell, which Wowhead links use. */
    definition: number; spell: number | null;
    /** Wowhead's description at the learned rank, or at the first rank before it is learned. */
    description: string | null;
  }[];
  /** Arrows between talents, as indexes into nodes. */
  edges: [from: number, to: number][];
}
export interface ForeverCharacterRaid {
  key: string; instance: string; size: number; opensAt: string | null; icon: string | null; clearedAt: string | null; clearApproximate?: boolean;
  bosses: { name: string; icon: string | null; killed: boolean; count: number; firstKillAt: string | null; seenAt: string | null; seenAfter: string | null; beforeTracking: boolean }[];
}
/** A public Warcraft Logs report of a kill. */
export interface ForeverKillLog { report: string; fight: number }
export interface ForeverGuildBossKill { at: string; approximate: boolean; rank?: number; log?: ForeverKillLog | null }
export interface ForeverKillEvent {
  boss: string; instance: string; raidKey: string; clear: boolean; at: string;
  guild: ForeverPublicGuildRef;
  icon: string | null;
  log: ForeverKillLog | null;
}
export interface ForeverPublicGuildRef { id: string | null; name: string; slug: string; crest: GuildCrest | null; faction: string | null }
export interface ForeverBossCredit { guild: ForeverPublicGuildRef; at: string; approximate: boolean; participants: number; log: ForeverKillLog | null }
export interface ForeverRaidProgress {
  key: string; instance: string; size: number | null; opensAt: string | null; legacy: boolean; icon: string | null; bossCount: number;
  bosses: { name: string; icon: string | null; first: ForeverBossCredit | null }[]; firstClear: ForeverBossCredit | null;
  guilds: { guild: ForeverPublicGuildRef; killed: number; reachedAt: string; approximate: boolean; clearedAt: string | null; clearApproximate: boolean;
    bosses: (ForeverGuildBossKill & { name: string })[] }[];
}
export interface ForeverRaids { raids: ForeverRaidProgress[]; /** Every guild by bosses killed in all current raids, then by who got there first. */
  overall: { guild: ForeverPublicGuildRef; killed: number; reachedAt: string; approximate: boolean }[];
  recent: ForeverKillEvent[]; trackedCharacters: number }
export const foreverRecordBoards = ["itemLevel", "epicsEquipped", "achievements", "questsCompleted", "mounts", "exalted", "battlegroundsWon", "honorableKills", "duelsWon", "totalKills"] as const;
export type ForeverRecordBoard = typeof foreverRecordBoards[number];
/** Every character leaderboard in tab order; the first is the default. Leveling has its own data, the rest are records boards. */
export const foreverCharacterBoards = ["itemLevel", "epicsEquipped", "leveling", "achievements", "questsCompleted", "mounts", "exalted", "battlegroundsWon", "honorableKills", "duelsWon", "totalKills"] as const;
export type ForeverCharacterBoard = typeof foreverCharacterBoards[number];
/** The board an address asks for, or the default one. */
export const readForeverCharacterBoard = (requested: string | null): ForeverCharacterBoard =>
  foreverCharacterBoards.find(board => board === requested) ?? foreverCharacterBoards[0];
export const foreverCharacterBoardPath = (board: ForeverCharacterBoard) =>
  board === foreverCharacterBoards[0] ? "/forever/characters" : `/forever/characters?board=${board}`;
export type ForeverRecordRow = {
  id: string; region: string; slug: string; name: string; className: string | null; race: string | null; faction: string | null;
  ruleset: string | null; level: number | null; avatarUrl: string | null; guild: { name: string; slug: string } | null;
  spec: ForeverSpec | null; lastSeenAt: string | null;
  values: Partial<Record<ForeverRecordBoard, number>>; itemLevelUnknown: number | null; rank: number;
} & ForeverBuild;
/** Talent points per tree in tree order (null before the class's trees are known) and primary professions; from level 40. */
export interface ForeverBuild { talents: number[] | null; professions: { name: string; skill: number; max: number; icon: string | null }[] }
export interface ForeverRecordsPage {
  board: ForeverRecordBoard; total: number; ranked: number; page: number; pageSize: number; rows: ForeverRecordRow[];
  /** The top three under the current filters, unaffected by name search. */
  podium: (ForeverRecordRow & { renderUrl: string | null })[];
  filterOptions: { className: string[]; ruleset: string[]; faction: string[]; guild: { slug: string; name: string }[] };
}
export interface ForeverSpec { name: string; icon: string | null }
/** Forever has no active specialization; the tree with the most points stands in for it. */
export function mainSpec(specs: { name: string; points: number; icon: string | null }[]): ForeverSpec | null {
  const best = specs.reduce<(typeof specs)[number] | null>((top, spec) => spec.points > (top?.points ?? 0) ? spec : top, null);
  return best ? { name: best.name, icon: best.icon } : null;
}
export function foreverRace(race?: string): string {
  return race === "Windshaper Skyborne" || race === "High Order Skyborne" ? "Skyborne" : race || "—";
}
export function foreverCharacterPath(character: Pick<ForeverCharacter, "slug" | "region" | "_id"> | string): string {
  const identity = typeof character === "string" ? character : character.region === "eu" ? character.slug : character._id;
  return `/forever/characters/${encodeURIComponent(identity)}`;
}
interface RulesetIdentity { region: string; ruleset?: string | null; name?: string | null }
/** Raider.IO and Warcraft Logs address Forever characters and guilds by region, ruleset and full name, e.g. eu/normal/Hávi Hávi. */
function rulesetPath({ region, ruleset, name }: RulesetIdentity): string | null {
  return name && ruleset ? [region, ruleset.trim().toLowerCase().replace(/\s+/g, "-"), name].map(encodeURIComponent).join("/") : null;
}
export function foreverRaiderIoUrl(kind: "characters" | "guilds", identity: RulesetIdentity): string | null {
  const path = rulesetPath(identity);
  return path && `https://forever.raiderio.com/${kind}/${path}`;
}
/** A character without public logs gets Warcraft Logs' own "not found" page. Guilds are linked by ID, as some log under another name. */
export function foreverWarcraftLogsCharacterUrl(character: RulesetIdentity): string | null {
  const path = rulesetPath(character);
  return path && `https://forever.warcraftlogs.com/character/${path}`;
}
/** Wowhead's Forever database, which shows Forever's own version of reused vanilla items. */
export function foreverWowheadItemUrl(id: number): string {
  return `https://www.wowhead.com/forever/item=${id}`;
}
/** A talent on Wowhead at the given rank (the first before it is learned), as Wowhead's own talent calculator links it. */
export function foreverWowheadTalentUrl(spell: number, definition: number, rank: number): string {
  return `https://www.wowhead.com/forever/spell=${spell}?def=${definition}&rank=${Math.max(1, rank)}`;
}
/** A character's build in Wowhead's Forever talent calculator. */
export function foreverWowheadBuildUrl(className: string, build: string): string {
  return `https://www.wowhead.com/forever/talent-calc/${className.toLowerCase().replace(/\s+/g, "")}/${build}`;
}
/** EU guilds are addressed by name slug; other regions keep their ID. */
export function foreverGuildPath(guild: { region?: string; slug: string; _id?: string; id?: string | null }): string {
  const identity = (guild.region ?? "eu") === "eu" ? guild.slug : guild._id ?? guild.id ?? guild.slug;
  return `/forever/guilds/${encodeURIComponent(identity)}`;
}
export function foreverRouteIdentity(segment: string): string {
  // Next's dynamic route segment may retain percent escapes; API callers use plain identities.
  try { return decodeURIComponent(segment); } catch { return segment; }
}
export function foreverHistory(history: ForeverCharacter["history"]) {
  return (history || []).map((entry) => ({ level: entry.level, timestamp: Date.parse(entry.observedAt) }))
    .filter((point) => Number.isFinite(point.timestamp) && Number.isInteger(point.level) && point.level >= 1 && point.level <= 60)
    .sort((a, b) => a.timestamp - b.timestamp);
}
export function isForeverStreamLive(character: Pick<ForeverCharacter, "twitchIsLive" | "twitchCheckedAt">, now: number): boolean {
  const checkedAt = Date.parse(character.twitchCheckedAt || "");
  return character.twitchIsLive === true && checkedAt <= now && now - checkedAt < 5 * 60_000;
}
/** Helsinki time; `true` leaves out the year, "stacked" puts the time on its own line, "date" leaves out the time and "time" the date. */
export function formatForeverDate(value: string, layout: boolean | "stacked" | "date" | "time" = false): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("fi-FI", {
    timeZone: "Europe/Helsinki", day: "numeric", month: "numeric", year: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date).map(({ type, value: part }) => [type, part]));
  if (layout === "stacked") return `${parts.day}.${parts.month}.\n${parts.hour}:${parts.minute}`;
  if (layout === "time") return `${parts.hour}.${parts.minute}`;
  if (layout === "date") return `${parts.day}.${parts.month}.${parts.year}`;
  return `${parts.day}.${parts.month}.${layout ? "" : parts.year} ${parts.hour}.${parts.minute}`;
}
/** Calendar days from now to a moment, in Finnish time: 0 is today, 1 is tomorrow. */
export function foreverDaysUntil(value: string, now: number): number {
  const day = (date: string) => {
    const [d, m, y] = formatForeverDate(date, "date").split(".").map(Number);
    return Date.UTC(y, m - 1, d) / 86_400_000;
  };
  return day(value) - day(new Date(now).toISOString());
}
export function foreverUpdateAge(value: string | null | undefined, now: number): { unit: "now" | "minutes" | "hours" | "days"; count: number } | null {
  const timestamp = Date.parse(value || "");
  if (!Number.isFinite(timestamp)) return null;
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60_000));
  if (minutes === 0) return { unit: "now", count: 0 };
  if (minutes < 60) return { unit: "minutes", count: minutes };
  if (minutes < 1440) return { unit: "hours", count: Math.floor(minutes / 60) };
  return { unit: "days", count: Math.floor(minutes / 1440) };
}
export interface ForeverGuild {
  _id: string; name: string; region: string; slug: string; status: string; hidden?: boolean;
  autoReview?: { action: "approved" | "rejected"; reviewedAt: string; structured: number; decision: number };
  lastFetchedAt?: string; lastAttemptAt?: string; nextFetchAt?: string; errorCode?: string; failures?: number; rosterCount?: number;
  roster?: { region: string; slug: string; name: string; level: number; className: string; trackingStatus?: string }[];
  languageAssessment?: {
    structured: number | null;
    decision: { percent: number; yes: boolean; confidence: "low" | "medium" | "high" } | null;
    assessedAt: string; nameCount: number; source: "roster" | "profiles";
  };
}
export interface ForeverWorker { lastTickAt?: string; lastSuccessAt?: string; nextRequestAt?: string; errorCode?: string }
export interface ForeverStatistics {
  factions: { name: string | null; count: number }[];
  rulesets: { name: string | null; count: number }[];
  combinations: { faction: string | null; ruleset: string | null; count: number }[];
  averageLevel: number | null;
  atMaxLevel: number;
}
export interface ForeverBoard {
  generatedAt?: string;
  /** Spec, talents, professions and item level come from the records, which cover level 40 and up. */
  characters: (ForeverCharacter & ForeverBuild & { spec?: ForeverSpec | null; itemLevel?: number | null })[]; total: number; totalRanked: number; pending: number;
  /** The first three under the current filters, unaffected by name search. */
  podium?: (ForeverCharacter & { renderUrl: string | null })[];
  statistics: ForeverStatistics;
  filterOptions: Record<"race" | "className" | "faction" | "ruleset" | "guild", string[]>;
  page: number; pageSize: number; worker: ForeverWorker | null; enabled: boolean;
}
export interface ForeverAnalytics {
  generatedAt: string; total: number; historyCharacters: number; averageLevel: number | null; medianLevel: number | null;
  atMaxLevel: number; active24h: number; coverageStart: string | null;
  new24h: number; levelsGained24h: number; statistics: ForeverStatistics;
  levels: { level: number; count: number }[];
  classes: { name: string | null; count: number }[];
  races: { name: string | null; count: number; factions: { alliance: number; horde: number; unknown: number } }[];
  combinations: { race: string | null; className: string | null; count: number; factions: { alliance: number; horde: number; unknown: number } }[];
  activity: { at: string; active: number; observed: number; partial: boolean }[];
  /** From when level 60 online times are known; before it, level 60s always count as active. */
  onlineSince?: string | null;
}
/** One date's analytics for characters at the minimum level or above, with what the date and level sliders need. */
export interface ForeverAnalyticsSelection extends ForeverAnalytics {
  /** The selected date; null before the first day of history. */
  date: string | null;
  /** The minimum level the figures count from, after the server clamped it to 1–60. */
  minimum: number;
  days: string[];
  /** Every level's count on that date, drawn behind the filtered distribution. */
  distribution: ForeverAnalytics["levels"];
  /** One y-axis ceiling across every date. */
  distributionMaximum: number;
}
export interface ForeverAdminData {
  characters: ForeverCharacter[]; guilds: ForeverGuild[]; worker: ForeverWorker | null;
  totalCharacters: number; totalGuilds: number; enabled: boolean;
  languagePending: number;
  characterCounts: Record<string, number>; guildCounts: Record<string, number>;
}
export class ForeverApiError extends Error { constructor(public code: string) { super(code); } }
export async function foreverApi<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  // Server rendering reaches the backend over the internal network, as in api.ts.
  const base = typeof window === "undefined" ? process.env.API_URL : process.env.NEXT_PUBLIC_API_URL;
  const response = await fetch(`${base || "http://localhost:3001"}/api/${path}`, {
    method, signal, credentials: "include", headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new ForeverApiError(data.code || "unavailable");
  }
  return response.json();
}
