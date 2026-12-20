"use client";

import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { FiMaximize, FiMinus, FiPause, FiPlay, FiPlus, FiX } from "react-icons/fi";
import { foreverCharacterPath, foreverGuildPath, formatForeverDate } from "@/lib/forever-api";
import { discoveryBranches, discoveryRoute, foundBy, layoutDiscovery, START, type DiscoveryPlace, type ForeverDiscovery as Discovery } from "@/lib/forever-discovery";
import { foreverDiscoveryOptions } from "@/lib/forever-queries";
import { createDiscoveryCanvas, PLAY_SECONDS, SETTLE_SECONDS, type DiscoveryCanvas } from "./discovery-canvas";
import ForeverHeader from "./ForeverHeader";
import { buttonClass, classColor, FilterSearch, ForeverErrorMessage } from "./ForeverShared";
import styles from "./discovery.module.css";

const number = new Intl.NumberFormat("fi-FI");
const RESULTS = 8, DAY = 24 * 60;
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

function DiscoveryMap({ data }: { data: Discovery }) {
  const t = useTranslations("forever");
  const { guilds, start, classes } = data;
  const layout = useMemo(() => layoutDiscovery(data), [data]);
  const branches = useMemo(() => discoveryBranches(guilds), [guilds]);
  const groups = useMemo(() => [start, ...guilds.map(guild => guild.members)], [guilds, start]);
  const span = useMemo(() => Math.max(1, guilds.at(-1)?.minute ?? 0, ...groups.map(members => members.at(-1)?.[2] ?? 0)), [guilds, groups]);
  const end = Math.ceil(span * (1 + SETTLE_SECONDS / PLAY_SECONDS));
  const [still] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [minute, setMinute] = useState(still ? end : 0);
  const [playing, setPlaying] = useState(!still);
  const [selected, setSelected] = useState<DiscoveryPlace | null>(null);
  const [query, setQuery] = useState(""), term = normalize(useDeferredValue(query));
  const running = playing && minute < end;

  const canvas = useRef<HTMLCanvasElement>(null), map = useRef<DiscoveryCanvas | null>(null);
  const startLabel = t("discovery.manual");
  useEffect(() => {
    const classColors = [...classes.map(name => classColor(name)), classColor()];
    const drawing = createDiscoveryCanvas(canvas.current!, { data, layout, span, classColors, startLabel, still, onPick: setSelected });
    map.current = drawing;
    return () => { drawing.destroy(); map.current = null; };
  }, [data, layout, span, classes, startLabel, still]);
  // A new drawing (another language) starts empty, so it is brought up to date as well.
  useEffect(() => { map.current?.setMinute(minute); }, [minute, data, startLabel]);
  useEffect(() => { map.current?.select(selected); }, [selected, data, startLabel]);

  useEffect(() => {
    if (!running) return;
    let previous = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const passed = Math.min(100, now - previous) / 1000 * span / PLAY_SECONDS;
      previous = now;
      setMinute(value => Math.min(end, value + passed));
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [running, span, end]);

  const placeName = ({ guild, member }: DiscoveryPlace) => member !== null ? groups[guild + 1][member][0] : guild === START ? startLabel : guilds[guild].name;
  const placeColor = ({ guild, member }: DiscoveryPlace) => member === null ? undefined : classColor(classes[groups[guild + 1][member][1]]);
  const dateAt = (value: number) => formatForeverDate(new Date(Date.parse(data.startedAt) + value * 60_000).toISOString(), "date");
  const jump = (value: number) => { setPlaying(false); setMinute(Math.min(end, Math.max(0, value))); };
  const open = (place: DiscoveryPlace) => {
    const foundAt = place.member !== null ? groups[place.guild + 1][place.member][2] : place.guild === START ? 0 : guilds[place.guild].minute;
    // A place not found yet at this point of the history is shown in the finished picture.
    if (foundAt > minute) jump(end);
    setSelected(place); map.current?.focus(place);
  };
  const togglePlay = () => {
    if (running) { setPlaying(false); return; }
    if (minute >= end) { setMinute(0); setSelected(null); map.current?.showAll(); }
    setPlaying(true);
  };

  const index = useMemo(() => [
    ...guilds.map((guild, position) => ({ name: normalize(guild.name), place: { guild: position, member: null } as DiscoveryPlace })),
    ...groups.flatMap((members, position) => members.map(([name], member) => ({ name: normalize(name), place: { guild: position - 1, member } as DiscoveryPlace }))),
  ], [guilds, groups]);
  const results = useMemo(() => term.length < 2 ? null : searchPlaces(index, term), [index, term]);
  const leaders = useMemo(() => branches.descendants.map((count, guild) => ({ guild, count })).filter(row => row.count)
    .sort((a, b) => b.count - a.count).slice(0, RESULTS), [branches]);
  const characters = groups.reduce((sum, members) => sum + foundBy(members, minute), 0);
  const guildCount = guilds.filter(guild => guild.minute <= minute).length;

  const placeButton = (place: DiscoveryPlace, detail?: string) => <button type="button" className={styles.place} onClick={() => open(place)}>
    <span style={{ color: placeColor(place) }}>{placeName(place)}</span>{detail && <small>{detail}</small>}</button>;
  const playLabel = t(running ? "discovery.pause" : "discovery.play");

  return <div className={styles.page}>
    <div className={styles.stage}>
      <canvas ref={canvas} className={styles.canvas} role="img" aria-label={t("discovery.map", { guilds: guilds.length })} />
      <dl className={styles.counts}>
        <div><dt>{t("charactersPage")}</dt><dd>{number.format(characters)}</dd></div>
        <div><dt>{t("guilds.title")}</dt><dd>{number.format(guildCount)}</dd></div>
      </dl>
      <div className={styles.zoom}>
        <button type="button" aria-label={t("discovery.zoomIn")} title={t("discovery.zoomIn")} onClick={() => map.current?.zoom(1.5)}><FiPlus aria-hidden="true" /></button>
        <button type="button" aria-label={t("discovery.zoomOut")} title={t("discovery.zoomOut")} onClick={() => map.current?.zoom(1 / 1.5)}><FiMinus aria-hidden="true" /></button>
        <button type="button" aria-label={t("discovery.showAll")} title={t("discovery.showAll")} onClick={() => map.current?.showAll()}><FiMaximize aria-hidden="true" /></button>
      </div>
    </div>

    <div className={styles.timeline}>
      <button type="button" className={styles.play} aria-label={playLabel} title={playLabel} onClick={togglePlay}>
        {running ? <FiPause aria-hidden="true" /> : <FiPlay aria-hidden="true" />}</button>
      <input type="range" min={0} max={end} value={Math.round(minute)} aria-label={t("analytics.date")} aria-valuetext={dateAt(Math.min(minute, span))}
        onChange={event => jump(Number(event.target.value))}
        onKeyDown={event => {
          // A single minute would not show, so an arrow key moves a day.
          const days = arrowDays[event.key];
          if (days) { event.preventDefault(); jump(minute + days * DAY); }
        }} />
      <output>{dateAt(Math.min(minute, span))}</output>
    </div>

    <aside className={styles.panel}>
      <div className={styles.search}><FilterSearch label={t("hub.search")} placeholder={t("hub.placeholder")} value={query} onChange={setQuery} /></div>
      {results && <div className={styles.section}>
        {results.length ? <ul className={styles.list}>{results.map(place => <li key={`${place.guild}:${place.member}`}>
          {placeButton(place, place.member === null ? t("guild") : place.guild === START ? startLabel : guilds[place.guild].name)}</li>)}</ul>
          : <p>{t("discovery.noMatches")}</p>}
      </div>}
      {selected ? <DiscoverySelection data={data} selected={selected} branches={branches.children} name={placeName(selected)} color={placeColor(selected)}
        dateAt={dateAt} placeButton={placeButton} onClose={() => setSelected(null)} /> : <>
        <ul className={styles.legend}>
          <li><i data-kind="manual" />{startLabel}</li>
          <li><i data-kind="found" />{t("discovery.found")}</li>
          <li><i data-kind="unknown" />{t("discovery.unknown")}</li>
          <li><i data-kind="likely" />{t("discovery.likely")}</li>
        </ul>
        {leaders.length > 0 && <section className={styles.section}>
          <h2>{t("discovery.leaders")}</h2>
          <ol className={styles.list}>{leaders.map(({ guild, count }) => <li key={guild}>{placeButton({ guild, member: null }, t("guilds.totalCount", { count }))}</li>)}</ol>
        </section>}
      </>}
    </aside>
  </div>;
}

/** The selected guild or character: how it was found, and the guilds it led to. */
function DiscoverySelection({ data: { guilds, start }, selected: { guild: position, member }, branches, name, color, dateAt, placeButton, onClose }: {
  data: Discovery; selected: DiscoveryPlace; branches: number[][]; name: string; color?: string;
  dateAt: (minute: number) => string; placeButton: (place: DiscoveryPlace, detail?: string) => ReactNode; onClose: () => void;
}) {
  const t = useTranslations("forever");
  const guild = position === START ? null : guilds[position];
  const members = guild?.members ?? start;
  const route = guild ? discoveryRoute(guilds, position) : [];
  const ledTo = (guild ? branches[position] : guilds.flatMap((row, index) => row.from === START && !row.manual ? [index] : []))
    .filter(index => member === null || guilds[index].by === member);
  const foundAt = member !== null ? members[member][2] : guild?.minute;
  const byHand = member !== null ? !guild : guild?.manual;
  const href = member !== null ? foreverCharacterPath(members[member][0].trim().replace(/\s+/g, "-").toLowerCase()) : guild ? foreverGuildPath({ slug: guild.slug }) : null;

  return <section className={styles.section}>
    <div className={styles.heading}>
      <h2 style={{ color }}>{name}</h2>
      <button type="button" className={styles.close} aria-label={t("discovery.close")} title={t("discovery.close")} onClick={onClose}><FiX aria-hidden="true" /></button>
    </div>
    {foundAt !== undefined && <p>{t(byHand ? "discovery.addedOn" : "discovery.foundOn", { date: dateAt(foundAt) })}</p>}
    {member === null && <p>{t("discovery.members", { count: members.length })}</p>}
    {href && <Link className={buttonClass} href={href}>{t(member !== null ? "discovery.openCharacter" : "discovery.openGuild")}</Link>}
    {route.length > 0 && <>
      <h3>{t("discovery.route")}</h3>
      <ol className={styles.route}>
        <li>{guilds[route[0]].from === null ? <p>{t("discovery.unknown")}</p> : placeButton({ guild: START, member: null })}</li>
        {route.map(index => {
          const { from, by, likely } = guilds[index];
          const finder = from !== null && by !== null ? (from === START ? start : guilds[from].members)[by][0] : null;
          return <li key={index}>
            {finder && <span className={styles.through}>{t(likely ? "discovery.probablyThrough" : "discovery.through", { name: finder })}</span>}
            {placeButton({ guild: index, member: null })}
          </li>;
        })}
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
    <ForeverHeader title={t("discovery.title")} />
    {data ? <DiscoveryMap data={data} /> : <div className={styles.waiting}>{error ? <ForeverErrorMessage error={error} /> : <p role="status">{t("loading")}</p>}</div>}
  </div>;
}
