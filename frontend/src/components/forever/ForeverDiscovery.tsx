"use client";

import { memo, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { FiMaximize, FiMinus, FiNavigation, FiPause, FiPlay, FiPlus, FiX } from "react-icons/fi";
import { foreverCharacterPath, foreverGuildPath, formatForeverDate } from "@/lib/forever-api";
import {
  dailyFinds, discoveryBranches, discoveryMilestones, discoveryRoute, foundBy, layoutDiscovery, longestRoute, playClock, START,
  type DiscoveryMilestone, type DiscoveryPlace, type ForeverDiscovery as Discovery,
} from "@/lib/forever-discovery";
import { foreverDiscoveryOptions } from "@/lib/forever-queries";
import { createDiscoveryCanvas, type DiscoveryCanvas } from "./discovery-canvas";
import { ease, GLOW_SECONDS, TRAVEL_SECONDS } from "./discovery-renderer";
import { buttonClass, classColor, FilterSearch, ForeverErrorMessage } from "./ForeverShared";
import styles from "./discovery.module.css";

const RESULTS = 8, HIGHLIGHTS = 5, DAY = 24 * 60;
/** The whole history plays in this time, after which the last finds get to settle. */
const PLAY_SECONDS = 42, END = PLAY_SECONDS + GLOW_SECONDS;
/** How long a milestone stays on screen, in seconds of playback. */
const MILESTONE_SECONDS = 2.6;
/** Each stop on a route: time to get there, and to look around. */
const TOUR_MOVE = 1, TOUR_STAY = 1.8;
const arrowDays: Record<string, number | undefined> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 };
const normalize = (value: string) => value.trim().normalize("NFC").toLocaleLowerCase("fi");

/** Names that start with the term before those that contain it; guilds come first in the index. */
function searchPlaces(index: { name: string; place: DiscoveryPlace }[], term: string): DiscoveryPlace[] {
  const starts: DiscoveryPlace[] = [], contains: DiscoveryPlace[] = [];
  for (const { name, place } of index) {
    const at = name.indexOf(term);
    if (at === 0) starts.push(place); else if (at > 0 && contains.length < RESULTS) contains.push(place);
    if (starts.length === RESULTS) break;
  }
  return [...starts, ...contains].slice(0, RESULTS);
}

const characterSlug = (name: string) => name.trim().replace(/\s+/g, "-").toLowerCase();

/** The guild or character named in the address, so that a route can be shared. */
function linkedPlace({ guilds, start }: Discovery): DiscoveryPlace | null {
  const params = new URLSearchParams(window.location.search), guildSlug = params.get("guild"), slug = params.get("character")?.toLowerCase();
  if (guildSlug) {
    const guild = guilds.findIndex(row => row.slug === guildSlug);
    return guild < 0 ? null : { guild, member: null };
  }
  if (slug) for (const [group, members] of [start, ...guilds.map(guild => guild.members)].entries()) {
    const member = members.findIndex(([name]) => characterSlug(name) === slug);
    if (member >= 0) return { guild: group - 1, member };
  }
  return null;
}

