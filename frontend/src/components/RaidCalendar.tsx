"use client";

import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FocusEvent, type PointerEvent } from "react";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { FaChevronLeft, FaChevronRight } from "react-icons/fa6";
import { followPointer } from "@/lib/follow-pointer";
import { raidCalendarQuery, useRaidCalendar } from "@/lib/queries";
import { calendarWeeks, entriesByDate, helsinkiToday, shiftMonth, weekdayWeights, type CalendarEntry } from "@/lib/raid-calendar";
import { formatRealmName, getGuildColor, getIconUrl } from "@/lib/utils";
import type { RaidCalendar as RaidCalendarData, RaidCalendarGuild } from "@/types";

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
const DIFFICULTIES: Record<number, { label: string; className: string }> = {
  5: { label: "M", className: "text-orange-400" },
  4: { label: "H", className: "text-purple-400" },
  3: { label: "N", className: "text-blue-400" },
};
const FOCUS_RING = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-400";
const TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Helsinki", hour: "2-digit", minute: "2-digit" });

type BossInfo = Map<number, RaidCalendarData["bosses"][number]>;

// The guild's timetable color, darkened so a full month stays calm and its names readable.
const guildTint = (guildId: string) => `color-mix(in srgb, ${getGuildColor(guildId)} 45%, #0b1220)`;
const reportUrl = (code: string) => `https://www.warcraftlogs.com/reports/${code}`;

