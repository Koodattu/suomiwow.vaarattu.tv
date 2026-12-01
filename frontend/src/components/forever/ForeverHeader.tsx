"use client";

import ForeverSearch from "./ForeverSearch";
import world from "./forever.module.css";
import styles from "./header.module.css";

/** Page title and search. Section links live in the Forever top bar. */
export default function ForeverHeader({ title, search }: { title: string; search?: string }) {
  return <header className={styles.header}>
    <h1 className={`${world.title} ${styles.title}`}>{title}</h1>
    <div className={styles.action}><ForeverSearch key={search} initial={search} /></div>
  </header>;
}
