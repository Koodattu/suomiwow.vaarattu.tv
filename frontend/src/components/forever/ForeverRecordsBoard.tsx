"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { CharacterIdentity, FilterSearch, ForeverErrorMessage, ForeverPager, ForeverUpdated, GuildColumn, openRow, ProfessionSkills, TalentSplit } from "@/components/forever/ForeverShared";
import { recordBoardIcons } from "@/components/forever/ForeverIcons";
import ForeverPodium from "@/components/forever/ForeverPodium";
import { getRankColor } from "@/lib/utils";
import { foreverCharacterPath, type ForeverRecordBoard } from "@/lib/forever-api";
import { foreverRecordsOptions, readForeverRecordsRequest } from "@/lib/forever-queries";
import world from "@/components/forever/forever.module.css";
import styles from "@/components/forever/boards.module.css";

// The figures shown beside the ranked one, when it is not one of them.
const statBoards: ForeverRecordBoard[] = ["itemLevel", "achievements", "questsCompleted", "mounts", "exalted", "honorableKills"];

/** The records URL with some parameters changed; empty values and page 1 are left out. */
export function recordsHref(pathname: string, current: string, values: Record<string, string | number>) {
  const next = new URLSearchParams(current);
  for (const [key, value] of Object.entries(values)) { if (value === "" || value === 1 && key === "page") next.delete(key); else next.set(key, String(value)); }
  const text = next.toString();
  return text ? `${pathname}?${text}` : pathname;
}

