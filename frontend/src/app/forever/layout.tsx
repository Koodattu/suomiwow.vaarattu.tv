import type { ReactNode } from "react";
import { headers } from "next/headers";
import { HydrationBoundary } from "@tanstack/react-query";
import ForeverClock from "@/components/forever/ForeverClock";
import ForeverLinkPrefetch from "@/components/forever/ForeverLinkPrefetch";
import ForeverNav from "@/components/forever/ForeverNav";
import styles from "@/components/forever/nav.module.css";
import { foreverPageQueries } from "@/lib/forever-page-queries";
import { prefetchQueries } from "@/lib/server-data";

// The time this page was rendered on the server.
const renderedAt = () => Date.now();

/**
 * A page opened from its address arrives with its data. Next keeps this layout while visitors move between Forever
 * pages, tabs, filters and result pages, so those never wait here for the backend: the browser shows what it already
 * has and fetches the rest itself.
 */
export default async function ForeverLayout({ children }: { children: ReactNode }) {
  const url = (await headers()).get("x-forever-url");
  const state = await prefetchQueries(url ? foreverPageQueries(new URL(url, "http://localhost")) : []);
  return <div className={styles.page}>
    <ForeverNav />
    <ForeverLinkPrefetch />
    <div className={styles.content}>
      <ForeverClock serverNow={renderedAt()}><HydrationBoundary state={state}>{children}</HydrationBoundary></ForeverClock>
    </div>
  </div>;
}
