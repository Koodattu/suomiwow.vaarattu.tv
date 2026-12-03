import { HydrationBoundary } from "@tanstack/react-query";
import ForeverCharacterProfile from "@/components/forever/ForeverCharacterProfile";
import { foreverRouteIdentity } from "@/lib/forever-api";
import { foreverCharacterOptions } from "@/lib/forever-queries";
import { prefetchQueries } from "@/lib/server-data";

export default async function ForeverCharacterPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: segment } = await params;
  const state = await prefetchQueries([foreverCharacterOptions(foreverRouteIdentity(segment))]);
  return <HydrationBoundary state={state}><ForeverCharacterProfile segment={segment} /></HydrationBoundary>;
}
