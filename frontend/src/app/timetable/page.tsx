"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import RaidCalendar from "@/components/RaidCalendar";
import { useHydrated } from "@/lib/use-hydrated";
import { useGuildSchedules } from "@/lib/queries";
import { getGuildColor, getGuildProfileUrl } from "@/lib/utils";
import { GuildSchedule, RaidScheduleDay } from "@/types";
import { useTranslations } from "next-intl";

function WeeklyTimetable() {
  const t = useTranslations("timetablePage");

  // English day keys used by the backend - used for data matching and state
  const WEEKDAY_KEYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

  // Translated day names for display only
  const WEEKDAY_LABELS: Record<string, string> = {
    Monday: t("weekdays.monday"),
    Tuesday: t("weekdays.tuesday"),
    Wednesday: t("weekdays.wednesday"),
    Thursday: t("weekdays.thursday"),
    Friday: t("weekdays.friday"),
    Saturday: t("weekdays.saturday"),
    Sunday: t("weekdays.sunday"),
  };

  const { data, isLoading, error: queryError } = useGuildSchedules();
  const schedules = useMemo(() => data ?? [], [data]);
  const sortedSchedules = useMemo(
    () =>
      [...schedules].sort((a, b) => {
        const nameCompare = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
        if (nameCompare !== 0) return nameCompare;

        const realmCompare = a.realm.localeCompare(b.realm, undefined, { sensitivity: "base" });
        if (realmCompare !== 0) return realmCompare;

        return (a.parent_guild ?? "").localeCompare(b.parent_guild ?? "", undefined, { sensitivity: "base" });
      }),
    [schedules],
  );
  const [selectedGuild, setSelectedGuild] = useState<string>("all");
  const [chosenDay, setSelectedDay] = useState<string>("");
  const [currentTime, setCurrentTime] = useState(new Date());
  // Until a day is chosen, show the visitor's today (an English key). The server does not know their time zone.
  const hydrated = useHydrated();
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const selectedDay = chosenDay || (hydrated ? days[currentTime.getDay()] : "");

  // Update current time every minute
  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentTime(new Date());
    }, 60000); // Update every minute

    return () => clearInterval(interval);
  }, []);

  // Format hour for display (e.g., 18.5 -> "18:30", 19 -> "19:00")
  const formatHour = (hour: number): string => {
    const h = Math.floor(hour);
    const m = (hour % 1) * 60;
    return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`;
  };

  // Get all raid events to display on the timetable
  const getRaidEvents = () => {
    const filteredSchedules = selectedGuild === "all" ? sortedSchedules : sortedSchedules.filter((s) => s._id === selectedGuild);

    const events: Array<{
      guild: GuildSchedule;
      day: RaidScheduleDay;
    }> = [];

    filteredSchedules.forEach((guild) => {
      guild.raidSchedule.days.forEach((day) => {
        events.push({ guild, day });
      });
    });

    return events;
  };

  // Get the earliest and latest hours to determine the time range
  const getTimeRange = () => {
    const events = getRaidEvents();
    if (events.length === 0) return { start: 0, end: 24 };

    let earliest = 24;
    let latest = 0;

    events.forEach(({ day }) => {
      if (day.startHour < earliest) earliest = day.startHour;
      if (day.endHour > latest) latest = day.endHour;
    });

    // Floor and ceil to get hour boundaries, then add padding
    earliest = Math.max(0, Math.floor(earliest) - 1);
    latest = Math.min(24, Math.ceil(latest) + 1);

    return { start: earliest, end: latest };
  };

  // Get events for a specific day
  const getEventsForDay = (dayName: string) => {
    return getRaidEvents().filter(({ day }) => day.day === dayName);
  };

  // Calculate layout for events side by side (no overlap)
  const calculateEventLayout = (events: Array<{ guild: GuildSchedule; day: RaidScheduleDay }>) => {
    if (events.length === 0) return [];

    // Sort events by start time
    const sorted = [...events].sort((a, b) => a.day.startHour - b.day.startHour);

    // Track occupied columns and their end times
    const columns: Array<{ endHour: number; events: typeof sorted }> = [];

    // Assign each event to a column
    sorted.forEach((event) => {
      // Find first column where this event can fit (no overlap)
      let columnIndex = columns.findIndex((col) => col.endHour <= event.day.startHour);

      if (columnIndex === -1) {
        // Need a new column
        columnIndex = columns.length;
        columns.push({ endHour: event.day.endHour, events: [event] });
      } else {
        // Use existing column
        columns[columnIndex].endHour = Math.max(columns[columnIndex].endHour, event.day.endHour);
        columns[columnIndex].events.push(event);
      }
    });

    // Calculate positions for each event
    const layouts = sorted.map((event) => {
      const columnIndex = columns.findIndex((col) => col.events.includes(event));
      const totalColumns = columns.length;
      const widthPercent = 100 / totalColumns;
      const leftPercent = columnIndex * widthPercent;

      return {
        event,
        left: leftPercent,
        width: widthPercent,
      };
    });

    return layouts;
  };

  if (isLoading) {
    return (
      <div className="w-full px-4 py-8">
        <div className="flex items-center justify-center min-h-[400px]">
          <div className="text-gray-400">Loading raid schedules...</div>
        </div>
      </div>
    );
  }

  if (queryError) {
    return (
      <div className="w-full px-4 py-8">
        <div className="bg-red-900/20 border border-red-700 rounded-lg p-4">
          <p className="text-red-400">Error: {queryError.message}</p>
        </div>
      </div>
    );
  }

  const timeRange = getTimeRange();
  const displayHours: number[] = [];
  for (let h = timeRange.start; h <= timeRange.end; h++) {
    displayHours.push(h);
  }

  // Get today's day name for highlighting
  const getTodayDayName = () => {
    const today = new Date();
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
    return days[today.getDay()];
  };

  const todayDayName = getTodayDayName();

  // Get current time as decimal hour (e.g., 14:30 = 14.5)
  const getCurrentTimeHour = () => {
    const hours = currentTime.getHours();
    const minutes = currentTime.getMinutes();
    return hours + minutes / 60;
  };

  // Check if current time indicator should be shown for a given day
  const shouldShowCurrentTime = (dayName: string) => {
    return dayName === todayDayName;
  };

  return (
    <div>
      <div className="mb-4">
        {/* Guild Filter */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
          <label htmlFor="guild-filter" className="text-gray-400 text-sm md:text-base">
            {t("selectGuild")}:
          </label>
          <select
            id="guild-filter"
            value={selectedGuild}
            onChange={(e) => setSelectedGuild(e.target.value)}
            className="bg-gray-800 border border-gray-700 rounded px-3 md:px-4 py-2 text-white focus:outline-none focus:border-blue-500 text-sm md:text-base w-full sm:w-auto"
          >
            <option value="all">{t("allGuilds")}</option>
            {sortedSchedules.map((guild) => (
              <option key={guild._id} value={guild._id}>
                {guild.name} - {guild.realm}
                {guild.parent_guild ? ` (${guild.parent_guild})` : ""}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Single Day Timetable */}
      <div className="mb-6 bg-gray-800 rounded-lg border border-gray-700 overflow-hidden overflow-x-auto">
        <div className="min-w-[600px] md:min-w-[800px]">
          <div className="grid" style={{ gridTemplateColumns: "60px 1fr" }}>
            {/* Empty corner for time column */}
            <div className="bg-gray-900 sticky top-0 z-10"></div>

            {/* Day Navigation Buttons as Header */}
            <div className="bg-gray-900 sticky top-0 z-10">
              <div className="grid grid-cols-7 gap-0 h-full">
                {WEEKDAY_KEYS.map((day) => (
                  <button
                    key={day}
                    onClick={() => setSelectedDay(day)}
                    className={`py-1.5 md:py-2 px-1 md:px-2 text-xs md:text-sm font-semibold transition-colors border-r border-b border-gray-700 last:border-r-0 ${
                      selectedDay === day
                        ? "bg-blue-600 text-white"
                        : day === todayDayName
                          ? "bg-gray-700 text-white hover:bg-gray-600"
                          : "bg-gray-900 text-gray-300 hover:bg-gray-700"
                    }`}
                  >
                    <span className="hidden sm:inline">{WEEKDAY_LABELS[day]}</span>
                    <span className="sm:hidden">{WEEKDAY_LABELS[day].slice(0, 3)}</span>
                    {day === todayDayName && <span className="block text-[8px] md:text-[10px] text-gray-400">Today</span>}
                  </button>
                ))}
              </div>
            </div>

            {/* Time slots - just the grid structure */}
            {displayHours.map((hour) => (
              <div key={hour} className="contents">
                {/* Time label */}
                <div className="border-b border-gray-700 p-1 md:p-2 text-right text-xs md:text-sm text-gray-400 bg-gray-800" style={{ height: "50px" }}>
                  {formatHour(hour)}
                </div>

                {/* Day column - empty cell for grid */}
                <div className="border-b border-l border-gray-700 bg-gray-850" style={{ height: "50px" }}></div>
              </div>
            ))}
          </div>

          {/* Event overlays - positioned absolutely over the grid */}
          <div className="relative" style={{ marginTop: `-${displayHours.length * 50}px`, height: `${displayHours.length * 50}px`, pointerEvents: "none" }}>
            <div className="grid" style={{ gridTemplateColumns: "60px 1fr", height: "100%" }}>
              {/* Empty time label column */}
              <div></div>

              {/* Event column for the selected day */}
              <div className="relative" style={{ pointerEvents: "auto" }}>
                {(() => {
                  const dayEvents = getEventsForDay(selectedDay);
                  const layouts = calculateEventLayout(dayEvents);
                  const hourHeight = 50; // pixels per hour (reduced for mobile)

                  return layouts.map(({ event, left, width }, idx) => {
                    const { guild, day: daySchedule } = event;
                    const eventStart = daySchedule.startHour;
                    const eventEnd = daySchedule.endHour;

                    // Calculate position in pixels relative to the grid
                    const topPx = (eventStart - timeRange.start) * hourHeight;
                    const heightPx = (eventEnd - eventStart) * hourHeight;
                    const color = getGuildColor(guild._id);

                    return (
                      <Link
                        key={`${guild._id}-${idx}`}
                        href={getGuildProfileUrl(guild.realm, guild.name)}
                        className="absolute block border border-opacity-50 rounded px-1 md:px-2 py-0.5 md:py-1 text-[10px] md:text-xs text-white overflow-hidden hover:z-20 transition-all cursor-pointer shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                        style={{
                          left: `${left}%`,
                          width: `${width - 1}%`,
                          top: `${topPx}px`,
                          height: `${heightPx}px`,
                          backgroundColor: color,
                          borderColor: color,
                          opacity: 0.9,
                        }}
                        title={`${guild.name} - ${guild.realm}${guild.parent_guild ? ` (${guild.parent_guild})` : ""}\n${formatHour(daySchedule.startHour)} - ${formatHour(
                          daySchedule.endHour,
                        )}`}
                        aria-label={`View ${guild.name} on ${guild.realm}`}
                      >
                        <div className="font-semibold truncate text-white drop-shadow text-[10px] md:text-xs">{guild.name}</div>
                        {guild.parent_guild && <div className="text-[8px] md:text-[10px] text-white/80 truncate drop-shadow hidden md:block">({guild.parent_guild})</div>}
                        <div className="text-[8px] md:text-[10px] text-white/90 drop-shadow">
                          {formatHour(daySchedule.startHour)} - {formatHour(daySchedule.endHour)}
                        </div>
                      </Link>
                    );
                  });
                })()}

                {/* Current time indicator */}
                {shouldShowCurrentTime(selectedDay) &&
                  (() => {
                    const currentHour = getCurrentTimeHour();
                    const hourHeight = 50;
                    if (currentHour >= timeRange.start && currentHour <= timeRange.end) {
                      const topPx = (currentHour - timeRange.start) * hourHeight;

                      return (
                        <div className="absolute left-0 right-0 pointer-events-none z-30" style={{ top: `${topPx}px` }}>
                          <div className="relative">
                            <div className="absolute w-2 h-2 bg-red-500 rounded-full -left-1 -top-1"></div>
                            <div className="h-0.5 bg-red-500 shadow-lg"></div>
                          </div>
                        </div>
                      );
                    }
                    return null;
                  })()}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Week Timetable - Hidden on mobile, only show the single day view above */}
      <div className="hidden md:block bg-gray-800 rounded-lg border border-gray-700 overflow-auto">
        <div className="min-w-[500px] md:min-w-[800px]">
          <div className="grid" style={{ gridTemplateColumns: "60px repeat(7, 1fr)" }}>
            {/* Header Row */}
            <div className="bg-gray-900 border-b border-gray-700 p-1 md:p-2 sticky top-0 z-10"></div>
            {WEEKDAY_KEYS.map((day) => (
              <div key={day} className="bg-gray-900 border-b border-l border-gray-700 p-1 md:p-2 text-center text-xs md:text-base font-semibold text-white sticky top-0 z-10">
                <span className="md:hidden">{WEEKDAY_LABELS[day].slice(0, 3)}</span>
                <span className="hidden md:inline">{WEEKDAY_LABELS[day]}</span>
              </div>
            ))}

            {/* Time slots - just the grid structure */}
            {displayHours.map((hour) => (
              <div key={hour} className="contents">
                {/* Time label */}
                <div className="border-b border-gray-700 p-1 md:p-2 text-right text-xs md:text-sm text-gray-400 bg-gray-800 h-[50px] md:h-[60px]">{formatHour(hour)}</div>

                {/* Day columns - empty cells for grid */}
                {WEEKDAY_KEYS.map((day) => (
                  <div key={`${day}-${hour}`} className="border-b border-l border-gray-700 bg-gray-850 h-[50px] md:h-[60px]"></div>
                ))}
              </div>
            ))}
          </div>

          {/* Event overlays - positioned absolutely over the grid */}
          <div className="relative hidden md:block" style={{ marginTop: `-${displayHours.length * 60}px`, height: `${displayHours.length * 60}px`, pointerEvents: "none" }}>
            <div className="grid" style={{ gridTemplateColumns: "60px repeat(7, 1fr)", height: "100%" }}>
              {/* Empty time label column */}
              <div></div>

              {/* Event columns for each day */}
              {WEEKDAY_KEYS.map((day) => {
                const dayEvents = getEventsForDay(day);
                const layouts = calculateEventLayout(dayEvents);

                return (
                  <div key={day} className="relative" style={{ pointerEvents: "auto" }}>
                    {layouts.map(({ event, left, width }, idx) => {
                      const { guild, day: daySchedule } = event;
                      const eventStart = daySchedule.startHour;
                      const eventEnd = daySchedule.endHour;

                      // Calculate position in pixels relative to the grid
                      const hourHeight = 60; // pixels per hour
                      const topPx = (eventStart - timeRange.start) * hourHeight;
                      const heightPx = (eventEnd - eventStart) * hourHeight;
                      const color = getGuildColor(guild._id);

                      return (
                        <Link
                          key={`${guild._id}-${idx}`}
                          href={getGuildProfileUrl(guild.realm, guild.name)}
                          className="absolute block border border-opacity-50 rounded px-2 py-1 text-xs text-white overflow-hidden hover:z-20 transition-all cursor-pointer shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                          style={{
                            left: `${left}%`,
                            width: `${width - 1}%`,
                            top: `${topPx}px`,
                            height: `${heightPx}px`,
                            backgroundColor: color,
                            borderColor: color,
                            opacity: 0.9,
                          }}
                          title={`${guild.name} - ${guild.realm}${guild.parent_guild ? ` (${guild.parent_guild})` : ""}\n${formatHour(daySchedule.startHour)} - ${formatHour(
                            daySchedule.endHour,
                          )}`}
                          aria-label={`View ${guild.name} on ${guild.realm}`}
                        >
                          <div className="font-semibold truncate text-white drop-shadow">{guild.name}</div>
                          {guild.parent_guild && <div className="text-[10px] text-white/80 truncate drop-shadow">({guild.parent_guild})</div>}
                          <div className="text-[10px] text-white/90 drop-shadow">
                            {formatHour(daySchedule.startHour)} - {formatHour(daySchedule.endHour)}
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            {/* Current time indicator for week view */}
            {(() => {
              const currentHour = getCurrentTimeHour();
              if (currentHour >= timeRange.start && currentHour <= timeRange.end) {
                const hourHeight = 60;
                const topPx = (currentHour - timeRange.start) * hourHeight;
                const todayIndex = WEEKDAY_KEYS.indexOf(todayDayName);

                if (todayIndex !== -1) {
                  return (
                    <div
                      className="absolute pointer-events-none z-30"
                      style={{
                        top: `${topPx}px`,
                        left: "60px",
                        right: 0,
                      }}
                    >
                      <div className="grid" style={{ gridTemplateColumns: "repeat(7, 1fr)", height: "2px" }}>
                        {WEEKDAY_KEYS.map((day, idx) => (
                          <div key={day} className="relative">
                            {idx === todayIndex && (
                              <>
                                <div className="absolute w-2 h-2 bg-red-500 rounded-full -left-1 -top-1"></div>
                                <div className="h-0.5 bg-red-500 shadow-lg"></div>
                              </>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                }
              }
              return null;
            })()}
          </div>

          {/* Mobile Event overlays - smaller dimensions */}
          <div className="relative md:hidden" style={{ marginTop: `-${displayHours.length * 50}px`, height: `${displayHours.length * 50}px`, pointerEvents: "none" }}>
            <div className="grid" style={{ gridTemplateColumns: "60px repeat(7, 1fr)", height: "100%" }}>
              {/* Empty time label column */}
              <div></div>

              {/* Event columns for each day */}
              {WEEKDAY_KEYS.map((day) => {
                const dayEvents = getEventsForDay(day);
                const layouts = calculateEventLayout(dayEvents);

                return (
                  <div key={day} className="relative" style={{ pointerEvents: "auto" }}>
                    {layouts.map(({ event, left, width }, idx) => {
                      const { guild, day: daySchedule } = event;
                      const eventStart = daySchedule.startHour;
                      const eventEnd = daySchedule.endHour;

                      // Calculate position in pixels relative to the grid (50px per hour on mobile)
                      const hourHeight = 50;
                      const topPx = (eventStart - timeRange.start) * hourHeight;
                      const heightPx = (eventEnd - eventStart) * hourHeight;
                      const color = getGuildColor(guild._id);

                      return (
                        <Link
                          key={`${guild._id}-${idx}`}
                          href={getGuildProfileUrl(guild.realm, guild.name)}
                          className="absolute block border border-opacity-50 rounded px-1 py-0.5 text-[9px] text-white overflow-hidden hover:z-20 transition-all cursor-pointer shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                          style={{
                            left: `${left}%`,
                            width: `${width - 1}%`,
                            top: `${topPx}px`,
                            height: `${heightPx}px`,
                            backgroundColor: color,
                            borderColor: color,
                            opacity: 0.9,
                          }}
                          title={`${guild.name} - ${guild.realm}${guild.parent_guild ? ` (${guild.parent_guild})` : ""}\n${formatHour(daySchedule.startHour)} - ${formatHour(
                            daySchedule.endHour,
                          )}`}
                          aria-label={`View ${guild.name} on ${guild.realm}`}
                        >
                          <div className="font-semibold truncate text-white drop-shadow">{guild.name}</div>
                          <div className="text-[8px] text-white/90 drop-shadow">{formatHour(daySchedule.startHour).replace(":00", "")}</div>
                        </Link>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            {/* Current time indicator for week view - mobile */}
            {(() => {
              const currentHour = getCurrentTimeHour();
              if (currentHour >= timeRange.start && currentHour <= timeRange.end) {
                const hourHeight = 50;
                const topPx = (currentHour - timeRange.start) * hourHeight;
                const todayIndex = WEEKDAY_KEYS.indexOf(todayDayName);

                if (todayIndex !== -1) {
                  return (
                    <div
                      className="absolute pointer-events-none z-30"
                      style={{
                        top: `${topPx}px`,
                        left: "60px",
                        right: 0,
                      }}
                    >
                      <div className="grid" style={{ gridTemplateColumns: "repeat(7, 1fr)", height: "2px" }}>
                        {WEEKDAY_KEYS.map((day, idx) => (
                          <div key={day} className="relative">
                            {idx === todayIndex && (
                              <>
                                <div className="absolute w-2 h-2 bg-red-500 rounded-full -left-1 -top-1"></div>
                                <div className="h-0.5 bg-red-500 shadow-lg"></div>
                              </>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                }
              }
              return null;
            })()}
          </div>
        </div>
      </div>

      {/* Legend/Info */}
      {schedules.length === 0 && (
        <div className="mt-6 text-center text-gray-400">
          <p>No raid schedules available. Guilds need to have raid data from the current tier.</p>
        </div>
      )}

      {schedules.length > 0 && (
        <div className="mt-6 text-sm text-gray-400">
          <p>Showing raid schedules for {selectedGuild === "all" ? `${schedules.length} guilds` : "selected guild"}. Each guild has a unique color.</p>
        </div>
      )}
    </div>
  );
}

const VIEWS = ["timetable", "calendar"] as const;

function Timetable() {
  const t = useTranslations("timetablePage");
  const params = useSearchParams();
  const view = params.get("view") === "calendar" ? "calendar" : "timetable";

  return (
    <div className="w-full px-3 md:px-4 py-2 max-w-full md:max-w-[85vw] mx-auto">
      <div className="mb-4 flex gap-5 border-b border-gray-800" role="group" aria-label={t("view")}>
        {VIEWS.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={view === value}
            onClick={() => window.history.replaceState(null, "", value === "calendar" ? "?view=calendar" : window.location.pathname)}
            className={`min-h-11 border-b-2 px-1 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 ${
              view === value ? "border-blue-500 text-white" : "border-transparent text-gray-400 hover:text-white"
            }`}
          >
            {t(value === "calendar" ? "calendar" : "title")}
          </button>
        ))}
      </div>
      {view === "calendar" ? <RaidCalendar /> : <WeeklyTimetable />}
    </div>
  );
}

export default function TimetablePage() {
  return (
    <Suspense>
      <Timetable />
    </Suspense>
  );
}
