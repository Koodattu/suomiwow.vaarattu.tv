import { HydrationBoundary } from "@tanstack/react-query";
import ForeverGuildDirectory from "@/components/forever/ForeverGuildDirectory";
import { foreverGuildDirectoryOptions } from "@/lib/forever-queries";
import { prefetchQueries } from "@/lib/server-data";

export default async function ForeverGuildsPage() {
  return <HydrationBoundary state={await prefetchQueries([foreverGuildDirectoryOptions()])}><ForeverGuildDirectory /></HydrationBoundary>;
}
