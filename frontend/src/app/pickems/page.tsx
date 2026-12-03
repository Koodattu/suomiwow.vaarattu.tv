import { HydrationBoundary } from "@tanstack/react-query";
import { pickemsListOptions } from "@/lib/queries";
import { prefetchQueries } from "@/lib/server-data";
import PickemsPage from "./PickemsPage";

// The time this page was rendered on the server.
const renderedAt = () => Date.now();

/** The pickems list arrives with the page. A pickem's details hold the visitor's own picks, so the browser loads them. */
export default async function Pickems({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ pickem }, state] = await Promise.all([searchParams, prefetchQueries([pickemsListOptions])]);
  return (
    <HydrationBoundary state={state}>
      <PickemsPage initialPickemId={typeof pickem === "string" ? pickem : null} serverNow={renderedAt()} />
    </HydrationBoundary>
  );
}
