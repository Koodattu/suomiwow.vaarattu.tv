// Data that server-rendered pages load from the backend. Server code only.
import { dehydrate, QueryClient, type DehydratedState } from "@tanstack/react-query";

// Keeps a slow API from holding back the page; the browser then fetches the data itself.
const SERVER_DATA_TIMEOUT_MS = 2000;
// Visitors arriving within this window share one backend request. Data older than this is
// never served, unlike Next's fetch cache, which hands out stale data while it refreshes.
const SERVER_DATA_CACHE_MS = 15_000;

const recentServerData = new Map<string, { expiresAt: number; data: Promise<unknown> }>();

export function loadRecent<T>(key: string, load: (signal: AbortSignal) => Promise<T>): Promise<T> {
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

/** A query whose function needs nothing from React Query but the abort signal. */
export interface ServerQuery {
  queryKey: readonly unknown[];
  queryFn?: unknown;
}

/**
 * Loads the queries a page shows first, for a HydrationBoundary. A query that fails or times out is
 * left out, and the browser fetches it as before.
 */
export async function prefetchQueries(queries: (ServerQuery | false | null | undefined)[]): Promise<DehydratedState> {
  const client = new QueryClient();
  await Promise.all(queries.map((query) => {
    if (!query) return;
    const load = query.queryFn as (context: { signal: AbortSignal }) => Promise<unknown>;
    return client.prefetchQuery({
      queryKey: query.queryKey,
      queryFn: () => loadRecent(JSON.stringify(query.queryKey), (signal) => load({ signal })),
      retry: false,
    });
  }));
  return dehydrate(client);
}
