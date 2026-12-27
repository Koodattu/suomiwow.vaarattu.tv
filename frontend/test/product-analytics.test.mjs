import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as net from "node:net";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function compile(path) {
  return ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}
const code = compile("../src/lib/product-analytics.ts");
const handler = compile("../src/app/api/product-events/route.ts");
const types = {};
runInNewContext(compile("../src/types/index.ts"), { exports: types });
const settle = () => new Promise(resolve => setImmediate(resolve));

function proxy(mode = "production", respond = () => new Response(null)) {
  const events = [], exports = {};
  const product = browser().api;
  runInNewContext(handler, {
    exports, URL, Headers, Response, AbortSignal, Buffer, process: { env: { SUOMIWOW_ANALYTICS: mode } },
    require: name => name === "node:net" ? net : product,
    fetch: async (url, init) => { events.push({ url, ...init }); return respond(); },
  });
  async function send(data, headers = {}, query = "") {
    const body = typeof data === "string" ? data : JSON.stringify(data);
    return exports.POST(new Request("https://suomiwow.vaarattu.tv/api/product-events" + query, {
      method: "POST", body,
      headers: {
        host: "suomiwow.vaarattu.tv", origin: "https://suomiwow.vaarattu.tv",
        "content-type": "application/json", "content-length": String(Buffer.byteLength(body)),
        "user-agent": "Fixture", "x-real-ip": "2001:db8::1", ...headers,
      },
    }));
  }
  return { send, events };
}

const view = { type: "pageview", pathname: "/search" };
const start = { type: "custom_event", pathname: "/search", event_name: "search_started",
  properties: JSON.stringify({ schema_version: 1, locale: "fi" }) };

test("first-party handler rebuilds the upstream request and binds the site", async () => {
  const p = proxy();
  const response = await p.send(start, { cookie: "Marker", authorization: "Marker", referer: "Marker",
    "x-forwarded-for": "Marker", "cf-connecting-ip": "Marker", "accept-language": "Marker" });
  assert.equal(response.status, 204);
  assert.equal(p.events.length, 1);
  const event = p.events[0];
  assert.equal(event.url, "https://analytics.koodattu.dev/api/track");
  assert.equal(event.method, "POST");
  assert.equal(event.redirect, "error");
  assert.deepEqual(Object.fromEntries(event.headers), {
    "content-type": "application/json", "user-agent": "Fixture", "x-real-ip": "2001:db8::1",
  });
  assert.deepEqual(JSON.parse(event.body), { ...start, site_id: "cecef3a04d4d", hostname: "suomiwow.vaarattu.tv" });
});

test("retired QA mode and localhost never forward analytics", async () => {
  for (const mode of ["qa", "production"]) {
    const local = proxy(mode);
    const res = await local.send(view, { host: "localhost:3000", origin: "http://localhost:3000" });
    assert.equal(res.status, 403);
    assert.deepEqual(local.events, []);
  }
});

test("proxy rejects raw data, misrouting, privacy signals, unknown fields and malformed requests before forwarding", async () => {
  const p = proxy();
  for (const data of ["{", "x".repeat(513), null, {}, { ...view, site_id: "Marker" },
    { ...view, pathname: "/characters/r/Marker" }, { ...view, pathname: "/profile" }, { ...view, pathname: "/search?q=Marker" },
    { ...start, event_name: "Marker" }, { ...start, pathname: "/guilds" },
    { ...start, properties: "{}" }, { ...start, properties: "null" }, { ...start, properties: "{" },
    { ...start, properties: JSON.stringify({ locale: "en", schema_version: 1, name: "Marker" }) }]) {
    assert.ok((await p.send(data)).status >= 400);
  }
  for (const headers of [{ "x-real-ip": "" }, { "x-real-ip": "10.0.0.1, 10.0.0.2" }, { "content-length": "" },
    { "content-type": "text/plain" }, { origin: "https://example.com" }, { host: "localhost" }, { "user-agent": "" }])
    assert.ok((await p.send(view, headers)).status >= 400);
  assert.equal((await p.send(view, {}, "?debug=Marker")).status, 400);
  for (const headers of [{ dnt: "1" }, { "sec-gpc": "1" }]) assert.equal((await p.send(view, headers)).status, 204);
  assert.deepEqual(p.events, []);
  for (const mode of ["", "qa", "other"]) assert.equal((await proxy(mode).send(view)).status, 403);
});

