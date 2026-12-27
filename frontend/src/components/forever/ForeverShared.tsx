"use client";

import { Fragment, useEffect, useId, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { useNow, useTranslations } from "next-intl";
import { FiChevronLeft, FiChevronRight, FiSearch, FiSliders } from "react-icons/fi";
import { useAuth } from "@/context/AuthContext";
import { foreverApi, foreverGuildPath, foreverRace, foreverUpdateAge, formatForeverDate, ForeverApiError, ForeverWorker, isForeverStreamLive, type ForeverBuild, type ForeverCharacter, type ForeverSpec } from "@/lib/forever-api";
import { SpecIcon } from "./ForeverIcons";
import styles from "./forever.module.css";

export const controlClass = styles.select;
export const buttonClass = styles.button;

/** A titled part of a page. The content sits on one card under the title; `bare` content brings its own. */
export function Section({ title, as: Heading = "h2", id, label, className, bare = false, aside, children }: {
  title: ReactNode; as?: "h2" | "h3"; id?: string; /** Names the section when the title alone does not. */ label?: string;
  className?: string; bare?: boolean; aside?: ReactNode; children: ReactNode;
}) {
  const heading = useId();
  return <section id={id} className={className ? `${styles.section} ${className}` : styles.section} aria-label={label} aria-labelledby={label ? undefined : heading}>
    <header className={styles.sectionHeading}><Heading id={heading}>{title}</Heading>{aside}</header>
    {bare ? children : <div className={styles.card}>{children}</div>}
  </section>;
}

/** The colour a row starts in. */
export const rowColour = (color: string) => ({ "--row-colour": color }) as CSSProperties;

/** Stands in for a value that is still loading. It takes the size of the text around it unless given a width,
 * so any layout can show its real structure while data arrives. */
export function Skeleton({ width, className }: { width?: string; className?: string }) {
  return <span className={className ? `${styles.skeleton} ${className}` : styles.skeleton} style={width ? { width } : undefined} aria-hidden="true" />;
}

/** Placeholder lines for a panel whose content is still loading. */
export function SkeletonLines({ lines = 4 }: { lines?: number }) {
  return <span className={styles.skeletonLines} aria-hidden="true">
    {Array.from({ length: lines }, (_, index) => <Skeleton key={index} width={`${[92, 74, 84, 58][index % 4]}%`} />)}
  </span>;
}

/** Rows of a board whose first page is still loading. */
export function TableSkeleton() {
  const t = useTranslations("forever");
  return <div className={styles.tableSkeleton}><p className="sr-only" role="status">{t("loading")}</p>
    {Array.from({ length: 8 }, (_, index) => <Skeleton key={index} />)}</div>;
}

/** Table rows open their page from anywhere on the row; links inside keep their own target, and Ctrl/Cmd opens a new tab. */
export function openRow(event: MouseEvent, href: string, router: { push: (href: string) => void }) {
  if ((event.target as HTMLElement).closest("a,button,input,select")) return;
  if (event.ctrlKey || event.metaKey) window.open(href, "_blank", "noopener"); else router.push(href);
}

/** Scrolls a sideways strip of tabs to its current one, when that changes. */
export function useCurrentTabInView<T extends HTMLElement>(current: string | null) {
  const strip = useRef<T>(null);
  useEffect(() => {
    const box = strip.current, tab = box?.querySelector("[aria-current]");
    if (!box || !tab) return;
    const { left, width } = tab.getBoundingClientRect(), outer = box.getBoundingClientRect();
    box.scrollBy({ left: left + width / 2 - (outer.left + outer.width / 2) });
  }, [current]);
  return strip;
}

/**
 * The bar above every table: search, filters, and the count and pages (`end`). On phones the filters fold behind a
 * button that counts the ones in use, so the list itself starts higher up.
 */
export function FilterBar({ search, active, onClear, end, children }: {
  search: ReactNode; active: number; /** Set while there is something to clear. */ onClear?: () => void; end?: ReactNode; children: ReactNode;
}) {
  const t = useTranslations("forever"), id = useId();
  const [open, setOpen] = useState(false);
  return <div className={styles.filterBar}>
    {search}
    <button type="button" className={styles.filterToggle} aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
      <FiSliders aria-hidden="true" />{t("filters")}{active > 0 && <b>{active}</b>}
    </button>
    <div id={id} className={styles.filters} data-open={open || undefined}>
      {children}
      {onClear && <button type="button" className={styles.clearButton} onClick={onClear}>{t("clearFilters")}</button>}
    </div>
    {end && <div className={styles.barEnd}>{end}</div>}
  </div>;
}

/** The name search that starts every filter bar; its label is the text inside it. */
export function FilterSearch({ label, value, onChange, placeholder = label }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string }) {
  return <span className={styles.barSearch}><FiSearch aria-hidden="true" />
    <input type="search" maxLength={100} autoComplete="off" aria-label={label} value={value} placeholder={placeholder} onChange={event => onChange(event.target.value)} />
  </span>;
}

