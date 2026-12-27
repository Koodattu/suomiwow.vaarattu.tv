"use client";

import { useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { CharacterIdentity, classColor, FilterBar, FilterSearch, ForeverErrorMessage, ForeverPager, ForeverUpdated, GuildColumn, openRow, ProfessionSkills, rowColour, TableSkeleton, TalentSplit } from "@/components/forever/ForeverShared";
import { recordBoardIcons } from "@/components/forever/ForeverIcons";
import { useBoardAddress } from "@/components/forever/useBoardAddress";
import ForeverPlace from "@/components/forever/ForeverPlace";
import { foreverCharacterPath, type ForeverRecordBoard } from "@/lib/forever-api";
import { foreverRecordsOptions, readForeverRecordsRequest } from "@/lib/forever-queries";
import world from "@/components/forever/forever.module.css";
import styles from "@/components/forever/boards.module.css";

// The figures shown beside the ranked one, when it is not one of them.
const statBoards: ForeverRecordBoard[] = ["itemLevel", "achievements", "questsCompleted", "mounts", "exalted", "honorableKills"];

/** One records board with its filters and rank-preserving search. The board comes from `?board=`. */
export default function ForeverRecordsBoard() {
  const t = useTranslations("forever"), format = useFormatter();
  const params = useSearchParams(), router = useRouter(), top = useRef<HTMLElement>(null);
  const { board, filters, search, request } = readForeverRecordsRequest(key => params.get(key));
  const { input, setInput, update } = useBoardAddress(search);
  const query = useQuery({ ...foreverRecordsOptions(request), placeholderData: keepPreviousData });
  const data = query.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const figure = (key: ForeverRecordBoard, amount: number) => key === "itemLevel" ? format.number(amount, { maximumFractionDigits: 1 }) : format.number(amount);
  const value = (amount: number) => figure(board, amount);
  const stats = statBoards.filter(key => key !== board);
  const active = Object.values(filters).filter(Boolean).length, filtered = active > 0 || !!search;
  return <section ref={top} className={world.board} aria-label={t(`records.boards.${board}`)}>
    <FilterBar active={active} onClear={filtered ? () => { setInput(""); update({ className: "", guild: "", ruleset: "", faction: "", search: "" }); } : undefined}
      search={<FilterSearch label={t("records.search")} value={input} onChange={setInput} />}
      end={data && <>
        <span role="status">{filtered ? t("records.count", { count: data.total, total: data.ranked }) : t("analytics.characterCount", { count: data.ranked })}</span>
        <ForeverPager page={data.page} pages={pages} onPage={page => update({ page })} label={t("records.pages")} />
      </>}>
      <label>{t("className")}<select className={world.select} value={filters.className} onChange={event => update({ className: event.target.value })}>
        <option value="">{t("all")}</option>{data?.filterOptions.className.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
      <label>{t("guild")}<select className={world.select} value={filters.guild} onChange={event => update({ guild: event.target.value })}>
        <option value="">{t("all")}</option>{data?.filterOptions.guild.map(guild => <option key={guild.slug} value={guild.slug}>{guild.name}</option>)}</select></label>
      <label>{t("ruleset")}<select className={world.select} value={filters.ruleset} onChange={event => update({ ruleset: event.target.value })}>
        <option value="">{t("all")}</option>{data?.filterOptions.ruleset.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
      <label>{t("faction")}<select className={world.select} value={filters.faction} onChange={event => update({ faction: event.target.value })}>
        <option value="">{t("all")}</option>{data?.filterOptions.faction.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
    </FilterBar>
    {query.error && <div className={`${styles.errorRow} ${styles.boardError}`}><ForeverErrorMessage error={query.error} /></div>}
    {query.isPending && <TableSkeleton />}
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
            return <tr key={row.id} className={world.linkRow} style={rowColour(classColor(row.className ?? undefined))} onClick={event => openRow(event, profile, router)}>
              <td className={world.rankCell}><ForeverPlace place={row.rank} /></td>
              <td className={world.characterCell}><CharacterIdentity character={row} href={profile} /></td>
              <td className={world.guildCell}><GuildColumn guild={row.guild} faction={row.faction} ruleset={row.ruleset} /></td>
              <td className={world.numberCell}>{row.level ?? "—"}</td>
              <td className={`${world.numberCell} ${world.primaryCell}`}><span className={styles.value}>{value(row.values[board] ?? 0)}
                {board === "itemLevel" && row.itemLevelUnknown ? <small>{t("profile.itemLevelPartial", { count: row.itemLevelUnknown })}</small> : null}</span></td>
              <td><TalentSplit talents={row.talents} /></td>
              <td><ProfessionSkills professions={row.professions} /></td>
              {stats.map(key => <td key={key} className={`${world.numberCell} ${world.statCell}`}>
                {row.values[key] !== undefined ? figure(key, row.values[key]) : <span className={world.quiet}>—</span>}</td>)}
              <td className={world.phoneCell} data-label={t("lastSeen")}><span className={world.checked}><ForeverUpdated value={row.lastSeenAt} /></span></td>
            </tr>; })}</tbody>
        </table>
      </div> : <p className={world.empty}>{t(filtered ? "records.noMatches" : "records.empty")}</p>}
      {pages > 1 && <div className={world.boardFoot}><span /><ForeverPager page={data.page} pages={pages} label={t("records.pages")}
        onPage={page => { update({ page }); top.current?.scrollIntoView({ block: "start" }); }} /></div>}
    </div>}
  </section>;
}

