"use client";

import Image from "next/image";
import Link from "next/link";
import { useId, type CSSProperties } from "react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { type ForeverBossKill, type ForeverCharacter, type ForeverGearItem, type ForeverProfile, type ForeverRecordKey } from "@/lib/forever-api";
import { ForeverDate } from "./ForeverShared";
import { RaidIcon } from "./ForeverIcons";
import { KillTime, RaidOpens, raidStatus, RaidPips } from "./ForeverRaidParts";
import styles from "./profile.module.css";

// Blizzard's quality colours, with rare and epic lifted slightly for small text on the dark board.
const qualityColors: Record<string, string> = {
  POOR: "#9d9d9d", COMMON: "#f2f2f2", UNCOMMON: "#1eff00", RARE: "#3d9bff", EPIC: "#b773f5",
  LEGENDARY: "#ff8000", ARTIFACT: "#e6cc80", HEIRLOOM: "#00ccff",
};
export const qualityColor = (quality?: string) => qualityColors[quality ?? ""] ?? "#f2f2f2";
const LEFT = ["head", "neck", "shoulder", "back", "chest", "shirt", "tabard", "wrist"];
const RIGHT = ["hand", "waist", "leg", "foot", "leftFinger", "rightFinger", "leftTrinket", "rightTrinket"];
const WEAPONS = ["weapon", "offhand", "ranged"];
// Item text comes from Blizzard in English, so the slot names in tooltips stay in the game's English too.
const SLOT_NAMES: Record<string, string> = {
  HEAD: "Head", NECK: "Neck", SHOULDER: "Shoulder", CLOAK: "Back", CHEST: "Chest", ROBE: "Chest", SHIRT: "Shirt", TABARD: "Tabard",
  WRIST: "Wrist", HAND: "Hands", WAIST: "Waist", LEGS: "Legs", FEET: "Feet", FINGER: "Finger", TRINKET: "Trinket",
  WEAPON: "One-Hand", TWOHWEAPON: "Two-Hand", WEAPONMAINHAND: "Main Hand", WEAPONOFFHAND: "Off Hand", SHIELD: "Off Hand",
  HOLDABLE: "Held In Off-hand", RANGED: "Ranged", RANGEDRIGHT: "Ranged", THROWN: "Thrown", RELIC: "Relic",
};
/** WoW colours tooltip lines by meaning: effects green, set text gold, the rest white. */
function lineTone(line: string) {
  if (/^(Equip|Use|Chance on hit):/.test(line)) return "effect";
  if (/^\(\d+\) Set:|^Set:/.test(line)) return "set";
  if (/^(Binds|Unique|Soulbound|Quest Item)/.test(line)) return "plain";
  return undefined;
}

function GearSlot({ item, align }: { item?: ForeverGearItem; align: "left" | "right" }) {
  const t = useTranslations("forever.profile"), tooltip = useId();
  if (!item) return <li className={styles.slot} data-align={align} data-empty="true">
    <span className={styles.slotIcon} aria-hidden="true" /><span className={styles.slotText}><small>{t("emptySlot")}</small></span>
  </li>;
  const slotName = SLOT_NAMES[item.inventoryType ?? ""];
  // As in game: binding and uniqueness first, then the slot, then stats and effects.
  const lead = item.lines.findIndex(line => lineTone(line) !== "plain");
  const [head, body] = lead < 0 ? [item.lines, []] : [item.lines.slice(0, lead), item.lines.slice(lead)];
  const line = (text: string, index: number) => <span key={index} data-tone={lineTone(text)}>{text}</span>;
  return <li className={styles.slot} data-align={align} tabIndex={0} aria-describedby={tooltip} style={{ "--quality": qualityColor(item.quality) } as CSSProperties}>
    <span className={styles.slotIcon}>{item.icon && <Image src={item.icon} alt="" width={44} height={44} unoptimized />}</span>
    <span className={styles.slotText}>
      <strong>{item.name}</strong>
      <small>{[item.itemLevel != null ? t("itemLevelShort", { level: item.itemLevel }) : null, item.subclass].filter(Boolean).join(" · ")}</small>
    </span>
    <span role="tooltip" id={tooltip} className={styles.tooltip}>
      <strong>{item.name}</strong>
      {item.itemLevel != null && <span className={styles.tooltipLevel}>{t("tooltipItemLevel", { level: item.itemLevel })}</span>}
      {head.map(line)}
      {(slotName || item.subclass) && <span className={styles.tooltipSlot}><span>{slotName}</span><span>{item.subclass !== "Miscellaneous" ? item.subclass : null}</span></span>}
      {body.map(line)}
      {item.set && <span className={styles.tooltipSet}>{item.set}</span>}
      {item.requiredLevel ? <span>{t("requires", { level: item.requiredLevel })}</span> : null}
    </span>
  </li>;
}

