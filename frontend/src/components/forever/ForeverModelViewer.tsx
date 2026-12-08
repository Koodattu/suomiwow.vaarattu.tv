"use client";

import { useEffect, useRef, useState } from "react";
import type { ForeverModel } from "@/lib/forever-api";
import { SPARE_SLOT, viewerWeapons } from "@/lib/forever-model";
import styles from "./profile.module.css";

// Wowhead's model viewer, the one on its item pages, draws the character from Wowhead's converted game files
// (see docs/forever-armory-inspiration.md). Wowhead sends no CORS headers, so the viewer and its files come
// through the /modelviewer rewrite in next.config.ts. The build is pinned so a Wowhead update cannot change it
// unannounced. The viewer needs jQuery and a few globals from Wowhead's own pages.
const VIEWER = "/modelviewer/classicplus/deployment/viewer/35ee72d/viewer.min.js";
const JQUERY = "https://cdnjs.cloudflare.com/ajax/libs/jquery/3.7.1/jquery.min.js";
const JQUERY_INTEGRITY = "sha512-v2CJ7UaYy4JwqLDIrZUI/4hqeoQieOmAZNXBeQyjo21dadnwR+8ZaIJVT8EE2iyI61OV8e6M8PP2/4hpQINQ/g==";
// A model that has not loaded by then is given up, and the render image stays.
const LOAD_TIMEOUT = 45_000;

interface ZamActor { isLoaded?: () => boolean; setSheath?: (main: number, off: number) => void; clearSlots?: (slots: string) => void }
interface ZamRenderer {
  draw: (...args: unknown[]) => void; actors?: ZamActor[];
  downloads?: Record<string, { total: number; loaded: number }>;
}
interface ZamViewer { renderer?: ZamRenderer; destroy?: () => void }
declare global {
  interface Window {
    WH?: { debug?: () => void; defaultAnimation?: string; WebP?: { getImageExtension: () => string } };
    jQuery?: (element: HTMLElement) => unknown;
    ZamModelViewer?: new (options: Record<string, unknown>) => ZamViewer;
  }
}

function loadScript(src: string, integrity?: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    if (integrity) { script.integrity = integrity; script.crossOrigin = "anonymous"; }
    script.onload = () => resolve();
    script.onerror = () => { script.remove(); reject(new Error(`Could not load ${src}`)); };
    document.head.append(script);
  });
}

let scripts: Promise<void> | undefined;
function loadViewer() {
  scripts ??= (async () => {
    const wh = (window.WH ??= {});
    wh.debug ??= () => {};
    wh.defaultAnimation ??= "Stand";
    wh.WebP ??= { getImageExtension: () => ".webp" };
    if (!window.jQuery) await loadScript(JQUERY, JQUERY_INTEGRITY);
    if (!window.ZamModelViewer) await loadScript(VIEWER);
  })().catch(error => { scripts = undefined; throw error; });
  return scripts;
}

type AttachmentPicker = (this: PatchedActor, slot: number, item: unknown) => number[];
interface PatchedActor { v?: { options?: { weaponPoints?: Record<number, number> } }; d?: { bk?: { G?: number[] } } }
const PATCHED = Symbol("weaponPoints");
/**
 * The viewer can hold every weapon or put every weapon away, nothing in between, and has no slot for a third weapon.
 * Its character class picks each item's attachment points in a method this pinned build names `Az(slot, item)`, run
 * every frame; the patch answers for the slots listed in the viewer's `weaponPoints` option and leaves the rest to it.
 * Returns false for a build without that method, which then gets the viewer's own put-away look instead.
 */
function patchAttachments(actor: object): boolean {
  const proto = Object.getPrototypeOf(actor) as { Az?: AttachmentPicker; [PATCHED]?: true };
  if (proto[PATCHED]) return true;
  const original = proto.Az;
  if (typeof original !== "function" || original.length !== 2) return false;
  proto.Az = function (slot, item) {
    const point = this.v?.options?.weaponPoints?.[slot];
    if (point === undefined) return original.call(this, slot, item);
    // The model's attachment lookup: -1 or missing means the model has no such point.
    const index = this.d?.bk?.G?.[point];
    return index !== undefined && index > -1 ? [index] : [];
  };
  proto[PATCHED] = true;
  return true;
}