test("upstream failures are bounded, opaque and never retried", async () => {
  for (const respond of [() => new Response("Marker", { status: 429 }), () => { throw new Error("Marker"); }]) {
    const p = proxy("production", respond);
    const response = await p.send(view);
    assert.equal(response.status, 502);
    assert.equal(await response.text(), "");
    assert.equal(p.events.length, 1);
  }
});

function browser({ mode = "production", saved = null, origin = "https://suomiwow.vaarattu.tv", privacy = {}, respond, initialQuery = "?q=Marker", width = 1280 } = {}) {
  const events = [], requests = [], api = {};
  const location = new URL(origin + "/search" + initialQuery + "#Marker");
  const document = { documentElement: { lang: "fi" }, title: "Marker", visibilityState: "visible", referrer: "https://discord.com/Marker?Marker" };
  let now = 0;
  runInNewContext(code, {
    exports: api, require: () => types, crypto, location, document, navigator: privacy, URL, URLSearchParams, AbortController,
    setTimeout: (callback, ms) => setTimeout(callback, ms).unref(), clearTimeout,
    localStorage: { getItem: () => saved, setItem: (_, value) => { saved = value; }, removeItem: () => { saved = null; } },
    window: { innerWidth: width, dispatchEvent() {} }, Event,
    performance: { now: () => now, getEntriesByType: () => [{ name: origin + "/search" + initialQuery }] },
    fetch: async (url, options) => {
      requests.push({ url, options });
      const body = JSON.parse(options.body);
      events.push({ ...body, properties: body.properties && JSON.parse(body.properties) });
      return respond?.(options);
    },
  });
  const journey = api.createJourney(mode);
  return {
    api, events, requests, journey, location, document,
    saved: () => saved,
    advance(ms) { now += ms; },
    visit(path, state) { location.pathname = path; journey.observe(path, state); },
    names() { return events.map(event => event.event_name ?? event.pathname); },
  };
}

test("actual public routes are mapped, private, unknown and redirect paths are dropped", () => {
  const { publicRoute } = browser().api;
  for (const [path, expected] of [
    ["/guilds/Marker/Marker", "/guilds/:realm/:name"], ["/characters/r/%C3%A4", "/characters/:realm/:name"],
    ["/forever/characters/Marker", "/forever/characters/:character"], ["/forever/guilds/id", "/forever/guilds/:guild"],
    ["/reporter/Marker", "/reporter/:slug"], ["/fun/lock-it-in", "/fun/:game"],
  ]) assert.equal(publicRoute(path), expected);
  for (const path of ["/", "/analytics/network", "/pickems", "/ccg/leaderboard/records", "/collectibles", "/forever", "/timetable", "/tools/rclc"])
    assert.equal(publicRoute(path), path);
  for (const path of ["/admin", "/admin/analytics", "/api/search", "/ccg/overlay", "/ccg/activity", "/ccg/share/card/id",
    "/profile", "/profile/discord", "/privacy", "/accounts/id", "/guilds/r/n/raids/3/tierlist/shared/id", "/fun/unregistered",
    "/progress", "/compare", "/raid-analytics", "/collectibles/gallery", "/collectibles/loonletbirthdaygift",
    "/search?q=Marker", "/reporter/x%2Fy", "/guilds/r/n#x", "/other", "/reporter/" + "x".repeat(501)])
    assert.equal(publicRoute(path), null, path);
});

