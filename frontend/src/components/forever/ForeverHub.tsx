"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { FiArrowRight, FiAward } from "react-icons/fi";
import { foreverCharacterBoardPath, foreverCharacterBoards, foreverCharacterPath, type ForeverPublicGuildRef } from "@/lib/forever-api";
import { foreverAnalyticsOptions, foreverBestGearedOptions, foreverHubOptions, foreverRaidsOptions, INITIAL_ANALYTICS_REQUEST, type ForeverHubData } from "@/lib/forever-queries";
import { classColor, ForeverErrorMessage, ForeverUpdated, Portrait, rowColour, Section, Skeleton, SkeletonLines } from "@/components/forever/ForeverShared";
import { ClassIcon, RaidIcon, recordBoardIcons, sectionIcons, SpecIcon } from "@/components/forever/ForeverIcons";
import { currentBosses, GuildName, KillFeed, KillTime, RaidOpens, raidStatus } from "@/components/forever/ForeverRaidParts";
import ForeverPlace from "@/components/forever/ForeverPlace";
import ForeverSearch from "@/components/forever/ForeverSearch";
import boards from "@/components/forever/boards.module.css";
import styles from "@/components/forever/hub.module.css";
import world from "@/components/forever/forever.module.css";

const HOME_GUILDS = 5;
const HOME_ROWS = 10;
const level60s = foreverAnalyticsOptions({ ...INITIAL_ANALYTICS_REQUEST, minimum: 60 });

function More({ href, children }: { href: string; children: string }) {
  return <Link className={world.more} href={href}>{children}<FiArrowRight aria-hidden="true" /></Link>;
}

/** What this is, a way to anyone in it, and its size. Each figure opens the section it comes from. */
function Top({ data }: { data: ForeverHubData | undefined }) {
  const t = useTranslations("forever"), format = useFormatter(), level60 = useQuery(level60s);
  const figures = [
    { href: "/forever/characters", icon: sectionIcons.characters, value: data?.characters, label: t("hub.trackedUnit", { count: data?.characters ?? 0 }) },
    { href: "/forever/guilds", icon: sectionIcons.guilds, value: data?.guilds, label: t("hub.guildUnit", { count: data?.guilds ?? 0 }) },
    ...level60.isError ? [] : [{ href: "/forever/characters?board=leveling", icon: recordBoardIcons.leveling, value: level60.data?.atMaxLevel, label: t("statistics.atMaxLevel") }],
    { href: "/forever/analytics", icon: sectionIcons.analytics, value: data?.levelsGained24h, label: t("hub.levelsUnit", { count: data?.levelsGained24h ?? 0 }) },
  ];
  return <header className={styles.top}>
    <div className={styles.welcome}><h1>{t("brand")}</h1><p>{t("hub.intro")}</p></div>
    <ForeverSearch />
    <ul className={styles.figures}>{figures.map(({ href, icon: Icon, value, label }) => <li key={href}><Link href={href}>
      <Icon aria-hidden="true" /><strong>{value === undefined ? <Skeleton width="3em" /> : format.number(value)}</strong><small>{label}</small>
    </Link></li>)}</ul>
  </header>;
}

type Leader = { guild: ForeverPublicGuildRef; killed: number; at: string; approximate: boolean };
/** The first guilds of a race: when each cleared it, or how far it is. */
function Leaders({ rows, total }: { rows: Leader[]; total: number }) {
  const t = useTranslations("forever.raids");
  return <ol className={styles.leaders}>{rows.slice(0, HOME_GUILDS).map((row, index) => <li key={row.guild.slug}>
    <ForeverPlace place={index + 1} />
    <GuildName guild={row.guild} size={24} />
    <small>{row.killed === total ? <KillTime at={row.at} approximate={row.approximate} compact /> : t("bosses", { killed: row.killed, total })}</small>
  </li>)}</ol>;
}

