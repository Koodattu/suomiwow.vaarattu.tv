"use client";

import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { FiArrowRight } from "react-icons/fi";
import { GiTrophyCup } from "react-icons/gi";
import { foreverCharacterBoardPath, foreverCharacterBoards, foreverCharacterPath, type ForeverPublicGuildRef } from "@/lib/forever-api";
import { foreverAnalyticsOptions, foreverBestGearedOptions, foreverHubOptions, foreverRaidsOptions, INITIAL_ANALYTICS_REQUEST, type ForeverHubData } from "@/lib/forever-queries";
import { classColor, factionColors, FactionIcon, ForeverErrorMessage, ForeverUpdated, Portrait, rowColour, Section, Skeleton, SkeletonLines } from "@/components/forever/ForeverShared";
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

/** What this is, a way to anyone in it, its size and its character boards. Each figure opens the section it comes from. */
function Top({ data }: { data: ForeverHubData | undefined }) {
  const t = useTranslations("forever"), format = useFormatter(), level60 = useQuery(level60s);
  const figures = [
    { href: "/forever/characters", icon: sectionIcons.characters, color: "#4f8fe0", value: data?.characters, label: t("hub.trackedUnit", { count: data?.characters ?? 0 }) },
    { href: "/forever/guilds", icon: sectionIcons.guilds, color: "#8a6fe0", value: data?.guilds, label: t("hub.guildUnit", { count: data?.guilds ?? 0 }) },
    ...level60.isError ? [] : [{ href: "/forever/characters?board=leveling", icon: recordBoardIcons.leveling, color: "#d0587f", value: level60.data?.atMaxLevel, label: t("statistics.atMaxLevel") }],
    { href: "/forever/analytics", icon: sectionIcons.analytics, color: "#4fae5f", value: data?.levelsGained24h, label: t("hub.levelsUnit", { count: data?.levelsGained24h ?? 0 }) },
  ];
  return <header className={styles.top}>
    <div className={styles.welcome}><Image src="/forever-logo.png" alt="" width={1353} height={1162} sizes="90px" priority />
      <h1>{t("brand")}</h1><p>{t("hub.intro")}</p></div>
    <ForeverSearch />
    <ul className={styles.figures}>{figures.map(({ href, icon: Icon, color, value, label }) => <li key={href} style={rowColour(color)}><Link href={href}>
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

function Race({ href, icon, title, note, raidKey, children }: { href: string; icon: ReactNode; title: string; note: string; raidKey?: string; children: ReactNode }) {
  return <li data-raid={raidKey}>
    <Link className={styles.raidTitle} href={href}>{icon}<span><strong>{title}</strong><small>{note}</small></span><FiArrowRight aria-hidden="true" /></Link>
    {children}
  </li>;
}

/** Who leads across all raids, and in each. */
function RaidRace({ raids }: { raids: ForeverHubData["raids"] }) {
  const t = useTranslations("forever"), now = useNow({ updateInterval: 60_000 });
  const { data, isError } = useQuery(foreverRaidsOptions());
  const loading = <SkeletonLines lines={HOME_GUILDS} />, total = data ? currentBosses(data) : 0;
  return <section aria-label={t("hub.raidRace")}>
    <ul className={styles.raids}>
      {!isError && <Race href="/forever/raids" title={t("raids.overall")} icon={<span className={boards.overallIcon}><GiTrophyCup aria-hidden="true" /></span>}
        note={data ? t("raids.bossCount", { count: total }) : ""}>
        {!data ? loading : data.overall.length ? <Leaders rows={data.overall.map(row => ({ ...row, at: row.reachedAt }))} total={total} /> : <p className={styles.quiet}>{t("raids.noKillsShort")}</p>}
      </Race>}
      {raids.map(raid => {
        const progress = data?.raids.find(entry => entry.key === raid.key);
        return <Race key={raid.key} raidKey={raid.key} href={`/forever/raids?raid=${encodeURIComponent(raid.key)}`} title={raid.instance} icon={<RaidIcon icon={raid.icon} size={44} />}
          note={[raid.size ? t("raids.players", { count: raid.size }) : null, t("raids.bossCount", { count: raid.bossCount })].filter(Boolean).join(" · ")}>
          {raid.opensAt && raidStatus(raid, now.getTime()) === "upcoming" ? <p className={styles.quiet}><RaidOpens opensAt={raid.opensAt} /></p>
            : !raid.leader ? <p className={styles.quiet}>{t("raids.noKillsShort")}</p>
            : progress ? <Leaders total={raid.bossCount} rows={progress.guilds.map(row => ({ ...row, at: row.clearedAt ?? row.reachedAt, approximate: row.clearedAt ? row.clearApproximate : row.approximate }))} />
            : isError ? <p className={styles.raidNote}><GuildName guild={raid.leader.guild} size={24} />{t("raids.bosses", { killed: raid.leader.killed, total: raid.bossCount })}</p>
            : loading}
        </Race>;
      })}
    </ul>
  </section>;
}

/** A way straight into each character board. */
function BoardLinks() {
  const t = useTranslations("forever");
  return <nav className={`${boards.tabs} ${styles.boardLinks}`} aria-label={t("hub.boards")}>{foreverCharacterBoards.map(board => { const Icon = recordBoardIcons[board];
    return <Link key={board} href={foreverCharacterBoardPath(board)}><Icon aria-hidden="true" />{t(board === "leveling" ? "title" : `records.boards.${board}`)}</Link>; })}</nav>;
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
    {isError ? <p className={styles.quiet}>{t("errors.unavailable")}</p> : data ? <KillFeed className={world.tintRows} kills={data.recent.slice(0, HOME_ROWS)} /> : <SkeletonLines lines={HOME_ROWS} />}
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

/** Who plays at 60: each class against the most played, opening its best geared, then the factions. */
function Classes60() {
  const t = useTranslations("forever"), format = useFormatter(), { data, isError } = useQuery(level60s);
  const classes = data?.classes.flatMap(({ name, count }) => name ? [{ name, count }] : []) ?? [], most = Math.max(1, ...classes.map(row => row.count));
  const factions = (["horde", "alliance"] as const).map(key => ({ key, count: data?.statistics.factions.find(({ name }) => name?.toLowerCase() === key)?.count ?? 0 }));
  return <Section bare title={t("guilds.classes60")} aside={<More href="/forever/analytics">{t("analytics.title")}</More>}>
    {isError ? <p className={styles.quiet}>{t("errors.unavailable")}</p> : !data ? <SkeletonLines lines={HOME_ROWS} />
      : <ul className={styles.rows}>{classes.map(({ name, count }) => <li key={name} style={rowColour(classColor(name))}><Link href={`/forever/characters?className=${encodeURIComponent(name)}`}>
        <ClassIcon className={name} size={30} />
        <span className={styles.share}><strong>{name}</strong><i aria-hidden="true"><i style={{ width: `${count / most * 100}%` }} /></i></span>
        <b>{format.number(count)}</b>
      </Link></li>)}
        <li className={styles.factions}>
          {factions.map(({ key, count }) => <span key={key}><FactionIcon name={key === "horde" ? "Horde" : "Alliance"} />{t(`factions.${key}`)} <b>{format.number(count)}</b></span>)}
          <i aria-hidden="true">{factions.map(({ key, count }) => <i key={key} style={{ flexGrow: count, background: factionColors[key] }} />)}</i>
        </li>
      </ul>}
  </Section>;
}

export default function ForeverHub() {
  const t = useTranslations("forever");
  const query = useQuery(foreverHubOptions()), data = query.data;
  return <div className={world.world}><div className={`${world.shell} ${styles.hub}`}>
    <Top data={data} />
    <BoardLinks />
    {query.isError && <div className={styles.error}><ForeverErrorMessage error={query.error} />
      <button type="button" className={world.button} onClick={() => void query.refetch()}>{t("progress.tryAgain")}</button></div>}
    {data && data.raids.length > 0 && <RaidRace raids={data.raids} />}
    <div className={styles.columns}>
      <BestGeared />
      <LatestKills />
      {!query.isError && <Newest60s data={data} />}
      <Classes60 />
    </div>
  </div></div>;
}
