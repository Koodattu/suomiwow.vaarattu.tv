import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/queries";
import HomePage from "./HomePage";

// Keeps a slow API from holding back the page; the browser then fetches the data itself.
const HOME_DATA_SERVER_TIMEOUT_MS = 2000;

export default async function Home() {
  const queryClient = new QueryClient();
  await queryClient.prefetchQuery({
    queryKey: queryKeys.home,
    queryFn: () => api.getHomeData(AbortSignal.timeout(HOME_DATA_SERVER_TIMEOUT_MS)),
  });

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <HomePage />
    </HydrationBoundary>
  );
}
