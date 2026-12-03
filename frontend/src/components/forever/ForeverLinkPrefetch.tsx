"use client";

import { useEffect } from "react";
import { useQueryClient, type FetchQueryOptions } from "@tanstack/react-query";
import { foreverPageQueries } from "@/lib/forever-page-queries";

/**
 * Starts loading a Forever page's data when the pointer or keyboard focus reaches a link to it, so the page usually
 * has its data by the time the click lands. Data that is still fresh is not fetched again.
 */
export default function ForeverLinkPrefetch() {
  const client = useQueryClient();
  useEffect(() => {
    const prefetch = (event: Event) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href^='/forever']") : null;
      if (!link) return;
      // The page's queries return different data types; prefetching only stores what each one returns.
      for (const query of foreverPageQueries(new URL(link.href))) void client.prefetchQuery(query as FetchQueryOptions);
    };
    document.addEventListener("pointerover", prefetch);
    document.addEventListener("focusin", prefetch);
    return () => {
      document.removeEventListener("pointerover", prefetch);
      document.removeEventListener("focusin", prefetch);
    };
  }, [client]);
  return null;
}
