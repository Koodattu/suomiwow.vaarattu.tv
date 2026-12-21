"use client";

import { usePageOutcome } from "@/components/ProductAnalytics";

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import type { IconType } from "react-icons";
import { FiAward, FiBarChart2, FiCheckCircle, FiChevronDown, FiShield, FiStar, FiTool, FiTrendingUp, FiUser, FiUsers } from "react-icons/fi";
import ForeverHeader from "@/components/forever/ForeverHeader";
import { foreverCharacterPath, foreverGuildPath, foreverRace, foreverRaiderIoUrl, foreverRouteIdentity, foreverWarcraftLogsCharacterUrl, mainSpec, type ForeverCharacter } from "@/lib/forever-api";
import { CharacterDetails, useForeverCharacter } from "@/components/forever/ForeverCharacterDetails";
import { classColor, Faction, ForeverErrorMessage, Portrait, Skeleton, SkeletonLines, StreamerLink, useCurrentTabInView } from "@/components/forever/ForeverShared";
import { ProfileFreshness } from "@/components/forever/ForeverFreshness";
import { GuildBadge, SpecIcon } from "@/components/forever/ForeverIcons";
import { ProfileAchievements, ProfileGear, ProfileProfessions, ProfileRaids, ProfileRecords, ProfileTalents, RecordRanks, TalentSplit } from "@/components/forever/ForeverProfile";
import styles from "@/components/forever/forever.module.css";
import profileStyles from "@/components/forever/profile.module.css";

type Section = { key: string; label: string; icon: IconType };
type Span = "third" | "twoThirds" | "full";
type TileSection = Section & { span: Span; title?: string; aside?: () => ReactNode; content: () => ReactNode };
const sectionId = (key: string) => `forever-${key}`;
// Older links opened a tab; they now scroll to the matching section.
const LEGACY_TABS: Record<string, string> = { overview: "gear", raids: "raids", talents: "talents", professions: "professions",
  achievements: "achievements", statistics: "statistics", journey: "journey" };

/** Name, identity line, data age, key numbers and outbound links in one slim bar above the paperdoll.
 * While loading it shows what is already known and placeholders for the rest. */
function HeroBar({ character, loading }: { character: ForeverCharacter; loading: boolean }) {
  const t = useTranslations("forever"), format = useFormatter();
  const profile = character.profile;
  const spec = profile ? mainSpec(profile.specs) : null;
  const raiderIo = foreverRaiderIoUrl("characters", character), warcraftLogs = foreverWarcraftLogsCharacterUrl(character);
  const stats = [
    { label: t("profile.itemLevel"), value: profile?.itemLevel ? format.number(profile.itemLevel.average, { maximumFractionDigits: 1 }) : null,
      note: profile?.itemLevel?.unknown ? t("profile.itemLevelPartial", { count: profile.itemLevel.unknown }) : undefined },
    { label: t("profile.epicsEquipped"), value: profile?.records ? format.number(profile.records.epicsEquipped ?? 0) : null },
    { label: t("profile.honorableKills"), value: profile?.honorableKills != null ? format.number(profile.honorableKills) : null,
      note: profile?.pvpRank ? t("profile.pvpRank", { rank: profile.pvpRank }) : undefined },
    { label: t("profile.achievements"), value: profile?.statsFetchedAt ? format.number(profile.achievementCount) : null },
  ];
  return <header className={profileStyles.heroBar}>
    <Portrait character={character} />
    <div className={profileStyles.nameBlock}>
      <h2 id="forever-character-name" style={{ color: classColor(character.className) }}>{character.name || (loading ? <Skeleton width="7em" /> : character.slug)}</h2>
      {loading && !character.className ? <div className={profileStyles.line}><Skeleton width="16em" /></div> : <div className={profileStyles.line}>
        <strong>{character.level ?? "—"}</strong> {foreverRace(character.race)}
        {spec ? <span className={profileStyles.spec}><SpecIcon spec={spec} size={16} />{spec.name}</span> : loading && <Skeleton width="5em" />} {character.className}
        {character.guild?.name && <Link className={profileStyles.guild} href={foreverGuildPath(character.guild)}>
          <GuildBadge crest={character.guildCrest} faction={character.faction} size={20} />‹{character.guild.name}›</Link>}
      </div>}
      <div className={profileStyles.meta}><Faction name={character.faction} />{character.ruleset && <span>{character.ruleset}</span>}<StreamerLink character={character} />
        <AltsMenu key={character._id} alts={character.alts ?? []} /></div>
    </div>
    {!loading && <ProfileFreshness character={character} />}
    <dl className={profileStyles.quickStats}>{stats.map(stat => <div key={stat.label} title={stat.note}>
      <dt>{stat.label}</dt><dd>{stat.value ?? (loading ? <Skeleton width="2.5em" /> : "—")}</dd>
    </div>)}</dl>
    <nav className={profileStyles.links} aria-label={t("profile.elsewhere")}>
      {character.armoryUrl && <a href={character.armoryUrl} target="_blank" rel="noreferrer" aria-label={t("profile.openArmory")} title={t("profile.openArmory")}>
        <Image src="/wow_logo.png" alt="" width={28} height={28} />
      </a>}
      {warcraftLogs && <a href={warcraftLogs} target="_blank" rel="noreferrer" aria-label={t("profile.openWarcraftLogs")} title={t("profile.openWarcraftLogs")}>
        <Image src="/wcl-logo.png" alt="" width={28} height={28} />
      </a>}
      {raiderIo && <a href={raiderIo} target="_blank" rel="noreferrer" aria-label={t("profile.openRaiderIo")} title={t("profile.openRaiderIo")}>
        <Image src="/raiderio-logo.png" alt="" width={28} height={28} />
      </a>}
    </nav>
  </header>;
}

