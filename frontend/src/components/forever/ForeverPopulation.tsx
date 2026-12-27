"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { ForeverStatistics } from "@/lib/forever-api";
import { factionColors, Section } from "./ForeverShared";
import styles from "./analytics.module.css";

const factions = ["horde", "alliance", "unknown"] as const;
const factionOf = (name: string | null) => name === "Horde" ? "horde" : name === "Alliance" ? "alliance" : "unknown";

/** How the factions split every ruleset, and the whole population on the first row. Each bar is one row's 100 %. */
export default function ForeverPopulation({ statistics, total }: { statistics: ForeverStatistics; total: number }) {
  const t = useTranslations("forever"), format = useFormatter();
  const split = (entries: { name: string | null; count: number }[]) => Object.fromEntries(factions.map(faction =>
    [faction, entries.reduce((sum, entry) => factionOf(entry.name) === faction ? sum + entry.count : sum, 0)])) as Record<typeof factions[number], number>;
  const rows = [
    { key: "all", name: t("all"), count: total, counts: split(statistics.factions) },
    ...statistics.rulesets.map(({ name, count }) => ({ key: name ?? "unknown", name: name || t("statistics.unknown"), count,
      counts: split(statistics.combinations.filter(entry => entry.ruleset === name).map(entry => ({ name: entry.faction, count: entry.count }))) })),
  ];
  const shown = factions.filter(faction => rows[0].counts[faction] > 0);
  return <Section className={styles.population} title={t("statistics.combinations")}>
    <table className={styles.split}>
      <thead><tr><th scope="col">{t("ruleset")}</th><td />
        {shown.map(faction => <th key={faction} scope="col"><i aria-hidden="true" style={{ background: factionColors[faction] }} />{t(faction === "unknown" ? "statistics.unknown" : `factions.${faction}`)}</th>)}
        <th scope="col">{t("charactersPage")}</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.key}>
        <th scope="row">{row.name}</th>
        <td className={styles.splitBar} aria-hidden="true"><span>{shown.map(faction => <i key={faction} style={{ flexGrow: row.counts[faction], backgroundColor: factionColors[faction] }} />)}</span></td>
        {shown.map(faction => <td key={faction}>{format.number(row.counts[faction])} <small>{format.number(row.count ? row.counts[faction] / row.count : 0, { style: "percent", maximumFractionDigits: 0 })}</small></td>)}
        <td><strong>{format.number(row.count)}</strong></td>
      </tr>)}</tbody>
    </table>
  </Section>;
}
