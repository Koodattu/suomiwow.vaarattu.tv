"use client";

import { useJourney, usePageOutcome } from "@/components/ProductAnalytics";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useNow, useTranslations } from "next-intl";
import { GiTrophyCup } from "react-icons/gi";
import { ForeverErrorMessage, Section, Skeleton, SkeletonLines, TableSkeleton } from "@/components/forever/ForeverShared";
import { GuildBadge, RaidIcon } from "@/components/forever/ForeverIcons";
import ForeverPlace from "@/components/forever/ForeverPlace";
import { BossCount, BossCredit, BossIcons, currentBosses, currentRaids, guildBosses, guildPath, KillFeed, KillTime, RaidOpens, raidStatus } from "@/components/forever/ForeverRaidParts";
import type { ForeverPublicGuildRef, ForeverRaidProgress, ForeverRaids } from "@/lib/forever-api";
import { foreverRaidsOptions } from "@/lib/forever-queries";
import world from "@/components/forever/forever.module.css";
import styles from "@/components/forever/boards.module.css";

const OVERALL_KILLS = 15;
// Every guild with every boss is thousands of icons, so the rest of the standings waits for a click.
const STANDINGS_SHOWN = 25;

/** `current` is null on the overall tab. */
function RaidTabs({ data, current }: { data: ForeverRaids; current: string | null }) {
  const t = useTranslations("forever.raids"), now = useNow({ updateInterval: 60_000 });
  const journey = useJourney();
  const [first] = data.overall;
  return <nav className={styles.raidTabs} aria-label={t("pick")}>
    <Link href="/forever/raids" scroll={false} aria-current={current === null ? "page" : undefined}>
      <span className={styles.overallIcon}><GiTrophyCup aria-hidden="true" /></span>
      <span className={styles.raidTabText}>
        <strong>{t("overall")}</strong>
        <small>{first ? t("leader", { guild: first.guild.name, killed: first.killed, total: currentBosses(data) }) : t("noKillsShort")}</small>
      </span>
    </Link>
    {data.raids.map(raid => {
      const leader = raid.guilds[0];
      return <Link key={raid.key} onNavigate={() => journey?.discover("raid_standings")} href={`/forever/raids?raid=${encodeURIComponent(raid.key)}`} scroll={false}
        aria-current={raid.key === current ? "page" : undefined} data-raid={raid.key}>
        <RaidIcon icon={raid.icon} size={44} />
        <span className={styles.raidTabText}>
          <strong>{raid.instance}</strong>
          <small>{raid.opensAt && raidStatus(raid, now.getTime()) === "upcoming" ? <RaidOpens opensAt={raid.opensAt} />
            : leader ? t("leader", { guild: leader.guild.name, killed: leader.killed, total: raid.bossCount })
            : t("noKillsShort")}</small>
        </span>
      </Link>;
    })}
  </nav>;
}
/** A raid's bosses with the kills of one guild. */
function bossesOf(raid: ForeverRaidProgress, slug: string) {
  const kills = new Map(raid.guilds.find(row => row.guild.slug === slug)?.bosses.map(kill => [kill.name, kill]));
  return guildBosses(raid.bosses.map(({ name, icon }) => ({ name, icon, kill: kills.get(name) ?? null })));
}

/** One ranked guild with the bosses it has killed, raid by raid. */
function Standing({ rank, guild, raids, children }: { rank: number; guild: ForeverPublicGuildRef; raids: ForeverRaidProgress[]; children: ReactNode }) {
  const bosses = raids.map(raid => bossesOf(raid, guild.slug));
  return <li>
    <ForeverPlace place={rank} />
    <Link className={styles.standingGuild} href={guildPath(guild)}>
      <GuildBadge crest={guild.crest} faction={guild.faction} size={36} />
      <strong>{guild.name}</strong>
      <small>{children}</small>
    </Link>
    <div className={styles.standingBosses}>{bosses.map((group, index) => <BossIcons key={raids[index].key} bosses={group} size={32} />)}</div>
    {/* All raids' bosses do not fit a narrow list, which shows each raid's count instead. */}
    {raids.length > 1 && <div className={styles.standingRaids}>{bosses.map((group, index) => <span key={raids[index].key} title={raids[index].instance}>
      <RaidIcon icon={raids[index].icon} size={20} /><span className="sr-only">{raids[index].instance} </span><BossCount bosses={group} /></span>)}</div>}
    <BossCount bosses={bosses.flat()} />
  </li>;
}

/** The first guilds of a standings list, and the rest on request. */
function StandingList<Row>({ rows, overall, children }: { rows: Row[]; overall?: boolean; children: (row: Row, index: number) => ReactNode }) {
  const t = useTranslations("forever.raids"), [all, setAll] = useState(false);
  return <>
    <ol className={styles.standings} data-overall={overall}>{(all ? rows : rows.slice(0, STANDINGS_SHOWN)).map(children)}</ol>
    {!all && rows.length > STANDINGS_SHOWN && <button type="button" className={`${world.button} ${styles.showAll}`} onClick={() => setAll(true)}>{t("showAllGuilds", { count: rows.length })}</button>}
  </>;
}

