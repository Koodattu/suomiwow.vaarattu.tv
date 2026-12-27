import { ForeverCharacter } from "./forever.models";
import { foreverVisibility } from "./forever-visibility";
import { buildForeverAnalyticsTimeline, onlineTimes } from "./forever-analytics-timeline";
import { ForeverWorker } from "./forever.models";
import { ForeverSnapshotCache } from "./forever-snapshot";
import { foreverDistributionMaximum, selectForeverAnalytics } from "./forever-analytics-selection";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
interface AnalyticsCharacter {
  level?: number | null; race?: string | null; className?: string | null; faction?: string | null; ruleset?: string | null;
  history?: { level: number; observedAt: Date }[]; onlineDays?: Date[] | null;
}
const raceName = (name?: string | null) => ["Windshaper Skyborne", "High Order Skyborne"].includes(name || "") ? "Skyborne" : name?.trim() || null;
const namedCounts = (counts: Map<string | null, number>) => [...counts].map(([name, count]) => ({ name, count }))
  .sort((a, b) => b.count - a.count || (a.name || "").localeCompare(b.name || "", "fi"));

/** Current visible EU cohort; a first observation, an observed gain or a recorded online time (level 60)
 * starts a 24h active window. First observations contribute no invented level gains. */
export function buildForeverAnalytics(characters: AnalyticsCharacter[], now = Date.now()) {
  const levels = Array.from({ length: 60 }, (_, index) => ({ level: index + 1, count: 0 }));
  const classes = new Map<string | null, number>(), races = new Map<string | null, number>();
  const factions = new Map<string | null, number>(), rulesets = new Map<string | null, number>();
  const factionRulesets = new Map<string, { faction: string | null; ruleset: string | null; count: number }>();
  const raceFactions = new Map<string | null, { alliance: number; horde: number; unknown: number }>();
  const combinations = new Map<string, { race: string | null; className: string | null; count: number; factions: { alliance: number; horde: number; unknown: number } }>();
  const events: { at: number; active: number; observed: number }[] = [];
  let total = 0, levelSum = 0, historyCharacters = 0, new24h = 0, levelsGained24h = 0, coverageStart: number | null = null;
  for (const character of characters) {
    if (!Number.isInteger(character.level) || character.level! < 1 || character.level! > 60) continue;
    const level = character.level!, race = raceName(character.race), className = character.className?.trim() || null;
    total++; levelSum += level; levels[level - 1].count++;
    classes.set(className, (classes.get(className) || 0) + 1); races.set(race, (races.get(race) || 0) + 1);
    const factionName = character.faction?.trim() || null, ruleset = character.ruleset?.trim() || null;
    factions.set(factionName, (factions.get(factionName) || 0) + 1); rulesets.set(ruleset, (rulesets.get(ruleset) || 0) + 1);
    const factionRulesetKey = JSON.stringify([factionName, ruleset]);
    const factionRuleset = factionRulesets.get(factionRulesetKey) || { faction: factionName, ruleset, count: 0 };
    factionRuleset.count++; factionRulesets.set(factionRulesetKey, factionRuleset);
    const raceFactionCounts = raceFactions.get(race) || { alliance: 0, horde: 0, unknown: 0 };
    const faction = character.faction?.trim().toLowerCase();
    const factionKey = faction === "alliance" || faction === "horde" ? faction : "unknown";
    raceFactionCounts[factionKey]++;
    raceFactions.set(race, raceFactionCounts);
    const key = JSON.stringify([race, className]);
    const combination = combinations.get(key) || { race, className, count: 0, factions: { alliance: 0, horde: 0, unknown: 0 } };
    combination.count++; combination.factions[factionKey]++; combinations.set(key, combination);

    const history = (character.history || []).map(point => ({ level: point.level, at: new Date(point.observedAt).getTime() }))
      .filter(point => Number.isInteger(point.level) && point.level >= 1 && point.level <= 60 && Number.isFinite(point.at) && point.at <= now)
      .sort((a, b) => a.at - b.at || a.level - b.level);
    if (!history.length) continue;
    if (history[0].at > now - DAY) new24h++;
    // Level-one characters remain in population/new-arrival statistics, but not activity.
    if (level === 1) continue;
    historyCharacters++;
    coverageStart = Math.min(coverageStart ?? history[0].at, history[0].at);
    events.push({ at: history[0].at, active: 0, observed: 1 });
    const starts = [history[0].at];
    let highest = history[0].level;
    for (const point of history.slice(1)) {
      if (point.level <= highest) continue;
      if (point.at > now - DAY) levelsGained24h += point.level - highest;
      highest = point.level;
      starts.push(point.at);
    }
    starts.push(...onlineTimes(character, now).filter(at => at > history[0].at));
    starts.sort((a, b) => a - b);
    // Merge overlapping windows per character so a character counts only once.
    let interval = { start: starts[0], end: starts[0] + DAY };
    for (const at of starts.slice(1)) {
      if (at <= interval.end) interval.end = at + DAY;
      else {
        events.push({ at: interval.start, active: 1, observed: 0 }, { at: interval.end, active: -1, observed: 0 });
        interval = { start: at, end: at + DAY };
      }
    }
    events.push({ at: interval.start, active: 1, observed: 0 }, { at: interval.end, active: -1, observed: 0 });
  }
  events.sort((a, b) => a.at - b.at);
  const activity: { at: string; active: number; observed: number; partial: boolean }[] = [];
  let active = 0, observed = 0, cursor = 0;
  if (coverageStart !== null) {
    const start = coverageStart;
    const times = [start];
    for (let at = Math.floor(start / (6 * HOUR)) * 6 * HOUR + 6 * HOUR; at < now; at += 6 * HOUR) times.push(at);
    if (times[times.length - 1] !== now) times.push(now);
    for (const at of times) {
      while (cursor < events.length && events[cursor].at <= at) {
        active += events[cursor].active; observed += events[cursor].observed; cursor++;
      }
      activity.push({ at: new Date(at).toISOString(), active, observed, partial: at - DAY < coverageStart });
    }
  }
  let cumulative = 0;
  const middle = (total + 1) / 2;
  const lowerMiddle = levels.find(entry => (cumulative += entry.count) >= Math.floor(middle))?.level;
  cumulative = 0;
  const upperMiddle = levels.find(entry => (cumulative += entry.count) >= Math.ceil(middle))?.level;
  return {
    generatedAt: new Date(now).toISOString(), total, historyCharacters,
    averageLevel: total ? levelSum / total : null,
    medianLevel: total ? (lowerMiddle! + upperMiddle!) / 2 : null,
    atMaxLevel: levels[59].count, active24h: active, new24h, levelsGained24h,
    statistics: { factions: namedCounts(factions), rulesets: namedCounts(rulesets),
      combinations: [...factionRulesets.values()].sort((a, b) => b.count - a.count ||
        `${a.faction} ${a.ruleset}`.localeCompare(`${b.faction} ${b.ruleset}`, "fi")),
      averageLevel: total ? levelSum / total : null, atMaxLevel: levels[59].count },
    coverageStart: coverageStart === null ? null : new Date(coverageStart).toISOString(),
    levels, classes: namedCounts(classes), races: namedCounts(races).map(race => ({ ...race, factions: raceFactions.get(race.name)! })),
    combinations: [...combinations.values()].sort((a, b) => b.count - a.count ||
      `${a.race} ${a.className}`.localeCompare(`${b.race} ${b.className}`, "fi")), activity,
  };
}

