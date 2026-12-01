import type { ReactNode } from "react";
import ForeverNav from "@/components/forever/ForeverNav";
import styles from "@/components/forever/nav.module.css";

export default function ForeverLayout({ children }: { children: ReactNode }) {
  return <div className={styles.page}>
    <ForeverNav />
    <div className={styles.content}>{children}</div>
  </div>;
}
