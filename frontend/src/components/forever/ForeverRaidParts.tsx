"use client";

import Link from "next/link";
import { useNow, useTranslations } from "next-intl";
import { foreverCharacterPath, foreverGuildPath, formatForeverDate, type ForeverBossCredit, type ForeverKillEvent, type ForeverRaidProgress } from "@/lib/forever-api";
import { classColor, ForeverDate } from "./ForeverShared";
import { GuildBadge } from "./ForeverIcons";
import styles from "./boards.module.css";

const SHOWN = 12;
const DAY = 86_400_000;
export const guildPath = (guild: { slug: string }) => foreverGuildPath({ region: "eu", slug: guild.slug });
/** Raids open at the EU reset morning; the catalog keeps only the date. */
export const raidOpensAt = (opensAt: string) => Date.parse(`${opensAt}T09:00:00Z`);
export const raidOpenDate = (opensAt: string) => formatForeverDate(`${opensAt}T09:00:00Z`).split(" ")[0];

/** One pip per boss, filled in Blizzard's listing order for the bosses killed. */
export function RaidPips({ killed, total, compact = false }: { killed: boolean[] | number; total: number; compact?: boolean }) {
  const t = useTranslations("forever.raids");
  const filled = typeof killed === "number" ? Array.from({ length: total }, (_, index) => index < killed) : killed;
  const count = filled.filter(Boolean).length;
  return <span className={styles.pips} data-compact={compact || undefined} data-complete={total > 0 && count === total || undefined}
    role="img" aria-label={t("bosses", { killed: count, total })}>
    <b aria-hidden="true">{t("bosses", { killed: count, total })}</b>
    <span className={styles.pipRow} aria-hidden="true">{filled.map((on, index) => <i key={index} data-on={on || undefined} />)}</span>
  </span>;
}

/** An exact kill time, or the profile check that first showed the boss ("≈"). */
export function KillTime({ at, approximate, after, compact = false }: { at: string; approximate: boolean; after?: string | null; compact?: boolean }) {
  const t = useTranslations("forever.raids");
  if (!approximate) return <ForeverDate value={at} compact={compact} />;
  return <span className={styles.approximate} title={after ? t("approximateBetween", { after: formatForeverDate(after), at: formatForeverDate(at) }) : t("approximate")}>
    ≈ <ForeverDate value={at} compact={compact} />
  </span>;
}

export function GuildName({ guild, size = 22 }: { guild: { name: string; slug: string; crest?: ForeverBossCredit["guild"]["crest"] }; size?: number }) {
  return <Link className={styles.guildName} href={guildPath(guild)}><GuildBadge crest={guild.crest} size={size} /><span>{guild.name}</span></Link>;
}

export function BossCredit({ credit }: { credit: ForeverBossCredit | null }) {
  const t = useTranslations("forever.raids");
  if (!credit) return <span className={styles.muted}>{t("notKilled")}</span>;
  return <span className={styles.credit}><GuildName guild={credit.guild} size={18} /><KillTime at={credit.at} approximate={credit.approximate} compact /></span>;
}

export function raidStatus(raid: Pick<ForeverRaidProgress, "opensAt">, now: number) {
  return raid.opensAt && raidOpensAt(raid.opensAt) > now ? "upcoming" : "open";
}

/** "Opens in 9 days", counted to the opening morning. */
export function RaidOpens({ opensAt }: { opensAt: string }) {
  const t = useTranslations("forever.raids"), now = useNow({ updateInterval: 60_000 });
  const days = Math.ceil((raidOpensAt(opensAt) - now.getTime()) / DAY);
  return <span className={styles.status} title={t("opens", { date: raidOpenDate(opensAt) })}>
    {days <= 0 ? t("opensToday") : t("opensIn", { count: days })}
  </span>;
}

export function RaidMeta({ raid }: { raid: Pick<ForeverRaidProgress, "size" | "bossCount" | "opensAt" | "legacy"> }) {
  const t = useTranslations("forever.raids"), now = useNow({ updateInterval: 60_000 });
  const parts = [raid.size ? t("players", { count: raid.size }) : null, t("bossCount", { count: raid.bossCount }), raid.legacy ? t("legacy") : null].filter(Boolean);
  return <p className={styles.raidMeta}>
    <span>{parts.join(" · ")}</span>
    {raid.opensAt && raidStatus(raid, now.getTime()) === "upcoming" && <RaidOpens opensAt={raid.opensAt} />}
  </p>;
}

export function KillFeed({ kills }: { kills: ForeverKillEvent[] }) {
  const t = useTranslations("forever.raids");
  if (!kills.length) return <p className={styles.quiet}>{t("noRecent")}</p>;
  return <ol className={styles.feed}>{kills.map(kill => <li key={`${kill.instance}/${kill.boss}/${kill.at}`} className={styles.kill} data-clear={kill.clear || undefined}>
    <ForeverDate value={kill.at} compact />
    <div className={styles.killTitle}>
      <strong>{kill.clear ? t("fullClear") : kill.boss}</strong><small>{kill.instance}</small>
      {kill.guild ? <GuildName guild={kill.guild} size={18} /> : <span className={styles.muted}>{t("unassigned")}</span>}
    </div>
    <p className={styles.participants}>
      {kill.participants.slice(0, SHOWN).map(player => <Link key={player.id} href={foreverCharacterPath({ ...player, region: "eu", _id: player.id })}
        style={{ color: classColor(player.className ?? undefined) }}>{player.name}</Link>)}
      {kill.participants.length > SHOWN && <span>{t("more", { count: kill.participants.length - SHOWN })}</span>}
    </p>
  </li>)}</ol>;
}
