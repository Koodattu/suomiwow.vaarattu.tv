import { HydrationBoundary } from "@tanstack/react-query";
import ForeverRaidsView from "@/components/forever/ForeverRaidsView";
import { foreverRaidsOptions } from "@/lib/forever-queries";
import { prefetchQueries } from "@/lib/server-data";

export default async function ForeverRaidsPage() {
  return <HydrationBoundary state={await prefetchQueries([foreverRaidsOptions()])}><ForeverRaidsView /></HydrationBoundary>;
}
