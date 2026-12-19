import { isFunGameSlug } from "../types";

const pages = new Set([
  "/", "/guilds", "/characters", "/search", "/tierlists", "/tierlists/characters",
  "/analytics", "/analytics/raids", "/analytics/compare", "/analytics/mechanics", "/analytics/network",
  "/death-analysis", "/events", "/livestreams", "/timetable", "/reporter", "/pickems", "/pickems-rules",
  "/ccg", "/ccg/open", "/ccg/collection", "/ccg/character-checker", "/ccg/leaderboard",
  "/ccg/leaderboard/records", "/collectibles", "/fun", "/fun/boss-mechanics/entombed-sentinels",
  "/tools", "/tools/rclc", "/forever", "/forever/leveling", "/forever/records", "/forever/raids",
  "/forever/analytics", "/forever/namegame", "/forever/search", "/forever/characters", "/forever/guilds",
]);

const profiles = { character: "/characters/:realm/:name", guild: "/guilds/:realm/:name" };
const templates: [RegExp, string][] = [
  [/^\/characters\/[^/]+\/[^/]+$/, profiles.character],
  [/^\/guilds\/[^/]+\/[^/]+$/, profiles.guild],
  [/^\/forever\/characters\/[^/]+$/, "/forever/characters/:character"],
  [/^\/forever\/guilds\/[^/]+$/, "/forever/guilds/:guild"],
  [/^\/reporter\/[^/]+$/, "/reporter/:slug"],
];

