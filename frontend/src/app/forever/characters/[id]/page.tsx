"use client";

import { Suspense, use, useEffect, type CSSProperties } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import ForeverHeader from "@/components/forever/ForeverHeader";
import { foreverCharacterPath, foreverGuildPath, foreverRace, foreverRouteIdentity, mainSpec, type ForeverCharacter, type ForeverProfile } from "@/lib/forever-api";
import { CharacterDetails, useForeverCharacter } from "@/components/forever/ForeverCharacterDetails";
import { classColor, Faction, ForeverDate, ForeverErrorMessage, Portrait, StreamerLink } from "@/components/forever/ForeverShared";
import { GuildBadge, SpecIcon } from "@/components/forever/ForeverIcons";
import { ProfileAchievements, ProfileGear, ProfileProfessions, ProfileRaids, ProfileRecords, ProfileTalents, RecordRanks, TalentSplit } from "@/components/forever/ForeverProfile";
import styles from "@/components/forever/forever.module.css";
import profileStyles from "@/components/forever/profile.module.css";

const TABS = ["overview", "raids", "talents", "professions", "achievements", "statistics", "journey"] as const;
type Tab = typeof TABS[number];

/** Identity, quick links and key numbers. */
function Hero({ character }: { character: ForeverCharacter }) {
  const t = useTranslations("forever"), format = useFormatter();
  const profile = character.profile;
  const spec = profile ? mainSpec(profile.specs) : null;
  const stats = [
    { label: t("profile.itemLevel"), value: profile?.itemLevel ? format.number(profile.itemLevel.average, { maximumFractionDigits: 1 }) : null,
      note: profile?.itemLevel?.unknown ? t("profile.itemLevelPartial", { count: profile.itemLevel.unknown }) : null },
    { label: t("profile.epicsEquipped"), value: profile?.records ? format.number(profile.records.epicsEquipped ?? 0) : null },
    { label: t("profile.honorableKills"), value: profile?.honorableKills != null ? format.number(profile.honorableKills) : null,
      note: profile?.pvpRank ? t("profile.pvpRank", { rank: profile.pvpRank }) : null },
    { label: t("profile.achievements"), value: profile?.statsFetchedAt ? format.number(profile.achievementCount) : null },
  ];
  return <header className={profileStyles.hero}>
    <div className={profileStyles.identity}>
      <Portrait character={character} />
      <div>
        <h2 id="forever-character-name" style={{ color: classColor(character.className) }}>{character.name || character.slug}</h2>
        <p className={profileStyles.line}><strong>{character.level ?? "—"}</strong> {foreverRace(character.race)}
          {spec && <span className={profileStyles.spec}><SpecIcon spec={spec} size={18} />{spec.name}</span>} {character.className}</p>
        <div className={profileStyles.meta}>
          {character.guild?.name && <Link className={profileStyles.guild} href={foreverGuildPath(character.guild)}>
            <GuildBadge crest={character.guildCrest} faction={character.faction} size={22} />‹{character.guild.name}›</Link>}
          <Faction name={character.faction} />{character.ruleset && <span>{character.ruleset}</span>}<StreamerLink character={character} />
        </div>
      </div>
    </div>
    <div className={profileStyles.actions}>
      {character.armoryUrl && <a className={styles.button} href={character.armoryUrl} target="_blank" rel="noreferrer">{t("openArmory")}</a>}
    </div>
    <dl className={profileStyles.heroStats}>{stats.map(stat => <div key={stat.label}>
      <dt>{stat.label}</dt><dd>{stat.value ?? "—"}</dd>{stat.note && <small>{stat.note}</small>}
    </div>)}</dl>
  </header>;
}

