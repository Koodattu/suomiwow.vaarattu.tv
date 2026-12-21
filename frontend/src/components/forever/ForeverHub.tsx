"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { FiArrowRight, FiBarChart2, FiShield, FiSmile, FiUser, FiUsers } from "react-icons/fi";
import { foreverCharacterPath } from "@/lib/forever-api";
import { foreverHubOptions, type ForeverHubData } from "@/lib/forever-queries";
import { classColor, ForeverErrorMessage, ForeverUpdated, Portrait, Skeleton, SkeletonLines } from "@/components/forever/ForeverShared";
import { GuildBadge, RaidIcon, SpecIcon } from "@/components/forever/ForeverIcons";
import { BossCount, BossIcons, guildBosses, RaidOpens, raidStatus } from "@/components/forever/ForeverRaidParts";
import ForeverHeader from "@/components/forever/ForeverHeader";
import styles from "@/components/forever/hub.module.css";
import world from "@/components/forever/forever.module.css";

const figures = [
  { to: "characters", icon: FiUser, field: "characters", unit: "hub.trackedUnit" },
  { to: "guilds", icon: FiUsers, field: "guilds", unit: "hub.guildUnit" },
  { to: "analytics", icon: FiBarChart2, field: "levelsGained24h", unit: "hub.levelsUnit" },
] as const;

/** Forever at a glance. Each figure opens the section it comes from. */
function Glance({ data }: { data: ForeverHubData | undefined }) {
  const t = useTranslations("forever"), format = useFormatter(), kill = data?.latestRaidKill;
  return <ul className={styles.glance}>
    {figures.map(({ to, icon: Icon, field, unit }) => <li key={to}><Link href={`/forever/${to}`}>
      <Icon aria-hidden="true" />
      <strong>{data ? format.number(data[field]) : <Skeleton width="3em" />}</strong>
      <small>{t(unit, { count: data?.[field] ?? 0 })}</small>
    </Link></li>)}
    {(!data || kill) && <li data-wide><Link href="/forever/raids">
      <FiShield aria-hidden="true" />
      <strong>{kill ? kill.boss : <Skeleton width="8em" />}</strong>
      <small>{t("hub.latestKillLabel")}{kill && <> · {kill.guild} · <ForeverUpdated value={kill.at} /></>}</small>
    </Link></li>}
    {(!data || data.featuredName) && <li data-wide><Link href="/forever/namegame">
      <FiSmile aria-hidden="true" />
      <strong>{data ? data.featuredName : <Skeleton width="8em" />}</strong>
      <small>{t("hub.topNameLabel")}</small>
    </Link></li>}
  </ul>;
}

function RaidRace({ raids }: { raids: ForeverHubData["raids"] }) {
  const t = useTranslations("forever"), now = useNow({ updateInterval: 60_000 });
  return <ul className={styles.raids}>{raids.map(raid => {
    const bosses = raid.leader && guildBosses(raid.leader.bosses);
    return <li key={raid.key} data-raid={raid.key}>
      <RaidIcon icon={raid.icon} size={52} />
      <Link className={styles.raidText} href={`/forever/raids?raid=${encodeURIComponent(raid.key)}`}>
        <strong>{raid.instance}</strong>
        <small>{[raid.size ? t("raids.players", { count: raid.size }) : null, t("raids.bossCount", { count: raid.bossCount })].filter(Boolean).join(" · ")}</small>
      </Link>
      <span className={styles.raidState}>
        {raid.leader && bosses ? <>
          <span className={styles.leader}><GuildBadge crest={raid.leader.guild.crest} faction={raid.leader.guild.faction} size={24} />{raid.leader.guild.name}</span>
          <BossCount bosses={bosses} />
        </> : raid.opensAt && raidStatus(raid, now.getTime()) === "upcoming" ? <RaidOpens opensAt={raid.opensAt} />
          : <small>{t("raids.noKillsShort")}</small>}
      </span>
      {bosses && <BossIcons bosses={bosses} size={24} />}
  </li>; })}</ul>;
}

export default function ForeverHub() {
  const t = useTranslations("forever"), format = useFormatter();
  const query = useQuery(foreverHubOptions());
  const data = query.data;
  return <div className={world.world}><div className={styles.shell}>
    <ForeverHeader title={t("brand")} />

    {query.isError && <div className={styles.error}><ForeverErrorMessage error={query.error} />
      <button type="button" className={world.button} onClick={() => void query.refetch()}>{t("progress.tryAgain")}</button></div>}

    <Glance data={data} />

    {data && data.raids.length > 0 && <section aria-labelledby="forever-raid-race">
      <div className={styles.heading}><h2 id="forever-raid-race">{t("hub.raidRace")}</h2>
        <Link className={styles.more} href="/forever/raids">{t("hub.allRaids")} <FiArrowRight aria-hidden="true" /></Link></div>
      <RaidRace raids={data.raids} />
    </section>}

    <div className={styles.columns}>
      <section aria-labelledby="forever-milestones">
        <div className={styles.heading}><h2 id="forever-milestones">{t("hub.milestones")}</h2>
          <Link className={styles.more} href="/forever/characters">{t("hub.leaderboard")} <FiArrowRight aria-hidden="true" /></Link>
        </div>
        {!data && !query.isError && <><p role="status" className="sr-only">{t("loading")}</p><SkeletonLines lines={6} /></>}
        {data && (data.milestones.length ? <ul className={styles.people}>{data.milestones.map(character =>
          <li key={character.slug}><Link href={foreverCharacterPath(character.slug)}>
            <Portrait character={character} />
            <span className={styles.personText}><strong style={{ color: classColor(character.className) }}>{character.name}</strong>
              <small><ForeverUpdated value={character.observedAt} /></small></span>
          </Link></li>)}</ul> : <p className={styles.quiet}>{t("hub.noMilestones")}</p>)}
      </section>
      <section aria-labelledby="forever-geared">
        <div className={styles.heading}><h2 id="forever-geared">{t("hub.bestGeared")}</h2>
          <Link className={styles.more} href="/forever/characters?board=itemLevel">{t("records.title")} <FiArrowRight aria-hidden="true" /></Link>
        </div>
        {data && (data.topGeared.length ? <ol className={styles.people}>{data.topGeared.map(character =>
          <li key={character.slug}><Link href={foreverCharacterPath(character.slug)}>
            <Portrait character={{ avatarUrl: character.avatarUrl, className: character.className ?? undefined }} />
            <span className={styles.personText}><strong style={{ color: classColor(character.className ?? undefined) }}>{character.name}</strong>
              <small><SpecIcon spec={character.spec} size={14} />{[character.spec?.name, character.className].filter(Boolean).join(" ")}{character.guild ? ` · ‹${character.guild.name}›` : ""}</small></span>
            <b>{format.number(character.itemLevel, { maximumFractionDigits: 1 })}</b>
          </Link></li>)}</ol> : <p className={styles.quiet}>{t("hub.recordsSoon")}</p>)}
      </section>
    </div>
  </div></div>;
}