function RaceCard({ href, icon, title, note, raidKey, children }: { href: string; icon: ReactNode; title: string; note: string; raidKey?: string; children: ReactNode }) {
  return <li data-raid={raidKey}>
    {icon}
    <Link className={styles.raidText} href={href}><strong>{title}</strong><small>{note}</small></Link>
    {children}
  </li>;
}

/** Who leads across all raids, and in each. */
function RaidRace({ raids }: { raids: ForeverHubData["raids"] }) {
  const t = useTranslations("forever"), now = useNow({ updateInterval: 60_000 });
  const { data, isError } = useQuery(foreverRaidsOptions());
  const loading = <div className={styles.leaders}><SkeletonLines lines={HOME_GUILDS} /></div>, total = data ? currentBosses(data) : 0;
  return <Section bare title={t("hub.raidRace")} aside={<More href="/forever/raids">{t("hub.allRaids")}</More>}>
    <ul className={styles.raids}>
      {!isError && <RaceCard href="/forever/raids" title={t("raids.overall")} icon={<span className={boards.overallIcon}><FiAward aria-hidden="true" /></span>}
        note={data ? t("raids.bossCount", { count: total }) : ""}>
        {!data ? loading : data.overall.length ? <Leaders rows={data.overall.map(row => ({ ...row, at: row.reachedAt }))} total={total} /> : <p className={styles.raidNote}>{t("raids.noKillsShort")}</p>}
      </RaceCard>}
      {raids.map(raid => {
        const progress = data?.raids.find(entry => entry.key === raid.key);
        return <RaceCard key={raid.key} raidKey={raid.key} href={`/forever/raids?raid=${encodeURIComponent(raid.key)}`} title={raid.instance} icon={<RaidIcon icon={raid.icon} size={48} />}
          note={[raid.size ? t("raids.players", { count: raid.size }) : null, t("raids.bossCount", { count: raid.bossCount })].filter(Boolean).join(" · ")}>
          {raid.opensAt && raidStatus(raid, now.getTime()) === "upcoming" ? <p className={styles.raidNote}><RaidOpens opensAt={raid.opensAt} /></p>
            : !raid.leader ? <p className={styles.raidNote}>{t("raids.noKillsShort")}</p>
            : progress ? <Leaders total={raid.bossCount} rows={progress.guilds.map(row => ({ ...row, at: row.clearedAt ?? row.reachedAt, approximate: row.clearedAt ? row.clearApproximate : row.approximate }))} />
            : isError ? <p className={styles.raidNote}><GuildName guild={raid.leader.guild} size={24} />{t("raids.bosses", { killed: raid.leader.killed, total: raid.bossCount })}</p>
            : loading}
        </RaceCard>;
      })}
    </ul>
  </Section>;
}

/** A way straight into each character board. */
function BoardLinks() {
  const t = useTranslations("forever");
  return <Section bare title={t("hub.boards")}>
    <nav className={`${boards.tabs} ${styles.boardLinks}`} aria-label={t("hub.boards")}>{foreverCharacterBoards.map(board => { const Icon = recordBoardIcons[board];
      return <Link key={board} href={foreverCharacterBoardPath(board)}><Icon aria-hidden="true" />{t(board === "leveling" ? "title" : `records.boards.${board}`)}</Link>; })}</nav>
  </Section>;
}