function Overview({ character, profile }: { character: ForeverCharacter; profile: ForeverProfile }) {
  const t = useTranslations("forever.profile");
  return <div className={profileStyles.overview}>
    <section className={profileStyles.stage} aria-label={t("gear")}><ProfileGear profile={profile} classColor={classColor(character.className)} /></section>
    <aside className={profileStyles.glance}>
      {!!character.ranks?.length && <section className={profileStyles.panel}><h3>{t("recordRanks")}</h3><RecordRanks character={character} /></section>}
      <section className={profileStyles.panel}><h3>{t("talents")}</h3><TalentSplit profile={profile} /></section>
      <section className={profileStyles.panel}><h3>{t("raids")}</h3><ProfileRaids profile={profile} compact /></section>
      <section className={profileStyles.panel}><h3>{t("professions")}</h3><ProfileProfessions profile={profile} compact /></section>
    </aside>
  </div>;
}

function Profile({ character }: { character: ForeverCharacter }) {
  const t = useTranslations("forever"), params = useSearchParams(), pathname = usePathname();
  const profile = character.profile;
  const available: Tab[] = profile ? [...TABS] : ["journey"];
  const requested = params.get("tab") as Tab | null;
  const tab: Tab = requested && available.includes(requested) ? requested : available[0];
  const label: Record<Tab, string> = { overview: t("profile.overview"), raids: t("profile.raids"), talents: t("profile.talents"),
    professions: t("profile.professions"), achievements: t("profile.achievements"), statistics: t("profile.statistics"), journey: t("profile.journey") };
  const href = (key: Tab) => key === available[0] ? pathname : `${pathname}?tab=${key}`;
  return <>
    {available.length > 1 && <nav className={profileStyles.tabs} aria-label={t("profile.sections")}>
      {available.map(key => <Link key={key} href={href(key)} scroll={false} replace aria-current={key === tab ? "page" : undefined}>{label[key]}</Link>)}
    </nav>}
    {!profile && <p className={profileStyles.notice}>{t("profile.noProfile")}</p>}
    <div className={profileStyles.tabPanel}>
      {profile && tab === "overview" && <Overview character={character} profile={profile} />}
      {profile && tab === "raids" && <section className={profileStyles.panel}><ProfileRaids profile={profile} /></section>}
      {profile && tab === "talents" && <section className={profileStyles.panel}><ProfileTalents profile={profile} /></section>}
      {profile && tab === "professions" && <section className={profileStyles.panel}><ProfileProfessions profile={profile} /></section>}
      {profile && tab === "achievements" && <section className={profileStyles.panel}>
        <h3>{t("profile.achievementCount", { count: profile.achievementCount })}</h3><ProfileAchievements profile={profile} /></section>}
      {profile && tab === "statistics" && <div className={profileStyles.statistics}>
        <section className={profileStyles.panel}><h3>{t("profile.recordRanks")}</h3><RecordRanks character={character} /></section>
        <section className={profileStyles.panel}><h3>{t("profile.statistics")}</h3><ProfileRecords profile={profile} /></section>
      </div>}
      {tab === "journey" && <section className={styles.board}><CharacterDetails key={character._id} character={character} showCharacterLink={false} /></section>}
    </div>
    {profile && <p className={profileStyles.sources}>
      <span>{t("profile.armoryData")} <ForeverDate value={profile.armoryFetchedAt} /></span>
      <span>{t("profile.statsData")} <ForeverDate value={profile.statsFetchedAt} /></span>
    </p>}
  </>;
}

export default function ForeverCharacterPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: segment } = use(params), t = useTranslations("forever"), router = useRouter();
  const id = foreverRouteIdentity(segment);
  const query = useForeverCharacter(id), character = query.data;
  useEffect(() => {
    if (character?.region === "eu" && id !== character.slug) router.replace(`${foreverCharacterPath(character)}${window.location.search}`, { scroll: false });
  }, [character, id, router]);
  return <div className={styles.world}><div className={styles.shell}>
    <ForeverHeader title={t("profile.title")} current="leveling" />
    {query.isPending && <p className={styles.detailsLoading} role="status">{t("loading")}</p>}
    {query.error && <ForeverErrorMessage error={query.error} />}
    {character && <article className={profileStyles.page} aria-labelledby="forever-character-name" style={{ "--class-color": classColor(character.className) } as CSSProperties}>
      <Hero character={character} />
      <Suspense fallback={<p className={styles.detailsLoading} role="status">{t("loading")}</p>}><Profile character={character} /></Suspense>
    </article>}
  </div></div>;
}
