"use client";

import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import ForeverHeader from "@/components/forever/ForeverHeader";
import ForeverAnalyticsCharts from "@/components/forever/ForeverAnalyticsCharts";
import ForeverPopulation from "@/components/forever/ForeverPopulation";
import ForeverAnalyticsControls, { analyticsDate } from "@/components/forever/ForeverAnalyticsControls";
import { foreverAnalyticsOptions, INITIAL_ANALYTICS_REQUEST } from "@/lib/forever-queries";
import { ForeverErrorMessage, ForeverUpdated } from "@/components/forever/ForeverShared";
import world from "@/components/forever/forever.module.css";
import styles from "@/components/forever/analytics.module.css";

// Dragging a slider asks the server once it settles; each answer is a single date's figures.
const SLIDER_SETTLE_MS = 120;

const number = new Intl.NumberFormat("fi-FI", { maximumFractionDigits: 1 });
export default function ForeverAnalyticsView() {
  const t = useTranslations("forever");
  // A null date follows today across refetches and midnight; past selections stay put.
  const [selectedDate, setSelectedDate] = useState<string | null>(INITIAL_ANALYTICS_REQUEST.date);
  const [minimum, setMinimum] = useState(INITIAL_ANALYTICS_REQUEST.minimum);
  const [request, setRequest] = useState(INITIAL_ANALYTICS_REQUEST);
  useEffect(() => {
    if (request.date === selectedDate && request.minimum === minimum) return;
    const timer = setTimeout(() => setRequest({ date: selectedDate, minimum }), SLIDER_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [selectedDate, minimum, request]);
  const query = useQuery({ ...foreverAnalyticsOptions(request), placeholderData: keepPreviousData });
  const data = query.data;
  const days = data?.days ?? [];
  const last = days.length - 1;
  const index = selectedDate ? Math.max(0, days.indexOf(selectedDate)) : last;
  const past = data?.date != null && data.date !== days[last];
  return <div className={world.world}><div className={world.shell}>
    <ForeverHeader title={t("analytics.title")} />
    {query.error && <div className={styles.error}><ForeverErrorMessage error={query.error} /><button className={world.button} onClick={() => void query.refetch()}>{t("progress.tryAgain")}</button></div>}
    {query.isPending ? <div className={styles.loading} role="status">{t("loading")}</div> : data && <>
      <dl className={styles.summary}>
        <div><dt>{t("analytics.tracked")}</dt><dd>{number.format(data.total)}</dd></div>
        <div><dt>{t("analytics.active24h")}</dt><dd>{data.historyCharacters ? <>{number.format(data.active24h)} <small>{number.format(100 * data.active24h / data.total)} %</small></> : "—"}</dd></div>
        <div><dt>{t("analytics.new24h")}</dt><dd>{data.new24h == null ? "—" : number.format(data.new24h)}</dd></div>
        <div><dt>{t("analytics.levelsGained24h")}</dt><dd>{data.levelsGained24h == null ? "—" : number.format(data.levelsGained24h)}</dd></div>
        <div><dt>{t("analytics.medianLevel")}</dt><dd>{data.medianLevel === null ? "—" : number.format(data.medianLevel)}</dd></div>
        <div><dt>{t("statistics.atMaxLevel")}</dt><dd>{number.format(data.atMaxLevel)}</dd></div>
        <div className={styles.updated}><dt>{past ? t("analytics.dayEnd") : t("checked")}</dt><dd>{past && data.date ? analyticsDate(data.date) : <ForeverUpdated value={data.generatedAt} />}</dd></div>
      </dl>
      {data.total > 0 && <ForeverPopulation statistics={data.statistics} total={data.total} loading={false} layout="analytics" />}
      <ForeverAnalyticsCharts data={data} distribution={data.distribution} distributionMaximum={data.distributionMaximum} minimumLevel={data.minimum}
        controls={days.length > 0 && <ForeverAnalyticsControls days={days} index={index} minimum={minimum} onDate={setSelectedDate} onMinimum={setMinimum} />} />
    </>}
  </div></div>;
}
