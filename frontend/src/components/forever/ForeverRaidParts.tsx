"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useNow, useTranslations } from "next-intl";
import { foreverDaysUntil, foreverGuildPath, formatForeverDate, type ForeverBossCredit, type ForeverKillEvent, type ForeverRaidProgress } from "@/lib/forever-api";
import { ForeverDate } from "./ForeverShared";
import { GuildBadge, RaidIcon } from "./ForeverIcons";
import styles from "./boards.module.css";

export const guildPath = (guild: { slug: string }) => foreverGuildPath({ region: "eu", slug: guild.slug });
export const raidOpensAt = (opensAt: string) => Date.parse(opensAt);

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

/** "Opens in 9 days", counted in calendar days to the opening day. */
export function RaidOpens({ opensAt }: { opensAt: string }) {
  const t = useTranslations("forever.raids"), now = useNow({ updateInterval: 60_000 });
  const days = foreverDaysUntil(opensAt, now.getTime());
  return <span className={styles.status} title={t("opens", { date: formatForeverDate(opensAt) })}>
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

/** One raid's pips and, from the first kill on, when each boss died. */
export function RaidCard({ raid, cleared, bosses }: {
  raid: Pick<ForeverRaidProgress, "key" | "instance" | "size" | "opensAt" | "icon">; cleared: ReactNode;
  bosses: { name: string; icon: string | null; count?: number; /** Null until killed. */ time: ReactNode }[];
}) {
  const t = useTranslations("forever"), now = useNow({ updateInterval: 60_000 });
  const entered = bosses.some(boss => boss.time);
  return <section className={styles.raidCard} data-raid={raid.key} aria-label={raid.instance}>
    <header>
      <RaidIcon icon={raid.icon} size={44} />
      <div><h4><Link href={`/forever/raids?raid=${encodeURIComponent(raid.key)}`}>{raid.instance}</Link></h4>
        <small>{raid.size ? t("raids.players", { count: raid.size }) : null}{cleared ? <>{raid.size ? " · " : null}{t("raids.cleared")} {cleared}</> : null}</small></div>
      {raidStatus(raid, now.getTime()) === "upcoming" && !entered && raid.opensAt
        ? <RaidOpens opensAt={raid.opensAt} />
        : <RaidPips killed={bosses.map(boss => !!boss.time)} total={bosses.length} />}
    </header>
    {/* The pips already say 0/N. */}
    {entered && <ol>{bosses.map(boss => <li key={boss.name} data-killed={boss.time ? true : undefined}>
      <span aria-hidden="true">{boss.time ? "✓" : "·"}</span>
      <RaidIcon icon={boss.icon} size={20} />
      <span>{boss.name}{boss.count && boss.count > 1 ? <small> ×{boss.count}</small> : null}</span>
      <span>{boss.time ?? <span className={styles.muted}>{t("profile.notKilledShort")}</span>}</span>
    </li>)}</ol>}
  </section>;
}

/** `showGuild` is off on a guild's own page. */
export function KillFeed({ kills, showGuild = true }: { kills: ForeverKillEvent[]; showGuild?: boolean }) {
  const t = useTranslations("forever.raids");
  if (!kills.length) return <p className={styles.quiet}>{t("noRecent")}</p>;
  return <ol className={styles.feed}>{kills.map(kill => <li key={`${kill.instance}/${kill.boss}/${kill.at}`} className={styles.kill} data-clear={kill.clear || undefined}>
    <ForeverDate value={kill.at} compact />
    <RaidIcon icon={kill.icon} size={30} />
    <div className={styles.killTitle}>
      <strong>{kill.clear ? t("fullClear") : kill.boss}</strong><small>{kill.instance}</small>
      {showGuild && <GuildName guild={kill.guild} size={18} />}
      {kill.log && <a className={styles.logLink} href={`https://forever.warcraftlogs.com/reports/${encodeURIComponent(kill.log.report)}#fight=${kill.log.fight}`}
        target="_blank" rel="noopener noreferrer">{t("viewLog")}</a>}
    </div>
  </li>)}</ol>;
}