/** A dropdown with its label inside the same field. */
export function FilterSelect({ label, value, onChange, className, children }: {
  label: string; value: string; onChange: (value: string) => void; className?: string; children: ReactNode;
}) {
  const select = useRef<HTMLSelectElement>(null);
  // The label is part of the field, so a click on it opens the list too.
  const openList = (event: MouseEvent) => {
    if (event.target === select.current || !select.current?.showPicker) return;
    event.preventDefault();
    select.current.focus();
    select.current.showPicker();
  };
  return <label className={className ? `${styles.filterSelect} ${className}` : styles.filterSelect} onClick={openList}>{label}
    <select ref={select} value={value} onChange={event => onChange(event.target.value)}>{children}</select>
  </label>;
}

/** Previous and next page arrows around "page / pages"; nothing when everything fits on one page. */
export function ForeverPager({ page, pages, onPage, label, disabled = false }: { page: number; pages: number; onPage: (page: number) => void; label: string; disabled?: boolean }) {
  const t = useTranslations("forever");
  if (pages <= 1) return null;
  return <nav className={styles.pagination} aria-label={label}>
    <button className={styles.button} disabled={disabled || page <= 1} onClick={() => onPage(page - 1)} aria-label={t("previous")}><FiChevronLeft aria-hidden="true" /></button>
    <span>{t("guilds.pageOf", { page, total: pages })}</span>
    <button className={styles.button} disabled={disabled || page >= pages} onClick={() => onPage(page + 1)} aria-label={t("next")}><FiChevronRight aria-hidden="true" /></button>
  </nav>;
}

/** `compact` shows only the Twitch mark, and LIVE during a stream. */
export function StreamerLink({ character, compact = false }: { character: ForeverCharacter; compact?: boolean }) {
  const t = useTranslations("forever"), now = useNow({ updateInterval: 30_000 });
  if (!character.twitchChannel) return null;
  const live = isForeverStreamLive(character, now.getTime());
  const label = t(live ? "watchLive" : "openTwitch", { channel: character.twitchChannel });
  return <a className={`${styles.streamer} ${live ? styles.streamerLive : ""}`} title={compact ? label : undefined} href={`https://www.twitch.tv/${encodeURIComponent(character.twitchChannel)}`} target="_blank" rel="noreferrer"
    aria-label={label}>
    <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M4 2 1 6v15h5v3l4-3h4l8-8V2H4zm16 10-4 4h-4l-3 3v-3H5V4h15v8zm-5-5h2v5h-2V7zm-5 0h2v5h-2V7z" /></svg>
    {live && <strong>{t("live")}</strong>}{!compact && <><span>{character.twitchChannel}</span><span aria-hidden="true">↗</span></>}
  </a>;
}

export function TwitchEditor({ character, onSaved }: { character: ForeverCharacter; onSaved: () => void }) {
  const t = useTranslations("forever");
  const [value, setValue] = useState(character.twitchChannel || ""), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(null);
  return <details className={styles.twitchEditor}><summary>{t("editTwitch")}</summary><form onSubmit={async (event) => {
    event.preventDefault(); setBusy(true); setError(null);
    try { await foreverApi(`admin/forever/characters/${character._id}/twitch`, "PATCH", { twitchChannel: value }); onSaved(); }
    catch (caught) { setError(caught); } finally { setBusy(false); }
  }}>
    <label htmlFor={`twitch-${character._id}`}>{t("twitchChannel")}</label>
    <div className={styles.formFields}><input id={`twitch-${character._id}`} className={styles.input} value={value} maxLength={100} onChange={(event) => setValue(event.target.value)} placeholder="twitch.tv/…" /><button className={styles.button} disabled={busy}>{t(busy ? "sending" : "save")}</button></div>
    <p>{t("clearTwitch")}</p>{error != null && <ForeverErrorMessage error={error} />}
  </form></details>;
}

