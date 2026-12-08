"use client";

import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "@/lib/api";
import { rateLimitChartPoints, type RateLimitChartPoint } from "@/lib/rate-limit-history";
import type { RateLimitHistoryRange } from "@/types";

const ranges: RateLimitHistoryRange[] = ["6h", "24h", "7d", "30d"];
const LIMIT_COLOR = "#9CA3AF";

type SeriesKey = Exclude<keyof RateLimitChartPoint, "time">;

function UsageChart({ rows, value, limit, color, valueLabel, limitLabel, formatTime, formatFullTime }: {
  rows: RateLimitChartPoint[]; value: SeriesKey; limit: SeriesKey; color: string; valueLabel: string; limitLabel: string;
  formatTime: (time: number) => string; formatFullTime: (time: number) => string;
}) {
  return (
    <div>
      <div className="flex flex-wrap gap-4 text-xs text-gray-400" aria-hidden="true">
        <span className="flex items-center gap-1.5"><i className="inline-block h-0.5 w-4" style={{ backgroundColor: color }} />{valueLabel}</span>
        <span className="flex items-center gap-1.5"><i className="inline-block w-4 border-t border-dashed" style={{ borderColor: LIMIT_COLOR }} />{limitLabel}</span>
      </div>
      <div className="h-48 w-full [&_*:focus]:outline-none">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#374151" opacity={0.7} />
            <XAxis dataKey="time" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={formatTime}
              tick={{ fill: "#9CA3AF", fontSize: 11 }} stroke="#4B5563" tickLine={false} minTickGap={24} />
            <YAxis domain={[0, "auto"]} tick={{ fill: "#9CA3AF", fontSize: 11 }} stroke="#4B5563" tickLine={false} width={48} allowDecimals={false}
              tickFormatter={(amount: number) => amount.toLocaleString()} />
            <Tooltip
              contentStyle={{ backgroundColor: "#1F2937", border: "1px solid #374151", borderRadius: "0.5rem" }}
              labelStyle={{ color: "#9CA3AF" }}
              labelFormatter={(time) => formatFullTime(Number(time))}
              formatter={(amount, name) => [Number(amount).toLocaleString(), name === value ? valueLabel : limitLabel]}
            />
            <Line type="stepAfter" dataKey={limit} stroke={LIMIT_COLOR} strokeWidth={1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
            <Line type="linear" dataKey={value} stroke={color} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** WCL points and request-cap usage over time, one pair of charts per credential bucket. */
export default function WclRateLimitHistory() {
  const t = useTranslations("admin.rateLimit");
  const locale = useLocale();
  const [range, setRange] = useState<RateLimitHistoryRange>("24h");
  const history = useQuery({
    queryKey: ["admin", "rate-limit-history", range],
    queryFn: ({ signal }) => api.getAdminRateLimitHistory(range, signal),
    refetchInterval: 60_000,
  });
  const shortRange = range === "6h" || range === "24h";
  const timeFormat = useMemo(() => new Intl.DateTimeFormat(locale, shortRange
    ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }), [locale, shortRange]);
  const fullTimeFormat = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }), [locale]);
  const numberFormat = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const formatTime = (time: number) => timeFormat.format(time);
  const formatFullTime = (time: number) => fullTimeFormat.format(time);

  const bucketLabel = (bucket: string) => {
    const id = bucket.split(":").at(-1);
    return id === "client" ? t("clientBucket") : id === "user" ? t("userBucket") : t("sharedBucket");
  };
  const buckets = history.data?.buckets ?? [];

  return (
    <section className="mb-6 rounded-lg bg-gray-700 p-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-medium text-white">{t("historyTitle")}</h3>
        <div className="flex rounded-md bg-gray-900/80 p-1" role="group" aria-label={t("historyRange")}>
          {ranges.map((option) => (
            <button key={option} type="button" aria-pressed={range === option} onClick={() => setRange(option)}
              className={`min-h-8 rounded px-3 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 ${range === option ? "bg-cyan-950 text-cyan-100" : "text-gray-400 hover:bg-white/5 hover:text-white"}`}>
              {t(`range.${option}`)}
            </button>
          ))}
        </div>
      </div>

      {history.isError && !history.data ? (
        <p className="text-sm text-red-300">{t("historyFailed")}</p>
      ) : history.isPending ? (
        <div className="h-48 animate-pulse rounded bg-gray-800" />
      ) : buckets.length === 0 ? (
        <p className="text-sm text-gray-400">{t("noReadings")}</p>
      ) : buckets.map(({ bucket, samples }) => {
        const rows = rateLimitChartPoints(samples, history.data.binMinutes);
        const latest = samples.at(-1)!;
        const peak = Math.max(...samples.map((sample) => sample.pointsUsed));
        const withCap = samples.filter((sample) => sample.requestsRemaining !== null && sample.requestsLimit !== null);
        const lowest = withCap.length ? Math.min(...withCap.map((sample) => sample.requestsRemaining!)) : null;
        return (
          <div key={bucket} className="space-y-4">
            {buckets.length > 1 && <h4 className="text-sm font-medium text-gray-300">{bucketLabel(bucket)}</h4>}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div>
                <p className="mb-2 text-sm text-gray-300 tabular-nums">
                  {t("peakPoints", { used: numberFormat.format(Math.round(peak)), max: numberFormat.format(latest.pointsMax) })}
                </p>
                <UsageChart rows={rows} value="pointsUsed" limit="pointsMax" color="#F59E0B"
                  valueLabel={t("pointsUsed")} limitLabel={t("hourlyLimit")} formatTime={formatTime} formatFullTime={formatFullTime} />
              </div>
              <div>
                {lowest === null ? (
                  <p className="text-sm text-gray-400">{t("noReadings")}</p>
                ) : (
                  <>
                    <p className="mb-2 text-sm text-gray-300 tabular-nums">
                      {t("lowestRequests", { remaining: numberFormat.format(lowest), limit: numberFormat.format(withCap.at(-1)!.requestsLimit!) })}
                    </p>
                    <UsageChart rows={rows} value="requestsRemaining" limit="requestsLimit" color="#38BDF8"
                      valueLabel={t("requestsRemaining")} limitLabel={t("requestCap")} formatTime={formatTime} formatFullTime={formatFullTime} />
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
}