// The month table needs room and a mouse for its tooltips; everything else gets the day picker.
const TABLE_QUERY = "(min-width: 768px) and (hover: hover)";
function subscribeToTableQuery(onChange: () => void) {
  const query = window.matchMedia(TABLE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
const useTableLayout = () => useSyncExternalStore(subscribeToTableQuery, () => window.matchMedia(TABLE_QUERY).matches, () => true);

function BossIcon({ boss, size, alt }: { boss?: RaidCalendarData["bosses"][number]; size: number; alt: string }) {
  const src = getIconUrl(boss?.iconUrl);
  const style = { width: size, height: size };
  if (!src) return <span className="shrink-0 rounded bg-gray-700" style={style} />;
  return <Image src={src} alt={alt} width={size} height={size} unoptimized loading="eager" className="shrink-0 rounded object-cover" style={style} />;
}

/** What a guild did on one evening: shown in the tooltip, and in full under the day picker. */
function NightReport({ entry: { night, guild }, bosses }: { entry: CalendarEntry; bosses: BossInfo }) {
  const t = useTranslations("timetablePage");
  return (
    <>
      <span className="flex items-baseline justify-between gap-4">
        <strong className="min-w-0 truncate text-sm text-white">{guild.name}</strong>
        <span className="shrink-0 tabular-nums text-gray-300">{TIME.format(night.start)}–{TIME.format(night.end)}</span>
      </span>
      <span className="block truncate text-gray-400">{[guild.parent_guild, formatRealmName(guild.realm)].filter(Boolean).join(" · ")}</span>
      <table className="mt-1.5 w-full">
        <thead className="text-[11px] text-gray-400">
          <tr>
            <td />
            <th scope="col" className="pl-3 text-right font-normal">{t("pulls")}</th>
            <th scope="col" className="pl-3 text-right font-normal">{t("kills")}</th>
          </tr>
        </thead>
        <tbody>
          {night.bosses.map(({ id, difficulty, pulls, kills }) => (
            <tr key={`${id}-${difficulty}`}>
              <th scope="row" className="py-0.5 text-left font-normal text-gray-100">
                <span className="flex items-center gap-2">
                  <BossIcon boss={bosses.get(id)} size={22} alt="" />
                  <b className={`w-3 shrink-0 text-center ${DIFFICULTIES[difficulty]?.className ?? ""}`}>{DIFFICULTIES[difficulty]?.label}</b>
                  <span className="min-w-0">{bosses.get(id)?.name}</span>
                </span>
              </th>
              <td className="pl-3 text-right tabular-nums text-gray-200">{pulls}</td>
              <td className={`pl-3 text-right tabular-nums ${kills ? "font-semibold text-green-400" : "text-gray-500"}`}>{kills}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

interface MonthProps {
  month: string;
  today: string;
  weeks: string[][];
  days: Map<string, CalendarEntry[]>;
  bosses: BossInfo;
  loading: boolean;
}

/** Re-rendered only when the month or guild changes: the tooltip above it opens and moves on its own. */
const MonthTable = memo(function MonthTable({ month, today, weeks, days, bosses, loading, detailed, tooltipId }: MonthProps & { detailed: boolean; tooltipId: string }) {
  const t = useTranslations("timetablePage");
  const weights = detailed ? WEEKDAYS.map(() => 1) : weekdayWeights(weeks, days);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);

  return (
    <table className="w-full table-fixed border-collapse bg-gray-900/70 text-xs" aria-busy={loading}>
      <colgroup>{weights.map((weight, index) => <col key={WEEKDAYS[index]} style={{ width: `${(weight / totalWeight) * 100}%` }} />)}</colgroup>
      <thead>
        <tr>{WEEKDAYS.map((weekday) => <th key={weekday} scope="col" className="truncate border border-gray-800 bg-gray-900 px-2 py-2 text-left text-sm font-semibold text-gray-300">{t(`weekdays.${weekday}`)}</th>)}</tr>
      </thead>
      <tbody>
        {weeks.map((week) => (
          <tr key={week[0]}>
            {week.map((date) => {
              const outside = !date.startsWith(month);
              return (
                <td key={date} className={`h-24 border border-gray-800 p-1 align-top ${outside ? "bg-black/30" : ""}`}>
                  <time dateTime={date} aria-current={date === today ? "date" : undefined}
                    className={`mb-0.5 inline-flex h-6 min-w-6 items-center justify-center rounded px-1 text-sm tabular-nums ${date === today ? "bg-blue-600 font-semibold text-white" : outside ? "text-gray-500" : "text-gray-300"}`}>
                    {Number(date.slice(8))}
                  </time>
                  {loading && date <= today && <div className="m-1 h-10 rounded bg-gray-800/60 motion-safe:animate-pulse" />}
                  {days.has(date) && (
                    // Links touch each other, so the tooltip never drops while moving from one guild to the next.
                    <ul className={`grid ${detailed ? "" : "grid-cols-[repeat(auto-fill,minmax(min(100%,6.75rem),1fr))]"} ${outside ? "opacity-50" : ""}`}>
                      {days.get(date)!.map(({ night, guild }, index) => (
                        <li key={guild._id} className="min-w-0">
                          <a href={reportUrl(night.reportCode)} target="_blank" rel="noopener noreferrer" data-date={date} data-index={index} aria-describedby={tooltipId}
                            className={`group block rounded p-px ${FOCUS_RING}`}>
                            <span className="block truncate rounded px-1.5 py-0.5 text-gray-100 group-hover:text-white group-hover:brightness-150" style={{ backgroundColor: guildTint(guild._id) }}>{guild.name}</span>
                            {detailed && (
                              <span className="flex flex-wrap gap-x-1.5 gap-y-1 px-0.5 py-1">
                                {night.bosses.map(({ id, difficulty, pulls, kills }) => (
                                  <span key={`${id}-${difficulty}`} className="grid justify-items-center gap-0.5">
                                    <BossIcon boss={bosses.get(id)} size={24} alt={bosses.get(id)?.name ?? ""} />
                                    <span className={`text-[11px] leading-none tabular-nums ${kills ? "font-semibold text-green-400" : "text-gray-300"}`}>{pulls}</span>
                                  </span>
                                ))}
                              </span>
                            )}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
});

function MonthWithTooltip(props: MonthProps & { detailed: boolean }) {
  const tooltipId = useId();
  const tooltipRef = useRef<HTMLDivElement>(null);
  const position = useRef({ x: 0, y: 0 });
  const [entry, setEntry] = useState<CalendarEntry | null>(null);

  // Placed before the browser paints, so the tooltip is never seen anywhere but at the cursor.
  useLayoutEffect(() => {
    if (entry) followPointer(tooltipRef.current, position.current.x, position.current.y);
  }, [entry]);

  const entryAt = (target: EventTarget) => {
    const link = (target as Element).closest<HTMLElement>("[data-date]");
    return link ? props.days.get(link.dataset.date!)?.[Number(link.dataset.index)] ?? null : null;
  };
  const follow = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    position.current = { x: event.clientX, y: event.clientY };
    const next = entryAt(event.target);
    if (next === entry) followPointer(tooltipRef.current, event.clientX, event.clientY);
    else setEntry(next);
  };
  const openAtFocus = (event: FocusEvent) => {
    // A mouse click also focuses the link; its tooltip is already at the cursor.
    if (!event.target.matches(":focus-visible")) return;
    const box = event.target.getBoundingClientRect();
    position.current = { x: box.left, y: box.top };
    setEntry(entryAt(event.target));
  };

  return (
    <div onPointerOver={follow} onPointerMove={follow} onPointerLeave={() => setEntry(null)} onFocus={openAtFocus} onBlur={() => setEntry(null)}
      onKeyDown={(event) => { if (event.key === "Escape") setEntry(null); }}>
      <MonthTable {...props} tooltipId={tooltipId} />
      {entry && (
        <div ref={tooltipRef} id={tooltipId} role="tooltip" className="pointer-events-none fixed left-0 top-0 z-50 w-max min-w-56 max-w-80 rounded-md border border-gray-600 bg-gray-950 px-3 py-2 text-xs shadow-xl shadow-black/60">
          <NightReport entry={entry} bosses={props.bosses} />
        </div>
      )}
    </div>
  );
}

/** Small and touch screens: guild counts per day, and the chosen day's raids in full below. */
function DayPicker({ month, today, weeks, days, bosses, loading }: MonthProps) {
  const t = useTranslations("timetablePage");
  const locale = useLocale();
  const [chosenDate, setChosenDate] = useState<string | null>(null);
  const datesInMonth = weeks.flat().filter((date) => date.startsWith(month));
  const selected = [chosenDate, ...datesInMonth.toReversed()].find((date) => date?.startsWith(month) && days.has(date)) ?? null;
  const longDate = new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });

  return (
    <>
      <div className="grid grid-cols-7 gap-1" aria-busy={loading}>
        {WEEKDAYS.map((weekday) => <div key={weekday} aria-hidden="true" className="pb-1 text-center text-xs text-gray-400">{t(`weekdays.${weekday}`).slice(0, 2)}</div>)}
        {weeks.flat().map((date) => {
          if (!date.startsWith(month)) return <div key={date} />;
          const count = days.get(date)?.length ?? 0;
          const state = date === selected ? "border-blue-500 bg-blue-600 text-white" : count ? "border-gray-700 bg-gray-800 text-gray-200" : "border-gray-800 text-gray-500";
          return (
            <button key={date} type="button" disabled={count === 0} aria-pressed={date === selected} aria-current={date === today ? "date" : undefined}
              aria-label={`${longDate.format(new Date(date))}, ${t("guildCount", { count })}`} onClick={() => setChosenDate(date)}
              className={`flex h-12 flex-col items-center justify-center rounded border text-sm tabular-nums ${FOCUS_RING} ${state} ${loading && date <= today ? "motion-safe:animate-pulse" : ""}`}>
              <span className={date === today ? "font-bold underline underline-offset-2" : ""}>{Number(date.slice(8))}</span>
              {count > 0 && <span className={`text-[11px] leading-tight ${date === selected ? "text-blue-100" : "text-gray-400"}`}>{count}</span>}
            </button>
          );
        })}
      </div>
      {selected && (
        <section className="mt-5">
          <h3 className="mb-2 font-semibold text-white first-letter:uppercase">{longDate.format(new Date(selected))}</h3>
          <ul className="grid gap-2 sm:grid-cols-2">
            {days.get(selected)!.map((entry) => (
              <li key={entry.guild._id} className="min-w-0">
                <a href={reportUrl(entry.night.reportCode)} target="_blank" rel="noopener noreferrer" className={`block rounded-lg border border-gray-700 bg-gray-900 p-3 text-xs ${FOCUS_RING}`}>
                  <NightReport entry={entry} bosses={bosses} />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

const NO_DAYS = new Map<string, CalendarEntry[]>();

export default function RaidCalendar() {
  const t = useTranslations("timetablePage");
  const locale = useLocale();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const tableLayout = useTableLayout();
  const [guild, setGuild] = useState<RaidCalendarGuild | null>(null);

  const today = helsinkiToday();
  const currentMonth = today.slice(0, 7);
  const requestedMonth = params.get("month") ?? "";
  const month = /^20\d{2}-(0[1-9]|1[0-2])$/.test(requestedMonth) && requestedMonth < currentMonth ? requestedMonth : currentMonth;
  const { data, isPending, error, refetch } = useRaidCalendar(month);

  const weeks = useMemo(() => calendarWeeks(month), [month]);
  const days = useMemo(() => (data ? entriesByDate(data, guild?._id) : NO_DAYS), [data, guild]);
  const bosses = useMemo<BossInfo>(() => new Map(data?.bosses.map((boss) => [boss.id, boss])), [data]);
  // The chosen guild stays listed in months it did not raid.
  const guilds = useMemo(() => {
    const raided = data?.guilds ?? [];
    return [...raided, ...(guild && !raided.some(({ _id }) => _id === guild._id) ? [guild] : [])].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }, [data, guild]);

  // Boss icons are fetched ahead, so the first tooltip opens complete.
  useEffect(() => {
    for (const { iconUrl } of data?.bosses ?? []) {
      const src = getIconUrl(iconUrl);
      if (src) new window.Image().src = src;
    }
  }, [data]);

  const openMonth = (next: string) => {
    const query = new URLSearchParams(params);
    if (next === currentMonth) query.delete("month");
    else query.set("month", next);
    window.history.replaceState(null, "", `?${query}`);
  };
  const monthButton = (next: string, label: string, disabled: boolean, Icon: typeof FaChevronLeft) => {
    const prefetch = () => { if (!disabled) void queryClient.prefetchQuery(raidCalendarQuery(next)); };
    return (
      <button type="button" aria-label={label} title={label} disabled={disabled} onPointerEnter={prefetch} onFocus={prefetch} onClick={() => openMonth(next)}
        className={`flex h-10 w-10 items-center justify-center rounded border border-gray-700 bg-gray-800 text-gray-200 hover:bg-gray-700 disabled:opacity-40 disabled:hover:bg-gray-800 ${FOCUS_RING}`}>
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    );
  };

  const monthProps = { month, today, weeks, days, bosses, loading: isPending };
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-1">
          {monthButton(shiftMonth(month, -1), t("previousMonth"), month <= (data?.firstMonth ?? ""), FaChevronLeft)}
          {monthButton(shiftMonth(month, 1), t("nextMonth"), month === currentMonth, FaChevronRight)}
        </div>
        <h2 aria-live="polite" className="text-xl font-bold text-white first-letter:uppercase">
          {new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(`${month}-01`))}
        </h2>
        <select aria-label={t("selectGuild")} value={guild?._id ?? ""} onChange={(event) => setGuild(guilds.find(({ _id }) => _id === event.target.value) ?? null)}
          className={`h-10 w-full rounded border border-gray-700 bg-gray-800 px-3 text-sm text-white sm:ml-auto sm:w-64 ${FOCUS_RING}`}>
          <option value="">{t("allGuilds")}</option>
          {guilds.map(({ _id, name, realm, parent_guild }) => <option key={_id} value={_id}>{name} - {formatRealmName(realm)}{parent_guild ? ` (${parent_guild})` : ""}</option>)}
        </select>
      </div>
      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-4 rounded-lg border border-red-800 bg-red-950/40 p-4 text-sm text-red-200">
          {t("calendarError")}
          <button type="button" onClick={() => void refetch()} className={`rounded border border-gray-600 px-3 py-2 text-white hover:bg-gray-800 ${FOCUS_RING}`}>{t("retry")}</button>
        </div>
      ) : tableLayout ? <MonthWithTooltip {...monthProps} detailed={guild !== null} /> : <DayPicker {...monthProps} />}
    </div>
  );
}