function DiscoveryMap({ data }: { data: Discovery }) {
  const t = useTranslations("forever"), format = useFormatter();
  const { guilds, start, classes } = data;
  const layout = useMemo(() => layoutDiscovery(data), [data]);
  const clock = useMemo(() => playClock(data, PLAY_SECONDS), [data]);
  const branches = useMemo(() => discoveryBranches(guilds), [guilds]);
  const groups = useMemo(() => [start, ...guilds.map(guild => guild.members)], [guilds, start]);
  const [still] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [supported] = useState(() => !!document.createElement("canvas").getContext("webgl2"));
  const [linked] = useState(() => linkedPlace(data));
  const [second, setSecond] = useState(still || linked ? END : 0);
  const [playing, setPlaying] = useState(!still && !linked);
  const [selected, setSelected] = useState<DiscoveryPlace | null>(linked);
  /** The stops of the route being followed, and the one the camera is at. */
  const [tour, setTour] = useState<{ stops: DiscoveryPlace[]; at: number } | null>(null);
  const [classFilter, setClassFilter] = useState<number | null>(null);
  const [query, setQuery] = useState(""), term = normalize(useDeferredValue(query));
  const minute = clock.minute(second);
  const playingOn = playing && second < END, running = playingOn || !!tour;

  const stage = useRef<HTMLDivElement>(null), ground = useRef<HTMLCanvasElement>(null), canvas = useRef<HTMLCanvasElement>(null), map = useRef<DiscoveryCanvas | null>(null);
  const startLabel = t("discovery.manual");
  /** A selection takes the place of the class filter, whose buttons it covers. */
  const pick = (place: DiscoveryPlace | null) => { setTour(null); setSelected(place); setClassFilter(null); };
  useEffect(() => {
    if (!supported) return;
    const classColors = [...classes.map(name => classColor(name)), classColor()];
    const at = (value: number) => new Date(Date.parse(data.startedAt) + value * 60_000).toISOString();
    const drawing = createDiscoveryCanvas(ground.current!, canvas.current!, { data, layout, clock, classColors, startLabel, still, onPick: pick,
      dateLabel: value => formatForeverDate(at(value), "date"), ringLabel: value => formatForeverDate(at(value), "date").replace(/\d+$/, "") });
    map.current = drawing;
    if (linked) drawing.focus(linked);
    return () => { drawing.destroy(); map.current = null; };
  }, [data, layout, clock, classes, startLabel, still, supported, linked]);
  // A new drawing (another language) starts empty, so it is brought up to date as well.
  useEffect(() => { map.current?.setTime(second, running); }, [second, running, data, startLabel]);
  useEffect(() => { map.current?.select(selected); }, [selected, data, startLabel]);
  useEffect(() => { map.current?.filter(classFilter); }, [classFilter, data, startLabel]);

  useEffect(() => {
    const url = new URL(window.location.href), member = selected && selected.member !== null ? groups[selected.guild + 1][selected.member] : null;
    url.searchParams.delete("guild"); url.searchParams.delete("character");
    if (member) url.searchParams.set("character", characterSlug(member[0]));
    else if (selected && selected.guild !== START) url.searchParams.set("guild", guilds[selected.guild].slug);
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
  }, [selected, groups, guilds]);

  useEffect(() => {
    if (!playingOn || tour) return;
    let previous = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const passed = Math.min(100, now - previous) / 1000;
      previous = now;
      setSecond(value => Math.min(END, value + passed));
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [playingOn, tour]);

  /** Seconds of playback just before a stop is found. The start is shown as it was when the route left it. */
  const secondBefore = (stops: DiscoveryPlace[], at: number) => {
    const { guild, member } = stops[at], next = stops[at + 1];
    if (member !== null) return clock.second(groups[guild + 1][member][2]);
    return Math.max(0, clock.second(guild === START ? next ? guilds[next.guild].minute : 0 : guilds[guild].minute) - TRAVEL_SECONDS);
  };
  const now = useRef(second);
  useEffect(() => { now.current = second; }, [second]);
  useEffect(() => {
    if (!tour) return;
    const { stops, at } = tour, stop = stops[at], from = now.current, before = secondBefore(stops, at);
    // A guild's line then draws itself at the speed it does during playback.
    const after = stop.guild === START ? before : before + TOUR_STAY;
    map.current?.focusStep(stop);
    const began = performance.now();
    let frame = requestAnimationFrame(function step(time) {
      const passed = (time - began) / 1000;
      if (passed >= TOUR_MOVE + TOUR_STAY) {
        if (at + 1 < stops.length) { setTour({ stops, at: at + 1 }); return; }
        setTour(null); setSecond(END);
        map.current?.focus(stops[stops.length - 1]);
        return;
      }
      setSecond(still ? after : passed < TOUR_MOVE ? from + (before - from) * ease(passed / TOUR_MOVE) : Math.min(after, before + passed - TOUR_MOVE));
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
    // Everything else it reads stays the same for as long as the data does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tour]);

  const placeName = ({ guild, member }: DiscoveryPlace) => member !== null ? groups[guild + 1][member][0] : guild === START ? startLabel : guilds[guild].name;
  const placeColor = ({ guild, member }: DiscoveryPlace) => member === null ? undefined : classColor(classes[groups[guild + 1][member][1]]);
  const placeMinute = ({ guild, member }: DiscoveryPlace) => member !== null ? groups[guild + 1][member][2] : guild === START ? 0 : guilds[guild].minute;
  const dateAt = (value: number) => formatForeverDate(new Date(Date.parse(data.startedAt) + value * 60_000).toISOString(), "date");
  const jump = (value: number) => { setTour(null); setPlaying(false); setSecond(value >= clock.span ? END : clock.second(Math.max(0, value))); };
  /** On a phone the lists are below the map, which may then be out of sight. */
  const showMap = () => stage.current?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
  const open = (place: DiscoveryPlace) => {
    // A place not found yet at this point of the history is shown in the finished picture.
    if (tour || placeMinute(place) > minute) jump(clock.span);
    pick(place); map.current?.focus(place); showMap();
  };
  const follow = (place: DiscoveryPlace) => {
    const route = discoveryRoute(guilds, place.guild), first = guilds[route[0]];
    setPlaying(false); showMap();
    setTour({ at: 0, stops: [...first.from === START && !first.manual ? [{ guild: START, member: null }] : [], ...route.map(guild => ({ guild, member: null })), ...place.member !== null ? [place] : []] });
  };
  const togglePlay = () => {
    setTour(null);
    if (running) { setPlaying(false); return; }
    if (second >= END) { setSecond(0); setSelected(null); map.current?.showAll(); }
    setPlaying(true);
  };

  const index = useMemo(() => [
    ...guilds.map((guild, position) => ({ name: normalize(guild.name), place: { guild: position, member: null } as DiscoveryPlace })),
    ...groups.flatMap((members, position) => members.map(([name], member) => ({ name: normalize(name), place: { guild: position - 1, member } as DiscoveryPlace }))),
  ], [guilds, groups]);
  const results = useMemo(() => term.length < 2 ? null : searchPlaces(index, term), [index, term]);
  const highlights = useMemo(() => ({
    leaders: branches.descendants.map((count, guild) => ({ guild, count })).filter(row => row.count).sort((a, b) => b.count - a.count).slice(0, HIGHLIGHTS),
    newest: guilds.flatMap(({ manual }, guild) => manual ? [] : [guild]).slice(-HIGHLIGHTS).reverse(),
    longest: longestRoute(guilds),
    classCounts: classes.map((_, classIndex) => groups.reduce((sum, members) => sum + members.filter(member => member[1] === classIndex).length, 0)),
  }), [branches, guilds, groups, classes]);
  const milestones = useMemo(() => discoveryMilestones(data), [data]);
  const characters = groups.reduce((sum, members) => sum + foundBy(members, minute), 0);
  const guildCount = guilds.filter(guild => guild.minute <= minute).length;
  const passing = milestones.filter(milestone => {
    const since = second - clock.second(milestone.minute);
    return since >= 0 && since < MILESTONE_SECONDS;
  });
  const milestoneText = ({ kind, count }: DiscoveryMilestone) =>
    t(kind === "characters" ? "discovery.reachedCharacters" : kind === "guilds" ? "guilds.totalCount" : "discovery.addedByHand", { count });

  const placeButton = (place: DiscoveryPlace, detail?: string) => <button type="button" className={styles.place} onClick={() => open(place)}>
    <span style={{ color: placeColor(place) }}>{placeName(place)}</span>{detail && <small>{detail}</small>}</button>;
  const playLabel = t(running ? "discovery.pause" : "discovery.play");
  const stop = tour?.stops[tour.at];

  return <div className={styles.page}>
    <div className={styles.stage} ref={stage}>
      {supported ? <>
        <canvas ref={ground} className={styles.ground} aria-hidden="true" />
        <canvas ref={canvas} className={styles.canvas} role="img" aria-label={t("discovery.map", { guilds: guilds.length })} />
      </> : <p className={styles.unsupported}>{t("discovery.unsupported")}</p>}
      <div className={styles.overview}>
        <h1>{t("discovery.title")}</h1>
        <dl className={styles.counts}>
          <div><dt>{t("charactersPage")}</dt><dd>{format.number(characters)}</dd></div>
          <div><dt>{t("guilds.title")}</dt><dd>{format.number(guildCount)}</dd></div>
        </dl>
      </div>
      {stop ? <div className={styles.caption} role="status" key={tour.at}>
        {stop.guild !== START && <small>{dateAt(placeMinute(stop))}</small>}
        <strong style={{ color: placeColor(stop) }}>{placeName(stop)}</strong>
        <Finder data={data} place={stop} />
      </div> : playingOn && !selected && passing.length > 0 && <div className={styles.caption}>
        <small>{dateAt(passing[0].minute)}</small>
        {passing.map(milestone => <strong key={`${milestone.kind}:${milestone.count}`}>{milestoneText(milestone)}</strong>)}
      </div>}
      {supported && <div className={styles.zoom}>
        <button type="button" aria-label={t("discovery.zoomIn")} title={t("discovery.zoomIn")} onClick={() => map.current?.zoom(1.5)}><FiPlus aria-hidden="true" /></button>
        <button type="button" aria-label={t("discovery.zoomOut")} title={t("discovery.zoomOut")} onClick={() => map.current?.zoom(1 / 1.5)}><FiMinus aria-hidden="true" /></button>
        <button type="button" aria-label={t("discovery.showAll")} title={t("discovery.showAll")} onClick={() => map.current?.showAll()}><FiMaximize aria-hidden="true" /></button>
      </div>}
    </div>

    <div className={styles.timeline}>
      <button type="button" className={styles.play} aria-label={playLabel} title={playLabel} onClick={togglePlay}>
        {running ? <FiPause aria-hidden="true" /> : <FiPlay aria-hidden="true" />}</button>
      <div className={styles.scrubber}>
        <DailyBars data={data} span={clock.span} day={Math.floor(minute / DAY)} />
        <input type="range" min={0} max={clock.span} value={Math.round(minute)} style={{ "--at": `${minute / clock.span * 100}%` } as CSSProperties} aria-label={t("analytics.date")} aria-valuetext={dateAt(minute)}
          onChange={event => jump(Number(event.target.value))}
          onKeyDown={event => {
            // A single minute would not show, so an arrow key moves a day.
            const days = arrowDays[event.key];
            if (days) { event.preventDefault(); jump(minute + days * DAY); }
          }} />
      </div>
      <output>{dateAt(minute)}</output>
    </div>

    <aside className={styles.panel}>
      <div className={styles.search}><FilterSearch label={t("hub.search")} placeholder={t("hub.placeholder")} value={query} onChange={setQuery} /></div>
      {results && <div className={styles.section}>
        {results.length ? <ul className={styles.list}>{results.map(place => <li key={`${place.guild}:${place.member}`}>
          {placeButton(place, place.member === null ? t("guild") : place.guild === START ? startLabel : guilds[place.guild].name)}</li>)}</ul>
          : <p>{t("discovery.noMatches")}</p>}
      </div>}
      {selected ? <DiscoverySelection data={data} selected={selected} branches={branches} name={placeName(selected)} color={placeColor(selected)}
        dateAt={dateAt} placeButton={placeButton} onFollow={supported ? () => follow(selected) : undefined} onClose={() => pick(null)} /> : <>
        <ul className={styles.legend}>
          <li><i data-kind="horde" />{t("factions.horde")}</li>
          <li><i data-kind="alliance" />{t("factions.alliance")}</li>
          <li><i data-kind="manual" />{startLabel}</li>
          <li><i data-kind="unknown" />{t("discovery.unknown")}</li>
          <li><i data-kind="likely" />{t("discovery.likely")}</li>
        </ul>
        <div className={styles.classes} role="group" aria-label={t("className")}>{classes.map((name, classIndex) => <button key={name} type="button"
          aria-pressed={classFilter === classIndex} onClick={() => setClassFilter(classFilter === classIndex ? null : classIndex)}>
          <i style={{ background: classColor(name) }} /><span>{name}</span><small>{format.number(highlights.classCounts[classIndex])}</small></button>)}</div>
        {highlights.newest.length > 0 && <section className={styles.section}>
          <h2>{t("discovery.newest")}</h2>
          <ul className={styles.list}>{highlights.newest.map(guild => <li key={guild}>{placeButton({ guild, member: null }, dateAt(guilds[guild].minute))}</li>)}</ul>
        </section>}
        {highlights.leaders.length > 0 && <section className={styles.section}>
          <h2>{t("discovery.leaders")}</h2>
          <ol className={styles.list}>{highlights.leaders.map(({ guild, count }) => <li key={guild}>{placeButton({ guild, member: null }, t("guilds.totalCount", { count }))}</li>)}</ol>
        </section>}
        {highlights.longest && <section className={styles.section}>
          <h2>{t("discovery.longest")}</h2>
          {placeButton({ guild: highlights.longest.guild, member: null }, t("guilds.totalCount", { count: highlights.longest.steps }))}
        </section>}
      </>}
    </aside>
  </div>;
}

/** Characters found on each day, over the slider that moves through them. */
const DailyBars = memo(function DailyBars({ data, span, day }: { data: Discovery; span: number; day: number }) {
  const days = useMemo(() => dailyFinds(data), [data]), highest = Math.max(1, ...days);
  return <svg className={styles.bars} viewBox={`0 0 ${span / DAY} 1`} preserveAspectRatio="none" aria-hidden="true">
    {days.map((count, index) => <rect key={index} x={index + .1} y={1 - count / highest} width={Math.min(.8, Math.max(0, span / DAY - index - .1))} height={count / highest} data-past={index <= day || undefined} />)}
  </svg>;
});

/** The character that led to a guild. */
function Finder({ data: { guilds, start }, place: { guild, member } }: { data: Discovery; place: DiscoveryPlace }) {
  const t = useTranslations("forever");
  if (guild === START || member !== null) return null;
  const { from, by, likely } = guilds[guild];
  if (from === null || by === null) return null;
  const [name] = (from === START ? start : guilds[from].members)[by];
  return <span className={styles.through}>{t(likely ? "discovery.probablyThrough" : "discovery.through", { name })}</span>;
}

/** The selected guild or character: how it was found, and the guilds it led to. */
function DiscoverySelection({ data, selected: { guild: position, member }, branches, name, color, dateAt, placeButton, onFollow, onClose }: {
  data: Discovery; selected: DiscoveryPlace; branches: ReturnType<typeof discoveryBranches>; name: string; color?: string;
  dateAt: (minute: number) => string; placeButton: (place: DiscoveryPlace, detail?: string) => ReactNode; onFollow?: () => void; onClose: () => void;
}) {
  const t = useTranslations("forever");
  const { guilds, start } = data;
  const guild = position === START ? null : guilds[position];
  const members = guild?.members ?? start;
  const route = guild ? discoveryRoute(guilds, position) : [];
  const ledTo = (guild ? branches.children[position] : guilds.flatMap((row, index) => row.from === START && !row.manual ? [index] : []))
    .filter(index => member === null || guilds[index].by === member);
  // What lies behind the guilds it led to counts as well.
  const behind = ledTo.reduce((sum, index) => sum + branches.descendants[index] + 1, 0);
  const foundAt = member !== null ? members[member][2] : guild?.minute;
  const byHand = member !== null ? !guild : guild?.manual;
  const href = member !== null ? foreverCharacterPath(characterSlug(members[member][0])) : guild ? foreverGuildPath({ slug: guild.slug }) : null;

  return <section className={styles.section}>
    <div className={styles.heading}>
      <h2 style={{ color }}>{name}</h2>
      <button type="button" className={styles.close} aria-label={t("discovery.close")} title={t("discovery.close")} onClick={onClose}><FiX aria-hidden="true" /></button>
    </div>
    {foundAt !== undefined && <p>{t(byHand ? "discovery.addedOn" : "discovery.foundOn", { date: dateAt(foundAt) })}</p>}
    {member === null && <p>{t("discovery.members", { count: members.length })}</p>}
    {behind > ledTo.length && <p>{t("discovery.behind", { count: behind })}</p>}
    <div className={styles.actions}>
      {onFollow && route.length > 0 && <button type="button" className={buttonClass} onClick={onFollow}><FiNavigation aria-hidden="true" />{t("discovery.follow")}</button>}
      {href && <Link className={buttonClass} href={href}>{t(member !== null ? "discovery.openCharacter" : "discovery.openGuild")}</Link>}
    </div>
    {route.length > 0 && <>
      <h3>{t("discovery.route")}</h3>
      <ol className={styles.route}>
        <li>{guilds[route[0]].from === null ? <p>{t("discovery.unknown")}</p> : placeButton({ guild: START, member: null })}</li>
        {route.map(index => <li key={index}>
          <Finder data={data} place={{ guild: index, member: null }} />
          {placeButton({ guild: index, member: null }, dateAt(guilds[index].minute))}
        </li>)}
      </ol>
    </>}
    {ledTo.length > 0 && <>
      <h3>{t("discovery.ledTo")}</h3>
      <ul className={styles.list}>{ledTo.map(index => <li key={index}>{placeButton({ guild: index, member: null }, dateAt(guilds[index].minute))}</li>)}</ul>
    </>}
  </section>;
}

export default function ForeverDiscovery() {
  const t = useTranslations("forever");
  const { data, error } = useQuery(foreverDiscoveryOptions());
  return <div className={styles.root}>
    {data ? <DiscoveryMap data={data} /> : <><h1 className="sr-only">{t("discovery.title")}</h1><div className={styles.waiting}>{error ? <ForeverErrorMessage error={error} /> : <p role="status">{t("loading")}</p>}</div></>}
  </div>;
}