test("schema rejects unknown, extra, missing and out-of-range values for both JSON layers", () => {
  const { eventProperties } = browser().api;
  const timing = { latency: "lt_1s", recovered: false };
  for (const [name, props] of Object.entries({
    search_started: {}, search_results_shown: { result_bucket: "zero", ...timing }, search_failed: {},
    search_result_selected: { kind: "character" }, search_detail_loaded: { kind: "guild" },
    content_shown: { surface: "progress", result: "ready", ...timing }, content_failed: { surface: "pickems" },
    progress_detail_opened: {}, collectibles_explored: {}, landing_source: { source: "unknown", channel: "unknown", campaign: "none" },
    ranking_mode_viewed: { mode: "mechanics" }, ranking_results_shown: { mode: "rankings", result: "empty", ...timing },
    ranking_failed: { mode: "combined" }, task_started: { task: "pickems_submit" },
    task_finished: { task: "ccg_pack", result: "success", latency: "gte_3s" }, guild_link_opened: { destination: "raiderio" },
    suggestions_started: {}, suggestions_shown: { result: "ready", ...timing }, suggestions_failed: {},
    suggestion_selected: { kind: "character" }, suggestion_detail_loaded: { kind: "character" },
  })) {
    assert.deepEqual(JSON.parse(eventProperties(name, props, "en")), { schema_version: 1, locale: "en", ...props });
    assert.equal(eventProperties(name, { ...props, extra: "Marker" }, "fi"), null);
    assert.equal(eventProperties(name, props, "Marker"), null);
    for (const field of Object.keys(props)) {
      for (const value of ["Marker".repeat(500), null, Infinity, {}, undefined])
        assert.equal(eventProperties(name, { ...props, [field]: value }, "fi"), null);
    }
  }
  assert.equal(eventProperties("content_shown", {}, "en"), null);
  assert.equal(eventProperties("constructor", {}, "en"), null);
});

test("first visible view writes nothing, opt-out persists and re-enabling removes only the preference", async () => {
  const b = browser();
  b.visit("/guilds");
  await settle();
  assert.equal(b.saved(), null);
  assert.deepEqual(b.names(), ["/guilds"]);
  b.api.saveChoice("no");
  assert.equal(b.saved(), "no");
  b.visit("/characters");
  const reload = browser({ saved: b.saved() });
  reload.visit("/characters");
  assert.deepEqual(reload.names(), []);
  b.api.saveChoice("yes");
  assert.equal(b.saved(), null);
  b.visit("/collectibles");
  await settle();
  assert.deepEqual(b.names(), ["/guilds", "/collectibles"]);
});

test("opt-out, privacy signals, config, automation and callback gates fail closed", () => {
  const production = "https://suomiwow.vaarattu.tv";
  for (const options of [{ saved: "no" }, { saved: "true" }, { mode: null }, { mode: "invalid" },
    { mode: "qa", origin: "http://localhost:3000" }, { mode: "qa", origin: production },
    { origin: "http://localhost:3000" }, { origin: "https://preview.example" },
    { origin: production, mode: "production", privacy: { webdriver: true } },
    { privacy: { doNotTrack: "1" } }, { privacy: { globalPrivacyControl: true } }]) {
    const b = browser(options);
    b.visit("/search", search("Marker"));
    assert.deepEqual(b.events, []);
  }
  const b = browser({ mode: "production", origin: production });
  b.location.search = "?error=Marker";
  b.visit("/");
  assert.deepEqual(b.events, []);
  b.location.search = "";
  b.visit("/");
  assert.deepEqual(b.events[0], { type: "pageview", pathname: "/", properties: undefined });
});

test("visible navigation, loops, excluded detours and distinct masked entities", async () => {
  const b = browser();
  b.document.visibilityState = "hidden";
  b.visit("/guilds");
  b.visit("/search");
  assert.deepEqual(b.events, []);
  b.document.visibilityState = "visible";
  b.visit("/search");
  b.visit("/search");
  b.document.visibilityState = "hidden";
  b.visit("/search");
  b.document.visibilityState = "visible";
  b.location.search = "?q=different";
  for (const path of ["/search", "/characters/r/Marker", "/characters/r/Marker2", "/profile", "/characters/r/Marker2", "/search"]) b.visit(path);
  await settle();
  assert.deepEqual(b.names(), ["/search", "landing_source", "/characters/:realm/:name", "/characters/:realm/:name", "/characters/:realm/:name", "/search"]);
  assert.equal(b.events[1].properties.source, "community");
  assert.equal(b.events[1].properties.channel, "discord");
  for (const { url, options } of b.requests) {
    assert.equal(url, "/api/product-events");
    assert.equal(options.method, "POST");
    assert.equal(options.credentials, "omit");
    assert.equal(options.referrerPolicy, "no-referrer");
    assert.equal(options.redirect, "error");
    assert.deepEqual(Object.keys(options.headers), ["Content-Type"]);
    assert.equal(options.headers["Content-Type"], "application/json");
    assert.doesNotMatch(options.body, /Marker|discord\.com|referrer|user_id|title|query|different/);
    const body = JSON.parse(options.body);
    assert.equal(body.site_id, undefined);
    assert.equal(body.hostname, undefined);
    assert.ok(options.body.length <= 512);
  }
});