/** The other characters of this character's account, in a list under a button. Clicking outside or pressing Escape closes it. */
function AltsMenu({ alts }: { alts: NonNullable<ForeverCharacter["alts"]> }) {
  const t = useTranslations("forever.profile");
  const [open, setOpen] = useState(false), id = useId();
  const root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeOnEscape);
    return () => { document.removeEventListener("pointerdown", closeOutside); window.removeEventListener("keydown", closeOnEscape); };
  }, [open]);
  if (!alts.length) return null;
  // The visible name stays the button's name; the full sentence is its tooltip and description.
  const label = t("altsLabel", { count: alts.length });
  return <div ref={root} className={profileStyles.alts}>
    <button ref={button} type="button" className={profileStyles.altsTrigger} aria-expanded={open} aria-controls={id} title={label}
      onClick={() => setOpen(value => !value)}>
      <FiUsers aria-hidden="true" />{t("alts")} <span className={profileStyles.altsCount}>{alts.length}</span><FiChevronDown aria-hidden="true" />
    </button>
    <ul id={id} className={profileStyles.altsPanel} hidden={!open}>{alts.map(alt => <li key={alt._id}>
      <Link href={foreverCharacterPath(alt)}>
        <Portrait character={alt} />
        <span className={profileStyles.altText}>
          <strong style={{ color: classColor(alt.className) }}>{alt.name ?? alt.slug}</strong>
          <span>{alt.level ?? "—"} {foreverRace(alt.race)} {alt.className}</span>
          {alt.guild?.name && <span>‹{alt.guild.name}›</span>}
        </span>
      </Link>
    </li>)}</ul>
  </div>;
}

/** Highlights the rail entry of the section currently in view. */
function useActiveSection(keys: string[]) {
  const [active, setActive] = useState(keys[0]);
  const list = keys.join(",");
  useEffect(() => {
    const visible = new Map<string, boolean>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) visible.set(entry.target.id, entry.isIntersecting);
      const first = list.split(",").find(key => visible.get(sectionId(key)));
      if (first) setActive(first);
    }, { rootMargin: "-20% 0px -65% 0px" });
    for (const key of list.split(",")) { const element = document.getElementById(sectionId(key)); if (element) observer.observe(element); }
    return () => observer.disconnect();
  }, [list]);
  return active;
}

function Rail({ sections }: { sections: Section[] }) {
  const t = useTranslations("forever.profile");
  const active = useActiveSection(sections.map(section => section.key));
  const jump = (key: string) => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(sectionId(key))?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    window.history.replaceState(null, "", `#${sectionId(key)}`);
  };
  const strip = useCurrentTabInView<HTMLUListElement>(active);
  return <nav className={profileStyles.rail} aria-label={t("sections")}><ul ref={strip}>{sections.map(({ key, label, icon: Icon }) => <li key={key}>
    <a href={`#${sectionId(key)}`} aria-current={active === key ? "location" : undefined} onClick={event => { event.preventDefault(); jump(key); }}>
      <Icon aria-hidden="true" /><span>{label}</span>
    </a>
  </li>)}</ul></nav>;
}

/** A bento tile. `label` names a tile whose content brings its own heading; `aside` sits at the end of the heading row. */
function Tile({ id, title, label, span, aside, children }: { id: string; title?: string; label?: string; span: Span; aside?: ReactNode; children: ReactNode }) {
  return <section id={sectionId(id)} className={profileStyles.tile} data-span={span} aria-label={label} aria-labelledby={title ? `${sectionId(id)}-title` : undefined}>
    {title && <header className={profileStyles.tileHead}><h3 id={`${sectionId(id)}-title`}>{title}</h3>{aside}</header>}{children}
  </section>;
}

