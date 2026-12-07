"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { foreverCharacterPath, formatForeverDate } from "@/lib/forever-api";
import { emptyForeverFilters as emptyFilters, foreverLevelingOptions } from "@/lib/forever-leveling-query";
import { getRankColor } from "@/lib/utils";
import { ForeverBoardSummary } from "@/components/forever/ForeverPopulation";
import ForeverPodium from "@/components/forever/ForeverPodium";
import { CharacterIdentity, FilterSearch, ForeverPager, ForeverUpdated, ForeverErrorMessage, GuildColumn, openRow, ProfessionSkills, StreamerLink, TalentSplit } from "@/components/forever/ForeverShared";
import styles from "@/components/forever/forever.module.css";

// Same order as the records filters.
const filterFields = ["className", "race", "guild", "ruleset", "faction"] as const;
/** The leveling leaderboard section; rows open the character profile. */
export default function ForeverLeveling() {
  const t = useTranslations("forever"), format = useFormatter();
  const [filters, setFilters] = useState(emptyFilters), [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const queryClient = useQueryClient(), router = useRouter();
  useEffect(() => {
    const timer = setTimeout(() => setSearch(filters.search), 180);
    return () => clearTimeout(timer);
  }, [filters.search]);
  const queryFilters = useMemo(() => ({ ...filters, search }), [filters, search]);
  const board = useQuery({ ...foreverLevelingOptions(queryFilters, page),
    enabled: search === filters.search,
    placeholderData: keepPreviousData });
  const data = board.data;
  useEffect(() => {
    if (!data || board.isPlaceholderData || search !== filters.search) return;
    if (page * data.pageSize < data.total) void queryClient.prefetchQuery(foreverLevelingOptions(queryFilters, page + 1));
    if (page > 1) void queryClient.prefetchQuery(foreverLevelingOptions(queryFilters, page - 1));
  }, [data, board.isPlaceholderData, search, filters.search, page, queryClient, queryFilters]);
  const showStreams = data?.characters.some((character) => character.twitchChannel) ?? false;
  const columnCount = showStreams ? 10 : 9;
  return <div className={styles.levelingShell}>
    {data?.podium && <ForeverPodium label={t("records.podium")} entries={data.podium.map(character => {
      const finishAt = character.level === 60 ? character.estimatedLevel60At ?? character.lastLevelAt : undefined;
      return { id: character._id, rank: character.rank ?? 0, name: character.name || character.slug, className: character.className ?? null,
        href: foreverCharacterPath(character), renderUrl: character.renderUrl, avatarUrl: character.avatarUrl ?? null,
        detail: character.guild?.name ? `‹${character.guild.name}›` : character.className ?? "", value: character.level ?? "—",
        note: finishAt ? formatForeverDate(finishAt, true) : undefined };
    })} />}
    <section className={styles.board} aria-label={t("title")} aria-busy={board.isFetching}>
      <div className={styles.filterBar}>
        <FilterSearch label={t("records.search")} placeholder={t("searchCharacters")} value={filters.search} onChange={(search) => { setFilters({ ...filters, search }); setPage(1); }} />
        {filterFields.map((field) => <label key={field}>{t(field)}
          <select className={styles.select} value={filters[field]} onChange={(event) => { setFilters({ ...filters, [field]: event.target.value }); setPage(1); }}>
            <option value="">{t("all")}</option>
            {Array.from(new Set([...(data?.filterOptions?.[field] || []), ...(filters[field] ? [filters[field]] : [])])).map((value) => <option key={value} value={value}>{field === "faction" && ["Horde", "Alliance"].includes(value) ? t(`factions.${value.toLowerCase()}`) : value}</option>)}
          </select>
        </label>)}
        <label>{t("stream")}
          <select className={styles.select} value={filters.twitch} onChange={(event) => { setFilters({ ...filters, twitch: event.target.value }); setPage(1); }}>
            <option value="">{t("all")}</option>
            <option value="only">{t("twitchOnly")}</option>
          </select>
        </label>
        {Object.values(filters).some(Boolean) && <button className={styles.clearButton} onClick={() => { setFilters(emptyFilters); setPage(1); }}>{t("clearFilters")}</button>}
        <div className={styles.barEnd}>
          <ForeverBoardSummary statistics={data?.statistics} total={data?.total} filtered={Object.values(filters).some(Boolean)} />
          {data && <ForeverPager page={page} pages={Math.ceil(data.total / data.pageSize)} onPage={setPage} label={t("pagination")} />}
        </div>
      </div>
      {board.error && <ForeverErrorMessage error={board.error} />}
      <div className={styles.tableScroll} role="region" aria-label={t("tableScroll")} tabIndex={0}>
        <table className={`${styles.table} ${styles.levelingTable}`}>
          <thead><tr>
            <th scope="col" className={styles.rankCell}>{t("rank")}</th>
            <th scope="col" className={styles.characterCell}>{t("character")}</th><th scope="col" className={styles.guildCell}>{t("guild")}</th>
            <th scope="col" className={styles.levelCell}>{t("level")}</th>
            <th scope="col" className={styles.finishCell}><span className="sr-only">{t("finishTime")}</span></th>
            <th scope="col" className={styles.numberCell}>{t("profile.itemLevel")}</th>
            <th scope="col">{t("profile.talents")}</th><th scope="col">{t("profile.professions")}</th><th scope="col">{t("lastSeen")}</th>
            {showStreams && <th scope="col">{t("stream")}</th>}
          </tr></thead>
          <tbody>{board.isPending ? Array.from({ length: 6 }, (_, i) => <tr key={i} aria-hidden="true"><td colSpan={columnCount} className={styles.loading} /></tr>) : data?.characters.map((character) => {
            const finishAt = character.level === 60 && (character.estimatedLevel60At ?? character.lastLevelAt);
            const source = finishAt ? t(character.estimatedLevel60At ? "progress.legacyEstimate" : "progress.firstSeen60") : undefined;
            const profile = foreverCharacterPath(character);
            // The whole row opens the profile; the name is the real link for keyboards and new tabs.
            return <tr key={character._id} className={styles.linkRow} onClick={(event) => openRow(event, profile, router)}>
            <td className={styles.rankCell} style={character.rank ? getRankColor(character.rank, data.totalRanked) : undefined}>{character.rank ?? "—"}</td>
            <td className={styles.characterCell}><CharacterIdentity character={{ ...character, name: character.name || character.slug }} href={profile} /></td>
            <td className={styles.guildCell} data-label={t("guild")}><GuildColumn guild={character.guild} faction={character.faction} ruleset={character.ruleset} /></td>
            <td className={`${styles.levelCell} ${styles.primaryCell}`}><span className={styles.level}>{character.level}</span></td>
            <td className={styles.finishCell} data-label={finishAt ? t("finishTime") : undefined}>
              {finishAt && <time dateTime={finishAt} title={source}><span className="sr-only">{source} </span>{formatForeverDate(finishAt, "stacked")}</time>}
            </td>
            <td className={styles.numberCell} data-label={character.itemLevel != null ? t("profile.itemLevel") : undefined}>
              {character.itemLevel != null ? <span className={styles.itemLevel}>{format.number(character.itemLevel, { maximumFractionDigits: 1 })}</span> : <span className={styles.quiet}>—</span>}</td>
            <td data-label={character.talents ? t("profile.talents") : undefined}><TalentSplit talents={character.talents} /></td>
            <td data-label={character.professions?.length ? t("profile.professions") : undefined}><ProfessionSkills professions={character.professions} /></td>
            <td data-label={t("lastSeen")}><span className={styles.checked}><ForeverUpdated value={character.sourceUpdatedAt} /></span>{character.errorCode && <span className={styles.retry}>{t("retrying")}</span>}</td>
            {showStreams && <td className={styles.streamCell} data-label={character.twitchChannel ? t("stream") : undefined}><StreamerLink character={character} /></td>}
          </tr>;
          })}</tbody>
        </table>
      </div>
      {data?.characters.length === 0 && <div className={styles.empty}><h2>{t(Object.values(filters).some(Boolean) ? "noMatches" : "emptyTitle")}</h2>{!Object.values(filters).some(Boolean) && <p>{t("emptyDescription")}</p>}</div>}
      <footer className={styles.boardFoot}>
        <span>{t("rankingShort")}</span>
        {data && <ForeverPager page={page} pages={Math.ceil(data.total / data.pageSize)} onPage={setPage} label={t("pagination")} />}
      </footer>
    </section>
  </div>;
}
