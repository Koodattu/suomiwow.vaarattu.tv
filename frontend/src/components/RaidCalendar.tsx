"use client";

import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FocusEvent, type PointerEvent } from "react";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { FaArrowUpRightFromSquare, FaChevronDown, FaChevronLeft, FaChevronRight } from "react-icons/fa6";
import GuildCrest from "@/components/GuildCrest";
import { followPointer } from "@/lib/follow-pointer";
import { raidCalendarQuery, useRaidCalendar } from "@/lib/queries";
import { bossesByImportance, calendarWeeks, entriesByDate, firstKillCount, helsinkiToday, isSameGuild, parseGuildParam, shiftMonth, weekdayWeights, type CalendarEntry, type GuildKey } from "@/lib/raid-calendar";
import { formatRealmName, getIconUrl } from "@/lib/utils";
import type { RaidCalendar as RaidCalendarData, RaidCalendarNight } from "@/types";

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
const DIFFICULTIES: Record<number, { label: string; className: string }> = {
  5: { label: "M", className: "text-orange-400" },
  4: { label: "H", className: "text-purple-400" },
  3: { label: "N", className: "text-blue-400" },
};
const FOCUS_RING = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-400";
const TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Helsinki", hour: "2-digit", minute: "2-digit" });

type BossInfo = Map<number, RaidCalendarData["bosses"][number]>;

const timeRange = (night: RaidCalendarNight) => `${TIME.format(night.start)}–${TIME.format(night.end)}`;
// More icons than this never fit beside a guild's name.
const MAX_ROW_ICONS = 6;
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

/** The night's bosses on one line, the most telling first. Icons that do not fit wrap out of sight; the report lists them all. */
function BossRow({ night, bosses, size }: { night: RaidCalendarNight; bosses: BossInfo; size: number }) {
  return (
    <span className="flex flex-1 flex-wrap justify-end gap-0.5 overflow-hidden" style={{ height: size, minWidth: Math.max(1, Math.min(3, firstKillCount(night))) * (size + 2) - 2 }}>
      {bossesByImportance(night.bosses).slice(0, MAX_ROW_ICONS).map(({ id, difficulty }) => <BossIcon key={`${id}-${difficulty}`} boss={bosses.get(id)} size={size} alt={bosses.get(id)?.name ?? ""} />)}
    </span>
  );
}

