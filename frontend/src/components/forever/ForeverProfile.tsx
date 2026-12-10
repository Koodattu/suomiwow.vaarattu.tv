"use client";

import Image from "next/image";
import Link from "next/link";
import { Fragment, useId, useRef, useState, type CSSProperties, type PointerEvent, type Ref } from "react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { FiExternalLink, FiMaximize2, FiX } from "react-icons/fi";
import { foreverWowheadBuildUrl, foreverWowheadItemUrl, foreverWowheadTalentUrl, type ForeverBossKill, type ForeverCharacter, type ForeverGearItem, type ForeverProfile, type ForeverRecordKey, type ForeverTalentTab } from "@/lib/forever-api";
import { getRankColor } from "@/lib/utils";
import { classColor, ForeverDate, Skeleton } from "./ForeverShared";
import { CharacterRender, RaidIcon } from "./ForeverIcons";
import ForeverModelViewer from "./ForeverModelViewer";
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
/** Copper as the game shows it: gold, silver and copper coins, leaving out leading zero coins. */
function Coins({ copper }: { copper: number }) {
  const coins = [["gold", Math.floor(copper / 10000)], ["silver", Math.floor(copper / 100) % 100], ["copper", copper % 100]] as const;
  const first = coins.findIndex(([, amount]) => amount > 0);
  return <>{coins.slice(Math.max(first, 0)).map(([coin, amount]) => <span key={coin} className={styles.coin} data-coin={coin}>{amount}<i>{coin[0]}</i></span>)}</>;
}

/** Effect lines split where their kind changes (Equip, Chance on hit, Use); bonus lines without a kind go with Equip. */
function effectGroups(effects: string[]) {
  const groups: string[][] = [];
  let kind: string | undefined;
  for (const line of effects) {
    const next = /^(Chance on hit|Use):/.exec(line)?.[1] ?? "Equip";
    if (next !== kind || !groups.length) groups.push([]);
    groups[groups.length - 1].push(line);
    kind = next;
  }
  return groups;
}

/** A requirement line; in "Classes: Priest, Mage" each class is shown in its colour, as on Wowhead. */
function Requirement({ text }: { text: string }) {
  const classes = /^(Classes: )(.+)$/.exec(text);
  if (!classes) return <span>{text}</span>;
  return <span>{classes[1]}{classes[2].split(", ").map((name, index) =>
    <Fragment key={name}>{index ? ", " : null}<span style={{ color: classColor(name) }}>{name}</span></Fragment>)}</span>;
}

function ItemTooltip({ item, id, ref }: { item: ForeverGearItem; id: string; ref?: Ref<HTMLSpanElement> }) {
  const t = useTranslations("forever.profile");
  const { tooltip } = item, slotName = SLOT_NAMES[item.inventoryType ?? ""], subclass = item.subclass !== "Miscellaneous" ? item.subclass : null;
  const lines = (texts: string[], tone?: string) => texts.map((text, index) => <span key={index} data-tone={tone}>{text}</span>);
  // The game's order: identity, binding, slot, base values, stats, enchantments, durability, requirements, effects, flavour, set, price.
  return <span role="tooltip" id={id} className={styles.tooltip} ref={ref}>
    <strong>{item.name}</strong>
    {item.itemLevel != null && <span className={styles.tooltipLevel}>{t("tooltipItemLevel", { level: item.itemLevel })}</span>}
    {lines(tooltip.head)}
    {(slotName || subclass) && <span className={styles.tooltipRow}><span>{slotName}</span><span>{subclass}</span></span>}
    {tooltip.armor && <span>{tooltip.armor}</span>}
    {(tooltip.weapon?.damage || tooltip.weapon?.speed) && <span className={styles.tooltipRow}><span>{tooltip.weapon.damage}</span><span>{tooltip.weapon.speed}</span></span>}
    {tooltip.weapon?.dps && <span>{tooltip.weapon.dps}</span>}
    {lines(tooltip.stats)}
    {tooltip.enchants.length > 0 && <span className={styles.tooltipEnchants}>{lines(tooltip.enchants, "effect")}</span>}
    {tooltip.durability && <span>{tooltip.durability}</span>}
    {tooltip.requirements.map((text, index) => <Requirement key={index} text={text} />)}
    {item.requiredLevel ? <span>{t("requires", { level: item.requiredLevel })}</span> : null}
    {effectGroups(tooltip.effects).map((group, index) => <span key={index} className={styles.tooltipEffects}>{lines(group, "effect")}</span>)}
    {tooltip.description && <span className={styles.tooltipFlavor}>&ldquo;{tooltip.description}&rdquo;</span>}
    {tooltip.set && <span className={styles.tooltipSet}>
      {tooltip.set.name && <span className={styles.tooltipSetName}>{tooltip.set.name}</span>}
      {tooltip.set.items.length > 0 && <span className={styles.tooltipSetItems}>
        {tooltip.set.items.map((piece, index) => <span key={index} data-tone={piece.equipped ? "equipped" : "missing"}>{piece.name}</span>)}
      </span>}
      {tooltip.set.bonuses.length > 0 && <span className={styles.tooltipSetBonuses}>
        {tooltip.set.bonuses.map((bonus, index) => <span key={index} data-tone={bonus.active ? "effect" : "missing"}>{bonus.text}</span>)}
      </span>}
    </span>}
    {tooltip.sellPrice ? <span className={styles.tooltipPrice}>{t("sellPrice")} <Coins copper={tooltip.sellPrice} /></span> : null}
  </span>;
}

