"use client";

import Link from "next/link";
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useNow, useTranslations } from "next-intl";
import { foreverDaysUntil, foreverGuildPath, formatForeverDate, type ForeverBossCredit, type ForeverGuildBossKill, type ForeverKillEvent, type ForeverKillLog, type ForeverRaidProgress } from "@/lib/forever-api";
import { ForeverDate } from "./ForeverShared";
import { GuildBadge, RaidIcon } from "./ForeverIcons";
import styles from "./boards.module.css";

export const guildPath = (guild: { slug: string }) => foreverGuildPath({ region: "eu", slug: guild.slug });
export const raidOpensAt = (opensAt: string) => Date.parse(opensAt);

const logUrl = (log: ForeverKillLog) => `https://forever.warcraftlogs.com/reports/${encodeURIComponent(log.report)}#fight=${log.fight}`;

/** A boss as listed here. `time` is when it died, or null. */
type BossKill = { name: string; icon: string | null; time: ReactNode; rank?: number; log?: ForeverKillLog | null };
/** A raid's bosses with one guild's kills of them. */
export const guildBosses = (bosses: { name: string; icon: string | null; kill: ForeverGuildBossKill | null }[]): BossKill[] =>
  bosses.map(({ name, icon, kill }) => ({ name, icon, rank: kill?.rank, log: kill?.log, time: kill && <KillTime at={kill.at} approximate={kill.approximate} /> }));

/** Bosses killed out of all. */
export function BossCount({ bosses }: { bosses: BossKill[] }) {
  const t = useTranslations("forever.raids"), killed = bosses.filter(boss => boss.time).length;
  return <b className={styles.bossCount} data-complete={bosses.length > 0 && killed === bosses.length || undefined}>{t("bosses", { killed, total: bosses.length })}</b>;
}

/** Every boss's icon in Blizzard's listing order, grey until killed. Pointing at one names it and says when it died; a logged
 * kill opens its log. The row is one tab stop, with arrow keys between its bosses, so long standings stay quick to tab through. */
export function BossIcons({ bosses, size = 26 }: { bosses: BossKill[]; size?: number }) {
  const t = useTranslations("forever"), id = useId();
  const [open, setOpen] = useState<number | null>(null), [stop, setStop] = useState(0);
  const row = useRef<HTMLSpanElement>(null), tip = useRef<HTMLSpanElement>(null);
  // A popover, so that no card or scrolling box around the icons clips it.
  useLayoutEffect(() => {
    const tooltip = tip.current, icon = open === null ? null : row.current?.children[open];
    if (!tooltip || !icon) return;
    tooltip.showPopover();
    const { left, width, top, bottom } = icon.getBoundingClientRect(), { offsetWidth, offsetHeight } = tooltip;
    tooltip.style.left = `${Math.max(8, Math.min(left + (width - offsetWidth) / 2, document.documentElement.clientWidth - offsetWidth - 8))}px`;
    tooltip.style.top = `${top - offsetHeight >= 8 ? top - offsetHeight : bottom}px`;
    const close = () => setOpen(null);
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", escape);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);
  const killed = bosses.filter(boss => boss.time).map(boss => boss.name).join(", ");
  return <span ref={row} className={styles.bossIcons} role="group" aria-label={killed || t("raids.noKillsShort")} style={{ "--boss-icon": `${size}px` } as CSSProperties}
    onPointerLeave={() => setOpen(null)} onKeyDown={event => {
      const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      const next = event.currentTarget.children[stop + step];
      if (!step || !(next instanceof HTMLElement)) return;
      event.preventDefault();
      next.focus();
    }}>
    {bosses.map((boss, index) => {
      const trigger = { onPointerEnter: () => setOpen(index), onFocus: () => { setStop(index); setOpen(index); }, onBlur: () => setOpen(null),
        tabIndex: index === stop ? 0 : -1,
        "aria-describedby": open === index ? id : undefined };
      // The popover shares the portrait's link, so its log action works without a second tab stop.
      const content = <><RaidIcon boss icon={boss.icon} size={size} grey={!boss.time} />
        {open === index && <span ref={tip} id={id} role="tooltip" popover="manual" className={styles.bossTip}>
          <span>
            <strong>{boss.name}</strong>
            {boss.time ?? t("raids.notKilled")}
            {boss.rank && <b>{t("guilds.rankFinland", { place: boss.rank })}</b>}
            {boss.log && <em>{t("raids.viewLog")}</em>}
          </span>
        </span>}</>;
      return boss.log ? <a key={boss.name} href={logUrl(boss.log)} target="_blank" rel="noopener noreferrer" aria-label={`${boss.name}: ${t("raids.viewLog")}`} {...trigger}>{content}</a>
        : <span key={boss.name} role="img" aria-label={boss.name} {...trigger}>{content}</span>;
    })}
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

export function GuildName({ guild, size = 22 }: { guild: ForeverBossCredit["guild"]; size?: number }) {
  return <Link className={styles.guildName} href={guildPath(guild)}><GuildBadge crest={guild.crest} faction={guild.faction} size={size} /><span>{guild.name}</span></Link>;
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

/** One raid's bosses: their icons and, from the first kill on, when each died. */
export function RaidCard({ raid, cleared, bosses }: {
  raid: Pick<ForeverRaidProgress, "key" | "instance" | "size" | "opensAt" | "icon">; cleared: ReactNode;
  bosses: (BossKill & { count?: number })[];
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
        : <><BossCount bosses={bosses} />{!entered && <BossIcons bosses={bosses} />}</>}
    </header>
    {entered && <ol>{bosses.map(boss => <li key={boss.name} data-killed={boss.time ? true : undefined}>
      <span aria-hidden="true">{boss.time ? "✓" : "·"}</span>
      <RaidIcon boss icon={boss.icon} size={20} grey={!boss.time} />
      <span>{boss.name}{boss.count && boss.count > 1 ? <small> ×{boss.count}</small> : null}</span>
      <span>{boss.time ?? <span className={styles.muted}>{t("profile.notKilledShort")}</span>}</span>
    </li>)}</ol>}
  </section>;
}

export function KillFeed({ kills }: { kills: ForeverKillEvent[] }) {
  const t = useTranslations("forever.raids");
  if (!kills.length) return <p className={styles.quiet}>{t("noRecent")}</p>;
  return <ol className={styles.feed}>{kills.map(kill => <li key={`${kill.instance}/${kill.boss}/${kill.at}`} className={styles.kill} data-clear={kill.clear || undefined}>
    <ForeverDate value={kill.at} compact />
    <RaidIcon boss={!kill.clear} icon={kill.icon} size={30} />
    <div className={styles.killTitle}>
      <strong>{kill.clear ? t("fullClear") : kill.boss}</strong><small>{kill.instance}</small>
      <GuildName guild={kill.guild} size={18} />
      {kill.log && <a className={styles.logLink} href={logUrl(kill.log)} target="_blank" rel="noopener noreferrer">{t("viewLog")}</a>}
    </div>
  </li>)}</ol>;
}
