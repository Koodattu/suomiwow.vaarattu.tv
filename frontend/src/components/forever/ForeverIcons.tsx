"use client";

import Image from "next/image";
import type { IconType } from "react-icons";
import { GiBreastplate, GiCrossedSwords, GiFlagObjective, GiGems, GiHorseHead, GiLaurelsTrophy, GiRibbonMedal, GiScrollUnfurled, GiShakingHands, GiSkullCrossedBones, GiUpgrade } from "react-icons/gi";
import { FiBarChart2, FiShield, FiSmile, FiUser, FiUsers } from "react-icons/fi";
import GuildCrest from "@/components/GuildCrest";
import AlphaFittedCharacterRender from "@/components/ccg/AlphaFittedCharacterRender";
import type { GuildCrest as GuildCrestData } from "@/types";
import type { ForeverCharacterBoard, ForeverSpec } from "@/lib/forever-api";
import styles from "./icons.module.css";

/** Each section's icon, in the top bar and beside its title. */
export const sectionIcons = { characters: FiUser, guilds: FiUsers, raids: FiShield, analytics: FiBarChart2, namegame: FiSmile } satisfies Record<string, IconType>;

/** Each character leaderboard's icon, used on its tab and wherever its figure heads a column. */
export const recordBoardIcons: Record<ForeverCharacterBoard, IconType> = {
  leveling: GiUpgrade,
  itemLevel: GiBreastplate, epicsEquipped: GiGems, achievements: GiLaurelsTrophy, questsCompleted: GiScrollUnfurled, mounts: GiHorseHead, exalted: GiShakingHands,
  battlegroundsWon: GiFlagObjective, honorableKills: GiRibbonMedal, duelsWon: GiCrossedSwords, totalKills: GiSkullCrossedBones,
};

const CLASSES = new Set(["Druid", "Hunter", "Mage", "Paladin", "Priest", "Rogue", "Shaman", "Warlock", "Warrior"]);

/** A class icon framed in the class colour; decorative unless a label is given. */
export function ClassIcon({ className, size = 20, label }: { className?: string | null; size?: number; label?: string }) {
  if (!className || !CLASSES.has(className)) return null;
  return <Image className={styles.icon} src={`/icons/classicon_${className.toLowerCase()}.jpg`} width={size} height={size}
    alt={label ?? ""} aria-hidden={label ? undefined : true} />;
}

/** The talent tree with the most points, from Blizzard's own tree icon. */
export function SpecIcon({ spec, size = 20 }: { spec: ForeverSpec | null | undefined; size?: number }) {
  if (!spec?.icon) return null;
  return <Image className={styles.icon} src={spec.icon} width={size} height={size} alt="" aria-hidden unoptimized />;
}

/**
 * A full-body Armory render fitted like the collectible cards: the figure's measured top and feet fill the
 * parent's height, centred on the figure. The parent must be positioned and should not clip its sides.
 */
export function CharacterRender({ src, priority = false }: { src: string; priority?: boolean }) {
  return <AlphaFittedCharacterRender src={src} className={styles.render} priority={priority} />;
}

/** A raid's or boss's icon, grey for a boss not killed. It shrinks to fit a narrower column. */
export function RaidIcon({ icon, size = 40, grey = false, boss = false }: { icon: string | null | undefined; size?: number; grey?: boolean; boss?: boolean }) {
  return <span className={styles.raidIcon} data-grey={grey || undefined} data-boss={boss || undefined} style={{ width: size }} aria-hidden="true">
    {icon && <Image src={icon} width={size} height={size} alt="" unoptimized />}
  </span>;
}

const CREST_SIZE = 128;
// Without the faction circle only the banner is drawn, which hangs this far below the middle.
const BANNER_DROP = 5.5;
/**
 * The guild's in-game crest; guilds without one show their faction emblem. As in the retail pages, the
 * crest is always drawn at 128px, where its layer offsets are tuned, and scaled down to the requested size.
 */
export function GuildBadge({ crest, faction, size = 32 }: { crest?: GuildCrestData | null; faction?: string | null; size?: number }) {
  const circle = size >= 64;
  return <span className={styles.crest} style={{ width: size, height: size }} aria-hidden="true">
    {crest ? <span className={styles.crestScale} style={{ transform: `scale(${size / CREST_SIZE}) translateY(${circle ? 0 : -BANNER_DROP}px)` }}>
      <GuildCrest crest={crest} faction={faction ?? undefined} size={CREST_SIZE} drawFactionCircle={circle} />
    </span>
      : faction === "Horde" || faction === "Alliance"
        ? <Image src={`/custom_components/${faction.toLowerCase()}_circle.png`} width={size} height={size} alt="" />
        : <span className={styles.crestEmpty} />}
  </span>;
}
