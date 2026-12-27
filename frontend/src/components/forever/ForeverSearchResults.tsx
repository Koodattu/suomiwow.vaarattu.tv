"use client";

import { useJourney, usePageOutcome } from "@/components/ProductAnalytics";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { foreverGuildPath } from "@/lib/forever-api";
import { foreverSearchOptions, RESULTS_LIMIT, searchCharacterPath } from "@/lib/forever-search";
import { CharacterForm, classColor, Faction, ForeverErrorMessage, Portrait, Section } from "./ForeverShared";
import { GuildBadge } from "./ForeverIcons";
import world from "./forever.module.css";
import styles from "./search.module.css";

/** Every character and guild matching the search, up to the first 50 of each. */
export default function ForeverSearchResults({ term }: { term: string }) {
  const t = useTranslations("forever"), format = useFormatter();
  const query = useQuery({ ...foreverSearchOptions(term, RESULTS_LIMIT), enabled: Boolean(term) });
  const data = term ? query.data : undefined;
  const total = data ? data.totals.characters + data.totals.guilds : 0;
  const journey = useJourney();
  usePageOutcome({ surface: "search", query: term, count: total,
    status: query.isError ? "failed" : !data ? "loading" : total ? "ready" : "empty" });
  return <div className={world.world}><div className={world.shell}>
    <header className={styles.resultsTitle}><h1>{t("search.title")}</h1>{term && <p>“{term}”</p>}</header>
    {!term && <p className={styles.note}>{t("hub.search")}</p>}
    {term && query.isPending && <p className={world.empty} role="status">{t("loading")}</p>}
    {query.isError && <div className={styles.error}><ForeverErrorMessage error={query.error} />
      <button type="button" className={world.button} onClick={() => void query.refetch()}>{t("progress.tryAgain")}</button></div>}
    {data && !total && <div className={styles.none}>
      <p role="status">{t("hub.noMatches")}</p>
      <div className={styles.suggestPanel}><CharacterForm compact /></div>
    </div>}
    {data && total > 0 && <div className={styles.groups}>
      <p className="sr-only" role="status">{t("hub.matchCount", { count: total })}</p>
      {data.characters.length > 0 && <Section bare title={t("charactersPage")} aside={<small>{format.number(data.totals.characters)}</small>}><div className={world.board}>
        <ul className={styles.list}>{data.characters.map(character => <li key={character.id}><Link href={searchCharacterPath(character)} onNavigate={() => journey?.foreverSelect(searchCharacterPath(character), "results")}>
          <Portrait character={{ avatarUrl: character.avatarUrl, className: character.className ?? undefined }} />
          <span className={styles.text}><strong style={{ color: classColor(character.className ?? undefined) }}>{character.name}</strong>
            <small>{[character.className, character.guild && `‹${character.guild}›`].filter(Boolean).join(" · ")}</small></span>
          <span className={styles.aside}>{t("levelValue", { level: character.level ?? "—" })}</span>
        </Link></li>)}</ul>
        {data.totals.characters > data.characters.length && <p className={styles.note}>{t("search.refine", { shown: data.characters.length })}</p>}
      </div></Section>}
      {data.guilds.length > 0 && <Section bare title={t("guilds.title")} aside={<small>{format.number(data.totals.guilds)}</small>}><div className={world.board}>
        <ul className={styles.list}>{data.guilds.map(guild => <li key={guild._id}><Link href={foreverGuildPath(guild)} onNavigate={() => journey?.foreverSelect(foreverGuildPath(guild), "results")}>
          <GuildBadge crest={guild.crest} faction={guild.faction} size={36} />
          <span className={styles.text}><strong>{guild.name}</strong><small>{t("rosterCount", { count: guild.rosterCount })}</small></span>
          {guild.faction && <span className={styles.aside}><Faction name={guild.faction} /></span>}
        </Link></li>)}</ul>
        {data.totals.guilds > data.guilds.length && <p className={styles.note}>{t("search.refine", { shown: data.guilds.length })}</p>}
      </div></Section>}
    </div>}
  </div></div>;
}
