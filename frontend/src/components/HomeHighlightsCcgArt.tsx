"use client";

import { useTranslations } from "next-intl";
import CollectibleCard from "@/components/ccg/CollectibleCard";
import PackBoosterVisual, { getPackTheme } from "@/components/ccg/PackBoosterVisual";
import packStyles from "@/components/ccg/pack-opening.module.css";
import type { CcgCard, CcgSet } from "@/types";

const CCG_PROMO_SET = {
  id: "6a7dd28ecba976067d36997f",
  slug: "the-venomous-abyss",
  zoneId: 53,
  raidName: "The Venomous Abyss",
  expansionName: "Midnight",
  state: "current",
  kind: "raid",
  enabledAt: "2026-09-09T10:06:48.828Z",
  themeKey: "venomous-abyss",
  theme: { mark: "TVA", accent: "#8CE52B", glow: "rgba(140, 229, 43, 0.38)" },
  customFinish: { key: "toxic", hardPity: 250 },
  backgroundPath: "/ccg/the-venomous-abyss-desktop.webp",
  packArtOffsetX: 52,
  cardCount: 280,
  ownedCards: 0,
  publicationWave: 2,
  lastPublishedAt: "2026-09-09T12:58:29.322Z",
} satisfies CcgSet;

const CCG_PROMO_YOLOBOLT_CARD = {
  id: "6aa157f528c74ea218b003ad",
  characterId: "698cd13057d282dad2e1db28",
  setNumber: 256,
  snapshotVersion: 1,
  snapshotKey: "the-venomous-abyss:2026-09-09",
  name: "Yolobolt",
  realm: "kazzak",
  region: "EU",
  guildId: "690789b7cac26f9ef1fc4ebd",
  guildName: "Tuju",
  guildRealm: "Kazzak",
  classID: 10,
  specName: "demonology",
  role: "dps",
  metric: "dps",
  itemLevel: 318,
  scores: { performance: 49.2, mechanics: 60.8, combined: 55, mythicPlus: 3195.9 },
  tierGrade: "C",
  avatarUrl: "https://render.worldofwarcraft.com/eu/character/kazzak/115/87645299-avatar.jpg",
  renderUrl: "/api/ccg/media/assets/6aa048aacba976067d3cf1f5",
  renderFit: { top: 0.0027548209366391185, ground: 0.8842975206611571, centerX: 0.5203643050360461 },
  alternativeArt: null,
  quip: null,
  backgroundCrop: { x: 32.32, y: 47.29, scale: 1.109 },
  performanceSnapshotAt: "2026-09-09T12:57:07.081Z",
  mediaCapturedAt: "2026-09-08T17:40:55.619Z",
  publicationWave: 2,
  publishedAt: "2026-09-09T12:58:29.322Z",
  set: CCG_PROMO_SET,
} satisfies CcgCard;

const CCG_PROMO_LAKU_CARD = {
  id: "6aa157f528c74ea218b003db",
  characterId: "69caa03355d67a743ef46daf",
  setNumber: 141,
  snapshotVersion: 2,
  snapshotKey: "the-venomous-abyss:2026-09-09",
  name: "Laku",
  realm: "stormreaver",
  region: "EU",
  guildId: "690bc8fc9c728d953ba60d9b",
  guildName: "Tony Halme Pro Skater",
  guildRealm: "Stormreaver",
  classID: 4,
  specName: "arcane",
  role: "dps",
  metric: "dps",
  itemLevel: 322,
  scores: { performance: 31.5, mechanics: 64.3, combined: 47.9, mythicPlus: 2837.2 },
  tierGrade: "D",
  avatarUrl: "https://render.worldofwarcraft.com/eu/character/stormreaver/117/186501237-avatar.jpg",
  renderUrl: "/api/ccg/media/assets/6aa04583cba976067d3cb49e",
  renderFit: { top: 0.00303951367781155, ground: 0.993920972644377, centerX: 0.5852629000728077 },
  alternativeArt: {
    characterArtFilename: "laku_clap.png",
    characterArtPath: "/ccg/alternative/character/laku_clap.png",
    characterArtEnabled: true,
    backgroundArtFilename: null,
    backgroundArtPath: null,
    backgroundArtEnabled: false,
  },
  quip: { text: "Boom", audioFilename: "lakuclap.mp3", audioPath: "/ccg/audio/quips/lakuclap.mp3" },
  backgroundCrop: { x: 19.7, y: 43.28, scale: 1.128 },
  performanceSnapshotAt: "2026-09-09T12:57:07.081Z",
  mediaCapturedAt: "2026-09-08T17:27:28.572Z",
  publicationWave: 2,
  publishedAt: "2026-09-09T12:58:29.322Z",
  set: CCG_PROMO_SET,
} satisfies CcgCard;

// Decorative pack and cards on the homepage CCG tile. Loaded after the page is interactive,
// together with the card styles, fonts and art it pulls in.
export default function HomeHighlightsCcgArt() {
  const ccg = useTranslations("ccg");

  return (
    <>
      <span className="absolute bottom-3 left-0 z-10 h-[7.4rem] w-[4.9rem] -rotate-[9deg] drop-shadow-[0_9px_9px_rgba(0,0,0,0.55)] transition-transform duration-300 ease-out group-hover:-translate-y-1 group-hover:-rotate-[12deg] motion-reduce:transform-none motion-reduce:transition-none sm:bottom-2 sm:-left-2">
        <span className="absolute bottom-0 left-0 w-[300px] origin-bottom-left scale-[0.225] sm:scale-[0.316]">
          <span className={packStyles.packButton} style={getPackTheme(CCG_PROMO_SET)}>
            <PackBoosterVisual title={CCG_PROMO_SET.raidName} cardsLabel={ccg("landing.cards")} />
          </span>
        </span>
      </span>

      <span className="absolute bottom-2 left-[4.75rem] z-20 hidden h-[7.7rem] w-[5.5rem] -rotate-[1deg] drop-shadow-[0_10px_10px_rgba(0,0,0,0.6)] transition-transform duration-300 ease-out group-hover:-translate-y-2 motion-reduce:transform-none motion-reduce:transition-none sm:block">
        <span className="absolute bottom-0 left-0 w-[410px] origin-bottom-left scale-[0.261]">
          <CollectibleCard card={CCG_PROMO_LAKU_CARD} finish="golden" width={400} forcedPointer={{ x: 0.4, y: 0.24 }} />
        </span>
      </span>

      <span className="absolute -right-2 bottom-2 z-30 h-[7.7rem] w-[5.5rem] rotate-[5deg] sm:hidden">
        <span className="absolute right-0 bottom-0 w-[410px] origin-bottom-right scale-[0.2]">
          <CollectibleCard card={CCG_PROMO_YOLOBOLT_CARD} finish="prismatic" width={400} renderPriority />
        </span>
      </span>

      <span className="absolute right-0 bottom-2 z-30 hidden h-[7.7rem] w-[5.5rem] rotate-[9deg] drop-shadow-[0_10px_10px_rgba(0,0,0,0.6)] transition-transform duration-300 ease-out group-hover:-translate-y-1 group-hover:rotate-[12deg] motion-reduce:transform-none motion-reduce:transition-none sm:block">
        <span className="absolute right-0 bottom-0 w-[410px] origin-bottom-right scale-[0.261]">
          <CollectibleCard card={CCG_PROMO_YOLOBOLT_CARD} finish="prismatic" width={400} forcedPointer={{ x: 0.7, y: 0.28 }} renderPriority />
        </span>
      </span>
    </>
  );
}
