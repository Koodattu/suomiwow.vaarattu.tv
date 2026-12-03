import { HydrationBoundary } from "@tanstack/react-query";
import ForeverSearchResults from "@/components/forever/ForeverSearchResults";
import { foreverSearchOptions, RESULTS_LIMIT } from "@/lib/forever-search";
import { prefetchQueries } from "@/lib/server-data";
import { searchParamReader, type SearchParams } from "@/lib/search-params";

export default async function ForeverSearchPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const term = (searchParamReader(await searchParams)("q") ?? "").trim().slice(0, 100);
  const state = await prefetchQueries([term ? foreverSearchOptions(term, RESULTS_LIMIT) : null]);
  return <HydrationBoundary state={state}><ForeverSearchResults term={term} /></HydrationBoundary>;
}
