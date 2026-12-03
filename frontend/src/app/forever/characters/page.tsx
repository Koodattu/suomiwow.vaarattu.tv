import { HydrationBoundary } from "@tanstack/react-query";
import ForeverCharacters from "@/components/forever/ForeverCharacters";
import { foreverRecordBoards, type ForeverRecordBoard } from "@/lib/forever-api";
import { emptyForeverFilters, foreverLevelingOptions } from "@/lib/forever-leveling-query";
import { foreverRecordsOptions, readForeverRecordsRequest } from "@/lib/forever-queries";
import { prefetchQueries } from "@/lib/server-data";
import { searchParamReader, type SearchParams } from "@/lib/search-params";

export default async function ForeverCharactersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const get = searchParamReader(await searchParams);
  // Leveling is the default tab, also for an unknown board, as in ForeverCharacters.
  const recordBoard = foreverRecordBoards.includes(get("board") as ForeverRecordBoard);
  const state = await prefetchQueries([recordBoard
    ? foreverRecordsOptions(readForeverRecordsRequest(get).request)
    : foreverLevelingOptions(emptyForeverFilters, 1)]);
  return <HydrationBoundary state={state}><ForeverCharacters /></HydrationBoundary>;
}