function BestGeared() {
  const t = useTranslations("forever"), format = useFormatter(), { data, isError } = useQuery(foreverBestGearedOptions());
  return <Section bare title={t("hub.bestGeared")} aside={<More href="/forever/characters">{t("hub.leaderboard")}</More>}>
    {isError ? <p className={styles.quiet}>{t("errors.unavailable")}</p> : !data ? <SkeletonLines lines={HOME_ROWS} />
      : !data.rows.length ? <p className={styles.quiet}>{t("records.empty")}</p>
      : <ol className={styles.rows}>{data.rows.slice(0, HOME_ROWS).map(row => <li key={row.id} style={rowColour(classColor(row.className ?? undefined))}><Link href={foreverCharacterPath({ slug: row.slug, region: row.region, _id: row.id })}>
        <ForeverPlace place={row.rank} />
        <Portrait character={{ avatarUrl: row.avatarUrl, className: row.className ?? undefined }} />
        <span className={styles.rowText}><strong style={{ color: classColor(row.className ?? undefined) }}>{row.name}</strong>
          <small><SpecIcon spec={row.spec} size={14} />{row.guild ? `‹${row.guild.name}›` : row.className}</small></span>
        <b title={t("records.boards.itemLevel")}>{format.number(row.values.itemLevel ?? 0, { maximumFractionDigits: 1 })}</b>
      </Link></li>)}</ol>}
  </Section>;
}

function LatestKills() {
  const t = useTranslations("forever"), { data, isError } = useQuery(foreverRaidsOptions());
  return <Section bare className={styles.kills} title={t("raids.recent")} aside={<More href="/forever/raids">{t("raids.title")}</More>}>
    {isError ? <p className={styles.quiet}>{t("errors.unavailable")}</p> : data ? <KillFeed kills={data.recent.slice(0, HOME_ROWS)} /> : <SkeletonLines lines={HOME_ROWS} />}
  </Section>;
}

function Newest60s({ data }: { data: ForeverHubData | undefined }) {
  const t = useTranslations("forever");
  return <Section bare title={t("hub.milestones")} aside={<More href="/forever/characters?board=leveling">{t("title")}</More>}>
    {!data ? <SkeletonLines lines={HOME_ROWS} /> : !data.milestones.length ? <p className={styles.quiet}>{t("hub.noMilestones")}</p>
      : <ul className={styles.rows}>{data.milestones.map(character => <li key={character.slug} style={rowColour(classColor(character.className))}><Link href={foreverCharacterPath(character.slug)}>
        <Portrait character={character} />
        <span className={styles.rowText}><strong style={{ color: classColor(character.className) }}>{character.name}</strong><small>{character.className}</small></span>
        <small><ForeverUpdated value={character.observedAt} /></small>
      </Link></li>)}</ul>}
  </Section>;
}

/** Every class at 60 on one line, its bar against the most played. */
function Classes60() {
  const t = useTranslations("forever"), format = useFormatter(), { data, isError } = useQuery(level60s);
  const classes = data?.classes.flatMap(({ name, count }) => name ? [{ name, count }] : []) ?? [], most = Math.max(1, ...classes.map(row => row.count));
  return <Section bare title={t("guilds.classes60")} aside={<More href="/forever/analytics">{t("analytics.title")}</More>}>
    {isError ? <p className={styles.quiet}>{t("errors.unavailable")}</p> : !data ? <SkeletonLines lines={1} />
      : <ul className={styles.classes}>{classes.map(({ name, count }) => <li key={name} style={rowColour(classColor(name))}>
        <ClassIcon className={name} size={30} />
        <span>{name}</span><b>{format.number(count)}</b>
        <i aria-hidden="true"><i style={{ width: `${count / most * 100}%` }} /></i>
      </li>)}</ul>}
  </Section>;
}

export default function ForeverHub() {
  const t = useTranslations("forever");
  const query = useQuery(foreverHubOptions()), data = query.data;
  return <div className={world.world}><div className={`${world.shell} ${styles.hub}`}>
    <Top data={data} />
    {query.isError && <div className={styles.error}><ForeverErrorMessage error={query.error} />
      <button type="button" className={world.button} onClick={() => void query.refetch()}>{t("progress.tryAgain")}</button></div>}
    {data && data.raids.length > 0 && <RaidRace raids={data.raids} />}
    <BoardLinks />
    <div className={styles.columns}>
      <BestGeared />
      <LatestKills />
      {!query.isError && <Newest60s data={data} />}
    </div>
    <Classes60 />
  </div></div>;
}
