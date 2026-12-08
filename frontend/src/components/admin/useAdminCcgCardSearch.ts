"use client";

import { keepPreviousData, useQuery, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useDebouncedSearchQuery } from "@/features/fun/useFunGameSearch";
import type { CcgAdminCardSearchResponse, CcgCard } from "@/types";

const searchKey = ["admin", "ccg", "card-search"] as const;

/** Debounced admin card search. Results stay on screen while the next search loads. */
export function useAdminCcgCardSearch(search: string, limit: number, enabled = true) {
  const { trimmedQuery, debouncedQuery, isCurrent } = useDebouncedSearchQuery(enabled ? search : "");
  const active = trimmedQuery.length >= 2;
  const query = useQuery({
    queryKey: [...searchKey, debouncedQuery, limit],
    queryFn: () => api.searchAdminCcgCards(debouncedQuery, limit),
    enabled: debouncedQuery.length >= 2,
    placeholderData: keepPreviousData,
  });
  return {
    cards: active ? query.data?.cards ?? [] : [],
    loading: active && (!isCurrent || query.isFetching),
    error: active && isCurrent && query.isError ? query.error : null,
  };
}

/** Applies a change to every cached search result, such as a card's saved customization. */
export function updateAdminCcgCardSearchResults(queryClient: QueryClient, update: (card: CcgCard) => CcgCard) {
  queryClient.setQueriesData<CcgAdminCardSearchResponse>({ queryKey: searchKey }, (data) => data && { ...data, cards: data.cards.map(update) });
}
