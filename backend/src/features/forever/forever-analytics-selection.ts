import type { buildForeverAnalyticsTimeline } from "./forever-analytics-timeline";

type Timeline = ReturnType<typeof buildForeverAnalyticsTimeline>;
type FactionCounts = { alliance: number; horde: number; unknown: number };
type Named = { name: string | null; count: number };

const counts = (map: Map<string | null, number>): Named[] => [...map].map(([name, count]) => ({ name, count }))
  .sort((a, b) => b.count - a.count || (a.name || "").localeCompare(b.name || "", "fi"));

/** One y-axis scale across every date, including historical peaks above today's counts. */
export function foreverDistributionMaximum(latestLevels: { count: number }[], timeline?: Pick<Timeline, "days">): number {
  let maximum = Math.max(1, ...latestLevels.map(entry => entry.count));
  for (const day of timeline?.days || []) {
    const levels = new Array<number>(60).fill(0);
    for (const [, level, count] of day.buckets) levels[level - 1] += count;
    maximum = Math.max(maximum, ...levels);
  }
  const step = 10 ** Math.floor(Math.log10(maximum));
  return Math.ceil(maximum / step) * step;
}

/** Folds one day's count buckets into the analytics view, counting only characters at `minimumLevel` or above. */
export function selectForeverAnalytics(timeline: Timeline, dayIndex: number, minimumLevel: number) {
  const index = Math.max(0, Math.min(timeline.days.length - 1, dayIndex));
  const day = timeline.days[index];
  const minimum = Math.max(1, Math.min(60, Math.floor(minimumLevel)));
  const levels = Array.from({ length: 60 }, (_, i) => ({ level: i + 1, count: 0 }));
  const classes = new Map<string | null, number>(), factions = new Map<string | null, number>(), rulesets = new Map<string | null, number>();
  const races = new Map<string | null, Named & { factions: FactionCounts }>();
  const combinations = new Map<string, { race: string | null; className: string | null; count: number; factions: FactionCounts }>();
  const factionRulesets = new Map<string, { faction: string | null; ruleset: string | null; count: number }>();
  let total = 0, sum = 0, active24h = 0, new24h = 0, levelsGained24h = 0, historyCharacters = 0;
  for (const [facetId, level, count, active, added, gains, observed] of day.buckets) {
    if (level < minimum) continue;
    const { race, className, faction, ruleset } = timeline.facets[facetId];
    const affiliation = faction?.toLowerCase();
    const factionKey = affiliation === "alliance" || affiliation === "horde" ? affiliation : "unknown";
    total += count; sum += level * count; levels[level - 1].count += count;
    active24h += active; new24h += added; levelsGained24h += gains; historyCharacters += observed;
    classes.set(className, (classes.get(className) || 0) + count);
    factions.set(faction, (factions.get(faction) || 0) + count);
    rulesets.set(ruleset, (rulesets.get(ruleset) || 0) + count);
    const raceRow = races.get(race) || { name: race, count: 0, factions: { alliance: 0, horde: 0, unknown: 0 } };
    raceRow.count += count; raceRow.factions[factionKey] += count; races.set(race, raceRow);
    const comboKey = JSON.stringify([race, className]);
    const combo = combinations.get(comboKey) || { race, className, count: 0, factions: { alliance: 0, horde: 0, unknown: 0 } };
    combo.count += count; combo.factions[factionKey] += count; combinations.set(comboKey, combo);
    const factionKeyPair = JSON.stringify([faction, ruleset]);
    const factionRow = factionRulesets.get(factionKeyPair) || { faction, ruleset, count: 0 };
    factionRow.count += count; factionRulesets.set(factionKeyPair, factionRow);
  }
  let cumulative = 0;
  const medianAt = (position: number) => {
    cumulative = 0;
    return levels.find(row => (cumulative += row.count) >= position)?.level || 0;
  };
  const onlineSince = timeline.onlineSince ? Date.parse(timeline.onlineSince) : Infinity;
  const activity = timeline.days.slice(0, index + 1)
    .map(sample => {
      let active = 0, observed = 0;
      // Level 60s are active when they were online in the 24 hours before, once online times are known.
      const capOnline = Date.parse(sample.at) - 86400_000 >= onlineSince;
      for (const [, level, count, activeCount, , , observedCount] of sample.buckets) {
        if (level < minimum) continue;
        const alwaysActive = level < 10 || (level === 60 && !capOnline);
        active += alwaysActive ? count : activeCount;
        observed += alwaysActive ? count : observedCount;
      }
      return { at: sample.at, active, observed, partial: Date.parse(sample.at) - 86400_000 < Date.parse(timeline.startedAt) };
    });
  return {
    generatedAt: day.at, total, averageLevel: total ? sum / total : null,
    medianLevel: total ? (medianAt(Math.floor((total + 1) / 2)) + medianAt(Math.ceil((total + 1) / 2))) / 2 : null,
    atMaxLevel: levels[59].count, active24h, new24h, levelsGained24h, historyCharacters,
    coverageStart: timeline.startedAt, levels, classes: counts(classes),
    races: [...races.values()].sort((a, b) => b.count - a.count || (a.name || "").localeCompare(b.name || "", "fi")),
    combinations: [...combinations.values()], activity, onlineSince: timeline.onlineSince ?? null,
    statistics: { factions: counts(factions), rulesets: counts(rulesets), combinations: [...factionRulesets.values()],
      averageLevel: total ? sum / total : null, atMaxLevel: levels[59].count },
  };
}
