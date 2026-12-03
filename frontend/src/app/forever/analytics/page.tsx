import { HydrationBoundary } from "@tanstack/react-query";
import ForeverAnalyticsView from "@/components/forever/ForeverAnalyticsView";
import { foreverAnalyticsOptions, INITIAL_ANALYTICS_REQUEST } from "@/lib/forever-queries";
import { prefetchQueries } from "@/lib/server-data";

export default async function ForeverAnalyticsPage() {
  return <HydrationBoundary state={await prefetchQueries([foreverAnalyticsOptions(INITIAL_ANALYTICS_REQUEST)])}><ForeverAnalyticsView /></HydrationBoundary>;
}