export function publicRoute(path: string) {
  if (path.length > 500 || /[?#\\\s]|%2f|%5c/i.test(path)) return null;
  if (pages.has(path)) return path;
  if (path.startsWith("/fun/") && isFunGameSlug(path.slice(5))) return "/fun/:game";
  return templates.find(([pattern]) => pattern.test(path))?.[1] ?? null;
}

export type Mode = "production" | "qa" | null;
export function configured(mode: Mode) {
  return mode === "production" ? location.origin === "https://suomiwow.vaarattu.tv"
    : mode === "qa" && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
}

export const preferenceKey = "suomiwow:optional-analytics:v1";
let storageFailed = false;
export function choice() {
  if (storageFailed) return "unavailable";
  try {
    const saved = localStorage.getItem(preferenceKey);
    if (navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl)
      return "blocked";
    return saved === null || saved === "yes" ? "yes" : "no";
  } catch {
    return "unavailable";
  }
}

export function saveChoice(value: "yes" | "no") {
  try {
    if (value === "no") localStorage.setItem(preferenceKey, value);
    else localStorage.removeItem(preferenceKey);
  } catch {
    storageFailed = true;
  }
  window.dispatchEvent(new Event(preferenceKey));
}

const surfaces = {
  progress: "/", guild_directory: "/guilds", ...profiles, pickems: "/pickems",
  ccg_leaderboard: "/ccg/leaderboard", collectibles: "/collectibles",
};
type Surface = keyof typeof surfaces;
type Kind = keyof typeof profiles;
const surface = Object.keys(surfaces) as Surface[];
const kind = ["guild", "character"] as const;
const timing = { latency: ["lt_1s", "1_3s", "gte_3s"], recovered: [true, false] } as const;
const schema = {
  landing_source: { source: ["search", "community", "other", "unknown"] },
  content_shown: { surface, result: ["ready", "empty"], ...timing },
  content_failed: { surface },
  progress_detail_opened: {},
  collectibles_explored: {},
  search_started: {},
  search_results_shown: { result_bucket: ["zero", "1_5", "6_20"], ...timing },
  search_failed: {},
  search_result_selected: { kind },
  search_detail_loaded: { kind },
} as const;

type Name = keyof typeof schema;
type Properties<N extends Name> = {
  [K in keyof typeof schema[N]]: (typeof schema[N])[K] extends readonly (infer V)[] ? V : never;
};

export function eventProperties<N extends Name>(name: N, properties: Properties<N>, locale: string) {
  if (!Object.hasOwn(schema, name) || (locale !== "en" && locale !== "fi")) return null;
  const fields = Object.entries(schema[name]);
  if (fields.length !== Object.keys(properties).length) return null;
  const safe: Record<string, unknown> = { schema_version: 1, locale };
  for (const [key, values] of fields) {
    const value = properties[key as keyof Properties<N>];
    if (!Object.hasOwn(properties, key) || !(values as readonly unknown[]).includes(value)) return null;
    safe[key] = value;
  }
  return JSON.stringify(safe);
}

// The server accepts templates only. Never normalize incoming raw paths into events.
export function validateEvent(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { pathname, type, event_name: name, properties } = input as Record<string, unknown>;
  if (typeof pathname !== "string" || (pathname !== "/fun/:game" && publicRoute(pathname) !== pathname)) return null;
  const size = Object.keys(input).length;
  if (type === "pageview" && size === 2) return { pathname, type };
  if (type !== "custom_event" || size !== 4 || typeof name !== "string" || !Object.hasOwn(schema, name)
    || typeof properties !== "string") return null;
  let decoded;
  try {
    decoded = JSON.parse(properties);
  } catch {
    return null;
  }
  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) return null;
  const { schema_version, locale, ...fields } = decoded;
  if (schema_version !== 1) return null;
  const safe = eventProperties(name as Name, fields, locale);
  if (!safe) return null;
  if (name.startsWith("content_") && surfaces[fields.surface as Surface] !== pathname) return null;
  if (name === "search_detail_loaded" ? profiles[fields.kind as Kind] !== pathname : name.startsWith("search_") && pathname !== "/search") return null;
  if (name === "progress_detail_opened" && pathname !== "/") return null;
  if (name === "collectibles_explored" && pathname !== "/collectibles") return null;
  return { pathname, type, event_name: name, properties: safe };
}

function source() {
  const entry = performance.getEntriesByType("navigation")[0];
  if (!entry || new URL(entry.name).pathname !== location.pathname) return null;
  if (!document.referrer) return "unknown";
  try {
    const { origin } = new URL(document.referrer);
    if (origin === location.origin) return null;
    if (["https://www.google.com", "https://www.google.fi", "https://www.bing.com", "https://duckduckgo.com"].includes(origin)) return "search";
    if (["https://discord.com", "https://www.twitch.tv", "https://raider.io", "https://www.warcraftlogs.com"].includes(origin)) return "community";
    return "other";
  } catch {
    return "unknown";
  }
}

// Only validated, bounded payloads enter the short FIFO. No retry or offline persistence.
function transport(mode: Mode) {
  let active: AbortController | null = null;
  const queue: string[] = [];
  function stop() {
    queue.length = 0;
    active?.abort();
    active = null;
  }
  async function drain() {
    while (queue.length) {
      if (choice() !== "yes") return stop();
      const controller = new AbortController();
      active = controller;
      const timer = setTimeout(() => controller.abort(), 3000);
      try {
        await fetch("/api/product-events", {
          method: "POST", headers: { "Content-Type": "application/json" },
          credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
          body: queue.shift(), signal: controller.signal,
        });
      } catch {
        // Blocked, aborted and offline sends are deliberately dropped.
      } finally {
        clearTimeout(timer);
      }
      if (controller !== active) return;
      active = null;
    }
  }
  function send(pathname: string, event?: { event_name: Name; properties: string }) {
    if (!configured(mode) || (mode === "production" && navigator.webdriver) || queue.length >= 12) return;
    const body = JSON.stringify({ pathname, type: event ? "custom_event" : "pageview", ...event });
    if (body.length > 512) return;
    queue.push(body);
    if (!active) void drain();
  }
  return { send, stop };
}

function eligiblePath(path: string, params: Pick<URLSearchParams, "has">) {
  if (["code", "state", "error", "connected", "fromShare", "access_token", "token"].some(key => params.has(key))) return null;
  return publicRoute(path);
}

type Status = "loading" | "failed" | "empty" | "ready";
export type Observation =
  | { surface: Surface; status: Status; engaged?: boolean }
  | { surface: "search"; query: string; status: Status; count: number };

function attempt() {
  return { start: performance.now(), failed: false, shown: false, engaged: false };
}

export function createJourney(mode: Mode) {
  const sink = transport(mode);
  let page: { path: string; route: string; outcome: ReturnType<typeof attempt>; query?: string } | undefined;
  let landing = true;
  let selection: { path: string; kind: Kind; expires: number } | undefined;

  let expiry: ReturnType<typeof setTimeout> | undefined;
  function forgetSelection() {
    clearTimeout(expiry);
    selection = undefined;
  }

  function clear() {
    page = undefined;
    discardPending();
  }

  function track<N extends Name>(name: N, props: Properties<N>) {
    const properties = eventProperties(name, props, document.documentElement.lang);
    if (page && properties) sink.send(page.route, { event_name: name, properties });
  }

  function observe(path: string, state?: Observation) {
    if (path !== location.pathname) return;
    const route = eligiblePath(path, new URLSearchParams(location.search));
    if (!route) {
      landing = false;
      page = undefined;
      forgetSelection();
      return;
    }
    if (choice() !== "yes" || !configured(mode)) return clear();
    if (page?.path !== path) {
      if (selection?.path !== path) forgetSelection();
      if (document.visibilityState !== "visible") {
        page = undefined;
        return;
      }
      page = { path, route, outcome: attempt() };
      sink.send(route);
      if (landing) {
        landing = false;
        const channel = source();
        if (channel) track("landing_source", { source: channel });
      }
    }
    if (!state || document.visibilityState !== "visible") return;
    if (state.surface === "search") {
      if (route !== "/search") return;
      if (page.query !== state.query) {
        page.query = state.query;
        page.outcome = attempt();
        forgetSelection();
        if (state.query.length >= 2) track("search_started", {});
      }
      if (state.query.length < 2) return;
    } else if (surfaces[state.surface] !== route) return;

    const outcome = page.outcome;
    if (!outcome.shown && state.status === "failed" && !outcome.failed) {
      outcome.failed = true;
      if (state.surface === "search") track("search_failed", {});
      else track("content_failed", { surface: state.surface });
    }
    if (state.status !== "ready" && state.status !== "empty") return;
    if (!outcome.shown) {
      outcome.shown = true;
      const ms = performance.now() - outcome.start;
      const latency = ms < 1000 ? "lt_1s" : ms < 3000 ? "1_3s" : "gte_3s";
      const recovered = outcome.failed;
      if (state.surface === "search") {
        track("search_results_shown", { result_bucket: !state.count ? "zero" : state.count <= 5 ? "1_5" : "6_20", latency, recovered });
      } else {
        track("content_shown", { surface: state.surface, result: state.status, latency, recovered });
        if (selection && selection.kind === state.surface && performance.now() < selection.expires && state.status === "ready") {
          track("search_detail_loaded", { kind: selection.kind });
        }
        forgetSelection();
      }
    }
    if (state.surface !== "search" && state.engaged && !outcome.engaged) {
      outcome.engaged = true;
      if (state.surface === "progress") track("progress_detail_opened", {});
      if (state.surface === "collectibles") track("collectibles_explored", {});
    }
  }

  function select(kind: Kind, href: string) {
    if (choice() !== "yes") return clear();
    if (page?.route !== "/search" || !page.outcome.shown || document.visibilityState !== "visible") return;
    const path = href.split(/[?#]/, 1)[0];
    if (publicRoute(path) !== profiles[kind]) return;
    forgetSelection();
    selection = { path, kind, expires: performance.now() + 60000 };
    expiry = setTimeout(forgetSelection, 60000);
    track("search_result_selected", { kind });
  }

  function discardPending() {
    forgetSelection();
    sink.stop();
  }

  return { observe, select, clear, discardPending };
}