function Standings({ raid }: { raid: ForeverRaidProgress }) {
  const t = useTranslations("forever.raids");
  if (!raid.guilds.length) return <div className={styles.emptyBoard}>
    <p>{t("noGuilds")}</p>
    {raid.opensAt && <RaidOpens opensAt={raid.opensAt} />}
  </div>;
  return <StandingList rows={raid.guilds}>{(row, index) => <Standing key={row.guild.slug} rank={index + 1} guild={row.guild} raids={[raid]}>
    {row.clearedAt ? <>{t("cleared")} <KillTime at={row.clearedAt} approximate={row.clearApproximate} /></>
      : <>{t(row.killed === raid.bossCount ? "cleared" : "latestProgress")} <KillTime at={row.reachedAt} approximate={row.approximate} /></>}
  </Standing>}</StandingList>;
}

/** Every guild's bosses in all current raids together, beside the latest kills anywhere. */
function OverallView({ data }: { data: ForeverRaids }) {
  const t = useTranslations("forever.raids"), raids = currentRaids(data);
  return <article className={styles.raidColumns} data-overall>
    <Section title={t("standings")} aside={<small>{t("guildCount", { count: data.overall.length })}</small>}>
      {data.overall.length ? <StandingList overall rows={data.overall}>{(row, index) =>
        <Standing key={row.guild.slug} rank={index + 1} guild={row.guild} raids={raids}>
          {row.killed === currentBosses(data) ? t("cleared") : t("latestProgress")} <KillTime at={row.reachedAt} approximate={row.approximate} />
        </Standing>}</StandingList> : <p className={styles.emptyBoard}>{t("noRecent")}</p>}
    </Section>
    <Section title={t("recent")}><KillFeed kills={data.recent.slice(0, OVERALL_KILLS)} /></Section>
  </article>;
}

function RaidView({ raid, kills }: { raid: ForeverRaidProgress; kills: ForeverRaids["recent"] }) {
  const t = useTranslations("forever.raids");
  const facts = [raid.size ? t("players", { count: raid.size }) : null, t("bossCount", { count: raid.bossCount }), raid.legacy ? t("legacy") : null];
  return <article className={styles.raidColumns} data-raid={raid.key} aria-label={raid.instance}>
    <Section className={styles.raidLit} title={t("standings")} aside={<small>{t("guildCount", { count: raid.guilds.length })}</small>}><Standings raid={raid} /></Section>
    <div className={styles.raidSide}>
      <Section className={styles.raidLit} title={t("firstKills")} aside={<small>{facts.filter(Boolean).join(" · ")}</small>}>
        <ol className={styles.bossList}>{raid.bosses.map((boss, index) => <li key={`${boss.name}-${index}`} data-killed={boss.first ? true : undefined}>
          <span className={styles.bossNo}>{index + 1}</span>
          <BossIcons bosses={guildBosses([{ name: boss.name, icon: boss.icon, kill: boss.first && { ...boss.first, rank: 1 } }])} />
          <span className={styles.bossName}>{boss.name || t("unknownBoss")}</span>
          <BossCredit credit={boss.first} />
        </li>)}</ol>
      </Section>
      <Section title={t("recent")}><KillFeed kills={kills} /></Section>
    </div>
  </article>;
}

function RaidsBoard() {
  const t = useTranslations("forever"), params = useSearchParams();
  const query = useQuery(foreverRaidsOptions());
  const data = query.data;
  usePageOutcome({ surface: "forever_raids", status: query.error ? "failed" : !data ? "loading" : data.raids.length ? "ready" : "empty" });
  if (query.error) return <div className={styles.errorRow}><ForeverErrorMessage error={query.error} />
    <button className={world.button} onClick={() => void query.refetch()}>{t("progress.tryAgain")}</button></div>;
  if (!data) return <>
    <div className={styles.raidTabs} aria-hidden="true">{Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className={styles.tabSkeleton} />)}</div>
    <div className={styles.raidColumns} data-overall><Section title={t("raids.standings")}><TableSkeleton /></Section><Section title={t("raids.recent")}><SkeletonLines lines={8} /></Section></div>
  </>;
  const raid = data.raids.find(entry => entry.key === params.get("raid"));
  return <>
    <RaidTabs data={data} current={raid?.key ?? null} />
    {raid ? <RaidView key={raid.key} raid={raid} kills={data.recent.filter(kill => kill.raidKey === raid.key)} /> : <OverallView data={data} />}
  </>;
}

export default function ForeverRaidsView() {
  const t = useTranslations("forever");
  return <div className={world.world}><div className={world.shell}>
    <h1 className="sr-only">{t("raids.title")}</h1>
    <RaidsBoard />
  </div></div>;
}
