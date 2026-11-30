"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { classColor, FilterSearch, ForeverErrorMessage, ForeverPager, openRow, Portrait } from "@/components/forever/ForeverShared";
import { SpecIcon } from "@/components/forever/ForeverIcons";
import ForeverPodium from "@/components/forever/ForeverPodium";
import { guildPath } from "@/components/forever/ForeverRaidParts";
import { getRankColor } from "@/lib/utils";
import { foreverApi, foreverCharacterPath, foreverRecordBoards, type ForeverRecordBoard, type ForeverRecordsPage } from "@/lib/forever-api";
import world from "@/components/forever/forever.module.css";
import styles from "@/components/forever/boards.module.css";

const filterKeys = ["className", "guild", "ruleset", "faction"] as const;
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
  const requested = params.get("board") as ForeverRecordBoard | null;
  const board: ForeverRecordBoard = requested && foreverRecordBoards.includes(requested) ? requested : "itemLevel";
  const filters = Object.fromEntries(filterKeys.map(key => [key, params.get(key) || ""])) as Record<typeof filterKeys[number], string>;
  const search = (params.get("search") || "").slice(0, 100);
  const [input, setInput] = useState(search), [shownSearch, setShownSearch] = useState(search);
  // Back and forward navigation can change the search without typing.
  if (search !== shownSearch) {
    setShownSearch(search);
    if (input.trim() !== search) setInput(search);
  }
  const page = Math.max(1, Number.parseInt(params.get("page") || "1", 10) || 1);
  const request = new URLSearchParams({ board, page: String(page), ...Object.fromEntries(Object.entries({ ...filters, search }).filter(([, value]) => value)) });
  const query = useQuery({
    queryKey: ["forever", "records", request.toString()],
    queryFn: ({ signal }) => foreverApi<ForeverRecordsPage>(`forever/records?${request}`, "GET", undefined, signal),
    staleTime: 30_000, placeholderData: keepPreviousData,
  });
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
  const value = (amount: number) => board === "itemLevel" ? format.number(amount, { maximumFractionDigits: 1 }) : format.number(amount);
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
        {data.rows.length ? <>
        <div className={`${styles.row} ${styles.rowHeadings}`} aria-hidden="true">
          <span className={styles.rank}>{t("rank")}</span><span>{t("character")}</span><span>{t("guild")}</span><span className={styles.valueHeading}>{t(`records.boards.${board}`)}</span>
        </div>
        <ol className={styles.rows}>{data.rows.map(row => { const profile = foreverCharacterPath({ slug: row.slug, region: row.region, _id: row.id });
          return <li key={row.id} className={`${styles.row} ${world.linkRow}`} onClick={event => openRow(event, profile, router)}>
          <span className={styles.rank} style={getRankColor(row.rank, data.ranked)}>{row.rank}</span>
          <div className={styles.who}><Portrait character={{ avatarUrl: row.avatarUrl, className: row.className ?? undefined }} />
            <div><Link href={profile} style={{ color: classColor(row.className ?? undefined) }}>{row.name}</Link>
              <small><SpecIcon spec={row.spec} size={14} />{[row.spec?.name, row.className].filter(Boolean).join(" ")} · {t("levelValue", { level: row.level ?? "—" })}</small></div></div>
          <div className={styles.guildCell}>{row.guild ? <Link href={guildPath(row.guild)}>‹{row.guild.name}›</Link> : "—"}<small>{row.ruleset}</small></div>
          <div className={styles.value}>{value(row.values[board] ?? 0)}
            {board === "itemLevel" && row.itemLevelUnknown ? <small>{t("profile.itemLevelPartial", { count: row.itemLevelUnknown })}</small> : null}</div>
        </li>; })}</ol></> : <p className={world.empty}>{t(filtered ? "records.noMatches" : "records.empty")}</p>}
        {pages > 1 && <div className={world.boardFoot}><span /><ForeverPager page={data.page} pages={pages} onPage={goTo} label={t("records.pages")} /></div>}
      </div>}
    </section>
  </>;
}

