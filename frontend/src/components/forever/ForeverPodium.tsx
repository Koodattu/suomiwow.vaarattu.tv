"use client";

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { classColor, Portrait } from "./ForeverShared";
import { CharacterRender } from "./ForeverIcons";
import styles from "./podium.module.css";

export interface PodiumEntry {
  id: string; href: string; rank: number; name: string; className: string | null;
  renderUrl: string | null; avatarUrl: string | null;
  detail: ReactNode; value: ReactNode; note?: ReactNode;
}

/** A small celebration of the top three above a leaderboard: one low row, first place in gold. */
export default function ForeverPodium({ entries, label }: { entries: PodiumEntry[]; label: string }) {
  if (!entries.length) return null;
  return <ol className={styles.podium} aria-label={label}>{entries.map(entry => <li key={entry.id} data-place={entry.rank <= 3 ? entry.rank : undefined}
    style={{ "--class-color": classColor(entry.className ?? undefined) } as CSSProperties}>
    <Link href={entry.href}>
      <span className={styles.figure} aria-hidden="true">
        {entry.renderUrl ? <span className={styles.fit}><CharacterRender src={entry.renderUrl} /></span>
          : <Portrait character={{ avatarUrl: entry.avatarUrl, className: entry.className ?? undefined }} />}
      </span>
      <span className={styles.medal} aria-hidden="true">{entry.rank}</span>
      <span className={styles.text}>
        <strong style={{ color: classColor(entry.className ?? undefined) }}>{entry.name}</strong>
        <small>{entry.detail}</small>
      </span>
      <span className={styles.value}><b>{entry.value}</b>{entry.note && <small>{entry.note}</small>}</span>
    </Link>
  </li>)}</ol>;
}