function Profile({ character, loading }: { character: ForeverCharacter; loading: boolean }) {
  const t = useTranslations("forever");
  const profile = character.profile ?? undefined;
  // Until the profile arrives, assume one exists, with record ranks from level 40 where the record boards start.
  const hasProfile = loading || !!profile;
  const ranked = loading ? (character.level ?? 60) >= 40 : !!character.ranks?.length || !!character.level60;
  // One list drives the rail, the tiles and their loading placeholders, so all three follow layout changes.
  const tiles: TileSection[] = hasProfile ? [
    ...(ranked ? [{ key: "records", label: t("profile.recordRanks"), icon: FiAward, span: "third" as const, content: () => <RecordRanks character={character} /> }] : []),
    { key: "raids", label: t("profile.raids"), icon: FiShield, span: ranked ? "twoThirds" : "full", content: () => <ProfileRaids profile={profile!} /> },
    { key: "talents", label: t("profile.talents"), icon: FiStar, span: "twoThirds", aside: () => <TalentSplit profile={profile!} />, content: () => <ProfileTalents profile={profile!} characterClass={character.className} /> },
    { key: "professions", label: t("profile.professions"), icon: FiTool, span: "third", content: () => <ProfileProfessions profile={profile!} /> },
    { key: "achievements", label: t("profile.achievements"), icon: FiCheckCircle, span: "twoThirds",
      title: profile ? t("profile.achievementCount", { count: profile.achievementCount }) : undefined, content: () => <ProfileAchievements profile={profile!} /> },
    { key: "statistics", label: t("profile.statistics"), icon: FiBarChart2, span: "third", content: () => <ProfileRecords profile={profile!} /> },
  ] : [];
  const sections: Section[] = [
    ...(hasProfile ? [{ key: "gear", label: t("profile.gear"), icon: FiUser }] : []),
    ...tiles,
    { key: "journey", label: t("profile.journey"), icon: FiTrendingUp },
  ];
  useEffect(() => {
    if (loading) return;
    const legacy = LEGACY_TABS[new URLSearchParams(window.location.search).get("tab") ?? ""];
    const target = legacy ? sectionId(legacy) : window.location.hash.slice(1);
    if (target) document.getElementById(target)?.scrollIntoView({ block: "start" });
  }, [loading]);
  return <div className={profileStyles.layout}>
    <Rail sections={sections} />
    <div className={profileStyles.main}>
      <section id={sectionId("gear")} className={profileStyles.hero} aria-labelledby="forever-character-name">
        <HeroBar character={character} loading={loading} />
        {hasProfile ? <ProfileGear profile={profile} /> : <p className={profileStyles.notice}>{t("profile.noProfile")}</p>}
      </section>
      <div className={profileStyles.bento}>
        {tiles.map(tile => <Tile key={tile.key} id={tile.key} title={tile.title ?? tile.label} span={tile.span} aside={loading ? null : tile.aside?.()}>{loading ? <SkeletonLines /> : tile.content()}</Tile>)}
        <Tile id="journey" label={t("profile.journey")} span="full">{loading ? <SkeletonLines lines={6} /> : <CharacterDetails key={character._id} character={character} />}</Tile>
      </div>
    </div>
  </div>;
}

export default function ForeverCharacterProfile({ segment }: { segment: string }) {
  const t = useTranslations("forever"), router = useRouter(), client = useQueryClient();
  const id = foreverRouteIdentity(segment);
  const query = useForeverCharacter(id);
  // Placeholder data is what a list already knew; the page renders its real layout around it until the profile arrives.
  const loading = query.isPending || query.isPlaceholderData;
  const character = query.data ?? (loading ? { _id: id, region: "eu", slug: id } : undefined);
  const loaded = query.isPlaceholderData ? undefined : query.data;
  usePageOutcome({ surface: "forever_character", profileKey: loaded?._id,
    status: loading || (loaded?.region === "eu" && id !== loaded.slug) ? "loading" : loaded ? "ready" : "failed" });
  useEffect(() => {
    if (loaded?.region !== "eu" || id === loaded.slug) return;
    // The canonical address opens from what was just loaded instead of fetching it again.
    client.setQueryData(["forever", "character", loaded.slug], loaded);
    router.replace(`${foreverCharacterPath(loaded)}${window.location.search}${window.location.hash}`, { scroll: false });
  }, [loaded, id, router, client]);
  return <div className={styles.world}><div className={styles.shell}>
    <ForeverHeader title={t("profile.title")} />
    <p className="sr-only" role="status">{loading ? t("loading") : ""}</p>
    {query.error && <ForeverErrorMessage error={query.error} />}
    {character && <article className={profileStyles.page} aria-busy={loading} style={{ "--class-color": classColor(character.className) } as CSSProperties}>
      <Profile character={character} loading={loading} />
    </article>}
  </div></div>;
}
