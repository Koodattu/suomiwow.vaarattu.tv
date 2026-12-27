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

const foreverProfiles = { character: "/forever/characters/:character", guild: "/forever/guilds/:guild" };
const profiles = { character: "/characters/:realm/:name", guild: "/guilds/:realm/:name" };
const templates: [RegExp, string][] = [
  [/^\/characters\/[^/]+\/[^/]+$/, profiles.character],
  [/^\/guilds\/[^/]+\/[^/]+$/, profiles.guild],
  [/^\/forever\/characters\/[^/]+$/, foreverProfiles.character],
  [/^\/forever\/guilds\/[^/]+$/, foreverProfiles.guild],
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
  forever_directory: "/forever/guilds", forever_guild: foreverProfiles.guild,
  forever_character: foreverProfiles.character, forever_raids: "/forever/raids",
};
type Surface = keyof typeof surfaces;
type Kind = keyof typeof profiles;
const surface = Object.keys(surfaces) as Surface[];
const kind = ["guild", "character"] as const;
const timing = { latency: ["lt_1s", "1_3s", "gte_3s"], recovered: [true, false] } as const;
const ranking = ["rankings", "combined", "mechanics", "mythic-plus"] as const;
const taskPaths = { ccg_pack: "/ccg/open", pickems_submit: "/pickems", rclc_import: "/tools/rclc" };
type Task = keyof typeof taskPaths;
const task = Object.keys(taskPaths) as Task[];
const channels = new Map<string, string>([
  ["https://www.google.com", "google"], ["https://www.google.fi", "google"],
  ["https://www.bing.com", "bing"], ["https://duckduckgo.com", "duckduckgo"],
  ["https://discord.gg", "discord"], ["https://canary.discord.com", "discord"],
  ["https://www.reddit.com", "reddit"], ["https://old.reddit.com", "reddit"],
  ["https://l.facebook.com", "facebook"], ["https://www.facebook.com", "facebook"],
  ["https://www.youtube.com", "youtube"], ["https://t.co", "x"],
  ["https://discord.com", "discord"], ["https://www.twitch.tv", "twitch"],
  ["https://raider.io", "raiderio"], ["https://raiderio.com", "raiderio"],
  ["https://www.warcraftlogs.com", "warcraftlogs"],
] as const);
const campaignChannels = new Set(["discord", "twitch", "youtube", "reddit", "facebook", "x"]);
const campaigns = ["forever", "raids", "announcement", "community"] as const;
const actions = {
  directory_filter: ["/guilds", "/forever/guilds"], directory_page: ["/forever/guilds"],
  directory_sort: ["/forever/guilds"], roster_filter: [foreverProfiles.guild, profiles.guild],
  roster_page: [foreverProfiles.guild], roster_sort: [foreverProfiles.guild],
  raid_standings: ["/forever/raids"], guild_raid: [profiles.guild, foreverProfiles.guild],
  character_reports: [profiles.character], character_tab: [profiles.character],
  character_board: ["/forever/characters"],
};
type Action = keyof typeof actions;
const guildOrder = ["sizeDesc", "sizeAsc", "activeDesc", "new60Desc", "level60Desc", "itemLevelDesc", "progressDesc", "foundedAsc", "nameAsc", "nameDesc"] as const;
const schema = {
  layout_stability: {
    viewport: ["narrow", "medium", "wide", "unknown"], rating: ["good", "needs_improvement", "poor"],
    moved: ["table", "nav", "header", "footer", "main", "media", "other", "unknown", "none"],
  },
  discovery_action: { action: Object.keys(actions) as Action[] },
  directory_selection: { position: ["1_10", "11_20", "21_50", "51_plus"], sort: guildOrder, filtered: [true, false] },
  forever_search_started: {},
  forever_search_failed: {},
  forever_search_results: { result: ["ready", "empty"], ...timing },
  forever_search_selected: { kind, via: ["suggestion", "results"] },
  forever_search_loaded: { kind, via: ["suggestion", "results"] },
  landing_source: { source: ["search", "community", "other", "unknown"], channel: [...channels.values(), "other", "unknown"], campaign: ["none", ...campaigns] },
  guild_link_opened: { destination: ["raiderio", "warcraftlogs"] },
  ranking_mode_viewed: { mode: ranking },
  ranking_results_shown: { mode: ranking, result: ["ready", "empty"], ...timing },
  ranking_failed: { mode: ranking },
  suggestions_started: {},
  suggestions_shown: { result: ["ready", "empty"], ...timing },
  suggestions_failed: {},
  suggestion_selected: { kind },
  suggestion_detail_loaded: { kind },
  task_started: { task },
  task_finished: { task, result: ["success", "failure"], latency: timing.latency },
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

const vitalLimits = { lcp: 120000, inp: 60000, cls: 100 };

type ShiftEntry = PerformanceEntry & { value?: number; sources?: { node?: Element | null }[] };

function movedArea(entries: PerformanceEntry[]): Properties<"layout_stability">["moved"] {
  // A shifted element is a symptom, not necessarily what triggered the shift.
  let largest: ShiftEntry | undefined;
  for (const entry of entries as ShiftEntry[]) {
    if ((entry.value ?? 0) > (largest?.value ?? 0)) largest = entry;
  }
  const node = largest?.sources?.find(source => source.node)?.node;
  if (!node?.closest) return "unknown";
  const tag = node.closest("table,nav,header,footer,main,img,video,canvas,iframe")?.tagName.toLowerCase();
  if (tag === "table" || tag === "nav" || tag === "header" || tag === "footer" || tag === "main") return tag;
  return tag ? "media" : "other";
}

function performanceEvent(pathname: string, key: string, value: unknown) {
  if (key !== "lcp" && key !== "inp" && key !== "cls") return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > vitalLimits[key]) return null;
  return { type: "performance", pathname, [key]: key === "cls" ? Math.round(value * 1000) / 1000 : Math.round(value) };
}

