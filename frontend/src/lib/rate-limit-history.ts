import type { RateLimitHistoryPoint } from "@/types";

export interface RateLimitChartPoint {
  time: number;
  pointsUsed: number | null;
  pointsMax: number | null;
  requestsRemaining: number | null;
  requestsLimit: number | null;
}

/** Chart rows in time order. A missing bin becomes an empty row, so the line breaks instead of bridging the gap. */
export function rateLimitChartPoints(samples: RateLimitHistoryPoint[], binMinutes: number): RateLimitChartPoint[] {
  const bin = binMinutes * 60_000;
  const rows: RateLimitChartPoint[] = [];
  for (const sample of samples) {
    const time = Date.parse(sample.at);
    const previous = rows.at(-1);
    if (previous && time - previous.time > bin) {
      rows.push({ time: previous.time + bin, pointsUsed: null, pointsMax: null, requestsRemaining: null, requestsLimit: null });
    }
    rows.push({ time, pointsUsed: sample.pointsUsed, pointsMax: sample.pointsMax,
      requestsRemaining: sample.requestsRemaining, requestsLimit: sample.requestsLimit });
  }
  return rows;
}
