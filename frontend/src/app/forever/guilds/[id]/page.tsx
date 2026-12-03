import { HydrationBoundary } from "@tanstack/react-query";
import ForeverGuildDetail from "@/components/forever/ForeverGuildDetail";
import { foreverRouteIdentity } from "@/lib/forever-api";
import { foreverGuildOptions } from "@/lib/forever-queries";
import { prefetchQueries } from "@/lib/server-data";

export default async function ForeverGuildPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: segment } = await params;
  const state = await prefetchQueries([foreverGuildOptions(foreverRouteIdentity(segment))]);
  return <HydrationBoundary state={state}><ForeverGuildDetail segment={segment} /></HydrationBoundary>;
}
