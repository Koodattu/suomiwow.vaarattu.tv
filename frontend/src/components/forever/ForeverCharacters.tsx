"use client";

import { useJourney } from "@/components/ProductAnalytics";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { recordBoardIcons } from "./ForeverIcons";
import ForeverLeveling from "./ForeverLeveling";
import ForeverRecordsBoard from "./ForeverRecordsBoard";
import { useCurrentTabInView } from "./ForeverShared";
import { boardHref } from "./useBoardAddress";
import { foreverCharacterBoards, readForeverCharacterBoard } from "@/lib/forever-api";
import world from "./forever.module.css";
import styles from "./boards.module.css";

/** Character leaderboards as tabs of one page. */
function Boards() {
  const t = useTranslations("forever"), params = useSearchParams();
  const journey = useJourney();
  const board = readForeverCharacterBoard(params.get("board"));
  const strip = useCurrentTabInView<HTMLElement>(board);
  return <>
    <nav ref={strip} className={styles.tabs} aria-label={t("records.board")}>
      {foreverCharacterBoards.map(key => { const Icon = recordBoardIcons[key]; return <Link key={key} onNavigate={() => journey?.discover("character_board")} scroll={false} aria-current={key === board ? "page" : undefined}
        // Boards share their filters, except the ones only leveling has and the guild, which it names differently.
        href={boardHref("/forever/characters", params.toString(), { board: key === foreverCharacterBoards[0] ? "" : key, page: 1,
          ...((key === "leveling") !== (board === "leveling") ? { guild: "", race: "", twitch: "" } : {}) })}>
        <Icon aria-hidden="true" />{t(key === "leveling" ? "title" : `records.boards.${key}`)}</Link>; })}
    </nav>
    {board === "leveling" ? <ForeverLeveling /> : <ForeverRecordsBoard />}
  </>;
}

export default function ForeverCharacters() {
  const t = useTranslations("forever");
  return <div className={world.world}><div className={world.shell}>
    <h1 className="sr-only">{t("charactersPage")}</h1>
    <Boards />
  </div></div>;
}