// The server accepts templates only. Never normalize incoming raw paths into events.
export function validateEvent(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { pathname, type, event_name: name, properties } = input as Record<string, unknown>;
  if (typeof pathname !== "string" || (pathname !== "/fun/:game" && publicRoute(pathname) !== pathname)) return null;
  const size = Object.keys(input).length;
  if (type === "pageview" && size === 2) return { pathname, type };
  if (type === "performance" && size === 3) {
    const field = Object.keys(input).find(key => Object.hasOwn(vitalLimits, key));
    return field ? performanceEvent(pathname, field, (input as Record<string, unknown>)[field]) : null;
  }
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
  if (name === "landing_source") {
    // Older tabs omit campaign and sometimes channel.
    if (!Object.hasOwn(fields, "channel")) fields.channel = "unknown";
    if (!Object.hasOwn(fields, "campaign")) fields.campaign = "none";
    if (fields.campaign !== "none" && (fields.source !== "community" || !campaignChannels.has(fields.channel))) return null;
  }
  const safe = eventProperties(name as Name, fields, locale);
  if (!safe) return null;
  if (name === "discovery_action" && !actions[fields.action as Action].includes(pathname)) return null;
  if (name === "directory_selection" && pathname !== "/forever/guilds") return null;
  if (name.startsWith("forever_search_")) {
    if (name === "forever_search_loaded") {
      if (pathname !== foreverProfiles[fields.kind as Kind]) return null;
    } else if (name === "forever_search_selected" && fields.via === "suggestion") {
      if (!pathname.startsWith("/forever")) return null;
    } else if (pathname !== "/forever/search") return null;
  }
  if (name.startsWith("content_") && surfaces[fields.surface as Surface] !== pathname) return null;
  if (name === "search_detail_loaded" || name === "suggestion_detail_loaded") {
    if (profiles[fields.kind as Kind] !== pathname) return null;
  } else if (name.startsWith("search_") && pathname !== "/search") return null;
  if (name.startsWith("ranking_") && pathname !== "/characters") return null;
  if (name.startsWith("task_") && taskPaths[fields.task as Task] !== pathname) return null;
  if (name === "guild_link_opened" && pathname !== profiles.guild && pathname !== foreverProfiles.guild && pathname !== "/guilds") return null;
  if (name === "progress_detail_opened" && pathname !== "/") return null;
  if (name === "collectibles_explored" && pathname !== "/collectibles") return null;
  return { pathname, type, event_name: name, properties: safe };
}

function source(params: URLSearchParams): Properties<"landing_source"> | null {
  let origin;
  try {
    if (document.referrer) origin = new URL(document.referrer).origin;
  } catch {
    // Invalid referrers carry no attribution.
  }
  if (origin === location.origin) return null;
  const tags = params.getAll("utm_source");
  const names = params.getAll("utm_campaign");
  const campaign = campaigns.find(value => value === names[0]);
  if (tags.length === 1 && names.length === 1 && campaignChannels.has(tags[0]) && campaign)
    return { source: "community", channel: tags[0], campaign };
  if (!origin) return { source: "unknown", channel: "unknown", campaign: "none" };
  const channel = channels.get(origin);
  if (!channel) return { source: "other", channel: "other", campaign: "none" };
  return { source: ["google", "bing", "duckduckgo"].includes(channel) ? "search" : "community", channel, campaign: "none" };
}

