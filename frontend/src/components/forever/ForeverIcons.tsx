"use client";

import Image from "next/image";
import GuildCrest from "@/components/GuildCrest";
import type { GuildCrest as GuildCrestData } from "@/types";
import type { ForeverSpec } from "@/lib/forever-api";
import styles from "./icons.module.css";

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

export function RaidIcon({ icon, size = 40 }: { icon: string | null | undefined; size?: number }) {
  return <span className={styles.raidIcon} style={{ width: size, height: size }} aria-hidden="true">
    {icon && <Image src={icon} width={size} height={size} alt="" unoptimized />}
  </span>;
}

/** The guild's in-game crest; guilds without one show their faction emblem. */
export function GuildBadge({ crest, faction, size = 32 }: { crest?: GuildCrestData | null; faction?: string | null; size?: number }) {
  return <span className={styles.crest} style={{ width: size, height: size }} aria-hidden="true">
    {crest ? <GuildCrest crest={crest} faction={faction ?? undefined} size={size} drawFactionCircle={size >= 64} />
      : faction === "Horde" || faction === "Alliance"
        ? <Image src={`/custom_components/${faction.toLowerCase()}_circle.png`} width={size} height={size} alt="" />
        : <span className={styles.crestEmpty} />}
  </span>;
}
