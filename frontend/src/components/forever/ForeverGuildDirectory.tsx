"use client";

import { useJourney, usePageOutcome } from "@/components/ProductAnalytics";

import Link from "next/link";
import { useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { FiArrowDown, FiArrowUp } from "react-icons/fi";
import { guildPageSize } from "@/components/forever/ForeverGuildShared";
import { classColor, FactionIcon, FilterBar, FilterSearch, FilterSelect, ForeverDate, ForeverErrorMessage, ForeverPager, TableSkeleton } from "@/components/forever/ForeverShared";
import { GuildBadge, RaidIcon } from "@/components/forever/ForeverIcons";
import { foreverGuildPath } from "@/lib/forever-api";
import { emptyGuildFilters, filterForeverGuilds, type ForeverDirectoryGuild, guildDirectoryQuery, readGuildDirectoryQuery, guildSorts, type GuildSort } from "@/lib/forever-guilds";
import { foreverGuildDirectoryOptions } from "@/lib/forever-queries";
import world from "@/components/forever/forever.module.css";
import styles from "@/components/forever/guilds.module.css";

/** The row anchor matches the identity in the guild's URL, so the roster's back link can return to it. */
const guildAnchor = (guild: { region: string; slug: string; _id: string }) => `guild-${guild.region === "eu" ? guild.slug : guild._id}`;

/** Each class's share of the guild's level 60s, named in full on hover and for screen readers. */
function ClassMix({ classes }: { classes: ForeverDirectoryGuild["classes60"] }) {
  const locale = useLocale();
  if (!classes.length) return <span className={styles.founded}>—</span>;
  const label = new Intl.ListFormat(locale, { style: "short", type: "unit" }).format(classes.map(entry => `${entry.name} ${entry.count}`));
  return <span className={styles.classMix} role="img" aria-label={label} title={label}>
    {classes.map(entry => <span key={entry.name} style={{ flexGrow: entry.count, background: classColor(entry.name) }} />)}
  </span>;
}

/** The columns in order, with the sorts each heading offers: a second click on a sorted one takes the next. */
const columns: { label: string; sorts: GuildSort[]; className?: string; hint?: string }[] = [
  { label: "guild", sorts: ["nameAsc", "nameDesc"] },
  { label: "guilds.guildMaster", sorts: [], className: styles.master },
  { label: "guilds.members", sorts: ["sizeDesc", "sizeAsc"], className: styles.number },
  { label: "guilds.activeShort", sorts: ["activeDesc"], className: styles.number, hint: "guilds.activeHint" },
  { label: "guilds.new60Short", sorts: ["new60Desc"], className: styles.number, hint: "guilds.new60Hint" },
  { label: "guilds.itemLevelShort", sorts: ["itemLevelDesc"], className: styles.number },
  { label: "guilds.classes60", sorts: ["level60Desc"] },
  { label: "guilds.raidsShort", sorts: ["progressDesc"] },
  { label: "guilds.founded", sorts: ["foundedAsc"], className: styles.number },
];

function ColumnHeadings({ sort, onSort }: { sort: GuildSort; onSort: (sort: GuildSort) => void }) {
  const t = useTranslations("forever");
  return <div className={styles.columnHeadings} role="group" aria-label={t("guilds.sort")}>{columns.map(({ label, sorts, className, hint }) => {
    if (!sorts.length) return <span key={label} className={className}>{t(label)}</span>;
    const next = sorts[(sorts.indexOf(sort) + 1) % sorts.length], current = sorts.includes(sort);
    return <button key={label} type="button" className={className} aria-pressed={current} aria-label={`${t(label)}: ${t(`guilds.sorts.${current ? sort : next}`)}`}
      title={hint && t(hint)} onClick={() => { if (next !== sort) onSort(next); }}>
      {t(label)}{current && (sort.endsWith("Asc") ? <FiArrowUp aria-hidden="true" /> : <FiArrowDown aria-hidden="true" />)}
    </button>;
  })}</div>;
}

function GuildDirectory() {
  const t = useTranslations("forever"), locale = useLocale(), params = useSearchParams();
  const state = useMemo(() => readGuildDirectoryQuery(params), [params]);
  const results = useRef<HTMLDivElement>(null), restored = useRef(false);
  const query = useQuery(foreverGuildDirectoryOptions());
  const raids = query.data?.raids ?? [];
  const guilds = useMemo(() => filterForeverGuilds(query.data?.guilds ?? [], state, state.sort, locale), [query.data, state, locale]);
  const pageCount = Math.max(1, Math.ceil(guilds.length / guildPageSize));
  const currentPage = Math.min(state.page, pageCount);
  const active = [state.faction, state.ruleset].filter(Boolean).length, filtered = active > 0 || !!state.search;
  const journey = useJourney();
  usePageOutcome({ surface: "forever_directory", status: query.isPending ? "loading"
    : query.error ? "failed" : guilds.length ? "ready" : "empty" });
  const directoryQuery = guildDirectoryQuery({ ...state, page: currentPage });
  useEffect(() => {
    if (!query.data || restored.current) return;
    restored.current = true;
    const row = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
    row?.scrollIntoView({ block: "center" });
    row?.focus({ preventScroll: true });
  }, [query.data]);
  function update(values: Partial<typeof state>, push = false) {
    journey?.discover(push ? "directory_page" : "sort" in values ? "directory_sort" : "directory_filter");
    const current = readGuildDirectoryQuery(new URLSearchParams(window.location.search));
    const next = guildDirectoryQuery({ ...current, page: 1, ...values });
    window.history[push ? "pushState" : "replaceState"](null, "", `/forever/guilds${next}`);
  }
  function changePage(page: number) {
    update({ page }, true);
    results.current?.scrollIntoView({ block: "start" });
    results.current?.focus({ preventScroll: true });
  }
  return <section className={`${world.tableBoard} ${styles.directory}`} aria-label={t("guilds.title")}>
    <FilterBar active={active} onClear={filtered ? () => update(emptyGuildFilters) : undefined}
      search={<FilterSearch label={t("guilds.search")} value={state.search} onChange={search => update({ search })} />}
      end={query.data && <>
        <span role="status">{t(filtered ? "guilds.count" : "guilds.totalCount", { count: guilds.length, total: query.data.guilds.length })}</span>
        <ForeverPager page={currentPage} pages={pageCount} onPage={changePage} label={t("guilds.pages")} />
      </>}>
      {(["ruleset", "faction"] as const).map(field => <FilterSelect key={field} label={t(field)} value={state[field]} onChange={value => update({ [field]: value })}>
        <option value="">{t("all")}</option>
        {[...new Set([...(query.data?.guilds ?? []).map(guild => guild[field] || "unknown"), ...(state[field] ? [state[field]] : [])])].sort().map(value =>
          <option key={value} value={value}>{value === "unknown" ? t("statistics.unknown") : field === "faction" && ["Horde", "Alliance"].includes(value) ? t(`factions.${value.toLowerCase()}`) : value}</option>)}
      </FilterSelect>)}
      {/* The headings sort where there is room for them. */}
      <FilterSelect className={styles.sortSelect} label={t("guilds.sort")} value={state.sort} onChange={value => update({ sort: value as GuildSort })}>
        {guildSorts.map(value => <option key={value} value={value}>{t(`guilds.sorts.${value}`)}</option>)}
      </FilterSelect>
    </FilterBar>
    {query.error && <div className={styles.error}><ForeverErrorMessage error={query.error} /><button className={world.button} disabled={query.isFetching} onClick={() => void query.refetch()}>{t(query.isFetching ? "loading" : "progress.tryAgain")}</button></div>}
    {query.isPending && <TableSkeleton />}
    {query.data && <div className={styles.directoryResults} ref={results} tabIndex={-1}>
      {guilds.length ? <>
        <div className={styles.guildTable}>
          <ColumnHeadings sort={state.sort} onSort={sort => update({ sort })} />
          <ul className={styles.guildList}>
            {guilds.slice((currentPage - 1) * guildPageSize, currentPage * guildPageSize).map((guild, index) => <li key={guild._id}>
              <Link onNavigate={() => journey?.directorySelection((currentPage - 1) * guildPageSize + index + 1, state.sort, filtered)}
                id={guildAnchor(guild)} className={styles.guildRow} href={`${foreverGuildPath(guild)}${directoryQuery}`}>
                <span className={styles.guildIdentity}>
                  <GuildBadge crest={guild.crest} faction={guild.faction} size={36} />
                  <span><strong>{guild.name}</strong><small><FactionIcon name={guild.faction} />{guild.lastFetchedAt ? guild.ruleset || t("statistics.unknown") : t("guilds.awaitingRosterShort")}</small></span>
                </span>
                <span className={styles.master} style={{ color: classColor(guild.guildMaster?.className ?? undefined) }}>{guild.guildMaster?.name ?? "—"}</span>
                <span className={styles.number} data-label={t("guilds.members")}><strong>{guild.lastFetchedAt ? guild.rosterCount.toLocaleString(locale) : "—"}</strong>
                  {guild.lastFetchedAt && <small>{t("guilds.level60Count", { count: guild.level60 })}</small>}</span>
                <span className={styles.number} data-label={t("guilds.activeShort")} title={t("guilds.activeHint")}><strong>{guild.lastFetchedAt ? guild.active7d.toLocaleString(locale) : "—"}</strong></span>
                <span className={styles.number} data-label={t("guilds.new60Short")} title={t("guilds.new60Hint")}><strong>{guild.lastFetchedAt ? guild.new60.toLocaleString(locale) : "—"}</strong></span>
                <span className={styles.number} data-label={t("guilds.itemLevelShort")}><strong className={styles.gold}>{guild.averageItemLevel?.toLocaleString(locale, { maximumFractionDigits: 1 }) ?? "—"}</strong></span>
                <ClassMix classes={guild.classes60} />
                <span className={styles.raidProgress}>{raids.map((raid, index) => <span key={raid.key} title={raid.instance} data-done={guild.progress[index] > 0 || undefined} data-complete={guild.progress[index] === raid.bossCount || undefined}>
                  <RaidIcon icon={raid.icon} size={18} /><span className="sr-only">{raid.instance} </span>{t("raids.bosses", { killed: guild.progress[index] ?? 0, total: raid.bossCount })}
                  {guild.placings[index] && <small>{t("guilds.placing", { place: guild.placings[index] })}</small>}
                </span>)}</span>
                <span className={`${styles.number} ${styles.founded}`} data-label={t("guilds.founded")}>{guild.foundedAt ? <ForeverDate value={guild.foundedAt} compact="date" /> : "—"}</span>
              </Link>
            </li>)}
          </ul>
        </div>
        {pageCount > 1 && <div className={world.boardFoot}><span /><ForeverPager page={currentPage} pages={pageCount} onPage={changePage} label={t("guilds.pages")} /></div>}
      </> : <div className={styles.empty}><h2>{t(filtered ? "guilds.noMatches" : "guilds.empty")}</h2>
        {filtered && <button className={world.button} onClick={() => update(emptyGuildFilters)}>{t("clearFilters")}</button>}
      </div>}
    </div>}
  </section>;
}

export default function ForeverGuildDirectory() {
  const t = useTranslations("forever");
  return <div className={world.world}><div className={world.shell}>
    <h1 className="sr-only">{t("guilds.title")}</h1>
    <GuildDirectory />
  </div></div>;
}
