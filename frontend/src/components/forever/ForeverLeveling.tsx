"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { foreverCharacterPath, formatForeverDate } from "@/lib/forever-api";
import { emptyForeverFilters, foreverLevelingOptions, readForeverLevelingRequest } from "@/lib/forever-leveling-query";
import { getRankColor } from "@/lib/utils";
import ForeverPodium from "@/components/forever/ForeverPodium";
import { boardHref, useBoardAddress } from "@/components/forever/useBoardAddress";
import { CharacterIdentity, FilterBar, FilterSearch, ForeverPager, ForeverUpdated, ForeverErrorMessage, GuildColumn, openRow, ProfessionSkills, StreamerLink, TableSkeleton, TalentSplit } from "@/components/forever/ForeverShared";
import styles from "@/components/forever/forever.module.css";

// Same order as the records filters.
const filterFields = ["className", "race", "guild", "ruleset", "faction"] as const;
/** The leveling leaderboard section; rows open the character profile. */
export default function ForeverLeveling() {
  const t = useTranslations("forever"), format = useFormatter();
  const params = useSearchParams(), queryClient = useQueryClient(), router = useRouter(), pathname = usePathname(), top = useRef<HTMLElement>(null);
  const { filters, page } = readForeverLevelingRequest(key => params.get(key));
  const { input, setInput, update } = useBoardAddress(filters.search);
  const board = useQuery({ ...foreverLevelingOptions(filters, page), placeholderData: keepPreviousData });
  const data = board.data;
  useEffect(() => {
    if (!data || board.isPlaceholderData) return;
    const { filters, page } = readForeverLevelingRequest(key => params.get(key));
    if (page * data.pageSize < data.total) void queryClient.prefetchQuery(foreverLevelingOptions(filters, page + 1));
    if (page > 1) void queryClient.prefetchQuery(foreverLevelingOptions(filters, page - 1));
  }, [data, board.isPlaceholderData, params, queryClient]);
  const active = [...filterFields, "twitch" as const].filter(field => filters[field]).length, filtered = active > 0 || !!filters.search;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  // An old link can ask for a page the board no longer has.
  const pastEnd = !!data && !board.isPlaceholderData && page > pages;
  useEffect(() => {
    if (pastEnd) router.replace(boardHref(pathname, params.toString(), { page: pages }), { scroll: false });
  }, [pastEnd, pages, pathname, params, router]);
  return <div className={styles.levelingShell}>
    {data?.podium && <ForeverPodium label={t("records.podium")} entries={data.podium.map(character => {
      const finishAt = character.level === 60 ? character.estimatedLevel60At ?? character.lastLevelAt : undefined;
      return { id: character._id, rank: character.rank ?? 0, name: character.name || character.slug, className: character.className ?? null,
        href: foreverCharacterPath(character), renderUrl: character.renderUrl, avatarUrl: character.avatarUrl ?? null,
        detail: character.guild?.name ? `‹${character.guild.name}›` : character.className ?? "", value: character.level ?? "—",
        note: finishAt ? formatForeverDate(finishAt, true) : undefined };
    })} />}
    <section ref={top} className={styles.board} aria-label={t("title")} aria-busy={board.isFetching}>
      <FilterBar active={active} onClear={filtered ? () => { setInput(""); update(emptyForeverFilters); } : undefined}
        search={<FilterSearch label={t("records.search")} placeholder={t("searchCharacters")} value={input} onChange={setInput} />}
        end={data && <>
          <span role="status">{filtered ? t("records.count", { count: data.total, total: data.totalRanked }) : t("analytics.characterCount", { count: data.total })}</span>
          <ForeverPager page={page} pages={pages} onPage={page => update({ page })} label={t("pagination")} />
        </>}>
        {filterFields.map((field) => <label key={field}>{t(field)}
          <select className={styles.select} value={filters[field]} onChange={event => update({ [field]: event.target.value })}>
            <option value="">{t("all")}</option>
            {Array.from(new Set([...(data?.filterOptions?.[field] || []), ...(filters[field] ? [filters[field]] : [])])).map((value) => <option key={value} value={value}>{field === "faction" && ["Horde", "Alliance"].includes(value) ? t(`factions.${value.toLowerCase()}`) : value}</option>)}
          </select>
        </label>)}
        <label>{t("stream")}
          <select className={styles.select} value={filters.twitch} onChange={event => update({ twitch: event.target.value })}>
            <option value="">{t("all")}</option>
            <option value="only">{t("twitchOnly")}</option>
          </select>
        </label>
      </FilterBar>
      {board.error && <ForeverErrorMessage error={board.error} />}
      {board.isPending && <TableSkeleton />}
      {data && data.characters.length > 0 && <div className={styles.tableScroll} role="region" aria-label={t("tableScroll")} tabIndex={0}>
        <table className={`${styles.table} ${styles.levelingTable}`}>
          <thead><tr>
            <th scope="col" className={styles.rankCell}>{t("rank")}</th>
            <th scope="col" className={styles.characterCell}>{t("character")}</th><th scope="col" className={styles.guildCell}>{t("guild")}</th>
            <th scope="col" className={styles.levelCell}>{t("level")}</th>
            <th scope="col">{t("profile.level60Rank")}</th>
            <th scope="col" className={styles.numberCell}>{t("profile.itemLevel")}</th>
            <th scope="col">{t("profile.talents")}</th><th scope="col">{t("profile.professions")}</th><th scope="col">{t("lastSeen")}</th>
          </tr></thead>
          <tbody>{data.characters.map((character) => {
            const finishAt = character.level === 60 && (character.estimatedLevel60At ?? character.lastLevelAt);
            const source = finishAt ? t(character.estimatedLevel60At ? "progress.legacyEstimate" : "progress.firstSeen60") : undefined;
            const profile = foreverCharacterPath(character);
            // The whole row opens the profile; the name is the real link for keyboards and new tabs.
            return <tr key={character._id} className={styles.linkRow} onClick={(event) => openRow(event, profile, router)}>
            <td className={styles.rankCell} style={character.rank ? getRankColor(character.rank, data.totalRanked) : undefined}>{character.rank ?? "—"}</td>
            <td className={styles.characterCell}><span className={styles.streamed}>
              <CharacterIdentity character={{ ...character, name: character.name || character.slug }} href={profile} /><StreamerLink character={character} compact /></span></td>
            <td className={styles.guildCell} data-label={t("guild")}><GuildColumn guild={character.guild} faction={character.faction} ruleset={character.ruleset} /></td>
            <td className={`${styles.levelCell} ${styles.primaryCell}`}><span className={styles.level}>{character.level}</span></td>
            <td className={styles.finishCell} data-label={finishAt ? t("profile.level60Rank") : undefined}>
              {finishAt && <time dateTime={finishAt} title={source}><span className="sr-only">{source} </span>{formatForeverDate(finishAt, "stacked")}</time>}
            </td>
            <td className={styles.numberCell} data-label={character.itemLevel != null ? t("profile.itemLevel") : undefined}>
              {character.itemLevel != null ? <span className={styles.itemLevel}>{format.number(character.itemLevel, { maximumFractionDigits: 1 })}</span> : <span className={styles.quiet}>—</span>}</td>
            <td data-label={character.talents ? t("profile.talents") : undefined}><TalentSplit talents={character.talents} /></td>
            <td data-label={character.professions?.length ? t("profile.professions") : undefined}><ProfessionSkills professions={character.professions} /></td>
            <td data-label={t("lastSeen")}><span className={styles.checked}><ForeverUpdated value={character.sourceUpdatedAt} /></span>{character.errorCode && <span className={styles.retry}>{t("retrying")}</span>}</td>
          </tr>;
          })}</tbody>
        </table>
      </div>}
      {data?.characters.length === 0 && <div className={styles.empty}><h2>{t(filtered ? "noMatches" : "emptyTitle")}</h2>{!filtered && <p>{t("emptyDescription")}</p>}</div>}
      <footer className={styles.boardFoot}>
        <span>{t("rankingShort")}</span>
        <ForeverPager page={page} pages={pages} label={t("pagination")} onPage={page => { update({ page }); top.current?.scrollIntoView({ block: "start" }); }} />
      </footer>
    </section>
  </div>;
}