/** The Armory paperdoll: slot columns fading toward a large character render, weapons beneath. */
export function ProfileGear({ profile, classColor }: { profile: ForeverProfile; classColor: string }) {
  const t = useTranslations("forever.profile");
  const bySlot = new Map(profile.gear.map(item => [item.slot, item]));
  if (!profile.gear.length) return <p className={styles.empty}>{t("noGear")}</p>;
  return <div className={styles.paperdoll} style={{ "--class-color": classColor } as CSSProperties}>
    <ul className={styles.column} aria-label={t("gear")}>{LEFT.map(slot => <GearSlot key={slot} item={bySlot.get(slot)} align="left" />)}</ul>
    <div className={styles.render} aria-hidden="true">
      {profile.renderUrl && <Image src={profile.renderUrl} alt="" width={1600} height={1200} unoptimized priority />}
    </div>
    <ul className={styles.column}>{RIGHT.map(slot => <GearSlot key={slot} item={bySlot.get(slot)} align="right" />)}</ul>
    <ul className={styles.weapons}>{WEAPONS.map((slot, index) => <GearSlot key={slot} item={bySlot.get(slot)} align={index === 0 ? "right" : "left"} />)}</ul>
  </div>;
}

export function TalentSplit({ profile }: { profile: ForeverProfile }) {
  const t = useTranslations("forever.profile");
  const spent = profile.specs.reduce((sum, spec) => sum + spec.points, 0);
  if (!spent) return <p className={styles.empty}>{t("noTalents")}</p>;
  const top = Math.max(...profile.specs.map(spec => spec.points));
  return <ul className={styles.split}>{profile.specs.map(spec => <li key={spec.name} data-main={spec.points === top || undefined} data-empty={spec.points === 0 || undefined}>
    {spec.icon ? <Image src={spec.icon} alt="" width={32} height={32} unoptimized /> : <span className={styles.talentFallback} />}
    <span>{spec.name}</span><b>{spec.points}</b>
  </li>)}</ul>;
}

export function ProfileTalents({ profile }: { profile: ForeverProfile }) {
  const t = useTranslations("forever.profile");
  const spent = profile.specs.reduce((sum, spec) => sum + spec.points, 0);
  if (!profile.specs.length || !spent) return <p className={styles.empty}>{t("noTalents")}</p>;
  const top = Math.max(...profile.specs.map(spec => spec.points));
  return <>
    <p className={styles.treeSplit} aria-label={t("talentSplit")}>{profile.specs.map(spec => spec.points).join(" / ")}</p>
    <div className={styles.trees}>{profile.specs.map(spec => <section key={spec.name} className={styles.tree} data-main={spec.points === top || undefined} data-empty={spec.points === 0 || undefined}>
      <h4>{spec.icon && <Image src={spec.icon} alt="" width={36} height={36} unoptimized />}<span>{spec.name}</span><b>{spec.points}</b></h4>
      {spec.talents.length > 0 ? <ul>{spec.talents.map(talent => <Talent key={talent.id} talent={talent} />)}</ul>
        : <p className={styles.empty}>{t("noTreePoints")}</p>}
    </section>)}</div>
  </>;
}

