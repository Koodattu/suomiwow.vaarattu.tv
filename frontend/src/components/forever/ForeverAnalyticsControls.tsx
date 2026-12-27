"use client";

import type { CSSProperties } from "react";
import { useFormatter, useTranslations } from "next-intl";
import styles from "./analytics.module.css";

export const analyticsDate = (date: string) => new Intl.DateTimeFormat("fi-FI", {
  timeZone: "Europe/Helsinki", day: "numeric", month: "numeric", year: "numeric",
}).format(new Date(`${date}T12:00:00Z`));

/** Counts and shares in the reader's own number format. */
export function useAnalyticsNumbers() {
  const format = useFormatter();
  const number = { format: (value: number) => format.number(value, { maximumFractionDigits: 1 }) };
  return { number, percent: (count: number, total: number) => format.number(total ? count / total : 0, { style: "percent", maximumFractionDigits: 1 }) };
}

export default function ForeverAnalyticsControls({ days, index, minimum, onDate, onMinimum }: {
  days: string[]; index: number; minimum: number;
  onDate: (date: string | null) => void; onMinimum: (level: number) => void;
}) {
  const t = useTranslations("forever.analytics");
  const last = days.length - 1;
  const current = index === last;
  const dateLabel = current ? t("today") : analyticsDate(days[index]);
  return <section className={styles.controls} aria-label={t("explore")}>
    <div className={styles.control}>
      <div className={styles.controlLabel}><label htmlFor="analytics-date">{t("date")}</label>
        {!current && <button className={styles.controlReset} onClick={() => onDate(null)}>{t("today")}</button>}
        <output htmlFor="analytics-date">{dateLabel}</output></div>
      <input id="analytics-date" type="range" min={0} max={last} step={1} value={index} disabled={last === 0} style={{ "--at": `${last ? index / last * 100 : 100}%` } as CSSProperties}
        aria-valuetext={dateLabel} onChange={event => { const next = Number(event.target.value); onDate(next === last ? null : days[next]); }} />
    </div>
    <div className={styles.control}>
      <div className={styles.controlLabel}><label htmlFor="analytics-minimum">{t("minimumLevel")}</label>
        {minimum > 1 && <button className={styles.controlReset} onClick={() => onMinimum(1)}>{t("allLevels")}</button>}
        <output htmlFor="analytics-minimum">{minimum}+</output></div>
      <input id="analytics-minimum" type="range" min={1} max={60} step={1} value={minimum} style={{ "--at": `${(minimum - 1) / 59 * 100}%` } as CSSProperties}
        aria-valuetext={t("levelAndAbove", { level: minimum })} onChange={event => onMinimum(Number(event.target.value))} />
    </div>
  </section>;
}
