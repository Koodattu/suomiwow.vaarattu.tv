import { HydrationBoundary } from "@tanstack/react-query";
import ForeverNamegame from "@/components/forever/ForeverNamegame";
import { namegameOptions, namegameOverviewOptions, readNamegameRequest } from "@/lib/forever-namegame-query";
import { prefetchQueries } from "@/lib/server-data";
import { searchParamReader, type SearchParams } from "@/lib/search-params";

export default async function ForeverNamegamePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { expanded, filters, page } = readNamegameRequest(searchParamReader(await searchParams));
  const state = await prefetchQueries([expanded ? namegameOptions(filters, page) : namegameOverviewOptions()]);
  return <HydrationBoundary state={state}><ForeverNamegame /></HydrationBoundary>;
}