const CURSOR_GAP = 16, VIEWPORT_MARGIN = 8;
const FOLLOW_PROPERTIES = ["position", "left", "top", "right", "bottom", "transform"] as const;
/**
 * As on Wowhead, a mouse-opened tooltip sits above and right of the cursor and moves with it, turning to the
 * left or below where the window ends. Styles are set directly, so following the mouse causes no re-render.
 */
function followPointer(tooltip: HTMLElement | null, x: number, y: number) {
  if (!tooltip?.offsetWidth) return;
  const { offsetWidth: width, offsetHeight: height } = tooltip;
  let left = x + CURSOR_GAP, top = y - height - CURSOR_GAP;
  if (left + width > window.innerWidth - VIEWPORT_MARGIN) left = x - width - CURSOR_GAP;
  if (top < VIEWPORT_MARGIN) top = Math.min(y + CURSOR_GAP, window.innerHeight - height - VIEWPORT_MARGIN);
  Object.assign(tooltip.style, { position: "fixed", left: `${Math.max(VIEWPORT_MARGIN, left)}px`,
    top: `${Math.max(VIEWPORT_MARGIN, top)}px`, right: "auto", bottom: "auto", transform: "none" });
}
/** Back to the slot-anchored place that keyboard focus and touch use. */
const stopFollowing = (tooltip: HTMLElement | null) => FOLLOW_PROPERTIES.forEach(property => tooltip?.style.removeProperty(property));

function GearSlot({ item, align, loading }: { item?: ForeverGearItem; align: "left" | "right"; loading?: boolean }) {
  const t = useTranslations("forever.profile"), tooltip = useId();
  // Clicking opens Wowhead in a new tab. The tooltip stays shut until the pointer enters the slot again or focus moves
  // to another element, so it is not open on return, even when switching back by keyboard makes the focus visible.
  const [dismissed, setDismissed] = useState(false);
  const tooltipRef = useRef<HTMLSpanElement>(null);
  // As on the Armory: the character's own enchantment under the item, in effect green, without "Enchanted:".
  const enchant = item?.tooltip.enchants.map(line => line.replace(/^Enchanted:\s*/, "")).join(", ");
  if (loading) return <li className={styles.slot} data-align={align} data-empty="true"><span className={styles.slotLink}>
    <span className={styles.slotIcon}><Skeleton className={styles.skeletonFill} /></span><span className={styles.slotText}><Skeleton width="9em" /></span>
  </span></li>;
  if (!item) return <li className={styles.slot} data-align={align} data-empty="true"><span className={styles.slotLink}>
    <span className={styles.slotIcon} aria-hidden="true" /><span className={styles.slotText}><small>{t("emptySlot")}</small></span>
  </span></li>;
  return <li className={styles.slot} data-align={align} data-dismissed={dismissed || undefined} style={{ "--quality": qualityColor(item.quality) } as CSSProperties}
    onPointerEnter={event => { setDismissed(false); if (event.pointerType === "mouse") followPointer(tooltipRef.current, event.clientX, event.clientY); }}
    onPointerMove={event => { if (event.pointerType === "mouse") followPointer(tooltipRef.current, event.clientX, event.clientY); }}
    onPointerLeave={() => stopFollowing(tooltipRef.current)}
    // Focus moving to another element reopens it; the window losing focus to the new tab does not (no related target).
    onBlur={event => { if (event.relatedTarget) setDismissed(false); }}>
    <a className={styles.slotLink} href={foreverWowheadItemUrl(item.id)} target="_blank" rel="noreferrer" aria-describedby={tooltip} onClick={() => setDismissed(true)}>
      <span className={styles.slotIcon}>{item.icon && <Image src={item.icon} alt="" width={52} height={52} unoptimized />}</span>
      <span className={styles.slotText}>
        <strong>{item.name}</strong>
        <small>{[item.itemLevel != null ? t("itemLevelShort", { level: item.itemLevel }) : null, item.subclass].filter(Boolean).join(" · ")}</small>
        {enchant && <small className={styles.slotEnchant}>{enchant}</small>}
      </span>
    </a>
    <ItemTooltip item={item} id={tooltip} ref={tooltipRef} />
  </li>;
}

