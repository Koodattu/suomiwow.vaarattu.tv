"use client";

import { useJourney, usePageOutcome } from "@/components/ProductAnalytics";

import Image from "next/image";
import Link from "next/link";
import { FiArrowLeft, FiArrowRight } from "react-icons/fi";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useNow, useTranslations } from "next-intl";
import { ClassBars, GuildDirectoryBackLink, guildPageSize } from "@/components/forever/ForeverGuildShared";
import { CharacterIdentity, classColor, Faction, FilterBar, FilterSearch, FilterSelect, ForeverDate, ForeverErrorMessage, ForeverPager, ForeverUpdated, openRow, Portrait, ProfessionSkills, rowColour, Section, Skeleton, SkeletonLines, TalentSplit } from "@/components/forever/ForeverShared";
import { GuildBadge, RaidIcon, recordBoardIcons, SpecIcon } from "@/components/forever/ForeverIcons";
import { BossCount, BossIcons, guildBosses, KillTime, RaidOpens, raidStatus } from "@/components/forever/ForeverRaidParts";
import { ForeverApiError, foreverCharacterPath, foreverGuildPath, foreverRaiderIoUrl, foreverRouteIdentity } from "@/lib/forever-api";
import { foreverGuildOptions } from "@/lib/forever-queries";
import { filterForeverRoster, rosterSorts, type ForeverGuildDirectory, type RosterSort, type PublicForeverGuildDetail } from "@/lib/forever-guilds";
import world from "@/components/forever/forever.module.css";
import ForeverPlace from "@/components/forever/ForeverPlace";
import styles from "@/components/forever/guilds.module.css";

type Overview = NonNullable<PublicForeverGuildDetail["overview"]>;
// Record figures each member row shows, headed by their leaderboard icon.
const rosterStats = ["achievements", "honorableKills", "epicsEquipped"] as const;

/** One line on the page itself: back, crest, name and facts, key numbers, outbound links. While loading, unknown values are placeholders. */
function GuildHero({ guild, backId, loading }: { guild: PublicForeverGuildDetail; backId: string; loading: boolean }) {
  const t = useTranslations("forever"), locale = useLocale();
  const journey = useJourney();
  const overview = guild.overview;
  const master = guild.roster.find(member => member.rank === 0);
  const masterPath = master?.characterId ? foreverCharacterPath({ ...master, _id: master.characterId }) : null;
  const raiderIo = foreverRaiderIoUrl("guilds", guild);
  const stats = [
    { label: t("guilds.members"), value: guild.lastFetchedAt ? guild.rosterCount.toLocaleString(locale) : "—" },
    { label: t("guilds.level60"), value: overview ? overview.level60.toLocaleString(locale) : "—" },
    { label: t("guilds.itemLevelShort"), value: overview?.averageItemLevel?.toLocaleString(locale, { maximumFractionDigits: 1 }) ?? "—",
      note: overview?.gearedMembers ? t("guilds.geared", { count: overview.gearedMembers }) : undefined },
    ...overview?.raidRank ? [{ label: t("guilds.finnishRank"), value: t("guilds.placing", { place: overview.raidRank }) }] : [],
  ];
  return <section className={styles.hero} aria-labelledby="forever-guild-name">
    <Suspense fallback={<Link className={styles.back} href="/forever/guilds" aria-label={t("guilds.back")}><FiArrowLeft aria-hidden="true" /></Link>}>
      <GuildDirectoryBackLink id={backId} className={styles.back} />
    </Suspense>
    <GuildBadge crest={guild.crest} faction={guild.faction} size={64} />
    <div className={styles.heroName}>
      <h2 id="forever-guild-name">{guild.name || <Skeleton width="8em" />}</h2>
      <p className={styles.heroMeta}>
        {guild.faction && <Faction name={guild.faction} />}
        <span>{guild.ruleset || (loading ? <Skeleton width="5em" /> : t("statistics.unknown"))}</span>
        {master && <span>{t("guilds.guildMaster")} {masterPath ? <Link href={masterPath} style={{ color: classColor(master.className ?? undefined) }}>{master.name}</Link>
          : <span style={{ color: classColor(master.className ?? undefined) }}>{master.name}</span>}</span>}
        {guild.foundedAt && <span>{t("guilds.founded")} <ForeverDate value={guild.foundedAt} compact="date" /></span>}
        {guild.lastFetchedAt && <span>{t("checked")} <ForeverUpdated value={guild.lastFetchedAt} /></span>}
      </p>
    </div>
    <dl className={styles.heroStats}>{stats.map(stat => <div key={stat.label} title={stat.note}>
      <dt>{stat.label}</dt><dd>{loading ? <Skeleton width="2.5em" /> : stat.value}</dd>
    </div>)}</dl>
    {!loading && <nav className={styles.heroLinks} aria-label={t("profile.elsewhere")}>
      <a href={guild.armoryUrl} target="_blank" rel="noreferrer" aria-label={t("profile.openArmory")} title={t("profile.openArmory")}>
        <Image src="/wow_logo.png" alt="" width={28} height={28} />
      </a>
      {overview?.warcraftLogsId && <a onClick={() => journey?.guildLink("warcraftlogs")} href={`https://forever.warcraftlogs.com/guild/id/${overview.warcraftLogsId}`} target="_blank" rel="noreferrer"
        aria-label={t("profile.openWarcraftLogs")} title={t("profile.openWarcraftLogs")}>
        <Image src="/wcl-logo.png" alt="" width={28} height={28} />
      </a>}
      {raiderIo && <a onClick={() => journey?.guildLink("raiderio")} href={raiderIo} target="_blank" rel="noreferrer" aria-label={t("profile.openRaiderIo")} title={t("profile.openRaiderIo")}>
        <Image src="/raiderio-logo.png" alt="" width={28} height={28} />
      </a>}
    </nav>}
  </section>;
}

