"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { FiArrowRight, FiBarChart2, FiShield, FiSmile, FiUser, FiUsers } from "react-icons/fi";
import { foreverCharacterPath } from "@/lib/forever-api";
import { foreverHubOptions, type ForeverHubData } from "@/lib/forever-queries";
import { classColor, ForeverDate, ForeverErrorMessage, Portrait } from "@/components/forever/ForeverShared";
import { GuildBadge, RaidIcon, SpecIcon } from "@/components/forever/ForeverIcons";
import { BossCount, BossIcons, guildBosses, RaidOpens, raidStatus } from "@/components/forever/ForeverRaidParts";
import ForeverHeader from "@/components/forever/ForeverHeader";
import styles from "@/components/forever/hub.module.css";
import world from "@/components/forever/forever.module.css";

// Same order as the section navigation.
const destinations = [
  { to: "characters", title: "charactersPage", description: "hub.charactersDescription", icon: FiUser, field: "characters", unit: "hub.trackedUnit" },
  { to: "guilds", title: "guilds.title", description: "guilds.description", icon: FiUsers, field: "guilds", unit: "hub.guildUnit" },
  { to: "raids", title: "raids.title", description: "hub.raidsDescription", icon: FiShield, field: null, unit: null },
  { to: "analytics", title: "analytics.title", description: "analytics.hubDescription", icon: FiBarChart2, field: "levelsGained24h", unit: "hub.levelsUnit" },
  { to: "namegame", title: "namegame.title", description: "namegame.description", icon: FiSmile, field: null, unit: null },
] as const;

function RaidRace({ raids }: { raids: ForeverHubData["raids"] }) {
  const t = useTranslations("forever"), now = useNow({ updateInterval: 60_000 });
  return <ul className={styles.raids}>{raids.map(raid => {
    const bosses = raid.leader && guildBosses(raid.leader.bosses);
    return <li key={raid.key} data-raid={raid.key}>
    <Link href={`/forever/raids?raid=${encodeURIComponent(raid.key)}`}>
      <RaidIcon icon={raid.icon} size={52} />
      <span className={styles.raidText}>
        <strong>{raid.instance}</strong>
        <small>{[raid.size ? t("raids.players", { count: raid.size }) : null, t("raids.bossCount", { count: raid.bossCount })].filter(Boolean).join(" · ")}</small>
      </span>
      <span className={styles.raidState}>
        {raid.leader && bosses ? <>
          <span className={styles.leader}><GuildBadge crest={raid.leader.guild.crest} faction={raid.leader.guild.faction} size={24} />{raid.leader.guild.name}</span>
          <BossCount bosses={bosses} />
        </> : raid.opensAt && raidStatus(raid, now.getTime()) === "upcoming" ? <RaidOpens opensAt={raid.opensAt} />
          : <small>{t("raids.noKillsShort")}</small>}
      </span>
      {bosses && <BossIcons bosses={bosses} size={24} />}
    </Link>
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

    {data && data.raids.length > 0 && <section aria-labelledby="forever-raid-race">
      <div className={styles.heading}><h2 id="forever-raid-race">{t("hub.raidRace")}</h2>
        <Link className={styles.more} href="/forever/raids">{t("hub.allRaids")} <FiArrowRight aria-hidden="true" /></Link></div>
      <RaidRace raids={data.raids} />
    </section>}

    <nav aria-labelledby="forever-explore">
      <div className={styles.heading}><h2 id="forever-explore">{t("hub.explore")}</h2>
        {data && <small>{t("checked")} <ForeverDate value={data.generatedAt} /></small>}
      </div>
      <ul className={styles.shortcuts}>{destinations.map(({ to, title, description, icon: Icon, field, unit }) =>
        <li key={title}><Link href={`/forever/${to}`}>
          <div className={styles.cardTitle}><span className={styles.cardIcon}><Icon aria-hidden="true" /></span><strong>{t(title)}</strong><FiArrowRight aria-hidden="true" /></div>
          <p>{t(description)}</p>
          <div className={styles.metric}>{field && unit
            ? <><strong>{data ? format.number(data[field]) : "—"}</strong><span>{t(unit, { count: data?.[field] ?? 0 })}</span></>
            : to === "raids" ? data?.latestRaidKill
              ? <><span>{t("hub.latestKillLabel")}</span><strong className={styles.metricName}>{data.latestRaidKill.boss} · {data.latestRaidKill.guild}</strong></>
              : <span>{t("hub.raidsSoon")}</span>
            : data?.featuredName
              ? <><span>{t("hub.topNameLabel")}</span><strong className={styles.metricName}>{data.featuredName}</strong></>
              : <strong>—</strong>}
          </div>
        </Link></li>)}</ul>
    </nav>

    <div className={styles.columns}>
      <section aria-labelledby="forever-milestones">
        <div className={styles.heading}><h2 id="forever-milestones">{t("hub.milestones")}</h2>
          <Link className={styles.more} href="/forever/characters">{t("hub.leaderboard")} <FiArrowRight aria-hidden="true" /></Link>
        </div>
        {!data && !query.isError && <p role="status" className={styles.quiet}>{t("loading")}</p>}
        {data && (data.milestones.length ? <ul className={styles.people}>{data.milestones.map(character =>
          <li key={character.slug}><Link href={foreverCharacterPath(character.slug)}>
            <Portrait character={character} />
            <span className={styles.personText}><strong style={{ color: classColor(character.className) }}>{character.name}</strong>
              <small>{t("hub.observed")} <ForeverDate value={character.observedAt} compact /></small></span>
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
