"use client";

import type { CSSProperties } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Rectangle, ResponsiveContainer, Tooltip, XAxis, YAxis, type BarShapeProps } from "recharts";
import { useTranslations } from "next-intl";
import { useAnalyticsNumbers } from "./ForeverAnalyticsControls";
import { formatForeverDate, type ForeverAnalytics } from "@/lib/forever-api";
import { levelAxisBreak } from "@/lib/forever-level-axis";
import ForeverPopulation from "./ForeverPopulation";
import { classColor, factionColors, FactionIcon, Section } from "./ForeverShared";
import styles from "./analytics.module.css";

const axis = { fill: "var(--muted)", fontSize: 12 };
const factionNames = { horde: "Horde", alliance: "Alliance", unknown: null };
// Faction colours lifted for small text on the blue surfaces; bars keep the standard ones.
const factionText = { ...factionColors, alliance: "#6aa2e3", horde: "#de7a73" };
const grid = "#bfe6f424", axisLine = "#bfe6f440";
const date = (timestamp: number) => new Intl.DateTimeFormat("fi-FI", { timeZone: "Europe/Helsinki", day: "numeric", month: "numeric" }).format(timestamp);

/** A bar cut by the axis break: a slanted gap near its top and its true count above it. */
function LevelBar({ ceiling, lastIndex, ...props }: BarShapeProps & { ceiling: number | undefined; lastIndex: number }) {
  const { number } = useAnalyticsNumbers(), count = (props.payload as ForeverAnalytics["levels"][number]).count;
  if (ceiling === undefined || count <= ceiling) return <Rectangle {...props} radius={[2, 2, 0, 0]} />;
  const { x, y, width, height, fill, index } = props, right = x + width, bottom = y + height;
  const cut = y + 12, gap = 2.5, slant = Math.min(3, width / 2);
  const anchor = index === 0 ? "start" : index === lastIndex ? "end" : "middle";
  return <g>
    <polygon fill={fill} points={`${x},${bottom} ${right},${bottom} ${right},${cut - slant + gap} ${x},${cut + slant + gap}`} />
    <polygon fill={fill} points={`${x},${y} ${right},${y} ${right},${cut - slant - gap} ${x},${cut + slant - gap}`} />
    <text x={anchor === "start" ? x : anchor === "end" ? right : x + width / 2} y={y - 5} textAnchor={anchor} fill="var(--text)" fontSize={12}>{number.format(count)}</text>
  </g>;
}

function PopulationBars({ title, entries, total, colored = false }: {
  title: string; entries: ((ForeverAnalytics["classes"][number] | ForeverAnalytics["races"][number]) & { key?: string; faction?: keyof typeof factionColors | null })[]; total: number; colored?: boolean;
}) {
  const t = useTranslations("forever"), { number, percent } = useAnalyticsNumbers(), maximum = Math.max(1, ...entries.map(entry => entry.count));
  return <Section title={title}>
    <ol className={styles.bars}>{entries.map(entry => {
      const segments = "factions" in entry ? (Object.keys(factionColors) as (keyof typeof factionColors)[])
        .filter(faction => entry.factions[faction] > 0)
        .map(faction => ({ count: entry.factions[faction], color: factionColors[faction], label: t(faction === "unknown" ? "statistics.unknown" : `factions.${faction}`) })) : null;
      const breakdown = segments?.map(segment => `${segment.label}: ${number.format(segment.count)}`).join(" · ");
      return <li key={entry.key ?? entry.name ?? "unknown"}>
      <span className={styles.barName} style={colored ? { color: classColor(entry.name ?? undefined) } : undefined}>{entry.faction && <FactionIcon name={factionNames[entry.faction]} />}{entry.name || t("statistics.unknown")}</span>
      <span className={styles.barTrack} role={segments ? "img" : undefined} aria-label={breakdown} title={breakdown} aria-hidden={segments ? undefined : true}>
        {segments ? segments.map(segment => <i key={segment.label} aria-hidden="true" style={{ width: `${segment.count / maximum * 100}%`, backgroundColor: segment.color }} />)
          : <i style={{ width: `${entry.count / maximum * 100}%`, backgroundColor: classColor(entry.name ?? undefined) }} />}
      </span>
      <strong>{number.format(entry.count)}</strong><span className={styles.share}>{percent(entry.count, total)}</span>
    </li>; })}</ol>
  </Section>;
}

