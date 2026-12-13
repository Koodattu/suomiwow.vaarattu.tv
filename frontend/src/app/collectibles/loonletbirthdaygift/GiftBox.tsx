"use client";

import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { boxReducer, initialBox } from "@/lib/figurine-box";
import { getFigurineAudioMuted, setFigurineAudioMuted, unlockFigurineAudio } from "@/lib/figurine-audio";
import { GIFT_FIGURE } from "@/lib/figurine-gift";
import { useHydrated } from "@/lib/use-hydrated";
import styles from "@/app/tools/figurine-lab/figurine-lab.module.css";
// Static import: a content-hashed URL, so a rebaked sheet cannot be served stale.
import giftSilhouettes from "../../../../public/figurines/gifts/silhouettes.png";

const FigurineStage = dynamic(() => import("@/app/tools/figurine-lab/FigurineStage"), { ssr: false });
const lineup = [GIFT_FIGURE.name];

// The game's opening stage without its world: one sealed box with a known figure, opened once.
export default function GiftBox() {
  const t = useTranslations("collectiblesGift");
  const lab = useTranslations("figurineLab");
  const [state, dispatch] = useReducer(boxReducer, initialBox);
  const [files, setFiles] = useState<File[]>([]);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const hydrated = useHydrated();
  const savedMuted = useMemo(() => hydrated && getFigurineAudioMuted(), [hydrated]);
  const [chosenMuted, setMuted] = useState<boolean | null>(null);
  const muted = chosenMuted ?? savedMuted;
  const action = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (state.phase === "error") action.current?.focus({ preventScroll: true }); }, [state.phase]);
  // The bird downloads and is prepared behind the loading screen, so opening never waits for it.
  const [model, setModel] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const [stageProgress, setStageProgress] = useState(0), [stageLoaded, setStageLoaded] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const fail = () => { setModel("failed"); dispatch({ type: "failed" }); };
    const timeout = window.setTimeout(() => { controller.abort(); fail(); }, 30_000);
    void (async () => {
      try {
        const response = await fetch(GIFT_FIGURE.model, { signal: controller.signal });
        if (!response.ok) throw new Error("Model unavailable");
        const blob = await response.blob();
        if (blob.size !== GIFT_FIGURE.bytes) throw new Error("Incomplete model");
        if (!controller.signal.aborted) setFiles([new File([blob], "gift.glb")]);
      } catch { if (!controller.signal.aborted) fail(); }
      finally { window.clearTimeout(timeout); }
    })();
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [attempt]);
  // A failed bird does not hold the page: the box shows, and opening it retries.
  // Once shown, the page stays shown; a retry plays out on the box itself.
  const [loaded, setLoaded] = useState(false);
  if (!loaded && ((stageLoaded && model !== "loading") || webglUnavailable)) setLoaded(true);
  const progress = Math.round(100 * (0.85 * stageProgress + 0.15 * (model === "loading" ? 0 : 1)));

  const packaging = useMemo(() => ({ blind: t("boxBlind"), collect: t("boxCollect"), contents: t("boxContents"), openHere: lab("boxOpenHere") }), [t, lab]);
  function refetch() { setFiles([]); setModel("loading"); setAttempt((count) => count + 1); }
  function open() {
    unlockFigurineAudio();
    if (model === "failed") refetch();
    dispatch({ type: "open", selected: 0, ready: model === "ready" });
  }
  function retry() { unlockFigurineAudio(); refetch(); dispatch({ type: "retry" }); }
  function toggleSound() { unlockFigurineAudio(); setFigurineAudioMuted(!muted); setMuted(!muted); }
  const failed = state.phase === "error";

  return <main className={styles.showcase} data-phase={state.phase}>
    <button type="button" className={styles.soundToggle} aria-pressed={!muted} onClick={toggleSound}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />{muted ? <path d="m16 9.5 5 5m0-5-5 5" /> : <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />}</svg>
      <span>{lab(muted ? "soundOff" : "soundOn")}</span>
    </button>
    <FigurineStage immersive files={files} boxMode rotate={false} open={state.phase === "opening" || state.phase === "revealed"} charging={state.phase === "loading"}
      interactive={loaded && state.phase === "sealed" && !webglUnavailable} ready={loaded} round={state.round} onBoxTap={open} lineup={lineup} silhouettes={giftSilhouettes.src}
      onStatus={(status) => {
        setWebglUnavailable(status === "webgl");
        if (status === "ready") { setModel("ready"); dispatch({ type: "loaded" }); }
        else if (status === "error" || status === "webgl") { setModel("failed"); dispatch({ type: "failed" }); }
      }}
      onProgress={setStageProgress} onLoaded={() => setStageLoaded(true)}
      onRevealed={() => dispatch({ type: "revealed" })}
      labels={{ loading: lab("drawLoading"), ready: lab("drawOpening"), empty: t("giftBox"), error: t("loadError"), webgl: lab("webglError"), box: t("giftBox"), boxTitle: t("boxTitle"), boxSubtitle: t("boxSubtitle"), series: t("series"), packaging }} />
    <div className={styles.worldLoader} data-done={loaded} role="status" aria-hidden={loaded}>
      <span>{t("preparing")}</span>
      <div className={styles.worldLoaderBar}><i style={{ width: `${progress}%` }} /></div>
    </div>
    <div className={styles.showcaseHud}>
      <div className={styles.revealIdentity} aria-live="polite" aria-atomic="true">
        {state.phase === "revealed" ? <><h1>{GIFT_FIGURE.name}</h1><p>{t("revealLine")}</p></>
          : failed ? <><h1>{lab("drawErrorTitle")}</h1><p>{webglUnavailable ? lab("webglError") : t("loadError")}</p></>
          : <span className={styles.srOnly}>{lab(state.phase === "loading" ? "drawLoading" : state.phase === "opening" ? "drawOpening" : "mysteryTitle")}</span>}
      </div>
      {loaded && state.phase === "sealed" && <button type="button" className={styles.tapHint} disabled={webglUnavailable} onClick={open}>{lab("pullToOpen")}</button>}
      {failed && !webglUnavailable && <button ref={action} type="button" className={styles.primary} onClick={retry}>{lab("retryBox")}</button>}
    </div>
  </main>;
}
