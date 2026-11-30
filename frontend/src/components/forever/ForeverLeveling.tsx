"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { NextIntlClientProvider, useLocale, useTranslations } from "next-intl";
import { foreverCharacterPath, foreverRace, ForeverBoard, formatForeverDate } from "@/lib/forever-api";
import { emptyForeverFilters as emptyFilters, foreverLevelingOptions } from "@/lib/forever-leveling-query";
import { getRankColor } from "@/lib/utils";
import { ForeverBoardSummary } from "@/components/forever/ForeverPopulation";
import ForeverPodium from "@/components/forever/ForeverPodium";
import { classColor, Faction, ForeverUpdated, ForeverErrorMessage, Portrait, StreamerLink } from "@/components/forever/ForeverShared";
import styles from "@/components/forever/forever.module.css";

const filterFields = ["guild", "race", "className", "faction", "ruleset"] as const;
/** The leveling leaderboard section; rows open the character profile. */
export default function ForeverLeveling({ initialData, now }: { initialData?: ForeverBoard; now: string }) {
  const locale = useLocale();
  // Relative update ages and LIVE badges must start from the same server/client clock.
  return <NextIntlClientProvider locale={locale} now={new Date(now)} timeZone="Europe/Helsinki">
    <ForeverLevelingBoard initialData={initialData} />
  </NextIntlClientProvider>;
}