// Match on names: retail/WCL class IDs are not Blizzard character class IDs.
const classColors: Record<string, string> = {
  Druid: "#FF7C0A", Hunter: "#AAD372", Mage: "#3FC7EB", Paladin: "#F48CBA", Priest: "#FFFFFF",
  Rogue: "#FFF468", Shaman: "#0070DD", Warlock: "#8788EE", Warrior: "#C69B6D",
};
// Shaman and Warlock are lifted just enough for small text on the blue surfaces; borders keep the standard colours.
const classTextColors: Record<string, string> = { ...classColors, Shaman: "#4FA3F3", Warlock: "#9596F3" };
export function classColor(name?: string) { return classTextColors[name || ""] || "#d5cbb5"; }
export const factionColors = { alliance: "#5794db", horde: "#c75750", unknown: "#b5be89" };
export function Portrait({ character }: { character: Pick<ForeverCharacter, "avatarUrl" | "className"> }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const knownClass = !!classColors[character.className || ""];
  const classIcon = knownClass ? `/icons/classicon_${character.className!.toLowerCase()}.jpg` : null;
  const avatar = character.avatarUrl && character.avatarUrl !== failedUrl ? character.avatarUrl : null;
  const src = avatar || classIcon;
  return <span className={styles.portrait} style={{ "--class-color": classColors[character.className || ""] || "#9e8d65" } as CSSProperties}>
    {src && <Image src={src} alt="" width={80} height={80} unoptimized onError={() => { if (avatar) setFailedUrl(avatar); }} />}
    {avatar && classIcon && <span className={styles.classBadge}><Image src={classIcon} alt="" width={18} height={18} /></span>}
  </span>;
}
export function Faction({ name }: { name?: string }) {
  const t = useTranslations("forever");
  if (name !== "Horde" && name !== "Alliance") return null;
  return <span className={styles.faction}><Image src={`/custom_components/${name.toLowerCase()}_circle.png`} width={16} height={16} alt="" />{t(`factions.${name.toLowerCase()}`)}</span>;
}

/** A faction crest with its name for screen readers and on hover. */
export function FactionIcon({ name }: { name?: string | null }) {
  const t = useTranslations("forever");
  if (name !== "Horde" && name !== "Alliance") return null;
  const label = t(`factions.${name.toLowerCase()}`);
  return <Image className={styles.factionIcon} src={`/custom_components/${name.toLowerCase()}_circle.png`} width={14} height={14} alt={label} title={label} />;
}

type TableCharacter = { name: string; avatarUrl?: string | null; className?: string | null; race?: string | null; spec?: ForeverSpec | null };
/** The character column of every character table: portrait and name, then main talent tree, class and race. */
export function CharacterIdentity({ character, href }: { character: TableCharacter; href: string | null }) {
  const className = character.className ?? undefined;
  const line = [[character.spec?.name, className].filter(Boolean).join(" "), character.race ? foreverRace(character.race) : ""].filter(Boolean).join(" · ");
  const body = <>
    <Portrait character={{ avatarUrl: character.avatarUrl ?? null, className }} />
    <span className={styles.identityText}>
      <span className={styles.name} style={{ color: classColor(className) }}>{character.name}</span>
      {line && <span className={styles.raceClass}><SpecIcon spec={character.spec} size={14} />{line}</span>}
    </span>
  </>;
  return href ? <Link className={styles.identity} href={href}>{body}</Link> : <span className={styles.identity}>{body}</span>;
}

/** The guild column of every character table: the guild's page, then its faction and ruleset. */
export function GuildColumn({ guild, faction, ruleset }: { guild?: { name: string; slug: string; region?: string } | null; faction?: string | null; ruleset?: string | null }) {
  return <>
    {guild ? <Link className={styles.guild} href={foreverGuildPath({ region: guild.region ?? "eu", slug: guild.slug })}>‹{guild.name}›</Link> : <span className={styles.guild}>—</span>}
    {(faction || ruleset) && <span className={styles.guildMeta}><FactionIcon name={faction} />{ruleset}</span>}
  </>;
}

/** Talent points per tree as the game writes them, such as 31/20/0, with the deepest tree brightest. */
export function TalentSplit({ talents }: { talents: ForeverBuild["talents"] | undefined }) {
  if (!talents) return <span className={styles.quiet}>—</span>;
  const deepest = Math.max(...talents);
  return <span className={styles.talentSplit}>{talents.map((points, index) => <Fragment key={index}>{index > 0 && "/"}
    <span data-deepest={points > 0 && points === deepest || undefined}>{points}</span></Fragment>)}</span>;
}

/** Primary professions as icon and skill, named on hover and for screen readers; a maxed skill shows in gold. */
export function ProfessionSkills({ professions }: { professions: ForeverBuild["professions"] | undefined }) {
  if (!professions?.length) return <span className={styles.quiet}>—</span>;
  return <span className={styles.professions}>{professions.map(profession =>
    <span key={profession.name} title={`${profession.name} ${profession.skill}/${profession.max}`} data-maxed={profession.skill >= profession.max || undefined}>
      {profession.icon && <Image src={profession.icon} width={20} height={20} alt="" unoptimized />}
      <span className={profession.icon ? "sr-only" : undefined}>{profession.name} </span>{profession.skill}
    </span>)}</span>;
}

