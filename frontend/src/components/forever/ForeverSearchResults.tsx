"use client";

import { useJourney, usePageOutcome } from "@/components/ProductAnalytics";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { foreverGuildPath } from "@/lib/forever-api";
import { foreverSearchOptions, RESULTS_LIMIT, searchCharacterPath } from "@/lib/forever-search";
import ForeverHeader from "./ForeverHeader";
import { CharacterForm, classColor, Faction, ForeverErrorMessage, Portrait } from "./ForeverShared";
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
    <ForeverHeader title={t("search.title")} />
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
      {data.characters.length > 0 && <section className={world.board} aria-labelledby="forever-search-characters">
        <h2 id="forever-search-characters" className={styles.groupHeading}>{t("charactersPage")} <small>{format.number(data.totals.characters)}</small></h2>
        <ul className={styles.list}>{data.characters.map(character => <li key={character.id}><Link href={searchCharacterPath(character)} onNavigate={() => journey?.foreverSelect(searchCharacterPath(character), "results")}>
          <Portrait character={{ avatarUrl: character.avatarUrl, className: character.className ?? undefined }} />
          <span className={styles.text}><strong style={{ color: classColor(character.className ?? undefined) }}>{character.name}</strong>
            <small>{[t("levelValue", { level: character.level ?? "—" }), character.className, character.guild && `‹${character.guild}›`].filter(Boolean).join(" · ")}</small></span>
          {character.ruleset && <span className={styles.aside}>{character.ruleset}</span>}
        </Link></li>)}</ul>
        {data.totals.characters > data.characters.length && <p className={styles.note}>{t("search.refine", { shown: data.characters.length })}</p>}
      </section>}
      {data.guilds.length > 0 && <section className={world.board} aria-labelledby="forever-search-guilds">
        <h2 id="forever-search-guilds" className={styles.groupHeading}>{t("guilds.title")} <small>{format.number(data.totals.guilds)}</small></h2>
        <ul className={styles.list}>{data.guilds.map(guild => <li key={guild._id}><Link href={foreverGuildPath(guild)} onNavigate={() => journey?.foreverSelect(foreverGuildPath(guild), "results")}>
          <GuildBadge crest={guild.crest} faction={guild.faction} size={36} />
          <span className={styles.text}><strong>{guild.name}</strong><small>{t("rosterCount", { count: guild.rosterCount })}</small></span>
          {guild.faction && <span className={styles.aside}><Faction name={guild.faction} /></span>}
        </Link></li>)}</ul>
        {data.totals.guilds > data.guilds.length && <p className={styles.note}>{t("search.refine", { shown: data.guilds.length })}</p>}
      </section>}
    </div>}
  </div></div>;
}
