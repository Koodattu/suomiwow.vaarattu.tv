"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useNow, useTranslations } from "next-intl";
import ForeverHeader from "@/components/forever/ForeverHeader";
import { ForeverErrorMessage } from "@/components/forever/ForeverShared";
import { RaidIcon } from "@/components/forever/ForeverIcons";
import { BossCredit, GuildName, KillFeed, KillTime, RaidMeta, RaidOpens, RaidPips, raidStatus } from "@/components/forever/ForeverRaidParts";
import { foreverApi, type ForeverRaidProgress, type ForeverRaids } from "@/lib/forever-api";
import world from "@/components/forever/forever.module.css";
import styles from "@/components/forever/boards.module.css";

function RaidTabs({ raids, current }: { raids: ForeverRaidProgress[]; current: string }) {
  const t = useTranslations("forever.raids"), now = useNow({ updateInterval: 60_000 });
  return <nav className={styles.raidTabs} aria-label={t("pick")}>{raids.map(raid => {
    const leader = raid.guilds[0];
    return <Link key={raid.key} href={`/forever/raids?raid=${encodeURIComponent(raid.key)}`} scroll={false}
      aria-current={raid.key === current ? "page" : undefined} data-raid={raid.key}>
      <RaidIcon icon={raid.icon} size={44} />
      <span className={styles.raidTabText}>
        <strong>{raid.instance}</strong>
        <small>{raid.opensAt && raidStatus(raid, now.getTime()) === "upcoming" ? <RaidOpens opensAt={raid.opensAt} />
          : leader ? t("leader", { guild: leader.guild.name, killed: leader.killed, total: raid.bossCount })
          : t("noKillsShort")}</small>
      </span>
    </Link>;
  })}</nav>;
}

function Standings({ raid }: { raid: ForeverRaidProgress }) {
  const t = useTranslations("forever.raids");
  if (!raid.guilds.length) return <div className={styles.emptyBoard}>
    <p>{t("noGuilds")}</p>
    {raid.opensAt && <RaidOpens opensAt={raid.opensAt} />}
  </div>;
  return <ol className={styles.standings}>{raid.guilds.map((row, index) => {
    const killed = new Set(row.bosses.map(entry => entry.name));
    return <li key={row.guild.slug} data-cleared={row.clearedAt ? true : undefined}>
      <span className={styles.rank} data-medal={index < 3 ? index + 1 : undefined}>{index + 1}</span>
      <div className={styles.standingGuild}>
        <GuildName guild={row.guild} size={30} />
        <small>{row.clearedAt ? <>{t("cleared")} <KillTime at={row.clearedAt} approximate={false} /></>
          : <>{t("latestProgress")} <KillTime at={row.reachedAt} approximate={row.approximate} /></>}</small>
      </div>
      <RaidPips killed={raid.bosses.map(boss => killed.has(boss.name))} total={raid.bossCount} />
    </li>;
  })}</ol>;
}

function RaidView({ raid, kills }: { raid: ForeverRaidProgress; kills: ForeverRaids["recent"] }) {
  const t = useTranslations("forever.raids");
  return <article className={styles.raidView} aria-labelledby="forever-raid-name" data-raid={raid.key}>
    <header className={styles.raidHero}>
      <RaidIcon icon={raid.icon} size={72} />
      <div className={styles.raidHeroText}>
        <h2 id="forever-raid-name">{raid.instance}</h2>
        <RaidMeta raid={raid} />
      </div>
      {raid.firstClear && <div className={styles.firstClear}><span>{raid.bosses.length === 1 ? t("firstKill") : t("firstClear")}</span>
        <BossCredit credit={raid.firstClear} /></div>}
    </header>
    <div className={styles.raidColumns}>
      <section aria-labelledby="forever-raid-standings">
        <h3 id="forever-raid-standings" className={styles.columnHeading}>{t("standings")}<small>{t("guildCount", { count: raid.guilds.length })}</small></h3>
        <Standings raid={raid} />
      </section>
      <section aria-labelledby="forever-raid-bosses">
        <h3 id="forever-raid-bosses" className={styles.columnHeading}>{t("firstKills")}</h3>
        <ol className={styles.bossList}>{raid.bosses.map((boss, index) => <li key={`${boss.name}-${index}`} data-killed={boss.first ? true : undefined}>
          <span className={styles.bossNo}>{index + 1}</span>
          <span className={styles.bossName}>{boss.name || t("unknownBoss")}</span>
          <BossCredit credit={boss.first} />
        </li>)}</ol>
      </section>
    </div>
    <section className={styles.raidFeed} aria-labelledby="forever-recent-kills">
      <h3 id="forever-recent-kills" className={styles.columnHeading}>{t("recent")}</h3>
      <KillFeed kills={kills} />
    </section>
  </article>;
}

function RaidsBoard() {
  const t = useTranslations("forever"), params = useSearchParams();
  const query = useQuery({ queryKey: ["forever", "raids"], queryFn: ({ signal }) => foreverApi<ForeverRaids>("forever/raids", "GET", undefined, signal),
    staleTime: 30_000, refetchInterval: 60_000 });
  const data = query.data;
  if (query.error) return <div className={styles.errorRow}><ForeverErrorMessage error={query.error} />
    <button className={world.button} onClick={() => void query.refetch()}>{t("progress.tryAgain")}</button></div>;
  if (!data) return <p className={styles.quiet} role="status">{t("loading")}</p>;
  const raid = data.raids.find(entry => entry.key === params.get("raid")) ?? data.raids[0];
  if (!raid) return <p className={styles.quiet}>{t("raids.noRecent")}</p>;
  return <>
    <RaidTabs raids={data.raids} current={raid.key} />
    <RaidView raid={raid} kills={data.recent.filter(kill => kill.raidKey === raid.key)} />
    <details className={styles.method}><summary>{t("raids.methodTitle")}</summary><p>{t("raids.method")}</p><p>{t("raids.methodCriteria")}</p></details>
  </>;
}

export default function ForeverRaidsPage() {
  const t = useTranslations("forever");
  return <div className={world.world}><div className={world.shell}>
    <ForeverHeader title={t("raids.title")} current="raids" />
    <Suspense fallback={<p className={styles.quiet} role="status">{t("loading")}</p>}><RaidsBoard /></Suspense>
  </div></div>;
}
