import type { FetchQueryOptions, QueryClient, QueryKey } from "@tanstack/react-query";

/**
 * Shows cached data at once, then the server's copy if it differs; cached data that is still fresh needs no request.
 * `show` hears whether it got the cached copy. A failed request rejects even when the cached copy was already shown.
 */
export async function showCachedThenFresh<T, Key extends QueryKey>(
  client: QueryClient,
  options: FetchQueryOptions<T, Error, T, Key>,
  show: (data: T, fromCache: boolean) => void,
): Promise<void> {
  const cached = client.getQueryData<T>(options.queryKey);
  if (cached !== undefined) show(cached, true);
  const fetched = await client.fetchQuery(options);
  // The cache keeps its old object when the server's copy is unchanged, so that copy is not shown twice.
  const fresh = client.getQueryData<T>(options.queryKey) ?? fetched;
  if (fresh !== cached) show(fresh, false);
}
