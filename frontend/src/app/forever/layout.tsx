import type { ReactNode } from "react";
import ForeverClock from "@/components/forever/ForeverClock";
import ForeverNav from "@/components/forever/ForeverNav";
import styles from "@/components/forever/nav.module.css";

// The time this page was rendered on the server.
const renderedAt = () => Date.now();

export default function ForeverLayout({ children }: { children: ReactNode }) {
  return <div className={styles.page}>
    <ForeverNav />
    <div className={styles.content}><ForeverClock serverNow={renderedAt()}>{children}</ForeverClock></div>
  </div>;
}