/** One records board with its podium, filters and rank-preserving search. The board comes from `?board=`. */
export default function ForeverRecordsBoard() {
  const t = useTranslations("forever"), format = useFormatter();
  const params = useSearchParams(), router = useRouter(), pathname = usePathname();
  const { board, filters, search, request } = readForeverRecordsRequest(key => params.get(key));
  const [input, setInput] = useState(search), [shownSearch, setShownSearch] = useState(search);
  // Back and forward navigation can change the search without typing.
  if (search !== shownSearch) {
    setShownSearch(search);
    if (input.trim() !== search) setInput(search);
  }
  const query = useQuery({ ...foreverRecordsOptions(request), placeholderData: keepPreviousData });
  const href = (values: Record<string, string | number>) => recordsHref(pathname, params.toString(), values);
  const update = (values: Record<string, string | number>) => router.replace(href({ page: 1, ...values }), { scroll: false });
  // The search applies after a short pause in typing and stays in the URL, so a rank can be shared.
  useEffect(() => {
    const term = input.trim();
    if (term === search) return;
    const timer = setTimeout(() => router.replace(recordsHref(pathname, window.location.search, { page: 1, search: term }), { scroll: false }), 200);
    return () => clearTimeout(timer);
  }, [input, search, pathname, router]);
  const data = query.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const goTo = (next: number) => router.replace(href({ page: next }), { scroll: false });
  const figure = (key: ForeverRecordBoard, amount: number) => key === "itemLevel" ? format.number(amount, { maximumFractionDigits: 1 }) : format.number(amount);
  const value = (amount: number) => figure(board, amount);
  const stats = statBoards.filter(key => key !== board);
  const filtered = Object.values(filters).some(Boolean) || !!search;
  return <>
    {data && <ForeverPodium label={t("records.podium")} entries={data.podium.map(row => ({ id: row.id, rank: row.rank, name: row.name, className: row.className,
      href: foreverCharacterPath({ slug: row.slug, region: row.region, _id: row.id }), renderUrl: row.renderUrl, avatarUrl: row.avatarUrl,
      detail: row.guild ? `‹${row.guild.name}›` : [row.spec?.name, row.className].filter(Boolean).join(" "), value: value(row.values[board] ?? 0) }))} />}
    <section className={world.board} aria-label={t(`records.boards.${board}`)}>
      <div className={world.filterBar}>
        <FilterSearch label={t("records.search")} value={input} onChange={setInput} />
        <label>{t("className")}<select className={world.select} value={filters.className} onChange={event => update({ className: event.target.value })}>
          <option value="">{t("records.allClasses")}</option>{data?.filterOptions.className.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
        <label>{t("guild")}<select className={world.select} value={filters.guild} onChange={event => update({ guild: event.target.value })}>
          <option value="">{t("records.allGuilds")}</option>{data?.filterOptions.guild.map(guild => <option key={guild.slug} value={guild.slug}>{guild.name}</option>)}</select></label>
        <label>{t("ruleset")}<select className={world.select} value={filters.ruleset} onChange={event => update({ ruleset: event.target.value })}>
          <option value="">{t("allRulesets")}</option>{data?.filterOptions.ruleset.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
        <label>{t("faction")}<select className={world.select} value={filters.faction} onChange={event => update({ faction: event.target.value })}>
          <option value="">{t("records.allFactions")}</option>{data?.filterOptions.faction.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
        {filtered && <button className={world.clearButton} onClick={() => { setInput(""); update({ className: "", guild: "", ruleset: "", faction: "", search: "" }); }}>{t("clearFilters")}</button>}
        {data && <div className={world.barEnd}>
          <span role="status">{t("records.count", { count: data.total, total: data.ranked })}</span>
          <ForeverPager page={data.page} pages={pages} onPage={goTo} label={t("records.pages")} />
        </div>}
      </div>
      {query.error && <div className={`${styles.errorRow} ${styles.boardError}`}><ForeverErrorMessage error={query.error} /></div>}
      {query.isPending && <p className={world.empty} role="status">{t("loading")}</p>}
      {data && <div aria-busy={query.isPlaceholderData || undefined} className={styles.results}>
        {data.rows.length ? <div className={world.tableScroll} role="region" aria-label={t(`records.boards.${board}`)} tabIndex={0}>
          <table className={`${world.table} ${world.recordsTable}`}>
            <thead><tr>
              <th scope="col" className={world.rankCell}>{t("rank")}</th><th scope="col" className={world.characterCell}>{t("character")}</th>
              <th scope="col" className={world.guildCell}>{t("guild")}</th><th scope="col" className={world.numberCell}>{t("level")}</th>
              <th scope="col" className={world.numberCell}>{t(`records.boards.${board}`)}</th>
              <th scope="col">{t("profile.talents")}</th><th scope="col">{t("profile.professions")}</th>
              {stats.map(key => { const Icon = recordBoardIcons[key]; return <th key={key} scope="col" className={`${world.numberCell} ${world.statCell}`} title={t(`records.boards.${key}`)}>
                <Icon aria-hidden="true" /><span className="sr-only">{t(`records.boards.${key}`)}</span></th>; })}
              <th scope="col">{t("lastSeen")}</th>
            </tr></thead>
            <tbody>{data.rows.map(row => { const profile = foreverCharacterPath({ slug: row.slug, region: row.region, _id: row.id });
              return <tr key={row.id} className={world.linkRow} onClick={event => openRow(event, profile, router)}>
                <td className={world.rankCell} style={getRankColor(row.rank, data.ranked)}>{row.rank}</td>
                <td className={world.characterCell}><CharacterIdentity character={row} href={profile} /></td>
                <td className={world.guildCell} data-label={t("guild")}><GuildColumn guild={row.guild} faction={row.faction} ruleset={row.ruleset} /></td>
                <td className={world.numberCell} data-label={t("level")}>{row.level ?? "—"}</td>
                <td className={`${world.numberCell} ${world.primaryCell}`}><span className={styles.value}>{value(row.values[board] ?? 0)}
                  {board === "itemLevel" && row.itemLevelUnknown ? <small>{t("profile.itemLevelPartial", { count: row.itemLevelUnknown })}</small> : null}</span></td>
                <td data-label={row.talents ? t("profile.talents") : undefined}><TalentSplit talents={row.talents} /></td>
                <td data-label={row.professions.length ? t("profile.professions") : undefined}><ProfessionSkills professions={row.professions} /></td>
                {/* Phone cards leave these out: the profile lists them all. */}
                {stats.map(key => <td key={key} className={`${world.numberCell} ${world.statCell}`}>
                  {row.values[key] !== undefined ? figure(key, row.values[key]) : <span className={world.quiet}>—</span>}</td>)}
                <td data-label={t("lastSeen")}><span className={world.checked}><ForeverUpdated value={row.lastSeenAt} /></span></td>
              </tr>; })}</tbody>
          </table>
        </div> : <p className={world.empty}>{t(filtered ? "records.noMatches" : "records.empty")}</p>}
        {pages > 1 && <div className={world.boardFoot}><span /><ForeverPager page={data.page} pages={pages} onPage={goTo} label={t("records.pages")} /></div>}
      </div>}
    </section>
  </>;
}