function RaidPanel({ raids }: { raids: Overview["raids"] }) {
  const journey = useJourney();
  const t = useTranslations("forever"), now = useNow({ updateInterval: 60_000 });
  return <Section bare as="h3" title={t("guilds.raidProgress")} aside={<Link className={world.more} href="/forever/raids">{t("hub.allRaids")}<FiArrowRight aria-hidden="true" /></Link>}>
    {raids.length ? <ul className={styles.raidRows}>{raids.map(raid => {
      const bosses = guildBosses(raid.bosses);
      // A raid with one boss has no clear of its own: its kill is the clear.
      const latest = raid.bosses.flatMap(boss => boss.kill ?? []).sort((a, b) => b.at.localeCompare(a.at))[0];
      return <li key={raid.key}>
        <RaidIcon icon={raid.icon} size={62} />
        <div className={styles.raidFacts}>
          <Link onNavigate={() => journey?.discover("guild_raid")} href={`/forever/raids?raid=${encodeURIComponent(raid.key)}`}>{raid.instance}</Link>
          <BossCount bosses={bosses} />
          <small>{raid.clearedAt ? <>{t("raids.cleared")} <KillTime at={raid.clearedAt} approximate={raid.clearApproximate} compact /></>
              : raid.opensAt && raidStatus(raid, now.getTime()) === "upcoming" ? <RaidOpens opensAt={raid.opensAt} />
              : latest && <>{t(raid.killed === raid.bossCount ? "raids.cleared" : "raids.latestProgress")} <KillTime at={latest.at} approximate={latest.approximate} compact /></>}</small>
        </div>
        <BossIcons bosses={bosses} />
        <dl className={styles.raidRanks}>
          {raid.rank && <div><dt>{t("guilds.finland")}</dt><dd>{t("guilds.placing", { place: raid.rank })}</dd></div>}
          {raid.worldRank && <div title={t("guilds.worldRankSource")}><dt>{t("guilds.world")}</dt><dd>{t("guilds.placing", { place: raid.worldRank })}</dd></div>}
        </dl>
      </li>;
    })}</ul> : <p className={styles.quiet}>{t("guilds.noRaids")}</p>}
  </Section>;
}

