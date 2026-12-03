import { HydrationBoundary } from "@tanstack/react-query";
import ForeverHub from "@/components/forever/ForeverHub";
import { foreverHubOptions } from "@/lib/forever-queries";
import { prefetchQueries } from "@/lib/server-data";

export default async function ForeverHubPage() {
  return <HydrationBoundary state={await prefetchQueries([foreverHubOptions()])}><ForeverHub /></HydrationBoundary>;
}