const search = (query, count = 1, status = "ready") => ({ surface: "search", query, count, status });
const guild = { surface: "guild", status: "ready" };
test("one search start per eligible query, zero, visible failure and recovery, matching detail once", async () => {
  const b = browser();
  b.visit("/search", search("x"));
  b.visit("/search", search("empty", 0));
  b.visit("/search", search("Marker", 0, "loading"));
  b.visit("/search", search("Marker", 0, "failed"));
  b.visit("/search", search("Marker", 0, "failed"));
  b.advance(3200);
  b.visit("/search", search("Marker", 7));
  b.visit("/search", search("Marker", 8));
  b.journey.select("guild", "/guilds/a/Marker");
  b.visit("/guilds/a/Marker", { ...guild, status: "loading" });
  b.visit("/guilds/a/Marker", guild);
  b.visit("/guilds/a/Marker", guild);
  await settle();
  assert.deepEqual(b.names(), ["/search", "landing_source", "search_started", "search_results_shown", "search_started",
    "search_failed", "search_results_shown", "search_result_selected", "/guilds/:realm/:name", "content_shown", "search_detail_loaded"]);
  assert.equal(b.events[3].properties.result_bucket, "zero");
  assert.deepEqual(b.events[6].properties, { schema_version: 1, locale: "fi", result_bucket: "6_20", recovered: true, latency: "gte_3s" });
  assert.doesNotMatch(JSON.stringify(b.events), /Marker/);
});

test("direct, interrupted, expired and mismatched arrivals cannot finish search", async () => {
  for (const reason of ["direct", "timeout", "different", "account", "reload", "new search", "excluded"]) {
    const b = browser();
    if (reason !== "direct") {
      b.visit("/search", search("ok"));
      b.journey.select("guild", "/guilds/a/b");
    }
    if (reason === "timeout") b.advance(60000);
    if (reason === "different") b.visit("/guilds/a/c", guild);
    if (reason === "account") b.journey.discardPending();
    if (reason === "reload") b.journey.clear();
    if (reason === "new search") b.visit("/search", search("other"));
    if (reason === "excluded") b.visit("/profile");
    b.visit("/guilds/a/b", guild);
    await settle();
    assert.ok(!b.names().includes("search_detail_loaded"), reason);
    assert.ok(b.names().includes("content_shown"));
  }
});

test("in-place exploration and first recovery stay distinct from automatic refreshes", async () => {
  for (const [path, surface, event] of [["/", "progress", "progress_detail_opened"], ["/collectibles", "collectibles", "collectibles_explored"]]) {
    const b = browser();
    b.visit(path, { surface, status: "failed" });
    b.advance(1700);
    b.visit(path, { surface, status: "ready" });
    for (const status of ["ready", "failed", "ready"]) b.visit(path, { surface, status, engaged: true });
    await settle();
    assert.deepEqual(b.names(), [path, "content_failed", "content_shown", event]);
    assert.deepEqual(b.events[2].properties, { schema_version: 1, locale: "fi", surface, result: "ready", recovered: true, latency: "1_3s" });
  }
});

test("source detail uses exact origins, ignores unregistered campaigns and accepts older source-only clients", async () => {
  const b = browser();
  b.document.referrer = "https://discord.com.example/Marker";
  b.location.search = "?utm_source=discord&utm_campaign=Marker";
  b.visit("/search");
  await settle();
  assert.deepEqual(b.events[1].properties, { schema_version: 1, locale: "fi", source: "other", channel: "other", campaign: "none" });
  const p = proxy();
  const response = await p.send({ ...start, event_name: "landing_source",
    properties: JSON.stringify({ schema_version: 1, locale: "fi", source: "search" }) });
  assert.equal(response.status, 204);
  assert.equal(JSON.parse(JSON.parse(p.events[0].body).properties).channel, "unknown");
});