function ClassPanel({ overview }: { overview: Overview }) {
  const t = useTranslations("forever");
  return <Section bare as="h3" title={t("guilds.classes60")}>
    {overview.classes60.length ? <ClassBars classes={overview.classes60} /> : <p className={styles.quiet}>{t("guilds.noLevel60")}</p>}
  </Section>;
}

function GearPanel({ overview, slug }: { overview: Overview; slug: string }) {
  const t = useTranslations("forever"), locale = useLocale();
  return <Section bare as="h3" title={t("guilds.topGeared")} aside={<Link className={world.more} href={`/forever/characters?guild=${encodeURIComponent(slug)}`}>{t("hub.leaderboard")}<FiArrowRight aria-hidden="true" /></Link>}>
    {overview.topGeared.length ? <ol className={styles.gearRows}>{overview.topGeared.map((row, index) => <li key={row.id} style={rowColour(classColor(row.className ?? undefined))}>
      <Link className={styles.gearRow} href={foreverCharacterPath({ slug: row.slug, region: row.region, _id: row.id })}>
        <ForeverPlace place={index + 1} />
        <Portrait character={{ avatarUrl: row.avatarUrl, className: row.className ?? undefined }} />
        <span className={styles.memberText}>
          <strong style={{ color: classColor(row.className ?? undefined) }}>{row.name}</strong>
          <small><SpecIcon spec={row.spec} size={14} />{[row.spec?.name, row.className].filter(Boolean).join(" ")}</small>
        </span>
        <b>{row.values.itemLevel?.toLocaleString(locale, { maximumFractionDigits: 1 })}</b>
      </Link>
    </li>)}</ol> : <p className={styles.quiet}>{t("guilds.noGear")}</p>}
  </Section>;
}

