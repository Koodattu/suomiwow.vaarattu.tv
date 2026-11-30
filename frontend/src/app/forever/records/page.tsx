"use client";

import Image from "next/image";
import Link from "next/link";
import { Suspense, useEffect, useState, type CSSProperties } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { FiSearch } from "react-icons/fi";
import ForeverHeader from "@/components/forever/ForeverHeader";
import { classColor, ForeverErrorMessage, Portrait } from "@/components/forever/ForeverShared";
import { SpecIcon } from "@/components/forever/ForeverIcons";
import { guildPath } from "@/components/forever/ForeverRaidParts";
import { foreverApi, foreverCharacterPath, foreverRecordBoards, type ForeverRecordBoard, type ForeverRecordsPage } from "@/lib/forever-api";
import world from "@/components/forever/forever.module.css";
import guildStyles from "@/components/forever/guilds.module.css";
import styles from "@/components/forever/boards.module.css";

const filterKeys = ["className", "guild", "ruleset", "faction"] as const;
/** The records URL with some parameters changed; empty values and page 1 are left out. */
function recordsHref(pathname: string, current: string, values: Record<string, string | number>) {
  const next = new URLSearchParams(current);
  for (const [key, value] of Object.entries(values)) { if (value === "" || value === 1 && key === "page") next.delete(key); else next.set(key, String(value)); }
  const text = next.toString();
  return text ? `${pathname}?${text}` : pathname;
}

/** The top three on pedestals, second and third flanking first, as on a podium. */
function Podium({ rows, board, value }: { rows: ForeverRecordsPage["podium"]; board: ForeverRecordBoard; value: (amount: number) => string }) {
  const t = useTranslations("forever");
  if (!rows.length) return null;
  const order = [rows[1], rows[0], rows[2]].filter(Boolean);
  return <ol className={styles.podium} aria-label={t("records.podium")}>{order.map(row => <li key={row.id} data-place={row.rank}
    style={{ "--class-color": classColor(row.className ?? undefined) } as CSSProperties}>
    <Link href={foreverCharacterPath({ slug: row.slug, region: row.region, _id: row.id })}>
      <span className={styles.figure} aria-hidden="true">
        {row.renderUrl ? <Image src={row.renderUrl} alt="" width={1600} height={1200} unoptimized />
          : <Portrait character={{ avatarUrl: row.avatarUrl, className: row.className ?? undefined }} />}
      </span>
      <span className={styles.pedestal}>
        <span className={styles.rank} data-medal={row.rank}>{row.rank}</span>
        <strong style={{ color: classColor(row.className ?? undefined) }}>{row.name}</strong>
        <small>{row.guild ? `‹${row.guild.name}›` : [row.spec?.name, row.className].filter(Boolean).join(" ")}</small>
        <b>{value(row.values[board] ?? 0)}</b>
      </span>
    </Link>
  </li>)}</ol>;
}

