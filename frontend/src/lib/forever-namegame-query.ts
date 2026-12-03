import { queryOptions } from "@tanstack/react-query";
import { foreverApi } from "./forever-api";

export interface NamegameBoard {
  generatedAt: string;
  names: { name: string; category: string; score: number; rank: number }[];
  categories: string[]; total: number; page: number; pageSize: number;
}

export interface NamegameOverview {
  generatedAt: string; total: number;
  boards: { category: string; total: number; names: NamegameBoard["names"] }[];
}

export function namegameOverviewOptions() {
  return queryOptions({
    queryKey: ["forever", "namegame", "overview"],
    queryFn: ({ signal }) => foreverApi<NamegameOverview>("forever/namegame/overview", "GET", undefined, signal),
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
}

export function namegameOptions(filters: { category: string; search: string; sort: string }, page: number) {
  return queryOptions({
    queryKey: ["forever", "namegame", filters, page],
    queryFn: ({ signal }) => foreverApi<NamegameBoard>(`forever/namegame?${new URLSearchParams({ ...filters, page: String(page) })}`, "GET", undefined, signal),
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
}

/** The overview, or one board with its filters and page, as the address asks for. */
export function readNamegameRequest(get: (key: string) => string | null) {
  const pageParam = get("page") || "1";
  return {
    expanded: get("view") === "all" || ["category", "search", "sort", "page"].some(key => get(key) !== null),
    filters: { category: get("category") || "", search: get("search") || "", sort: get("sort") || "score-desc" },
    page: /^[1-9]\d{0,6}$/.test(pageParam) ? Number(pageParam) : 1,
  };
}