function Roster({ guild }: { guild: PublicForeverGuildDetail }) {
  const t = useTranslations("forever"), locale = useLocale(), router = useRouter();
  const journey = useJourney();
  // Blizzard may send no ranks; then the rank column and sort are left out.
  const ranked = guild.roster.some(member => member.rank !== null);
  const sorts = ranked ? rosterSorts : rosterSorts.filter(value => value !== "rankAsc");
  const [search, setSearch] = useState(""), [className, setClassName] = useState(""), [chosenSort, setSort] = useState<RosterSort>(), [page, setPage] = useState(1);
  const sort: RosterSort = chosenSort ?? (ranked ? "rankAsc" : "levelDesc");
  const roster = useMemo(() => filterForeverRoster(guild.roster, search, sort, locale, className), [guild, search, sort, locale, className]);
  const classes = useMemo(() => [...new Set(guild.roster.flatMap(member => member.className ? [member.className] : []))].sort(), [guild]);
  const pageCount = Math.max(1, Math.ceil(roster.length / guildPageSize));
  const currentPage = Math.min(page, pageCount);
  const top = useRef<HTMLElement>(null);
  const reset = () => { setSearch(""); setClassName(""); setPage(1); };
  return <section ref={top} className={styles.rosterSection} aria-labelledby="forever-guild-roster">
    <div className={world.sectionHeading}><h3 id="forever-guild-roster">{t("guilds.roster")}</h3></div>
    <div className={world.tableBoard}>
      <FilterBar active={className ? 1 : 0} onClear={search || className ? reset : undefined}
        search={<FilterSearch label={t("guilds.searchRoster")} value={search} onChange={value => { journey?.discover("roster_filter"); setSearch(value); setPage(1); }} />}
        end={<>
          <span role="status">{search || className ? t("guilds.rosterCount", { count: roster.length, total: guild.rosterCount }) : t("rosterCount", { count: guild.rosterCount })}</span>
          <ForeverPager page={currentPage} pages={pageCount} onPage={value => { journey?.discover("roster_page"); setPage(value); }} label={t("guilds.pages")} />
        </>}>
        <FilterSelect label={t("className")} value={className} onChange={value => { journey?.discover("roster_filter"); setClassName(value); setPage(1); }}>
          <option value="">{t("all")}</option>{classes.map(name => <option key={name} value={name}>{name}</option>)}
        </FilterSelect>
        <FilterSelect label={t("guilds.sort")} value={sort} onChange={value => { journey?.discover("roster_sort"); setSort(value as RosterSort); setPage(1); }}>
          {sorts.map(value => <option key={value} value={value}>{t(`guilds.sorts.${value}`)}</option>)}
        </FilterSelect>
      </FilterBar>
      {roster.length ? <div className={world.tableScroll} tabIndex={0} role="region" aria-label={t("guilds.rosterScroll")}>
        <table className={`${world.table} ${styles.table}`}>
          <thead><tr>
            <th scope="col" className={world.characterCell}>{t("character")}</th>{ranked && <th scope="col">{t("guilds.rank")}</th>}
            <th scope="col" className={styles.numberCell}>{t("level")}</th><th scope="col" className={styles.numberCell}>{t("profile.itemLevel")}</th>
            <th scope="col">{t("profile.talents")}</th><th scope="col">{t("profile.professions")}</th>
            {rosterStats.map(key => { const Icon = recordBoardIcons[key]; return <th key={key} scope="col" className={`${styles.numberCell} ${world.statCell}`} title={t(`records.boards.${key}`)}>
              <Icon aria-hidden="true" /><span className="sr-only">{t(`records.boards.${key}`)}</span></th>; })}
            <th scope="col">{t("profile.level60Rank")}</th><th scope="col">{t("lastSeen")}</th>
          </tr></thead>
          <tbody>{roster.slice((currentPage - 1) * guildPageSize, currentPage * guildPageSize).map(member => {
            const profile = member.characterId ? foreverCharacterPath({ ...member, _id: member.characterId }) : null;
            return <tr key={`${member.region}/${member.slug}`} className={profile ? world.linkRow : undefined} style={rowColour(classColor(member.className ?? undefined))}
              onClick={profile ? event => openRow(event, profile, router) : undefined}>
            <td className={world.characterCell}><CharacterIdentity character={member} href={profile} /></td>
            {ranked && <td className={`${styles.quietText} ${world.guildCell}`}>
              {member.rank === 0 ? t("guilds.guildMaster") : member.rank !== null ? t("guilds.rankValue", { rank: member.rank }) : "—"}</td>}
            <td className={styles.numberCell}><span className={world.level}>{member.level ?? "—"}</span></td>
            <td className={`${styles.numberCell} ${world.primaryCell}`}>
              {member.itemLevel != null ? <span className={world.itemLevel}>{member.itemLevel.toLocaleString(locale, { maximumFractionDigits: 1 })}</span> : <span className={styles.quietCell}>—</span>}</td>
            <td><TalentSplit talents={member.talents} /></td>
            <td><ProfessionSkills professions={member.professions} /></td>
            {rosterStats.map(key => <td key={key} className={`${styles.numberCell} ${world.statCell}`}>
              {member[key] !== null ? member[key].toLocaleString(locale) : <span className={styles.quietCell}>—</span>}</td>)}
            <td>
              {member.level60At ? <span className={world.checked}><ForeverDate value={member.level60At} compact="date" /></span> : <span className={styles.quietCell}>—</span>}</td>
            <td className={world.phoneCell} data-label={member.lastSeenAt ? t("lastSeen") : undefined}><span className={world.checked}><ForeverUpdated value={member.lastSeenAt} /></span></td>
          </tr>; })}</tbody>
        </table>
      </div> : <p className={world.empty}>{t(search || className ? "guilds.noMembers" : guild.lastFetchedAt ? "guilds.emptyRoster" : "guilds.awaitingRoster")}</p>}
      {pageCount > 1 && <div className={world.boardFoot}><span /><ForeverPager page={currentPage} pages={pageCount} label={t("guilds.pages")}
        onPage={value => { journey?.discover("roster_page"); setPage(value); top.current?.scrollIntoView({ block: "start" }); }} /></div>}
    </div>
  </section>;
}

// Why a guild has no page: rejected as not Finnish, or not tracked. Neither changes on a retry.
const UNTRACKED: Record<string, "guilds.notFinnish" | "guilds.notTracked"> = { guild_not_finnish: "guilds.notFinnish", guild_not_tracked: "guilds.notTracked" };
const untrackedReason = (error: unknown) => error instanceof ForeverApiError ? UNTRACKED[error.code] : undefined;