function RecordsBoard() {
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
  const value = (amount: number) => board === "itemLevel" ? format.number(amount, { maximumFractionDigits: 1 }) : format.number(amount);
  const filtered = Object.values(filters).some(Boolean) || !!search;
  return <>
    <nav className={styles.tabs} aria-label={t("records.board")}>{foreverRecordBoards.map(key =>
      <Link key={key} href={href({ board: key, page: 1 })} scroll={false} aria-current={key === board ? "page" : undefined}>{t(`records.boards.${key}`)}</Link>)}
    </nav>
    {data && <Podium rows={data.podium} board={board} value={value} />}
    <section className={world.board} aria-label={t(`records.boards.${board}`)}>
      <div className={guildStyles.controls}>
        <label className={guildStyles.search}>{t("records.search")}
          <span className={styles.searchField}><FiSearch aria-hidden="true" />
            <input className={world.input} type="search" maxLength={100} value={input} autoComplete="off" onChange={event => setInput(event.target.value)} /></span>
        </label>
        <label>{t("className")}<select className={world.select} value={filters.className} onChange={event => update({ className: event.target.value })}>
          <option value="">{t("records.allClasses")}</option>{data?.filterOptions.className.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
        <label>{t("guild")}<select className={world.select} value={filters.guild} onChange={event => update({ guild: event.target.value })}>
          <option value="">{t("records.allGuilds")}</option>{data?.filterOptions.guild.map(guild => <option key={guild.slug} value={guild.slug}>{guild.name}</option>)}</select></label>
        <label>{t("ruleset")}<select className={world.select} value={filters.ruleset} onChange={event => update({ ruleset: event.target.value })}>
          <option value="">{t("allRulesets")}</option>{data?.filterOptions.ruleset.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
        <label>{t("faction")}<select className={world.select} value={filters.faction} onChange={event => update({ faction: event.target.value })}>
          <option value="">{t("records.allFactions")}</option>{data?.filterOptions.faction.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
        {filtered && <button className={world.button} onClick={() => { setInput(""); update({ className: "", guild: "", ruleset: "", faction: "", search: "" }); }}>{t("clearFilters")}</button>}
      </div>
      {query.error && <div className={guildStyles.error}><ForeverErrorMessage error={query.error} /></div>}
      {query.isPending && <p className={world.empty} role="status">{t("loading")}</p>}
      {data && <div aria-busy={query.isPlaceholderData || undefined} className={styles.results}>
        <div className={guildStyles.resultCount} role="status">{t("records.count", { count: data.total, total: data.ranked })}</div>
        {data.rows.length ? <ol className={styles.rows}>{data.rows.map(row => <li key={row.id} className={styles.row}
          data-medal={row.rank <= 3 ? row.rank : undefined} style={{ "--class-color": classColor(row.className ?? undefined) } as CSSProperties}>
          <span className={styles.rank} data-medal={row.rank <= 3 ? row.rank : undefined}>{row.rank}</span>
          <div className={styles.who}><Portrait character={{ avatarUrl: row.avatarUrl, className: row.className ?? undefined }} />
            <div><Link href={foreverCharacterPath({ slug: row.slug, region: row.region, _id: row.id })} style={{ color: classColor(row.className ?? undefined) }}>{row.name}</Link>
              <small><SpecIcon spec={row.spec} size={14} />{[row.spec?.name, row.className].filter(Boolean).join(" ")} · {t("levelValue", { level: row.level ?? "—" })}</small></div></div>
          <div className={styles.guildCell}>{row.guild ? <Link href={guildPath(row.guild)}>‹{row.guild.name}›</Link> : "—"}<small>{row.ruleset}</small></div>
          <div className={styles.value}>{value(row.values[board] ?? 0)}
            {board === "itemLevel" && row.itemLevelUnknown ? <small>{t("profile.itemLevelPartial", { count: row.itemLevelUnknown })}</small> : null}</div>
        </li>)}</ol> : <p className={world.empty}>{t(filtered ? "records.noMatches" : "records.empty")}</p>}
        {pages > 1 && <div className={world.boardFoot}><span /><nav className={world.pagination} aria-label={t("records.pages")}>
          <button className={world.button} disabled={data.page <= 1} onClick={() => router.replace(href({ page: data.page - 1 }), { scroll: false })}>{t("previous")}</button>
          <span>{t("page", { page: data.page })} / {pages}</span>
          <button className={world.button} disabled={data.page >= pages} onClick={() => router.replace(href({ page: data.page + 1 }), { scroll: false })}>{t("next")}</button>
        </nav></div>}
      </div>}
    </section>
  </>;
}

export default function ForeverRecordsPage() {
  const t = useTranslations("forever");
  return <div className={world.world}><div className={world.shell}>
    <ForeverHeader title={t("records.title")} current="records" />
    <Suspense fallback={<p className={styles.quiet}>{t("loading")}</p>}><RecordsBoard /></Suspense>
  </div></div>;
}
