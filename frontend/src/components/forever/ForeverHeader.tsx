"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import ForeverNav, { type ForeverSection } from "./ForeverNav";
import ForeverSearch from "./ForeverSearch";
import world from "./forever.module.css";
import styles from "./header.module.css";

export default function ForeverHeader({ title, current, search }: { title: string; current?: ForeverSection; search?: string }) {
  const t = useTranslations("forever");
  return <header className={styles.header}>
    <div className={styles.heading}>
      <Link href="/forever" className={`${world.wordmark} ${styles.wordmark}`} aria-label={t("brand")}><small>SuomiWoW</small><strong>Forever</strong></Link>
      <h1 className={`${world.title} ${styles.title}`}>{title}</h1>
    </div>
    <ForeverNav current={current} />
    <div className={styles.action}><ForeverSearch key={search} initial={search} /></div>
  </header>;
}
