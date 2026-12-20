"use client";

import { useJourney } from "@/components/ProductAnalytics";

import Link from "next/link";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { FiSearch } from "react-icons/fi";
import { foreverGuildPath } from "@/lib/forever-api";
import { foreverSearchOptions, foreverSearchPage, foreverSearchTarget, searchCharacterPath } from "@/lib/forever-search";
import { classColor, ForeverErrorMessage, Portrait } from "./ForeverShared";
import { GuildBadge } from "./ForeverIcons";
import styles from "./search.module.css";

/**
 * Character and guild search with suggestions. Arrow keys pick a suggestion; Enter opens the picked one,
 * the only match, or the results page when there are several.
 */
export default function ForeverSearch({ initial = "" }: { initial?: string }) {
  const t = useTranslations("forever"), router = useRouter(), client = useQueryClient(), id = useId();
  const journey = useJourney();
  const [input, setInput] = useState(initial), [term, setTerm] = useState(initial.trim());
  const [open, setOpen] = useState(false), [active, setActive] = useState(-1);
  const trimmed = input.trim();
  useEffect(() => {
    const timer = setTimeout(() => setTerm(trimmed), 120);
    return () => clearTimeout(timer);
  }, [trimmed]);
  const query = useQuery({ ...foreverSearchOptions(term), enabled: Boolean(term), placeholderData: keepPreviousData });
  const data = trimmed && term ? query.data : undefined;
  const items = data ? [
    ...data.characters.map(character => ({ key: `c:${character.id}`, href: searchCharacterPath(character), character, guild: null })),
    ...data.guilds.map(guild => ({ key: `g:${guild._id}`, href: foreverGuildPath(guild), character: null, guild })),
  ] : [];
  const total = data ? data.totals.characters + data.totals.guilds : 0;
  const options = total > items.length ? [...items, { key: "all", href: foreverSearchPage(trimmed), character: null, guild: null }] : items;
  const current = active < options.length ? active : -1;
  const expanded = open && Boolean(trimmed);

  const go = (href: string) => {
    setOpen(false); setActive(-1);
    if (!href.startsWith("/forever/search")) setInput("");
    journey?.foreverSelect(href, "suggestion");
    router.push(href);
  };
  // The answer for exactly what was typed decides, even when Enter comes before the suggestions update.
  const submit = async () => {
    if (!trimmed) return;
    if (current >= 0) return go(options[current].href);
    const results = await client.fetchQuery(foreverSearchOptions(trimmed)).catch(() => null);
    go(foreverSearchTarget(trimmed, results));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (!options.length) return;
      // Cycles through the options and back to the typed text (-1).
      const positions = options.length + 1, step = event.key === "ArrowDown" ? 1 : -1;
      setActive(((current + 1 + step) % positions + positions) % positions - 1);
    } else if (event.key === "Escape") {
      if (expanded) { event.preventDefault(); setOpen(false); setActive(-1); }
    }
  };

  return <form role="search" className={styles.search} aria-label={t("hub.search")}
    onSubmit={event => { event.preventDefault(); void submit(); }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <div className={styles.field}><FiSearch aria-hidden="true" />
      <input type="search" role="combobox" autoComplete="off" spellCheck={false} maxLength={100} value={input} placeholder={t("hub.placeholder")}
        aria-label={t("hub.search")} aria-expanded={expanded} aria-controls={`${id}-list`} aria-autocomplete="list"
        aria-activedescendant={expanded && current >= 0 ? `${id}-${current}` : undefined}
        onChange={event => { setInput(event.target.value); setOpen(true); setActive(-1); }}
        onFocus={() => setOpen(true)} onKeyDown={onKeyDown} />
    </div>
    <p className="sr-only" role="status">{expanded && data ? total ? t("hub.matchCount", { count: total }) : t("hub.noMatches") : ""}</p>
    {expanded && <div className={styles.panel}>
      {!data ? <div className={styles.note}>{query.isError ? <ForeverErrorMessage error={query.error} /> : t("loading")}</div>
        : !total ? <p className={styles.note}>{t("hub.noMatches")} <Link href={foreverSearchPage(trimmed)} onClick={() => setOpen(false)}>{t("search.suggestLink")}</Link></p>
        : <ul id={`${id}-list`} role="listbox" aria-label={t("hub.search")}>{options.map((option, index) =>
          <li key={option.key} id={`${id}-${index}`} role="option" aria-selected={index === current}>
            <Link href={option.href} tabIndex={-1} data-active={index === current || undefined} onMouseEnter={() => setActive(index)}
              onClick={event => { event.preventDefault(); go(option.href); }}>
              {option.character ? <>
                <Portrait character={{ avatarUrl: option.character.avatarUrl, className: option.character.className ?? undefined }} />
                <span className={styles.text}><strong style={{ color: classColor(option.character.className ?? undefined) }}>{option.character.name}</strong>
                  <small>{[t("levelValue", { level: option.character.level ?? "—" }), option.character.className, option.character.guild && `‹${option.character.guild}›`].filter(Boolean).join(" · ")}</small></span>
              </> : option.guild ? <>
                <GuildBadge crest={option.guild.crest} faction={option.guild.faction} size={32} />
                <span className={styles.text}><strong>{option.guild.name}</strong>
                  <small>{[t("guild"), t("rosterCount", { count: option.guild.rosterCount })].join(" · ")}</small></span>
              </> : <span className={styles.all}>{t("search.seeAll", { count: total })}</span>}
            </Link>
          </li>)}</ul>}
    </div>}
  </form>;
}