export default function ForeverAnalyticsCharts({ data, distribution = data.levels, distributionMaximum, minimumLevel = 1 }: {
  data: ForeverAnalytics; distribution?: ForeverAnalytics["levels"]; distributionMaximum: number; minimumLevel?: number;
}) {
  const t = useTranslations("forever"), { number, percent } = useAnalyticsNumbers();
  const distributionTotal = distribution.reduce((sum, entry) => sum + entry.count, 0);
  const levelBreak = levelAxisBreak(distribution.map(entry => entry.count));
  const activity = data.activity.map(point => ({ ...point, timestamp: Date.parse(point.at) }));
  const latestActivity = activity[activity.length - 1];
  const activeShare = latestActivity?.observed ? Math.round(1000 * latestActivity.active / latestActivity.observed) / 10 : null;
  const cells = new Map(data.combinations.map(entry => [JSON.stringify([entry.race, entry.className]), entry]));
  const raceRows = data.races.flatMap(race => {
    const factions = race.name === "Skyborne"
      ? (Object.keys(factionColors) as (keyof typeof factionColors)[]).filter(faction => race.factions[faction] > 0)
      : [null];
    return factions.map(faction => ({
      key: JSON.stringify([race.name, faction]),
      name: race.name || t("statistics.unknown"),
      accessibleName: faction ? `${race.name} · ${t(faction === "unknown" ? "statistics.unknown" : `factions.${faction}`)}` : race.name || t("statistics.unknown"),
      race: race.name, faction,
      count: faction ? race.factions[faction] : race.count,
      factions: faction ? { alliance: 0, horde: 0, unknown: 0, [faction]: race.factions[faction] } : race.factions,
      counts: data.classes.map(classEntry => {
        const combination = cells.get(JSON.stringify([race.name, classEntry.name]));
        return (faction ? combination?.factions[faction] : combination?.count) || 0;
      }),
    }));
  });
  const raceBars = [...raceRows].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "fi"));
  const matrixCounts = raceRows.flatMap(row => row.counts).filter(count => count > 0);
  const maximum = Math.max(1, ...matrixCounts);
  const minimum = Math.min(maximum, ...matrixCounts);
  const raceStyles = new Map(data.races.map(race => {
    const { alliance, horde } = race.factions;
    const style: CSSProperties = alliance && horde
      ? { backgroundImage: `linear-gradient(90deg, ${factionText.alliance} 50%, ${factionText.horde} 50%)`, backgroundClip: "text", color: "transparent" }
      : { color: alliance ? factionText.alliance : horde ? factionText.horde : factionText.unknown };
    return [race.name, style];
  }));
  return <div className={styles.grid}>
    <Section className={styles.full} title={t("analytics.levelDistribution")}>
      <div className={styles.chart}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <BarChart data={distribution} margin={{ top: levelBreak ? 20 : 12, right: 6, left: 0, bottom: 0 }} aria-label={t("analytics.levelDistribution")}>
            <CartesianGrid vertical={false} stroke={grid} strokeDasharray="3 4" />
            <XAxis dataKey="level" ticks={[1, 10, 20, 30, 40, 50, 60]} interval={0} tick={axis} tickLine={false} stroke={axisLine} />
            <YAxis domain={[0, levelBreak?.ceiling ?? distributionMaximum]} ticks={levelBreak?.ticks} allowDataOverflow={!levelBreak} allowDecimals={false} width={52} tick={axis} tickFormatter={number.format} axisLine={false} tickLine={false} />
            <Tooltip cursor={{ fill: "var(--row-hover)" }} content={({ active, payload }) => {
              const point = payload?.[0]?.payload as ForeverAnalytics["levels"][number] | undefined;
              return active && point ? <div className={styles.tooltip} role="status"><strong>{t("levelValue", { level: point.level })}</strong><span>{t("analytics.characterCount", { count: point.count })} · {percent(point.count, distributionTotal)}</span></div> : null;
            }} />
            <Bar dataKey={(entry: ForeverAnalytics["levels"][number]) => levelBreak ? Math.min(entry.count, levelBreak.ceiling) : entry.count} fill="var(--teal)" isAnimationActive={false}
              shape={(props: BarShapeProps) => <LevelBar {...props} ceiling={levelBreak?.ceiling} lastIndex={distribution.length - 1} />}>
              {distribution.map(entry => <Cell key={entry.level} fill={entry.level < minimumLevel ? "#2a5667" : "var(--teal)"} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Section>
    {data.total === 0 ? <p className={`${styles.full} ${styles.note}`}>{t(distributionTotal ? "analytics.noMatches" : "emptyTitle")}</p> : <>
    <PopulationBars title={t("analytics.classes")} entries={data.classes} total={data.total} colored />
    <PopulationBars title={t("analytics.races")} entries={raceBars} total={data.total} />
    <ForeverPopulation statistics={data.statistics} total={data.total} />
    <Section className={styles.full} title={t("analytics.raceClass")}
      aside={<span className={styles.heatLegend}><i aria-hidden="true" />{minimum === maximum ? number.format(maximum) : `${number.format(minimum)}–${number.format(maximum)}`} {t("charactersShort")}</span>}>
      <div className={styles.scroll} tabIndex={0} role="region" aria-label={t("analytics.matrixScroll")}>
        <table className={styles.matrix}>
          <thead><tr><th scope="col">{t("race")}</th>{data.classes.map(entry => <th key={entry.name ?? "unknown"} scope="col" style={{ color: classColor(entry.name ?? undefined) }}>{entry.name || t("statistics.unknown")}</th>)}</tr></thead>
          <tbody>{raceRows.map(row => <tr key={row.key}><th scope="row" aria-label={row.accessibleName}><span style={row.faction ? { color: factionText[row.faction] } : raceStyles.get(row.race)}>{row.faction && <FactionIcon name={factionNames[row.faction]} />}{row.name}</span></th>
            {data.classes.map((classEntry, index) => {
              const count = row.counts[index];
              const ratio = maximum === minimum ? 1 : (count - minimum) / (maximum - minimum);
              return <td key={classEntry.name ?? "unknown"} style={count ? { "--heat": `${Math.round(ratio * 100)}%` } as CSSProperties : undefined} data-zero={count === 0}>
                {count > 0 && <span title={`${row.accessibleName} · ${classEntry.name || t("statistics.unknown")}: ${number.format(count)} (${percent(count, data.total)})`}>{number.format(count)}</span>}
              </td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>
    </Section>
    <Section className={styles.full} title={t("analytics.activity")}
      aside={<dl className={styles.activityFacts}>
          <div><dt>{t("analytics.activeShort")}</dt><dd title={t("analytics.characterCount", { count: latestActivity?.active || 0 })}>{activeShare === null ? "—" : percent(activeShare, 100)}</dd></div>
          <div><dt>{t("analytics.inactiveShort")}</dt><dd title={t("analytics.characterCount", { count: latestActivity ? latestActivity.observed - latestActivity.active : 0 })}>{activeShare === null ? "—" : percent(100 - activeShare, 100)}</dd></div>
        </dl>}>
      {activity.length ? <>
        <p className={styles.note}>{data.onlineSince
          ? t("analytics.activityRuleOnline", { since: new Intl.DateTimeFormat("fi-FI", { timeZone: "Europe/Helsinki", day: "numeric", month: "numeric", year: "numeric" }).format(Date.parse(data.onlineSince)) })
          : t("analytics.activityRule")}</p>
        <div className={styles.legend}><span><i style={{ background: "var(--teal)" }} />{t("analytics.active")}</span><span><i style={{ background: "var(--muted)" }} />{t("analytics.observed")}</span></div>
        <div className={styles.chart}>
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <LineChart data={activity} margin={{ top: 10, right: 12, left: 0, bottom: 0 }} aria-label={t("analytics.activity")}>
              <CartesianGrid vertical={false} stroke={grid} strokeDasharray="3 4" />
              <XAxis dataKey="timestamp" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={date} tickCount={7} minTickGap={40} tick={axis} tickLine={false} stroke={axisLine} />
              <YAxis allowDecimals={false} domain={[0, "auto"]} width={52} tick={axis} tickFormatter={number.format} axisLine={false} tickLine={false} />
              <Tooltip content={({ active, payload }) => {
                const point = payload?.[0]?.payload as (typeof activity)[number] | undefined;
                return active && point ? <div className={styles.tooltip} role="status"><strong>{formatForeverDate(point.at)}</strong><span>{t("analytics.active")}: {number.format(point.active)} · {percent(point.active, point.observed)}</span><span>{t("analytics.observed")}: {number.format(point.observed)}</span>{point.partial && <small>{t("analytics.partialWindow")}</small>}</div> : null;
              }} />
              <Line dataKey="observed" type="linear" stroke="var(--muted)" strokeDasharray="5 4" strokeWidth={1.5} dot={false} isAnimationActive={false} />
              <Line dataKey="active" type="linear" stroke="var(--teal)" strokeWidth={2.5} dot={activity.length === 1 ? { r: 4 } : false} activeDot={{ r: 5 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </> : <p className={styles.note}>{t("analytics.noHistory")}</p>}
    </Section>
    </>}
  </div>;
}