/** The Armory paperdoll: slot columns at the edges, the character standing between them, weapons at its feet. */
/** Without a profile, the same paperdoll shows placeholder slots while it loads. */
export function ProfileGear({ profile }: { profile?: ForeverProfile }) {
  const t = useTranslations("forever.profile");
  const bySlot = new Map(profile?.gear.map(item => [item.slot, item]));
  const loading = !profile;
  // The render image shows until the 3D character has loaded, and stays if it cannot.
  const modelKey = profile?.model ? JSON.stringify(profile.model) : null;
  const [modelState, setModelState] = useState<{ key: string | null; state: "ready" | "failed" }>();
  const model = modelState?.key === modelKey ? modelState.state : "loading";
  return <div className={styles.paperdoll}>
    <div className={styles.figure} aria-hidden="true">
      {profile?.model && model !== "failed" && <ForeverModelViewer model={profile.model} onState={state => setModelState({ key: modelKey, state })} />}
      {profile?.renderUrl && model !== "ready" && <span className={styles.figureFit}><CharacterRender src={profile.renderUrl} priority /></span>}
    </div>
    {loading || profile.gear.length ? <>
      <ul className={styles.left} aria-label={t("gear")}>{LEFT.map(slot => <GearSlot key={slot} item={bySlot.get(slot)} align="left" loading={loading} />)}</ul>
      <ul className={styles.right}>{RIGHT.map(slot => <GearSlot key={slot} item={bySlot.get(slot)} align="right" loading={loading} />)}</ul>
      <ul className={styles.weapons}>{WEAPONS.map((slot, index) => <GearSlot key={slot} item={bySlot.get(slot)} align={index === 0 ? "right" : "left"} loading={loading} />)}</ul>
    </> : <p className={styles.empty}>{t("noGear")}</p>}
  </div>;
}