type MilestoneCandidate = AnalyticsCharacter & { slug: string; name?: string | null; avatarUrl?: string | null };

export function latestLevel60s(characters: MilestoneCandidate[], now: number) {
  const milestones = [];
  for (const character of characters) {
    if (character.level !== 60) continue;
    let firstLower = Infinity, first60 = Infinity;
    for (const point of character.history ?? []) {
      const at = new Date(point.observedAt).getTime();
      if (!Number.isFinite(at) || at > now) continue;
      if (point.level === 60) first60 = Math.min(first60, at);
      else if (Number.isInteger(point.level) && point.level >= 1 && point.level < 60) firstLower = Math.min(firstLower, at);
    }
    if (!Number.isFinite(first60) || firstLower >= first60) continue;
    milestones.push({ slug: character.slug, name: character.name || character.slug, className: character.className,
      avatarUrl: character.avatarUrl, observedAt: new Date(first60).toISOString() });
  }
  return milestones.sort((a, b) => b.observedAt.localeCompare(a.observedAt) || a.slug.localeCompare(b.slug, "fi")).slice(0, 10);
}

export const foreverAnalyticsCache = new ForeverSnapshotCache("forever:analytics:v2", async () => {
  const visible = await foreverVisibility();
  const candidates = await ForeverCharacter.find({ region: "eu", status: "tracked", level: { $gte: 1, $lte: 60 } })
    .select("-_id region slug name avatarUrl guild.slug source independentlyTracked level race className faction ruleset history.level history.observedAt onlineDays").lean();
  const characters = candidates.filter(visible.includes);
  const worker = await ForeverWorker.findById("armory").select("onlineSince").lean();
  const now = Date.now();
  return { analytics: { ...buildForeverAnalytics(characters, now), timeline: buildForeverAnalyticsTimeline(characters, now, worker?.onlineSince ?? null) },
    milestones: latestLevel60s(characters, now) };
});