function Talent({ talent }: { talent: ForeverProfile["specs"][number]["talents"][number] }) {
  const t = useTranslations("forever.profile"), tooltip = useId();
  return <li tabIndex={0} aria-describedby={tooltip}>
    {talent.icon ? <Image src={talent.icon} alt="" width={40} height={40} unoptimized /> : <span className={styles.talentFallback} />}
    <b aria-hidden="true">{talent.rank}</b>
    <span role="tooltip" id={tooltip} className={styles.tooltip}><strong>{talent.name}</strong><span className={styles.tooltipLevel}>{t("talentRank", { rank: talent.rank })}</span></span>
  </li>;
}

export function ProfileProfessions({ profile, compact = false }: { profile: ForeverProfile; compact?: boolean }) {
  const t = useTranslations("forever.profile");
  if (!profile.professions.length) return <p className={styles.empty}>{t("noProfessions")}</p>;
  const groups = [[t("primaryProfessions"), profile.professions.filter(entry => entry.primary)], [t("secondarySkills"), profile.professions.filter(entry => !entry.primary)]] as const;
  const list = (rows: ForeverProfile["professions"]) => <ul className={styles.professions}>{rows.map(profession => <li key={profession.name} data-maxed={profession.skill >= profession.max || undefined}>
    {profession.icon && <Image src={profession.icon} alt="" width={32} height={32} unoptimized />}
    <div><span>{profession.name}</span><strong>{profession.skill} / {profession.max}</strong>
      <meter min={0} max={profession.max} value={profession.skill} aria-label={profession.name} /></div>
  </li>)}</ul>;
  if (compact) return list(profile.professions.filter(entry => entry.primary).length ? profile.professions.filter(entry => entry.primary) : profile.professions);
  return <div className={styles.professionGroups}>{groups.filter(([, rows]) => rows.length).map(([label, rows]) => <section key={label}>
    <h4 className={styles.subheading}>{label}</h4>{list(rows)}
  </section>)}</div>;
}

const recordOrder: ForeverRecordKey[] = ["epicsEquipped", "epicsAcquired", "mounts", "exalted", "battlegroundsWon", "battlegroundsPlayed",
  "duelsWon", "duelsLost", "totalKills", "deathsFromPlayers", "raidsEntered"];
export function ProfileRecords({ profile }: { profile: ForeverProfile }) {
  const t = useTranslations("forever.profile"), format = useFormatter();
  if (!profile.records) return <p className={styles.empty}>{t("noStats")}</p>;
  return <dl className={styles.records}>{recordOrder.map(key => <div key={key}>
    <dt>{t(`recordLabels.${key}`)}</dt><dd>{format.number(profile.records?.[key] ?? 0)}</dd>
  </div>)}</dl>;
}

/** Where the character stands on each SuomiWoW records board; each row opens the board at this character. */
export function RecordRanks({ character }: { character: ForeverCharacter }) {
  const t = useTranslations("forever"), format = useFormatter();
  const ranks = character.ranks ?? [];
  if (!ranks.length) return <p className={styles.empty}>{t("profile.noRanks")}</p>;
  return <ul className={styles.ranks}>{ranks.map(entry => <li key={entry.board}>
    <Link href={`/forever/characters?board=${entry.board}&search=${encodeURIComponent(character.name || character.slug)}`}>
      <span className={styles.rankBadge} data-medal={entry.rank <= 3 ? entry.rank : undefined}>#{format.number(entry.rank)}</span>
      <span className={styles.rankText}><span>{t(`records.boards.${entry.board}`)}</span><small>{t("profile.rankOf", { total: entry.total })}</small></span>
      <b>{entry.board === "itemLevel" ? format.number(entry.value, { maximumFractionDigits: 1 }) : format.number(entry.value)}</b>
    </Link>
  </li>)}</ul>;
}