// Only validated, bounded payloads enter the short FIFO. No retry or offline persistence.
function transport(mode: Mode) {
  let active: AbortController | null = null;
  const queue: string[] = [];
  const independent = new Set<AbortController>();
  function stop(leaving = false) {
    if (!leaving) {
      for (const request of independent) request.abort();
      independent.clear();
    }
    queue.length = 0;
    active?.abort();
    active = null;
  }
  async function post(body: string, controller: AbortController, keepalive: boolean, url = "/api/product-events") {
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
        body, keepalive, signal: controller.signal,
      });
    } catch {
      // Blocked, aborted and offline sends are deliberately dropped.
    } finally {
      clearTimeout(timer);
    }
  }
  async function drain() {
    while (queue.length) {
      if (choice() !== "yes") return stop();
      const controller = new AbortController();
      active = controller;
      await post(queue.shift()!, controller, false);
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
  function vital(event: NonNullable<ReturnType<typeof performanceEvent>> |
    { type: "custom_event"; pathname: string; event_name: "layout_stability"; properties: string }) {
    if (!configured(mode) || (mode === "production" && navigator.webdriver) || choice() !== "yes") return;
    // CLS and INP often finalize while leaving. Never put them behind the event queue.
    const controller = new AbortController();
    independent.add(controller);
    void post(JSON.stringify(event), controller, true).finally(() => independent.delete(controller));
  }
  // This private counter never goes through the Rybbit transport or its queue.
  function profile(surface: Surface, key: string, via: string) {
    if (mode !== "production" || !configured(mode) || navigator.webdriver || choice() !== "yes") return;
    if (!["guild", "character", "forever_guild", "forever_character"].includes(surface)) return;
    if (surface === "character" ? !/^[1-9]\d{0,14}:[1-9]\d?$/.test(key) : !/^[a-f0-9]{24}$/.test(key)) return;
    const controller = new AbortController();
    independent.add(controller);
    const body = JSON.stringify({ surface, key, via, eventId: crypto.randomUUID() });
    void post(body, controller, false, "/api/telemetry/profile").finally(() => independent.delete(controller));
  }
  return { send, stop, vital, profile };
}

function eligiblePath(path: string, params: Pick<URLSearchParams, "has">) {
  if (["code", "state", "error", "connected", "fromShare", "access_token", "token"].some(key => params.has(key))) return null;
  return publicRoute(path);
}

export type Ranking = (typeof ranking)[number];
export type Status = "loading" | "failed" | "empty" | "ready";
export type Observation =
  | { surface: Surface; status: Status; engaged?: boolean; profileKey?: string }
  | { surface: "search"; query: string; status: Status; count: number };

function attempt() {
  return { start: performance.now(), failed: false, shown: false, engaged: false };
}

function latency(start: number): (typeof timing.latency)[number] {
  const ms = performance.now() - start;
  return ms < 1000 ? "lt_1s" : ms < 3000 ? "1_3s" : "gte_3s";
}

type Attempt = ReturnType<typeof attempt>;
type Page = {
  path: string;
  route: string;
  outcome: Attempt;
  via: string;
  query?: string;
  ranking?: Attempt & { mode: Ranking };
  suggestions?: Attempt;
  actions?: Set<Action>;
};

export function createJourney(mode: Mode) {
  const sink = transport(mode);
  let page: Page | undefined;
  let documentPath: string | undefined;
  let viewport: Properties<"layout_stability">["viewport"] = "unknown";
  const reported = new Set<string>();
  let landing = true;
  let selection: { path: string; kind: Kind; expires: number; suggestion: boolean; forever: boolean } | undefined;

  let expiry: ReturnType<typeof setTimeout> | undefined;
  function forgetSelection() {
    clearTimeout(expiry);
    selection = undefined;
  }

  function clear() {
    page = undefined;
    documentPath = undefined;
    discardPending();
  }

  function leave() {
    page = undefined;
    forgetSelection();
    sink.stop(true);
  }

  // Restrict document metrics to uninterrupted eligible landings. Later SPA
  // screens can have different privacy rules and are not separate page loads.
  function reportVital({ name, value, navigationType, entries = [] }: {
    name: string; value: number; navigationType: string; entries?: PerformanceEntry[];
  }) {
    if (!documentPath || location.pathname !== documentPath || choice() !== "yes" ||
      navigationType === "soft-navigation" || reported.has(name)) return;
    const route = eligiblePath(documentPath, new URLSearchParams(location.search));
    if (!route) return;
    const event = performanceEvent(route, name.toLowerCase(), value);
    if (!event) return;
    reported.add(name);
    sink.vital(event);
    if (name === "CLS") {
      const properties = eventProperties("layout_stability", {
        viewport, rating: value <= 0.1 ? "good" : value <= 0.25 ? "needs_improvement" : "poor",
        moved: value === 0 ? "none" : movedArea(entries),
      }, document.documentElement.lang);
      if (properties) sink.vital({ type: "custom_event", pathname: route, event_name: "layout_stability", properties });
    }
  }

  function track<N extends Name>(name: N, props: Properties<N>) {
    const properties = eventProperties(name, props, document.documentElement.lang);
    if (page && properties) sink.send(page.route, { event_name: name, properties });
  }

  function observe(path: string, state?: Observation) {
    if (path !== location.pathname) return;
    const route = eligiblePath(path, new URLSearchParams(location.search));
    if (path !== documentPath || !route) documentPath = undefined;
    if (!route) {
      landing = false;
      page = undefined;
      forgetSelection();
      return;
    }
    if (choice() !== "yes" || !configured(mode)) {
      landing = false;
      return clear();
    }
    if (page?.path !== path) {
      if (selection?.path !== path) forgetSelection();
      if (document.visibilityState !== "visible") {
        page = undefined;
        return;
      }
      // Only a broad source crosses into the private counter, never the previous entity.
      const from = page?.route;
      const via = selection && performance.now() < selection.expires ? "search"
        : !from ? (landing ? "entry" : "other")
        : from === "/guilds" || from === "/forever/guilds" ? "directory"
        : from === profiles.guild || from === foreverProfiles.guild ? "guild"
        : from === profiles.character || from === foreverProfiles.character ? "character"
        : from === "/" || from === "/forever/raids" || from === "/characters" || from === "/forever/characters" ? "standings"
        : "other";
      page = { path, route, outcome: attempt(), via };
      sink.send(route);
      if (landing) {
        landing = false;
        const initial = performance.getEntriesByType("navigation")[0];
        const url = initial && new URL(initial.name);
        if (url && url.pathname === path && eligiblePath(path, url.searchParams)) {
          documentPath = path;
          const width = window.innerWidth;
          viewport = !width ? "unknown" : width < 640 ? "narrow" : width < 1024 ? "medium" : "wide";
          const channel = source(url.searchParams);
          if (channel) track("landing_source", channel);
        }
      }
    }
    if (!state || document.visibilityState !== "visible") return;
    if (state.surface === "search") {
      if (route !== "/search" && route !== "/forever/search") return;
      const minimum = route === "/search" ? 2 : 1;
      if (page.query !== state.query) {
        page.query = state.query;
        page.outcome = attempt();
        forgetSelection();
        if (state.query.length >= minimum) track(route === "/search" ? "search_started" : "forever_search_started", {});
      }
      if (state.query.length < minimum) return;
    } else if (surfaces[state.surface] !== route) return;

    const outcome = page.outcome;
    if (!outcome.shown && state.status === "failed" && !outcome.failed) {
      outcome.failed = true;
      if (state.surface === "search") track(route === "/search" ? "search_failed" : "forever_search_failed", {});
      else track("content_failed", { surface: state.surface });
    }
    if (state.status !== "ready" && state.status !== "empty") return;
    if (!outcome.shown) {
      outcome.shown = true;
      const time = { latency: latency(outcome.start), recovered: outcome.failed };
      if (state.surface === "search") {
        if (route === "/forever/search") track("forever_search_results", { result: state.status, ...time });
        else track("search_results_shown", { result_bucket: !state.count ? "zero" : state.count <= 5 ? "1_5" : "6_20", ...time });
      } else {
        track("content_shown", { surface: state.surface, result: state.status, ...time });
        if (state.status === "ready" && state.profileKey) sink.profile(state.surface, state.profileKey, page.via);
        if (selection && selection.path === path && performance.now() < selection.expires && state.status === "ready") {
          if (selection.forever) track("forever_search_loaded", { kind: selection.kind, via: selection.suggestion ? "suggestion" : "results" });
          else track(selection.suggestion ? "suggestion_detail_loaded" : "search_detail_loaded", { kind: selection.kind });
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

  function current() {
    if (page && page.path === location.pathname && eligiblePath(page.path, new URLSearchParams(location.search)) && choice() === "yes" && document.visibilityState === "visible") return page;
  }

  function observeRanking(mode: Ranking, status: Status) {
    observe("/characters");
    const here = current();
    if (here?.route !== "/characters") return;
    if (here.ranking?.mode !== mode) {
      here.ranking = { ...attempt(), mode };
      track("ranking_mode_viewed", { mode });
    }
    const a = here.ranking;
    if (a.shown || status === "loading") return;
    if (status === "failed") {
      if (!a.failed) track("ranking_failed", { mode });
      a.failed = true;
    } else {
      a.shown = true;
      track("ranking_results_shown", { mode, result: status, recovered: a.failed, latency: latency(a.start) });
    }
  }

  function suggestions(status: Status | "closed") {
    const here = current();
    if (!here) return;
    if (status === "closed") {
      here.suggestions = undefined;
      return;
    }
    if (!here.suggestions) {
      here.suggestions = attempt();
      track("suggestions_started", {});
    }
    const a = here.suggestions;
    if (a.shown || status === "loading") return;
    if (status === "failed") {
      if (!a.failed) track("suggestions_failed", {});
      a.failed = true;
    } else {
      a.shown = true;
      track("suggestions_shown", { result: status, recovered: a.failed, latency: latency(a.start) });
    }
  }

  function select(kind: Kind, href: string, suggestion = false) {
    const here = current();
    if (!here || (suggestion ? !here.suggestions?.shown : here.route !== "/search" || !here.outcome.shown)) return;
    const path = href.split(/[?#]/, 1)[0];
    if (publicRoute(path) !== profiles[kind]) return;
    forgetSelection();
    selection = { path, kind, suggestion, forever: false, expires: performance.now() + 60000 };
    expiry = setTimeout(forgetSelection, 60000);
    track(suggestion ? "suggestion_selected" : "search_result_selected", { kind });
  }

  function foreverSelect(href: string, via: "suggestion" | "results") {
    const here = current();
    if (!here?.route.startsWith("/forever") || (via === "results" && here.route !== "/forever/search")) return;
    const path = href.split(/[?#]/, 1)[0];
    const kind = publicRoute(path) === foreverProfiles.guild ? "guild" : "character";
    if (publicRoute(path) !== foreverProfiles[kind]) return;
    forgetSelection();
    selection = { path, kind, suggestion: via === "suggestion", forever: true, expires: performance.now() + 60000 };
    expiry = setTimeout(forgetSelection, 60000);
    track("forever_search_selected", { kind, via });
  }

  function discover(action: Action) {
    const here = current();
    if (!here || !actions[action].includes(here.route)) return;
    here.actions ??= new Set();
    if (here.actions.has(action)) return;
    here.actions.add(action);
    track("discovery_action", { action });
  }

  function directorySelection(rank: number, sort: typeof guildOrder[number], filtered: boolean) {
    if (current()?.route !== "/forever/guilds" || !Number.isInteger(rank) || rank < 1) return;
    const position = rank <= 10 ? "1_10" : rank <= 20 ? "11_20" : rank <= 50 ? "21_50" : "51_plus";
    track("directory_selection", { position, sort, filtered });
  }

  function startTask(task: Task) {
    const here = current();
    if (here?.route !== taskPaths[task]) return;
    const started = performance.now();
    const owner = here.outcome;
    let finished = false;
    track("task_started", { task });
    return (result: "success" | "failure") => {
      if (finished || current()?.outcome !== owner) return;
      finished = true;
      track("task_finished", { task, result, latency: latency(started) });
    };
  }

  function guildLink(destination: "raiderio" | "warcraftlogs") {
    const route = current()?.route;
    if (route === "/guilds" || route === profiles.guild || route === foreverProfiles.guild) track("guild_link_opened", { destination });
  }

  function discardPending() {
    forgetSelection();
    if (page) page.outcome = { ...page.outcome };
    sink.stop();
  }

  return { observe, select, discover, directorySelection, foreverSelect, clear, leave, discardPending, suggestions, observeRanking, startTask, guildLink, reportVital };
}