type AnalyticsSnapshot = Awaited<ReturnType<typeof foreverAnalyticsCache.get>>["analytics"];
type AnalyticsSelection = ReturnType<typeof selectForeverAnalytics> & {
  date: string; minimum: number; days: string[]; distribution: { level: number; count: number }[]; distributionMaximum: number;
};

// Results per snapshot timeline, so repeated visits and slider positions are folded once per rebuild.
const selections = new WeakMap<AnalyticsSnapshot["timeline"], { distributionMaximum: number; days: string[]; results: Map<string, AnalyticsSelection> }>();
const MAX_SELECTIONS_PER_SNAPSHOT = 1000;

/** One date's figures for characters at the minimum level or above; the last date when none or an unknown one is asked for. */
export async function foreverAnalytics(query: { date?: unknown; minimum?: unknown } = {}) {
  const { timeline, ...today } = (await foreverAnalyticsCache.get()).analytics;
  if (!timeline.days.length) {
    return { ...today, date: null, minimum: 1, days: [], distribution: today.levels, distributionMaximum: foreverDistributionMaximum(today.levels) };
  }
  let memo = selections.get(timeline);
  if (!memo) {
    memo = { distributionMaximum: foreverDistributionMaximum(today.levels, timeline), days: timeline.days.map(day => day.date), results: new Map() };
    selections.set(timeline, memo);
  }
  const requested = typeof query.date === "string" ? memo.days.indexOf(query.date) : -1;
  const index = requested >= 0 ? requested : memo.days.length - 1;
  const parsedMinimum = typeof query.minimum === "string" ? Number.parseInt(query.minimum, 10) : NaN;
  const minimum = Number.isFinite(parsedMinimum) ? Math.max(1, Math.min(60, parsedMinimum)) : 1;
  const key = `${index}:${minimum}`;
  const cached = memo.results.get(key);
  if (cached) return cached;
  const selection = selectForeverAnalytics(timeline, index, minimum);
  const result: AnalyticsSelection = { ...selection, date: memo.days[index], minimum, days: memo.days,
    distribution: minimum > 1 ? selectForeverAnalytics(timeline, index, 1).levels : selection.levels, distributionMaximum: memo.distributionMaximum };
  if (memo.results.size >= MAX_SELECTIONS_PER_SNAPSHOT) memo.results.delete(memo.results.keys().next().value!);
  memo.results.set(key, result);
  return result;
}

/** Every day's count buckets. Superseded by date and minimum on /analytics; kept for pages opened before that change. */
export async function foreverAnalyticsTimeline() {
  return (await foreverAnalyticsCache.get()).analytics.timeline;
}