export function ForeverDate({ value, compact = false }: { value?: string | null; compact?: boolean | "date" }) {
  if (!value) return <span>—</span>;
  return <time dateTime={value} title={formatForeverDate(value)}>{formatForeverDate(value, compact)}</time>;
}
export function ForeverUpdated({ value }: { value?: string | null }) {
  const t = useTranslations("forever"), now = useNow({ updateInterval: 30_000 });
  const age = foreverUpdateAge(value, now.getTime());
  if (!age || !value) return <span>—</span>;
  return <time dateTime={value} title={formatForeverDate(value)}>{t(`timeAgo.${age.unit}`, { count: age.count })}</time>;
}
export function ForeverErrorMessage({ error }: { error: unknown }) {
  const t = useTranslations("forever");
  const code = error instanceof ForeverApiError ? error.code : "unavailable";
  const key = ["invalid_url", "invalid_twitch", "rate_limited", "login_required", "not_found", "below_armory_level", "openai_not_configured"].includes(code) ? code : "unavailable";
  return <p role="alert" className="rounded-lg border border-red-800 bg-red-950/40 p-3 text-sm text-red-200">{t(`errors.${key}`)}</p>;
}
export function WorkerStatus({ worker, enabled }: { worker: ForeverWorker | null; enabled: boolean }) {
  const t = useTranslations("forever");
  return <div className="flex flex-wrap gap-x-6 gap-y-2 py-2 text-xs text-stone-400">
    <span>{!enabled ? t("workerPaused") : !worker?.lastTickAt ? t("workerWaiting") : t("workerLastSeen")} {enabled && <ForeverDate value={worker?.lastTickAt} />}</span>
    {worker?.errorCode && <span className="text-amber-200">{t("retryNotice")} <ForeverDate value={worker.nextRequestAt} /></span>}
  </div>;
}
export function CharacterForm({ admin = false, compact = false, onAdded }: { admin?: boolean; compact?: boolean; onAdded?: () => void }) {
  const t = useTranslations("forever"), { user, login, isLoading } = useAuth();
  const inputId = useId();
  const [url, setUrl] = useState(""), [busy, setBusy] = useState(false), [success, setSuccess] = useState(false), [error, setError] = useState<unknown>(null);
  const [twitchChannel, setTwitchChannel] = useState("");
  const [kind, setKind] = useState<"character" | "guild">("character");
  const title = admin ? "addTracking" : kind === "guild" ? "proposeGuildTitle" : "proposeTitle";
  const content = <div className={styles.formContents}>
    <div className={styles.suggestionHeading}>
      <label htmlFor={inputId}>{t(title)}</label>
      <div className={styles.suggestionKinds} role="group" aria-label={t("suggestionType")}>
        {(["character", "guild"] as const).map((value) => <button key={value} type="button" aria-pressed={kind === value} disabled={busy} onClick={() => { setKind(value); setUrl(""); setSuccess(false); setError(null); }}>{t(value)}</button>)}
      </div>
    </div>
    {!user ? <button className={buttonClass} disabled={isLoading} onClick={() => void login(`${window.location.pathname}${window.location.search}${window.location.hash}`).catch(setError)}>{t("login")}</button> :
      <form onSubmit={async (event) => {
        event.preventDefault(); setBusy(true); setError(null); setSuccess(false);
        try { await foreverApi(admin ? `admin/forever/${kind === "guild" ? "guilds" : "characters"}` : kind === "guild" ? "forever/guild-proposals" : "forever/proposals", "POST", { url, ...(admin && kind === "character" && twitchChannel.trim() ? { twitchChannel } : {}) }); setSuccess(true); setUrl(""); setTwitchChannel(""); onAdded?.(); }
        catch (caught) { setError(caught); } finally { setBusy(false); }
      }}>
        <div className={styles.formFields}>
          <input id={inputId} type="text" required maxLength={500} value={url} onChange={(event) => { setUrl(event.target.value); setSuccess(false); }} className={styles.input} placeholder={t(kind === "guild" ? "guildInput" : "characterInput")} />
          <button disabled={busy} className={buttonClass}>{t(busy ? "sending" : admin ? "add" : compact ? "send" : "propose")}</button>
        </div>
        {admin && kind === "character" && <div className={styles.optionalTwitch}><label htmlFor="forever-add-twitch">{t("twitchChannel")}</label><input id="forever-add-twitch" className={styles.input} value={twitchChannel} maxLength={100} onChange={(event) => setTwitchChannel(event.target.value)} placeholder="twitch.tv/…" /></div>}
      </form>}
    {success && <p role="status" className={styles.formSuccess}>{t(admin ? kind === "guild" ? "guildAdded" : "added" : "proposed")}</p>}
    {error != null && <div className="mt-3"><ForeverErrorMessage error={error} /></div>}
    </div>;
  if (compact) return <section className={styles.compactForm} aria-label={t(title)}>{content}</section>;
  return <details className={styles.form} open={!admin}><summary>{t(admin ? "addTracking" : "proposeTitle")}</summary>{content}</details>;
}