function webglAvailable() {
  try { const canvas = document.createElement("canvas"); return !!(canvas.getContext("webgl2") ?? canvas.getContext("webgl")); }
  catch { return false; }
}

/**
 * The character in 3D, drawn into the paperdoll figure. It stays invisible until the character and its files
 * have loaded, then reports `ready` so it replaces the render image in one step; `failed` when there is no WebGL
 * or the viewer cannot load.
 */
export default function ForeverModelViewer({ model, onState }: { model: ForeverModel; onState: (state: "ready" | "failed") => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const report = useRef(onState);
  useEffect(() => { report.current = onState; });
  const key = JSON.stringify(model);

  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    if (!webglAvailable()) { report.current("failed"); return; }
    const current: ForeverModel = JSON.parse(key);
    const weapons = viewerWeapons(current.weapons);
    let viewer: ZamViewer | undefined, poll: number | undefined, cancelled = false, visible = true;
    const fail = () => { if (!cancelled) report.current("failed"); };
    // The mouse wheel scrolls the page instead of zooming the character.
    const keepScroll = (event: WheelEvent) => event.stopPropagation();
    container.addEventListener("wheel", keepScroll, { capture: true });
    // Nothing is drawn while the figure is off screen.
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
    observer.observe(container);

    loadViewer().then(() => {
      if (cancelled || !window.ZamModelViewer || !window.jQuery) return;
      viewer = new window.ZamModelViewer({
        type: 2, contentPath: `${location.origin}/modelviewer/classicplus/`, container: window.jQuery(container),
        aspect: container.clientWidth / Math.max(1, container.clientHeight), hd: false,
        models: { id: current.modelId, type: 16 }, items: [...current.items, ...weapons.items], weaponPoints: weapons.points,
        // Empty choices draw a black silhouette, so a character whose look is unknown gets the default look instead.
        ...(current.customizations.length
          ? { charCustomization: { options: current.customizations, sheathMain: weapons.sheathMain, sheathOff: weapons.sheathOff } } : {}),
      });
      const renderer = viewer.renderer;
      if (renderer) {
        const draw = renderer.draw.bind(renderer);
        renderer.draw = (...args) => { if (visible) draw(...args); };
      }
      container.querySelector("canvas")?.addEventListener("webglcontextlost", fail);
      const started = Date.now();
      const loaded = (renderer?: ZamRenderer) => !!renderer?.actors?.[0]?.isLoaded?.()
        && Object.values(renderer.downloads ?? {}).every(file => file.loaded >= file.total);
      let prepared = false;
      poll = window.setInterval(() => {
        const actor = viewer?.renderer?.actors?.[0];
        if (actor && !prepared) {
          prepared = true;
          const { fallback } = weapons;
          if (!patchAttachments(actor) && fallback) {
            actor.setSheath?.(fallback.sheathMain, fallback.sheathOff);
            if (fallback.clearSpare) actor.clearSlots?.(String(SPARE_SLOT));
          } else if (!current.customizations.length) actor.setSheath?.(weapons.sheathMain, weapons.sheathOff);
        }
        if (loaded(viewer?.renderer)) { window.clearInterval(poll); setReady(true); report.current("ready"); }
        else if (Date.now() - started > LOAD_TIMEOUT) { window.clearInterval(poll); fail(); }
      }, 200);
    }, fail);

    return () => {
      cancelled = true;
      setReady(false);
      window.clearInterval(poll);
      observer.disconnect();
      container.removeEventListener("wheel", keepScroll, { capture: true });
      const canvas = container.querySelector("canvas");
      try { viewer?.destroy?.(); } catch { /* The page is leaving the viewer either way. */ }
      // Browsers allow only a few live WebGL contexts, so the old one is released at once.
      (canvas?.getContext("webgl2") ?? canvas?.getContext("webgl"))?.getExtension("WEBGL_lose_context")?.loseContext();
      container.replaceChildren();
    };
  }, [key]);

  return <div ref={ref} className={styles.model} data-ready={ready || undefined} />;
}