export function ProfileTalents({ profile, characterClass }: { profile: ForeverProfile; characterClass?: string | null }) {
  const t = useTranslations("forever.profile");
  const spent = profile.specs.reduce((sum, spec) => sum + spec.points, 0);
  if (!profile.specs.length || !spent) return <p className={styles.empty}>{t("noTalents")}</p>;
  if (profile.talentTree) {
    const { tabs, wowheadBuild } = profile.talentTree;
    return <TalentCalculator profile={profile} tabs={tabs} buildUrl={characterClass && wowheadBuild ? foreverWowheadBuildUrl(characterClass, wowheadBuild) : null} />;
  }
  // Before the game's trees are read, learned talents are listed per tree.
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

/** The game's three talent trees: small on the tile, full size with ranks, names and Wowhead links in a dialog. */
function TalentCalculator({ profile, tabs, buildUrl }: { profile: ForeverProfile; tabs: ForeverTalentTab[]; buildUrl: string | null }) {
  const t = useTranslations("forever.profile"), common = useTranslations("common");
  const dialog = useRef<HTMLDialogElement>(null), title = useId();
  const split = tabs.map(tab => tab.points).join(" / ");
  const heading = (tab: ForeverTalentTab) => {
    const icon = profile.specs.find(spec => spec.name === tab.name)?.icon;
    return <>{icon && <Image src={icon} alt="" width={36} height={36} unoptimized />}{tab.name && <span>{tab.name}</span>}<b>{tab.points}</b></>;
  };
  return <>
    <p className={styles.treeSplit} aria-label={t("talentSplit")}>{split}</p>
    <button type="button" className={styles.talentPreview} aria-haspopup="dialog" aria-label={t("openTalentTrees")} onClick={() => dialog.current?.showModal()}>
      {tabs.map((tab, index) => <span key={index} className={styles.previewTree} data-empty={tab.points === 0 || undefined}>
        <span className={styles.talentHeading}>{heading(tab)}</span><TalentGrid tab={tab} />
      </span>)}
      <FiMaximize2 className={styles.previewIcon} aria-hidden="true" />
    </button>
    {/* A click on the backdrop lands on the dialog itself and closes it; Escape closes it natively. */}
    <dialog ref={dialog} className={styles.talentDialog} aria-labelledby={title} onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div>
        <header>
          <h2 id={title}>{t("talents")}</h2><span className={styles.treeSplit}>{split}</span>
          {buildUrl && <a className={styles.talentBuildLink} href={buildUrl} target="_blank" rel="noreferrer">{t("openInWowhead")}<FiExternalLink aria-hidden="true" /></a>}
          <button type="button" onClick={() => dialog.current?.close()} aria-label={common("close")}><FiX aria-hidden="true" /></button>
        </header>
        <div className={styles.talentTrees}>{tabs.map((tab, index) => <section key={index} data-empty={tab.points === 0 || undefined}>
          <h3 className={styles.talentHeading}>{heading(tab)}</h3><TalentGrid tab={tab} full />
        </section>)}</div>
      </div>
    </dialog>
  </>;
}

type TalentPoint = ForeverTalentTab["nodes"][number];
// Icons fill 76% of a grid cell; arrows are drawn in cell units, so they meet the icon edges at any size.
const EDGE = 0.38, HEAD = 0.15;
function TalentGrid({ tab, full = false }: { tab: ForeverTalentTab; full?: boolean }) {
  const List = full ? "ul" : "span";
  return <span className={styles.talentGrid} data-full={full || undefined} style={{ "--columns": tab.columns, "--rows": tab.rows } as CSSProperties}>
    <svg viewBox={`0 0 ${tab.columns} ${tab.rows}`} aria-hidden="true" focusable="false">
      {tab.edges.map(([from, to]) => <TalentArrow key={`${from}-${to}`} from={tab.nodes[from]} to={tab.nodes[to]} />)}
    </svg>
    <List aria-hidden={full ? undefined : true}>{tab.nodes.map(node => <TalentCell key={`${node.col}-${node.row}`} node={node} full={full} />)}</List>
  </span>;
}

/** An arrow down to the next talent, across first when it sits in another column; lit once the first is maxed. */
function TalentArrow({ from, to }: { from: TalentPoint; to: TalentPoint }) {
  const x1 = from.col + .5, y1 = from.row + .5, x2 = to.col + .5, y2 = to.row + .5, across = Math.sign(x2 - x1);
  let path: string, tip: string;
  if (y1 === y2) {
    const end = x2 - across * EDGE, base = end - across * HEAD;
    path = `M${x1 + across * EDGE} ${y1}H${base}`;
    tip = `${end},${y2} ${base},${y2 - HEAD * .8} ${base},${y2 + HEAD * .8}`;
  } else {
    const end = y2 - EDGE, base = end - HEAD;
    path = `${across ? `M${x1 + across * EDGE} ${y1}H${x2}` : `M${x1} ${y1 + EDGE}`}V${base}`;
    tip = `${x2},${end} ${x2 - HEAD * .8},${base} ${x2 + HEAD * .8},${base}`;
  }
  return <g data-lit={from.rank >= from.maxRanks || undefined}><path d={path} /><polygon points={tip} /></g>;
}

function TalentCell({ node, full }: { node: TalentPoint; full: boolean }) {
  const t = useTranslations("forever.profile"), tooltip = useId();
  const tooltipRef = useRef<HTMLSpanElement>(null);
  const state = node.rank === 0 ? undefined : node.rank >= node.maxRanks ? "max" : "partial";
  const style = { gridColumn: node.col + 1, gridRow: node.row + 1 };
  const icon = node.icon ? <Image src={node.icon} alt="" width={56} height={56} unoptimized /> : <span className={styles.talentFallback} />;
  if (!full) return <span className={styles.talentNode} style={style} data-state={state}>{icon}</span>;
  const face = <>{icon}<b aria-hidden="true">{node.rank}/{node.maxRanks}</b></>;
  // A click opens the talent on Wowhead at the same rank. The tooltip is placed in the window, as on the paperdoll: by
  // the mouse while it is over the talent, else by the focused talent, so the dialog's edges never cut it off.
  const follow = (event: PointerEvent) => { if (event.pointerType === "mouse") followPointer(tooltipRef.current, event.clientX, event.clientY); };
  const byTalent = (talent: Element) => {
    const box = talent.getBoundingClientRect();
    followPointer(tooltipRef.current, box.left + box.width / 2, box.top);
  };
  return <li className={styles.talentNode} style={style} data-state={state}
    onPointerEnter={follow} onPointerMove={follow} onFocus={event => byTalent(event.target)} onBlur={() => stopFollowing(tooltipRef.current)}
    onPointerLeave={event => {
      const focused = event.currentTarget.querySelector(":focus-visible");
      if (focused) byTalent(focused); else stopFollowing(tooltipRef.current);
    }}>
    {node.spell
      ? <a className={styles.talentFace} href={foreverWowheadTalentUrl(node.spell, node.definition, node.rank)} target="_blank" rel="noreferrer"
        aria-label={node.name} aria-describedby={tooltip}>{face}</a>
      : <span className={styles.talentFace} tabIndex={0} aria-describedby={tooltip}>{face}</span>}
    <span role="tooltip" id={tooltip} className={styles.tooltip} ref={tooltipRef}>
      <strong>{node.name}</strong><span className={styles.tooltipLevel}>{t("talentRankOf", { rank: node.rank, max: node.maxRanks })}</span>
      {node.description && <span className={styles.talentDescription}>{node.description}</span>}
    </span>
  </li>;
}

function Talent({ talent }: { talent: ForeverProfile["specs"][number]["talents"][number] }) {
  const t = useTranslations("forever.profile"), tooltip = useId();
  return <li tabIndex={0} aria-describedby={tooltip}>
    {talent.icon ? <Image src={talent.icon} alt="" width={40} height={40} unoptimized /> : <span className={styles.talentFallback} />}
    <b aria-hidden="true">{talent.rank}</b>
    <span role="tooltip" id={tooltip} className={styles.tooltip}><strong>{talent.name}</strong><span className={styles.tooltipLevel}>{t("talentRank", { rank: talent.rank })}</span></span>
  </li>;
}

export function ProfileProfessions({ profile }: { profile: ForeverProfile }) {
  const t = useTranslations("forever.profile");
  if (!profile.professions.length) return <p className={styles.empty}>{t("noProfessions")}</p>;
  const groups = [[t("primaryProfessions"), profile.professions.filter(entry => entry.primary)], [t("secondarySkills"), profile.professions.filter(entry => !entry.primary)]] as const;
  const list = (rows: ForeverProfile["professions"]) => <ul className={styles.professions}>{rows.map(profession => <li key={profession.name} data-maxed={profession.skill >= profession.max || undefined}>
    {profession.icon && <Image src={profession.icon} alt="" width={32} height={32} unoptimized />}
    <div><span>{profession.name}</span><strong>{profession.skill} / {profession.max}</strong>
      <meter min={0} max={profession.max} value={profession.skill} aria-label={profession.name} /></div>
  </li>)}</ul>;
  return <div className={styles.professionGroups}>{groups.filter(([, rows]) => rows.length).map(([label, rows]) => <section key={label}>
    <h4 className={styles.subheading}>{label}</h4>{list(rows)}
  </section>)}</div>;
}

// A short selection of Blizzard's statistics; epics equipped already leads the page.
const recordOrder: ForeverRecordKey[] = ["questsCompleted", "dungeonsEntered", "raidsEntered", "totalKills", "totalDeaths", "battlegroundsWon",
  "duelsWon", "epicsAcquired", "mounts", "exalted", "flightPaths", "fishCaught"];
export function ProfileRecords({ profile }: { profile: ForeverProfile }) {
  const t = useTranslations("forever.profile"), format = useFormatter();
  // Blizzard omits statistics still at zero; so do we.
  const rows = recordOrder.flatMap(key => profile.records?.[key] ? [{ key, value: profile.records[key]! }] : []);
  if (!rows.length) return <p className={styles.empty}>{t("noStats")}</p>;
  return <dl className={styles.records}>{rows.map(({ key, value }) => <div key={key}>
    <dt>{t(`recordLabels.${key}`)}</dt><dd>{format.number(value)}</dd>
  </div>)}</dl>;
}

/** Where the character stands on each SuomiWoW records board; each row opens the board at this character. */
export function RecordRanks({ character }: { character: ForeverCharacter }) {
  const t = useTranslations("forever"), format = useFormatter();
  const ranks = character.ranks ?? [], level60 = character.level60;
  if (!ranks.length && !level60) return <p className={styles.empty}>{t("profile.noRanks")}</p>;
  return <ul className={styles.ranks}>
    {level60 && <li><Link href="/forever/characters">
      <span className={styles.rankBadge} style={getRankColor(level60.rank, level60.total)}>#{format.number(level60.rank)}</span>
      <span className={styles.rankText}><span>{t("profile.level60Rank")}</span><small>{t("profile.rankOf", { total: level60.total })}</small></span>
      {level60.at && <b className={styles.rankDate}><ForeverDate value={level60.at} compact /></b>}
    </Link></li>}
    {ranks.map(entry => <li key={entry.board}>
    <Link href={`/forever/characters?board=${entry.board}&search=${encodeURIComponent(character.name || character.slug)}`}>
      <span className={styles.rankBadge} style={getRankColor(entry.rank, entry.total)}>#{format.number(entry.rank)}</span>
      <span className={styles.rankText}><span>{t(`records.boards.${entry.board}`)}</span><small>{t("profile.rankOf", { total: entry.total })}</small></span>
      <b>{entry.board === "itemLevel" ? format.number(entry.value, { maximumFractionDigits: 1 }) : format.number(entry.value)}</b>
    </Link>
  </li>)}
  </ul>;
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

export function ProfileAchievements({ profile }: { profile: ForeverProfile }) {
  const t = useTranslations("forever.profile");
  if (!profile.statsFetchedAt) return <p className={styles.empty}>{t("noStats")}</p>;
  if (!profile.achievements.length) return <p className={styles.empty}>{t("noAchievements")}</p>;
  return <ol className={styles.achievements}>{profile.achievements.map(achievement => <li key={achievement.id}>
    <span>{achievement.name}</span><ForeverDate value={achievement.completedAt} compact />
  </li>)}</ol>;
}

/** Raid cards per current raid, then kills in raids outside the catalog's current tier. */
export function ProfileRaids({ profile }: { profile: ForeverProfile }) {
  const t = useTranslations("forever"), now = useNow({ updateInterval: 60_000 });
  const listed = new Set(profile.raids.map(raid => raid.instance));
  const other = profile.bosses.filter(row => !listed.has(row.instance));
  return <>
    <div className={styles.raidCards}>{profile.raids.map(raid => { const entered = raid.bosses.some(boss => boss.killed); return <section key={raid.key} className={styles.raidCard} data-raid={raid.key} aria-label={raid.instance}>
      <header>
        <RaidIcon icon={raid.icon} size={44} />
        <div><h4><Link href={`/forever/raids?raid=${encodeURIComponent(raid.key)}`}>{raid.instance}</Link></h4>
          <small>{t("raids.players", { count: raid.size })}{raid.clearedAt ? <> · {t("profile.cleared")} <ForeverDate value={raid.clearedAt} compact /></> : null}</small></div>
        {raidStatus(raid, now.getTime()) === "upcoming" && !entered && raid.opensAt
          ? <RaidOpens opensAt={raid.opensAt} />
          : <RaidPips killed={raid.bosses.map(boss => boss.killed)} total={raid.bosses.length} />}
      </header>
      {/* Bosses are listed once the character has a kill there; the pips already say 0/N. */}
      {entered && <ol>{raid.bosses.map(boss => <li key={boss.name} data-killed={boss.killed || undefined}>
        <span aria-hidden="true">{boss.killed ? "✓" : "·"}</span>
        <RaidIcon icon={boss.icon} size={20} />
        <span>{boss.name}{boss.count > 1 ? <small> ×{boss.count}</small> : null}</span>
        <span>{boss.firstKillAt ? <ForeverDate value={boss.firstKillAt} compact />
          : boss.seenAt ? <KillTime at={boss.seenAt} approximate after={boss.seenAfter} compact />
          : boss.beforeTracking ? <span className={styles.muted}>{t("profile.beforeTracking")}</span>
          : <span className={styles.muted}>{t("profile.notKilledShort")}</span>}</span>
      </li>)}</ol>}
    </section>; })}</div>
    {other.length > 0 && <><h4 className={styles.subheading}>{t("profile.otherRaids")}</h4><KillTable rows={other} /></>}
  </>;
}