/** One guild's night with the calendar filtered to it: every boss with its pulls, by difficulty. */
function NightBosses({ night, bosses }: { night: RaidCalendarNight; bosses: BossInfo }) {
  return (
    <>
      <span className="block truncate text-xs tabular-nums text-gray-400 group-hover:text-white">{timeRange(night)}</span>
      {[5, 4, 3].map((difficulty) => {
        const pulled = night.bosses.filter((boss) => boss.difficulty === difficulty);
        return pulled.length > 0 && (
          <span key={difficulty} className="mt-1.5 flex gap-1.5">
            <b className={`w-3 shrink-0 text-center text-xs leading-6 ${DIFFICULTIES[difficulty].className}`}>{DIFFICULTIES[difficulty].label}</b>
            <span className="flex flex-wrap gap-x-1.5 gap-y-1">
              {pulled.map(({ id, pulls, kills, firstKill }) => (
                <span key={id} className="grid justify-items-center gap-0.5">
                  <span className={`rounded ${firstKill ? "ring-2 ring-green-500" : ""}`}><BossIcon boss={bosses.get(id)} size={24} alt={bosses.get(id)?.name ?? ""} /></span>
                  <span className={`text-[11px] leading-none tabular-nums ${kills ? "font-semibold text-green-400" : "text-gray-300"}`}>{pulls}</span>
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </>
  );
}

/** What a guild did on one evening: shown in the tooltip, and in the day picker's opened rows, which already name the guild. */
function NightReport({ entry: { night, guild }, bosses, named = true }: { entry: CalendarEntry; bosses: BossInfo; named?: boolean }) {
  const t = useTranslations("timetablePage");
  return (
    <>
      <span className="flex items-center gap-2">
        {/* Crests are drawn for 128 px and scaled down, as in the guild tables. */}
        <span className="h-9 w-9 shrink-0"><GuildCrest crest={guild.crest} size={128} className="origin-top-left scale-[0.28]" /></span>
        <span className="min-w-0 flex-1">
          {named && <strong className="block truncate text-sm text-white">{guild.name}</strong>}
          <span className="block truncate text-gray-400">{[guild.parent_guild, formatRealmName(guild.realm)].filter(Boolean).join(" · ")}</span>
        </span>
        <span className="shrink-0 self-start tabular-nums text-gray-300">{timeRange(night)}</span>
      </span>
      <table className="mt-1.5 w-full">
        <thead className="text-[11px] text-gray-400">
          <tr>
            <td />
            <th scope="col" className="pl-3 text-right font-normal">{t("pulls")}</th>
            <th scope="col" className="pl-3 text-right font-normal">{t("kills")}</th>
          </tr>
        </thead>
        <tbody>
          {night.bosses.map(({ id, difficulty, pulls, kills, firstKill }) => (
            <tr key={`${id}-${difficulty}`}>
              <th scope="row" className="py-0.5 text-left font-normal text-gray-100">
                <span className="flex items-center gap-2">
                  <BossIcon boss={bosses.get(id)} size={22} alt="" />
                  <b className={`w-3 shrink-0 text-center ${DIFFICULTIES[difficulty]?.className ?? ""}`}>{DIFFICULTIES[difficulty]?.label}</b>
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2">
                    {bosses.get(id)?.name}
                    {firstKill && <span className="rounded bg-green-900 px-1.5 text-[11px] font-semibold text-white">{t("firstKill")}</span>}
                  </span>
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
                    <ul className={`grid ${detailed ? "" : "grid-cols-[repeat(auto-fill,minmax(min(100%,7.75rem),1fr))]"} ${outside ? "opacity-50" : ""}`}>
                      {days.get(date)!.map(({ night, guild }, index) => (
                        <li key={guild._id} className="min-w-0">
                          <a href={reportUrl(night.reportCode)} target="_blank" rel="noopener noreferrer" data-date={date} data-index={index} data-guild={guild._id} aria-describedby={tooltipId}
                            className={`group block rounded p-px ${FOCUS_RING}`}>
                            {detailed ? <NightBosses night={night} bosses={bosses} /> : (
                              <span className={`flex items-center gap-1.5 rounded px-1 py-px ${firstKillCount(night) ? "bg-green-900 font-semibold text-white group-hover:bg-green-700" : "text-gray-300 group-hover:bg-gray-700 group-hover:text-white"}`}>
                                <span className="min-w-0 truncate">{guild.name}</span>
                                <BossRow night={night} bosses={bosses} size={18} />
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
  const tableId = useId();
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
    <div id={tableId} onPointerOver={follow} onPointerMove={follow} onPointerLeave={() => setEntry(null)} onFocus={openAtFocus} onBlur={() => setEntry(null)}
      onKeyDown={(event) => { if (event.key === "Escape") setEntry(null); }}>
      {/* Dims the other guilds through CSS, so the table itself is not rendered again. */}
      {entry && !props.detailed && <style>{`[id="${tableId}"] a[data-guild]:not([data-guild="${entry.guild._id}"]) { opacity: 0.35 }`}</style>}
      <MonthTable {...props} tooltipId={tooltipId} />
      {entry && (
        <div ref={tooltipRef} id={tooltipId} role="tooltip" className="pointer-events-none fixed left-0 top-0 z-50 w-max min-w-56 max-w-96 rounded-md border border-gray-600 bg-gray-950 px-3 py-2 text-xs shadow-xl shadow-black/60">
          <NightReport entry={entry} bosses={props.bosses} />
        </div>
      )}
    </div>
  );
}

/** Small and touch screens: guild counts per day, and the chosen day's raids below, each opening to its report. */
function DayPicker({ month, today, weeks, days, bosses, loading, detailed }: MonthProps & { detailed: boolean }) {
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
          <ul className="grid items-start gap-1 sm:grid-cols-2">
            {days.get(selected)!.map((entry) => (
              <li key={`${selected}-${entry.guild._id}`} className="min-w-0">
                <details open={detailed} className="group rounded-lg border border-gray-800 bg-gray-900 text-xs open:border-gray-600">
                  <summary className={`flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-3 text-sm [&::-webkit-details-marker]:hidden ${FOCUS_RING} ${firstKillCount(entry.night) ? "bg-green-900 font-semibold text-white" : "text-gray-200"}`}>
                    <span className="min-w-0 truncate">{entry.guild.name}</span>
                    <BossRow night={entry.night} bosses={bosses} size={22} />
                    <FaChevronDown className="h-3 w-3 shrink-0 text-gray-400 group-open:rotate-180" aria-hidden="true" />
                  </summary>
                  <div className="p-3">
                    <NightReport entry={entry} bosses={bosses} named={false} />
                    <a href={reportUrl(entry.night.reportCode)} target="_blank" rel="noopener noreferrer" className={`mt-2 flex min-h-11 items-center justify-center gap-2 rounded border border-gray-700 bg-gray-800 text-sm text-white ${FOCUS_RING}`}>
                      Warcraft Logs <FaArrowUpRightFromSquare className="h-3 w-3" aria-hidden="true" />
                    </a>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

const NO_DAYS = new Map<string, CalendarEntry[]>();

const guildLabel = ({ name, realm }: GuildKey) => `${name} - ${formatRealmName(realm)}`;
const SELECT = `h-10 rounded border border-gray-700 bg-gray-800 px-3 text-sm text-white ${FOCUS_RING}`;

export default function RaidCalendar() {
  const t = useTranslations("timetablePage");
  const locale = useLocale();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const tableLayout = useTableLayout();

  const today = helsinkiToday();
  const currentMonth = today.slice(0, 7);
  const requestedMonth = params.get("month") ?? "";
  const month = /^20\d{2}-(0[1-9]|1[0-2])$/.test(requestedMonth) && requestedMonth < currentMonth ? requestedMonth : currentMonth;
  const guildParam = params.get("guild");
  const guild = useMemo(() => parseGuildParam(guildParam), [guildParam]);
  const { data, isPending, error, refetch } = useRaidCalendar(month);

  // Every month reports the first one with raids. It is kept while another month loads, so the year list does not collapse.
  const [firstMonth, setFirstMonth] = useState(month);
  if (data && data.firstMonth !== firstMonth) setFirstMonth(data.firstMonth);

  const weeks = useMemo(() => calendarWeeks(month), [month]);
  const days = useMemo(() => (data ? entriesByDate(data, guild) : NO_DAYS), [data, guild]);
  const bosses = useMemo<BossInfo>(() => new Map(data?.bosses.map((boss) => [boss.id, boss])), [data]);
  // The chosen guild stays listed in months it did not raid.
  const guilds = useMemo(() => {
    const raided: GuildKey[] = data?.guilds ?? [];
    return [...raided, ...(guild && !raided.some((other) => isSameGuild(other, guild)) ? [guild] : [])].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }, [data, guild]);

  // Boss icons are fetched ahead, so the first tooltip opens complete.
  useEffect(() => {
    for (const { iconUrl } of data?.bosses ?? []) {
      const src = getIconUrl(iconUrl);
      if (src) new window.Image().src = src;
    }
  }, [data]);

  const setParam = (name: string, value: string | null) => {
    const query = new URLSearchParams(params);
    if (value) query.set(name, value);
    else query.delete(name);
    window.history.replaceState(null, "", `?${query}`);
  };
  const openMonth = (next: string) => {
    const open = next < firstMonth ? firstMonth : next;
    setParam("month", open < currentMonth ? open : null);
  };
  const monthButton = (next: string, label: string, disabled: boolean, Icon: typeof FaChevronLeft) => {
    const prefetch = () => { if (!disabled) void queryClient.prefetchQuery(raidCalendarQuery(next)); };
    return (
      <button type="button" aria-label={label} title={label} disabled={disabled} onPointerEnter={prefetch} onFocus={prefetch} onClick={() => openMonth(next)}
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded border border-gray-700 bg-gray-800 text-gray-200 hover:bg-gray-700 disabled:opacity-40 disabled:hover:bg-gray-800 ${FOCUS_RING}`}>
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    );
  };

  const [year, monthNumber] = month.split("-");
  const firstYear = Number(firstMonth.slice(0, 4)), currentYear = Number(currentMonth.slice(0, 4));
  const monthName = new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "long" });
  const monthProps = { month, today, weeks, days, bosses, loading: isPending, detailed: guild !== null };
  return (
    <div>
      <h2 aria-live="polite" className="sr-only">
        {new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(`${month}-01`))}
      </h2>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex w-full items-center gap-1 sm:w-auto">
          {monthButton(shiftMonth(month, -1), t("previousMonth"), month <= firstMonth, FaChevronLeft)}
          <select aria-label={t("month")} value={monthNumber} onChange={(event) => openMonth(`${year}-${event.target.value}`)} className={`${SELECT} min-w-0 flex-1 font-semibold capitalize sm:w-36 sm:flex-none`}>
            {Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, "0")).map((value) => (
              <option key={value} value={value} disabled={`${year}-${value}` > currentMonth || `${year}-${value}` < firstMonth}>{monthName.format(new Date(`2026-${value}-01`))}</option>
            ))}
          </select>
          <select aria-label={t("year")} value={year} onChange={(event) => openMonth(`${event.target.value}-${monthNumber}`)} className={`${SELECT} shrink-0 font-semibold tabular-nums`}>
            {Array.from({ length: currentYear - firstYear + 1 }, (_, index) => currentYear - index).map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          {monthButton(shiftMonth(month, 1), t("nextMonth"), month === currentMonth, FaChevronRight)}
        </div>
        <select aria-label={t("selectGuild")} value={guild ? `${guild.realm}/${guild.name}` : ""} onChange={(event) => setParam("guild", event.target.value || null)} className={`${SELECT} w-full sm:ml-auto sm:w-64`}>
          <option value="">{t("allGuilds")}</option>
          {guilds.map((option) => <option key={`${option.realm}/${option.name}`} value={`${option.realm}/${option.name}`}>{guildLabel(option)}{option.parent_guild ? ` (${option.parent_guild})` : ""}</option>)}
        </select>
      </div>
      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-4 rounded-lg border border-red-800 bg-red-950/40 p-4 text-sm text-red-200">
          {t("calendarError")}
          <button type="button" onClick={() => void refetch()} className={`rounded border border-gray-600 px-3 py-2 text-white hover:bg-gray-800 ${FOCUS_RING}`}>{t("retry")}</button>
        </div>
      ) : tableLayout ? <MonthWithTooltip {...monthProps} /> : <DayPicker {...monthProps} />}
    </div>
  );
}