test("approved external links attribute the initial document only and never forward arbitrary tags", async () => {
  const b = browser({ initialQuery: "?utm_source=discord&utm_campaign=forever&utm_content=Marker" });
  b.document.referrer = "";
  b.visit("/search");
  b.visit("/forever");
  await settle();
  assert.deepEqual(b.names(), ["/search", "landing_source", "/forever"]);
  assert.deepEqual(b.events[1].properties, {
    schema_version: 1, locale: "fi", source: "community", channel: "discord", campaign: "forever",
  });
  const p = proxy();
  assert.equal((await p.send(b.requests[1].options.body)).status, 204);
  assert.doesNotMatch(p.events[0].body, /Marker|utm_/);
  for (const props of [{ campaign: "Marker" }, { channel: "google" }, { source: "search" }]) {
    assert.equal((await p.send({ ...start, event_name: "landing_source",
      properties: JSON.stringify({ ...b.events[1].properties, ...props }) })).status, 400);
  }
  for (const initialQuery of ["?utm_source=discord", "?utm_source=discord&utm_campaign=Marker",
    "?utm_source=twitch&utm_source=discord&utm_campaign=forever", "?utm_source=Marker&utm_campaign=forever",
    "?utm_source=discord&utm_campaign=forever&utm_campaign=raids"]) {
    const app = browser({ initialQuery });
    app.document.referrer = "https://www.google.fi/Marker";
    app.visit("/search");
    await settle();
    assert.equal(app.events[1].properties.channel, "google");
    assert.doesNotMatch(app.requests[1].options.body, /Marker|discord|twitch|forever/);
  }
  const internal = browser({ initialQuery: "?utm_source=twitch&utm_campaign=raids" });
  internal.document.referrer = internal.location.origin + "/guilds";
  internal.visit("/search");
  await settle();
  assert.deepEqual(internal.names(), ["/search"]);
});

test("CLS includes a bounded layout summary even on exit, without exact dimensions or DOM data", async () => {
  const p = proxy();
  for (const [width, value, viewport, rating] of [
    [639, 0.1, "narrow", "good"], [640, 0.25, "medium", "needs_improvement"], [1024, 0.251, "wide", "poor"],
  ]) {
    const app = browser({ width });
    app.visit("/search");
    app.journey.leave();
    const entries = [
      { value: 0.01, sources: [{ node: { closest: () => ({ tagName: "NAV" }) } }] },
      { value: 0.09, sources: [{ node: { id: "Marker", closest: () => ({ tagName: "TABLE" }) } }] },
    ];
    app.journey.reportVital({ name: "CLS", value, entries });
    app.journey.reportVital({ name: "CLS", value: 1 });
    const details = app.requests.filter(r => r.options.keepalive && r.options.body.includes("layout_stability"));
    assert.equal(details.length, 1);
    const raw = JSON.parse(details[0].options.body);
    assert.deepEqual(JSON.parse(raw.properties), { schema_version: 1, locale: "fi", viewport, rating, moved: "table" });
    assert.equal((await p.send(raw)).status, 204);
    assert.doesNotMatch(p.events.at(-1).body, /Marker|639|640|1024/);
    assert.equal((await p.send({ ...raw, properties: JSON.stringify({ ...JSON.parse(raw.properties), moved: "Marker" }) })).status, 400);
  }
});

test("document vitals survive page exit, reject invalid fields, and respect opt-out and excluded detours", async () => {
  const b = browser();
  b.visit("/search");
  b.journey.reportVital({ name: "LCP", value: 1205.3, entries: ["Marker"] });
  b.journey.reportVital({ name: "LCP", value: 3500 });
  b.journey.reportVital({ name: "FCP", value: 100 });
  b.journey.leave();
  b.document.visibilityState = "hidden";
  b.journey.reportVital({ name: "CLS", value: 0.12345 });
  b.journey.reportVital({ name: "INP", value: 78 });
  const bodies = b.requests.filter(r => r.options.keepalive).map(r => JSON.parse(r.options.body));
  const performance = { type: "performance", pathname: "/search" };
  assert.deepEqual(bodies, [{ ...performance, lcp: 1205 }, { ...performance, cls: 0.123 },
    { type: "custom_event", pathname: "/search", event_name: "layout_stability",
      properties: JSON.stringify({ schema_version: 1, locale: "fi", viewport: "wide", rating: "needs_improvement", moved: "unknown" }) },
    { ...performance, inp: 78 }]);
  const p = proxy();
  for (const body of bodies) assert.equal((await p.send(body)).status, 204);
  for (const props of [{ lcp: -1 }, { inp: 1e9 }, { cls: "Marker" }, { inp: 1, cls: 1 }, { id: "Marker" }])
    assert.equal((await p.send({ ...performance, ...props })).status, 400);
  assert.equal(p.events.length, 4);
  for (const action of ["opt-out", "private", "other"]) {
    const app = browser();
    app.visit("/search");
    if (action === "opt-out") app.api.saveChoice("no");
    else app.visit(action === "private" ? "/profile" : "/guilds");
    app.journey.reportVital({ name: "CLS", value: 1 });
    assert.ok(!app.requests.some(r => r.options.keepalive));
  }
});