function KillTable({ rows }: { rows: ForeverBossKill[] }) {
  const t = useTranslations("forever.profile");
  const instances = [...new Set(rows.map(row => row.instance))];
  return <div className={styles.scroll}><table className={styles.kills}>
    <thead><tr><th scope="col">{t("instance")}</th><th scope="col">{t("boss")}</th><th scope="col">{t("killsHeader")}</th>
      <th scope="col">{t("firstKill")}</th><th scope="col">{t("lastKill")}</th></tr></thead>
    {instances.map(instance => {
      const bosses = rows.filter(row => row.instance === instance);
      return <tbody key={instance}>{bosses.map((row, index) => <tr key={row.boss}>
        {index === 0 && <th scope="rowgroup" rowSpan={bosses.length} className={styles.instance}>{instance}</th>}
        <th scope="row" className={styles.boss}>{row.boss}</th><td className={styles.count}>{row.count}</td>
        <td>{row.firstKillAt ? <ForeverDate value={row.firstKillAt} /> : <span className={styles.muted}>{t("beforeTracking")}</span>}</td>
        <td><ForeverDate value={row.lastKillAt} /></td>
      </tr>)}</tbody>;
    })}
  </table></div>;
}

export function ProfileAchievements({ profile, limit }: { profile: ForeverProfile; limit?: number }) {
  const t = useTranslations("forever.profile");
  if (!profile.statsFetchedAt) return <p className={styles.empty}>{t("noStats")}</p>;
  if (!profile.achievements.length) return <p className={styles.empty}>{t("noAchievements")}</p>;
  return <ol className={styles.achievements}>{profile.achievements.slice(0, limit).map(achievement => <li key={achievement.id}>
    <span>{achievement.name}</span><ForeverDate value={achievement.completedAt} compact />
  </li>)}</ol>;
}

/** Raid cards per current raid, then kills in raids outside the catalog's current tier. */
export function ProfileRaids({ profile, compact = false }: { profile: ForeverProfile; compact?: boolean }) {
  const t = useTranslations("forever"), now = useNow({ updateInterval: 60_000 });
  const listed = new Set(profile.raids.map(raid => raid.instance));
  const other = profile.bosses.filter(row => !listed.has(row.instance));
  if (compact) return <ul className={styles.raidSummary}>{profile.raids.map(raid => <li key={raid.key}>
    <RaidIcon icon={raid.icon} size={32} />
    <Link href={`/forever/raids?raid=${encodeURIComponent(raid.key)}`}>{raid.instance}</Link>
    {raidStatus(raid, now.getTime()) === "upcoming" && !raid.bosses.some(boss => boss.killed) && raid.opensAt
      ? <RaidOpens opensAt={raid.opensAt} /> : <RaidPips killed={raid.bosses.map(boss => boss.killed)} total={raid.bosses.length} compact />}
  </li>)}</ul>;
  return <>
    <div className={styles.raidCards}>{profile.raids.map(raid => { const entered = raid.bosses.some(boss => boss.killed); return <section key={raid.key} className={styles.raidCard} data-raid={raid.key} aria-label={raid.instance}>
      <header>
        <RaidIcon icon={raid.icon} size={44} />
        <div><h4>{raid.instance}</h4>
          <small>{t("raids.players", { count: raid.size })}{raid.clearedAt ? <> · {t("profile.cleared")} <ForeverDate value={raid.clearedAt} compact /></> : null}</small></div>
        {raidStatus(raid, now.getTime()) === "upcoming" && !entered && raid.opensAt
          ? <RaidOpens opensAt={raid.opensAt} />
          : <RaidPips killed={raid.bosses.map(boss => boss.killed)} total={raid.bosses.length} />}
      </header>
      <ol>{raid.bosses.map(boss => <li key={boss.name} data-killed={boss.killed || undefined}>
        <span aria-hidden="true">{boss.killed ? "✓" : "·"}</span>
        <span>{boss.name}{boss.count > 1 ? <small> ×{boss.count}</small> : null}</span>
        <span>{boss.firstKillAt ? <ForeverDate value={boss.firstKillAt} compact />
          : boss.seenAt ? <KillTime at={boss.seenAt} approximate after={boss.seenAfter} compact />
          : boss.beforeTracking ? <span className={styles.muted}>{t("profile.beforeTracking")}</span>
          : entered ? <span className={styles.muted}>{t("profile.notKilledShort")}</span> : null}</span>
      </li>)}</ol>
    </section>; })}</div>
    {other.length > 0 && <><h4 className={styles.subheading}>{t("profile.otherRaids")}</h4><KillTable rows={other} /></>}
  </>;
}
