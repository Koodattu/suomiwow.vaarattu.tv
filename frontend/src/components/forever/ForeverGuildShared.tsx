"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { CSSProperties } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { FiArrowLeft } from "react-icons/fi";
import { guildDirectoryQuery, readGuildDirectoryQuery } from "@/lib/forever-guilds";
import { ClassIcon } from "./ForeverIcons";
import { classColor } from "./ForeverShared";
import styles from "./guilds.module.css";

/** How many play each class, as a bar in its colour. */
export function ClassBars({ classes }: { classes: { name: string; count: number }[] }) {
  const format = useFormatter(), max = Math.max(1, ...classes.map(row => row.count));
  return <ul className={styles.classes}>{classes.map(row => <li key={row.name} style={{ "--class-color": classColor(row.name) } as CSSProperties}>
    <ClassIcon className={row.name} size={22} />
    <span className={styles.className}>{row.name}</span>
    <span className={styles.classBar} aria-hidden="true"><i style={{ width: `${row.count / max * 100}%` }} /></span>
    <b>{format.number(row.count)}</b>
  </li>)}</ul>;
}

export const guildPageSize = 50;
/** Back to the directory as the visitor left it, focused on this guild's row; an icon button in the guild header. */
export function GuildDirectoryBackLink({ id, className }: { id: string; className: string }) {
  const t = useTranslations("forever"), params = useSearchParams();
  const href = `/forever/guilds${guildDirectoryQuery(readGuildDirectoryQuery(params))}#guild-${encodeURIComponent(id)}`;
  return <Link className={className} href={href} aria-label={t("guilds.back")} title={t("guilds.back")}><FiArrowLeft aria-hidden="true" /></Link>;
}
