"use client";

import { useJourney } from "@/components/ProductAnalytics";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { GiUpgrade } from "react-icons/gi";
import ForeverHeader from "./ForeverHeader";
import { recordBoardIcons } from "./ForeverIcons";
import ForeverLeveling from "./ForeverLeveling";
import ForeverRecordsBoard from "./ForeverRecordsBoard";
import { useCurrentTabInView } from "./ForeverShared";
import { boardHref } from "./useBoardAddress";
import { foreverRecordBoards, type ForeverRecordBoard } from "@/lib/forever-api";
import world from "./forever.module.css";
import styles from "./boards.module.css";

export const FOREVER_CHARACTERS_PATH = "/forever/characters";

/** Character leaderboards: leveling first, then each records board, as tabs of one page. */
function Boards() {
  const t = useTranslations("forever"), params = useSearchParams();
  const journey = useJourney();
  const requested = params.get("board") as ForeverRecordBoard | null;
  const board = requested && foreverRecordBoards.includes(requested) ? requested : null;
  const strip = useCurrentTabInView<HTMLElement>(board);
  return <>
    <nav ref={strip} className={styles.tabs} aria-label={t("records.board")}>
      <Link href={FOREVER_CHARACTERS_PATH} scroll={false} aria-current={board === null ? "page" : undefined}>
        <GiUpgrade aria-hidden="true" />{t("title")}</Link>
      <span className={styles.tabDivider} aria-hidden="true" />
      {foreverRecordBoards.map(key => { const Icon = recordBoardIcons[key]; return <Link key={key} onNavigate={() => journey?.discover("character_board")} scroll={false} aria-current={key === board ? "page" : undefined}
        // Switching between record boards keeps the record filters; leaving leveling starts fresh.
        href={board ? boardHref(FOREVER_CHARACTERS_PATH, params.toString(), { board: key, page: 1 }) : `${FOREVER_CHARACTERS_PATH}?board=${key}`}>
        <Icon aria-hidden="true" />{t(`records.boards.${key}`)}</Link>; })}
    </nav>
    {board ? <ForeverRecordsBoard key="records" /> : <ForeverLeveling />}
  </>;
}

export default function ForeverCharacters() {
  const t = useTranslations("forever");
  return <div className={world.world}><div className={world.shell}>
    <ForeverHeader title={t("charactersPage")} />
    <Boards />
  </div></div>;
}