function ForeverLevelingBoard({ initialData }: { initialData?: ForeverBoard }) {
  const t = useTranslations("forever");
  const [filters, setFilters] = useState(emptyFilters), [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const queryClient = useQueryClient(), router = useRouter();
  useEffect(() => {
    const timer = setTimeout(() => setSearch(filters.search), 180);
    return () => clearTimeout(timer);
  }, [filters.search]);
  const queryFilters = useMemo(() => ({ ...filters, search }), [filters, search]);
  const isFirstPage = page === 1 && !Object.values(queryFilters).some(Boolean);
  const board = useQuery({ ...foreverLevelingOptions(queryFilters, page),
    enabled: search === filters.search,
    initialData: isFirstPage ? initialData : undefined,
    initialDataUpdatedAt: isFirstPage && initialData?.generatedAt ? Date.parse(initialData.generatedAt) : undefined,
    placeholderData: keepPreviousData });
  const data = board.data;
  useEffect(() => {
    if (!data || board.isPlaceholderData || search !== filters.search) return;
    if (page * data.pageSize < data.total) void queryClient.prefetchQuery(foreverLevelingOptions(queryFilters, page + 1));
    if (page > 1) void queryClient.prefetchQuery(foreverLevelingOptions(queryFilters, page - 1));
  }, [data, board.isPlaceholderData, search, filters.search, page, queryClient, queryFilters]);
  const showStreams = data?.characters.some((character) => character.twitchChannel) ?? false;
  const columnCount = showStreams ? 11 : 10;
  return <div className={styles.levelingShell}>
    {data?.podium && <ForeverPodium label={t("records.podium")} entries={data.podium.map(character => {
      const finishAt = character.level === 60 ? character.estimatedLevel60At ?? character.lastLevelAt : undefined;
      return { id: character._id, rank: character.rank ?? 0, name: character.name || character.slug, className: character.className ?? null,
        href: foreverCharacterPath(character), renderUrl: character.renderUrl, avatarUrl: character.avatarUrl ?? null,
        detail: character.guild?.name ? `‹${character.guild.name}›` : character.className ?? "", value: character.level ?? "—",
        note: finishAt ? formatForeverDate(finishAt, true) : undefined };
    })} />}
    <section className={styles.board} aria-label={t("title")} aria-busy={board.isFetching}>
      <div className={styles.toolbar}>
        <div className={styles.filters}>
          {filterFields.map((field) => <label className={styles.filter} key={field}><span>{t(field)}</span>
            <select className={styles.select} value={filters[field]} onChange={(event) => { setFilters({ ...filters, [field]: event.target.value }); setPage(1); }}>
              <option value="">{t("all")}</option>
              {Array.from(new Set([...(data?.filterOptions?.[field] || []), ...(filters[field] ? [filters[field]] : [])])).map((value) => <option key={value} value={value}>{field === "faction" && ["Horde", "Alliance"].includes(value) ? t(`factions.${value.toLowerCase()}`) : value}</option>)}
            </select>
          </label>)}
          <label className={styles.filter}><span>{t("stream")}</span>
            <select className={styles.select} value={filters.twitch} onChange={(event) => { setFilters({ ...filters, twitch: event.target.value }); setPage(1); }}>
              <option value="">{t("all")}</option>
              <option value="only">{t("twitchOnly")}</option>
            </select>
          </label>
        </div>
        <ForeverBoardSummary statistics={data?.statistics} total={data?.total} filtered={Object.values(filters).some(Boolean)} />
        <div className={styles.boardSearch}>
          <input className={styles.input} type="search" maxLength={100} aria-label={t("searchCharacters")} placeholder={t("searchCharacters")} value={filters.search} onChange={(event) => { setFilters({ ...filters, search: event.target.value }); setPage(1); }} />
          {Object.values(filters).some(Boolean) && <button className={`${styles.button} ${styles.quietButton}`} onClick={() => { setFilters(emptyFilters); setPage(1); }}>{t("clearFilters")}</button>}
        </div>
      </div>
      {board.error && <ForeverErrorMessage error={board.error} />}
      <div className={styles.tableScroll} role="region" aria-label={t("tableScroll")} tabIndex={0}>
        <table className={styles.table}>
          <thead><tr>
            <th scope="col" className={styles.rankCell}>{t("rank")}</th>
            <th scope="col" className={styles.characterCell}>{t("character")}</th><th scope="col" className={styles.levelCell}>{t("level")}</th>
            <th scope="col" className={styles.finishCell}><span className="sr-only">{t("finishTime")}</span></th>
            <th scope="col">{t("race")}</th><th scope="col">{t("className")}</th><th scope="col">{t("guild")}</th>
            <th scope="col">{t("faction")}</th><th scope="col">{t("ruleset")}</th><th scope="col">{t("checked")}</th>
            {showStreams && <th scope="col">{t("stream")}</th>}
          </tr></thead>
          <tbody>{board.isPending ? Array.from({ length: 6 }, (_, i) => <tr key={i} aria-hidden="true"><td colSpan={columnCount} className={styles.loading} /></tr>) : data?.characters.map((character) => {
            const finishAt = character.level === 60 && (character.estimatedLevel60At ?? character.lastLevelAt);
            const source = finishAt ? t(character.estimatedLevel60At ? "progress.legacyEstimate" : "progress.firstSeen60") : undefined;
            const profile = foreverCharacterPath(character);
            // The whole row opens the profile; the name is the real link for keyboards and new tabs.
            return <tr key={character._id} className={styles.linkRow} onClick={(event) => {
            if ((event.target as HTMLElement).closest("a,button,input,select")) return;
            if (event.ctrlKey || event.metaKey) window.open(profile, "_blank", "noopener"); else router.push(profile);
          }}>
            <td className={styles.rankCell} style={character.rank ? getRankColor(character.rank, data.totalRanked) : undefined}>{character.rank ?? "—"}</td>
            <td className={styles.characterCell}>
              <Link className={styles.identity} href={profile}>
                <Portrait character={character} /><span className={styles.name} style={{ color: classColor(character.className) }}>{character.name}</span>
              </Link>
            </td>
            <td className={styles.levelCell}><span className={styles.level}>{character.level}</span></td>
            <td className={styles.finishCell}>
              {finishAt && <time dateTime={finishAt} title={source}><span className="sr-only">{source} </span>{formatForeverDate(finishAt, "stacked")}</time>}
            </td>
            <td className={styles.attribute}>{foreverRace(character.race)}</td>
            <td className={styles.attribute} style={{ color: classColor(character.className) }}>{character.className || "—"}</td>
            <td><span className={styles.guild}>{character.guild?.name ? `‹${character.guild.name}›` : "—"}</span></td>
            <td><Faction name={character.faction} /></td><td className={styles.attribute}>{character.ruleset || "—"}</td>
            <td><span className={styles.checked}><ForeverUpdated value={character.lastFetchedAt} /></span>{character.errorCode && <span className={styles.retry}>{t("retrying")}</span>}</td>
            {showStreams && <td className={styles.streamCell}><StreamerLink character={character} /></td>}
          </tr>;
          })}</tbody>
        </table>
      </div>
      {data?.characters.length === 0 && <div className={styles.empty}><h2>{t(Object.values(filters).some(Boolean) ? "noMatches" : "emptyTitle")}</h2>{!Object.values(filters).some(Boolean) && <p>{t("emptyDescription")}</p>}</div>}
      <footer className={styles.boardFoot}>
        <span>{t("rankingShort")}</span>
        {data && data.total > data.pageSize && <nav className={styles.pagination} aria-label={t("pagination")}><button className={styles.button} disabled={page === 1} onClick={() => setPage(page - 1)} aria-label={t("previous")}>←</button><span>{t("page", { page })}</span><button className={styles.button} disabled={page * data.pageSize >= data.total} onClick={() => setPage(page + 1)} aria-label={t("next")}>→</button></nav>}
      </footer>
    </section>
  </div>;
}
