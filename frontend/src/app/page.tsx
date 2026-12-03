import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import { cookies } from "next/headers";
import { api } from "@/lib/api";
import { buildEventFilters, readPreferences } from "@/lib/preference-cookies";
import { HOME_EVENT_COUNT, queryKeys } from "@/lib/queries";
import HomePage from "./HomePage";

// Keeps a slow API from holding back the page; the browser then fetches the data itself.
const SERVER_DATA_TIMEOUT_MS = 2000;
// Visitors arriving within this window share one backend request. Data older than this is
// never served, unlike Next's fetch cache, which hands out stale data while it refreshes.
const SERVER_DATA_CACHE_MS = 15_000;

const recentServerData = new Map<string, { expiresAt: number; data: Promise<unknown> }>();

function loadRecent<T>(key: string, load: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const now = Date.now();
  const cached = recentServerData.get(key);
  if (cached && cached.expiresAt > now) return cached.data as Promise<T>;

  for (const [cachedKey, entry] of recentServerData) {
    if (entry.expiresAt <= now) recentServerData.delete(cachedKey);
  }

  const data = load(AbortSignal.timeout(SERVER_DATA_TIMEOUT_MS));
  recentServerData.set(key, { expiresAt: now + SERVER_DATA_CACHE_MS, data });
  // A failed request is not reused; the next visitor tries again.
  data.catch(() => recentServerData.delete(key));
  return data;
}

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
