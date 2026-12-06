"use client";

import { useEffect, useRef, useState } from "react";
import type { ForeverModel } from "@/lib/forever-api";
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

interface ZamRenderer {
  draw: (...args: unknown[]) => void; actors?: { isLoaded?: () => boolean }[];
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
        models: { id: current.modelId, type: 16 }, items: current.items,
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
      poll = window.setInterval(() => {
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
