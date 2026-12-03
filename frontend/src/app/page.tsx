import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import { cookies } from "next/headers";
import { api } from "@/lib/api";
import { buildEventFilters, readPreferences } from "@/lib/preference-cookies";
import { HOME_EVENT_COUNT, queryKeys } from "@/lib/queries";
import { loadRecent } from "@/lib/server-data";
import HomePage from "./HomePage";

// A new seed on every render, so "random" horse race mode changes between visits.
function createHorseRaceSeed() {
  return Math.floor(Math.random() * 2 ** 32);
}

export default async function Home() {
  const cookieStore = await cookies();
  const { homePage, eventFilters } = readPreferences((name) => cookieStore.get(name)?.value);
  const filters = buildEventFilters(eventFilters);
  const queryClient = new QueryClient();

  await Promise.all([
    queryClient.prefetchQuery({
      queryKey: queryKeys.home,
      queryFn: () => loadRecent("home", (signal) => api.getHomeData({ signal })),
    }),
    homePage.showEvents &&
      queryClient.prefetchQuery({
        queryKey: queryKeys.events.paginated(1, HOME_EVENT_COUNT, filters),
        queryFn: () => loadRecent(`events:${JSON.stringify(filters)}`, (signal) => api.getEventsPaginated(1, HOME_EVENT_COUNT, filters, { signal })),
      }),
  ]);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <HomePage horseRaceSeed={createHorseRaceSeed()} />
    </HydrationBoundary>
  );
}
