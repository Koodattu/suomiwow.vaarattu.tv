"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import styles from "./header.module.css";

export type ForeverSection = "characters" | "raids" | "analytics" | "namegame" | "guilds";

export default function ForeverNav({ current }: { current?: ForeverSection }) {
  const t = useTranslations("forever");
  return <nav className={styles.nav} aria-label={t("brand")}>
    <Link href="/forever/characters" aria-current={current === "characters" ? "page" : undefined}>{t("charactersPage")}</Link>
    <Link href="/forever/raids" aria-current={current === "raids" ? "page" : undefined}>{t("raids.title")}</Link>
    <Link href="/forever/analytics" aria-current={current === "analytics" ? "page" : undefined}>{t("analytics.title")}</Link>
    <Link href="/forever/namegame" aria-current={current === "namegame" ? "page" : undefined}>{t("namegame.title")}</Link>
    <Link href="/forever/guilds" aria-current={current === "guilds" ? "page" : undefined}>{t("guilds.title")}</Link>
  </nav>;
}