export default function ForeverGuildDetail({ segment }: { segment: string }) {
  const t = useTranslations("forever"), router = useRouter(), client = useQueryClient();
  const id = foreverRouteIdentity(segment);
  const query = useQuery({
    ...foreverGuildOptions(id), refetchInterval: query => untrackedReason(query.state.error) ? false : 60_000,
    retry: (failures, error) => !untrackedReason(error) && failures < 1,
    // The directory row, if loaded, fills the header while the roster and overview arrive.
    placeholderData: () => {
      const row = client.getQueryData<ForeverGuildDirectory>(["forever", "guilds"])?.guilds.find(guild => guild._id === id || (guild.region === "eu" && guild.slug === id));
      return row && { ...row, armoryUrl: "", roster: [] };
    },
  });
  const loading = query.isPending || query.isPlaceholderData;
  const guild = query.data ?? (loading ? { _id: id, name: "", region: "eu", slug: id, rosterCount: 0, lastFetchedAt: null, faction: null, ruleset: null,
    level60: 0, crest: null, armoryUrl: "", foundedAt: null, active7d: 0, new60: 0, roster: [] } : undefined);
  const loaded = query.isPlaceholderData ? undefined : query.data;
  usePageOutcome({ surface: "forever_guild", profileKey: loaded?._id,
    status: loading || (loaded?.region === "eu" && id !== loaded.slug) ? "loading" : loaded ? "ready" : "failed" });
  const untracked = untrackedReason(query.error);
  // Old links used the guild's ID; EU guilds now live at their name.
  useEffect(() => {
    const guild = loaded;
    if (guild?.region !== "eu" || id === guild.slug) return;
    client.setQueryData(["forever", "guild", guild.slug], guild);
    router.replace(`${foreverGuildPath(guild)}${window.location.search}`, { scroll: false });
  }, [loaded, id, router, client]);
  return <div className={world.world}><div className={world.shell}>
    <h1 className="sr-only">{guild?.name || t("guilds.title")}</h1>
    {untracked ? <section className={world.empty}><h2>{t("guilds.notTrackedTitle")}</h2><p>{t(untracked)}</p>
      <Link className={`${world.backToBoard} ${styles.untrackedBack}`} href="/forever/guilds"><FiArrowLeft aria-hidden="true" />{t("guilds.back")}</Link></section>
      : query.error && <div className={styles.error}><ForeverErrorMessage error={query.error} /><button className={world.button} onClick={() => void query.refetch()}>{t("progress.tryAgain")}</button>
      <Link className={world.backToBoard} href="/forever/guilds">{t("guilds.back")}</Link></div>}
    <p className="sr-only" role="status">{loading ? t("loading") : ""}</p>
    {guild && loading && <div aria-busy="true">
      <GuildHero guild={guild} backId={guild.region === "eu" ? guild.slug : guild._id} loading />
      {/* The same panels as the loaded page, in the same order, with their content still to come. */}
      <div className={styles.dashboard}>{[t("guilds.raidProgress"), t("guilds.classes60"), t("guilds.topGeared")].map(title =>
        <Section key={title} bare as="h3" title={title}><SkeletonLines lines={6} /></Section>)}</div>
      <section className={styles.rosterSection} aria-label={t("guilds.roster")}>
        <div className={world.sectionHeading}><h3>{t("guilds.roster")}</h3></div>
        <div className={world.card}><SkeletonLines lines={8} /></div>
      </section>
    </div>}
    {guild && !loading && <>
      <GuildHero guild={guild} backId={guild.region === "eu" ? guild.slug : guild._id} loading={false} />
      {guild.overview && <div className={styles.dashboard}>
        <RaidPanel raids={guild.overview.raids} />
        <ClassPanel overview={guild.overview} />
        <GearPanel overview={guild.overview} slug={guild.slug} />
      </div>}
      <Roster guild={guild} />
    </>}
  </div></div>;
}
