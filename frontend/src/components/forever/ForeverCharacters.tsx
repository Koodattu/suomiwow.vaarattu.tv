"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import ForeverHeader from "./ForeverHeader";
import ForeverLeveling from "./ForeverLeveling";
import ForeverRecordsBoard, { recordsHref } from "./ForeverRecordsBoard";
import { foreverRecordBoards, type ForeverBoard, type ForeverRecordBoard } from "@/lib/forever-api";
import world from "./forever.module.css";
import styles from "./boards.module.css";

export const FOREVER_CHARACTERS_PATH = "/forever/characters";

/** Character leaderboards: leveling first, then each records board, as tabs of one page. */
function Boards({ initialData, now }: { initialData?: ForeverBoard; now: string }) {
  const t = useTranslations("forever"), params = useSearchParams();
  const requested = params.get("board") as ForeverRecordBoard | null;
  const board = requested && foreverRecordBoards.includes(requested) ? requested : null;
  return <>
    <nav className={styles.tabs} aria-label={t("records.board")}>
      <Link href={FOREVER_CHARACTERS_PATH} scroll={false} aria-current={board === null ? "page" : undefined}>{t("title")}</Link>
      <span className={styles.tabDivider} aria-hidden="true" />
      {foreverRecordBoards.map(key => <Link key={key} scroll={false} aria-current={key === board ? "page" : undefined}
        // Switching between record boards keeps the record filters; leaving leveling starts fresh.
        href={board ? recordsHref(FOREVER_CHARACTERS_PATH, params.toString(), { board: key, page: 1 }) : `${FOREVER_CHARACTERS_PATH}?board=${key}`}>
        {t(`records.boards.${key}`)}</Link>)}
    </nav>
    {board ? <ForeverRecordsBoard key="records" /> : <ForeverLeveling initialData={initialData} now={now} />}
  </>;
}

export default function ForeverCharacters({ initialData, now }: { initialData?: ForeverBoard; now: string }) {
  const t = useTranslations("forever");
  return <div className={world.world}><div className={world.shell}>
    <ForeverHeader title={t("charactersPage")} current="characters" />
    <Suspense fallback={<p className={world.empty} role="status">{t("loading")}</p>}><Boards initialData={initialData} now={now} /></Suspense>
  </div></div>;
}