test("actions pair visible starts and outcomes only on the same visit", async () => {
  for (const [task, path] of [["ccg_pack", "/ccg/open"], ["pickems_submit", "/pickems"], ["rclc_import", "/tools/rclc"]]) {
    const b = browser();
    b.visit(path);
    const finish = b.journey.startTask(task);
    b.advance(1000);
    finish("success");
    finish("failure");
    b.journey.startTask(task)("failure");
    const interrupted = b.journey.startTask(task);
    b.visit("/profile");
    b.visit(path);
    interrupted("success");
    await settle();
    assert.deepEqual(b.names(), [path, "task_started", "task_finished", "task_started", "task_finished", "task_started", path]);
    assert.deepEqual(b.events[2].properties, { locale: "fi", schema_version: 1, task, result: "success", latency: "1_3s" });
    assert.equal(b.events[4].properties.result, "failure");
    const p = proxy();
    for (const event of b.requests) assert.equal((await p.send(event.options.body)).status, 204);
    assert.equal((await p.send({ ...JSON.parse(b.requests[1].options.body), pathname: "/guilds" })).status, 400);
  }
});

test("ranking filters do not inflate mode views and failure followed by recovery remains visible", async () => {
  const b = browser();
  b.visit("/characters");
  for (const status of ["loading", "failed", "failed", "ready", "ready"]) b.journey.observeRanking("mechanics", status);
  b.journey.observeRanking("mythic-plus", "empty");
  b.journey.observeRanking("mechanics", "ready");
  await settle();
  assert.deepEqual(b.names(), ["/characters", "ranking_mode_viewed", "ranking_failed", "ranking_results_shown",
    "ranking_mode_viewed", "ranking_results_shown", "ranking_mode_viewed", "ranking_results_shown"]);
  assert.equal(b.events[3].properties.recovered, true);
  assert.equal(b.events[5].properties.mode, "mythic-plus");
});

test("header suggestion handoff stays separate from full search and links have fixed destinations", async () => {
  const b = browser();
  b.visit("/guilds");
  b.journey.guildLink("warcraftlogs");
  for (const s of ["loading", "failed", "ready", "loading", "ready"]) b.journey.suggestions(s);
  b.journey.select("guild", "/guilds/a/Marker", true);
  b.journey.suggestions("closed");
  b.visit("/guilds/a/Marker", guild);
  b.journey.guildLink("raiderio");
  await settle();
  assert.deepEqual(b.names(), ["/guilds", "guild_link_opened", "suggestions_started", "suggestions_failed", "suggestions_shown",
    "suggestion_selected", "/guilds/:realm/:name", "content_shown", "suggestion_detail_loaded", "guild_link_opened"]);
  assert.equal(b.events[9].properties.destination, "raiderio");
  assert.doesNotMatch(JSON.stringify(b.events), /Marker/);
});

test("collector errors never retry and withdrawal aborts and drops pending sends", async () => {
  for (const status of [0, 400, 429, 503]) {
    const b = browser({ respond: () => { if (!status) throw new TypeError("offline"); return { status }; } });
    b.visit("/guilds");
    await settle();
    assert.deepEqual(b.names(), ["/guilds"]);
  }
  const b = browser({ respond: ({ signal }) => new Promise(resolve => signal.addEventListener("abort", resolve)) });
  b.visit("/search", search("ok"));
  b.api.saveChoice("no");
  b.visit("/guilds");
  await settle();
  assert.ok(b.requests[0].options.signal.aborted);
  assert.deepEqual(b.names(), ["/search"]);
});

