import ForeverSearchResults from "@/components/forever/ForeverSearchResults";
import { foreverSearchTerm } from "@/lib/forever-search";
import { searchParamReader, type SearchParams } from "@/lib/search-params";

export default async function ForeverSearchPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return <ForeverSearchResults term={foreverSearchTerm(searchParamReader(await searchParams)("q"))} />;
}