test("public profile identifiers reach only the separate eligible production counter", async () => {
  const b = browser({ mode: "production", origin: "https://suomiwow.vaarattu.tv" });
  const key = "1234567890abcdefabcdefab";
  for (const [path, surface, profileKey] of [
    ["/guilds/r/Marker", "guild", key], ["/characters/r/Marker", "character", "574621:3"],
    ["/forever/guilds/Marker", "forever_guild", key], ["/forever/characters/Marker", "forever_character", key],
  ]) {
    b.visit(path, { surface, profileKey, status: "loading" });
    b.visit(path, { surface, profileKey, status: "failed" });
    b.visit(path, { surface, profileKey, status: "ready" });
    b.visit(path, { surface, profileKey, status: "ready" });
    await settle();
  }
  const counters = b.requests.filter(r => r.url === "/api/telemetry/profile");
  assert.deepEqual(counters.map(r => JSON.parse(r.options.body).key), [key, "574621:3", key, key]);
  for (const { options } of counters) {
    assert.equal(options.credentials, "omit");
    assert.equal(options.referrerPolicy, "no-referrer");
    assert.deepEqual(Object.keys(JSON.parse(options.body)).sort(), ["eventId", "key", "surface", "via"]);
  }
  const publicRequests = b.requests.filter(r => r.url === "/api/product-events");
  assert.doesNotMatch(JSON.stringify(publicRequests), /Marker|1234567890abcdef|574621/);
  assert.equal(publicRequests.length, 12);
  for (const variant of [{ saved: "no" }, { privacy: { webdriver: true } }, { privacy: { globalPrivacyControl: true } }]) {
    const off = browser({ mode: "production", origin: "https://suomiwow.vaarattu.tv", ...variant });
    off.visit("/forever/guilds/Marker", { surface: "forever_guild", profileKey: key, status: "ready" });
    assert.equal(off.requests.length, 0);
  }
  b.visit("/forever/guilds/Marker2", { surface: "forever_guild", profileKey: "private-name", status: "ready" });
  await settle();
  assert.equal(b.requests.filter(r => r.url === "/api/telemetry/profile").length, 4);
});

test("Forever search counts the selected destination only after matching loaded data", async () => {
  const b = browser();
  const path = "/forever/guilds/Marker";
  b.visit("/forever/search", search("Marker", 0, "loading"));
  b.visit("/forever/search", { surface: "search", query: "Marker", status: "ready", count: 40 });
  b.journey.foreverSelect(path, "results");
  b.visit(path, { surface: "forever_guild", status: "loading" });
  b.visit(path, { surface: "forever_guild", status: "ready" });
  b.visit(path, { surface: "forever_guild", status: "ready" });
  b.journey.foreverSelect("/forever/characters/Marker", "suggestion");
  b.visit("/forever/characters/other", { surface: "forever_character", status: "ready" });
  await settle();
  assert.deepEqual(b.names(), ["/forever/search", "forever_search_started", "forever_search_results",
    "forever_search_selected", "/forever/guilds/:guild", "content_shown", "forever_search_loaded",
    "forever_search_selected", "/forever/characters/:character", "content_shown"]);
  assert.doesNotMatch(JSON.stringify(b.events), /Marker/);
  for (const r of b.requests) assert.ok(b.api.validateEvent(JSON.parse(r.options.body)));
});

test("directory interaction is bounded, route-checked and never records filter text", async () => {
  const b = browser();
  b.visit("/forever/guilds");
  b.journey.discover("roster_page");
  b.journey.discover("directory_filter");
  b.journey.discover("directory_filter");
  b.journey.directorySelection(14, "activeDesc", true);
  b.journey.directorySelection(1, "Marker", false);
  await settle();
  assert.deepEqual(b.names(), ["/forever/guilds", "discovery_action", "directory_selection"]);
  assert.deepEqual(b.events[2].properties, { schema_version: 1, locale: "fi", position: "11_20", sort: "activeDesc", filtered: true });
  for (const r of b.requests.slice(1)) {
    const body = JSON.parse(r.options.body);
    assert.ok(b.api.validateEvent(body));
    assert.equal(b.api.validateEvent({ ...body, pathname: "/characters" }), null);
  }
});
