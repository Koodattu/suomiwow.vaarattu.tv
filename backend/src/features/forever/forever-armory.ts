// Forever data comes from Blizzard's official profile and game data APIs (`profile-forever-<region>`,
// `static-forever-<region>`), verified against production on 1 December 2026. The public Armory page is read
// only for a character summary the profile API cannot find (see fetchForeverCharacter).
export const ARMORY_ORIGIN = "https://worldofwarcraft.blizzard.com";
export type ForeverRegion = "eu" | "us";
export interface ForeverIdentity { region: ForeverRegion; slug: string }
export type ForeverGender = "male" | "female";
export interface ForeverProfile extends ForeverIdentity {
  name: string; level: number; className: string; race: string; faction: string;
  /** Blizzard's character ID; the portrait and render URLs derive from it. */
  blizzardId?: number; avatarUrl?: string | null; ruleset: string;
  /** Picks the character's 3D model; absent when Blizzard did not say. */
  gender?: ForeverGender;
  /** When Blizzard last saved the character (the response's Last-Modified). */
  sourceUpdatedAt: Date; guild: (ForeverIdentity & { name: string }) | null;
}
export interface ForeverMember extends ForeverIdentity {
  name: string; level: number; className: string;
  race?: string; faction?: string; blizzardId?: number;
  /** Guild rank, 0 for the Guild Master. Blizzard sends no rank names. */
  rank?: number;
}
/** A guild roster and when Blizzard last rebuilt it (the response's Last-Modified). */
export interface ForeverRoster { members: ForeverMember[]; modifiedAt: Date | null }
export class ArmoryError extends Error {
  constructor(public code: string, public status = 0, public retryAfterMs = 0) { super(code); }
}

export function normalizeSlug(value: unknown): string {
  if (typeof value !== "string") throw new ArmoryError("invalid_url", 400);
  const slug = value.normalize("NFC").toLowerCase();
  if (slug.length < 2 || slug.length > 100 || !/^[\p{L}\p{M}\d]+(?:[-'][\p{L}\p{M}\d]+)*$/u.test(slug)) {
    throw new ArmoryError("invalid_url", 400);
  }
  return slug;
}

export function parseArmoryUrl(value: unknown, kind: "character" | "guild" = "character"): ForeverIdentity {
  if (typeof value !== "string" || value.length > 500) throw new ArmoryError("invalid_url", 400);
  try {
    const url = new URL(value.trim());
    const match = url.pathname.match(new RegExp(`^/[a-z]{2}-[a-z]{2}/forever/(eu|us)/armory/${kind}/([^/]+)/?$`, "i"));
    if (url.origin !== ARMORY_ORIGIN || url.username || url.password || !match) throw new Error();
    return { region: match[1].toLowerCase() as ForeverRegion, slug: normalizeSlug(decodeURIComponent(match[2])) };
  } catch { throw new ArmoryError("invalid_url", 400); }
}

export function parseArmoryInput(value: unknown, kind: "character" | "guild" = "character"): ForeverIdentity {
  if (typeof value !== "string" || !value.trim() || value.length > 500) throw new ArmoryError("invalid_url", 400);
  const input = value.trim().normalize("NFC");
  if (/^https?:/i.test(input)) return parseArmoryUrl(input, kind);
  if (kind === "character" && input.split(/\s+/).length < 2) throw new ArmoryError("invalid_url", 400);
  return { region: "eu", slug: normalizeSlug(input.replace(/\s+/g, "-")) };
}

/** The public Armory page, for links. */
export function armoryUrl(identity: ForeverIdentity, kind: "character" | "guild" = "character"): string {
  return `${ARMORY_ORIGIN}/en-gb/forever/${identity.region}/armory/${kind}/${encodeURIComponent(identity.slug)}`;
}

function record(value: unknown): Record<string, any> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ArmoryError("invalid_data");
  return value as Record<string, any>;
}
function label(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 150) throw new ArmoryError("invalid_data");
  return value;
}
function level(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 60) throw new ArmoryError("invalid_data");
  return value as number;
}
function blizzardId(value: unknown): number | undefined {
  return Number.isSafeInteger(value) && (value as number) > 0 ? value as number : undefined;
}
/** Every member's full name is "Name Surname"; their slug is the two joined by a dash. */
function fullName(value: Record<string, any>, expectedSlug?: string) {
  const name = label(value.name), surname = label(value.surname);
  const slug = normalizeSlug(`${name}-${surname}`);
  if (expectedSlug !== undefined && slug !== expectedSlug) throw new ArmoryError("identity_mismatch");
  return { name: `${name} ${surname}`, slug };
}
const FACTIONS: Record<string, string> = { HORDE: "Horde", ALLIANCE: "Alliance" };
const GENDERS: Record<string, ForeverGender> = { MALE: "male", FEMALE: "female" };
/** The profile API names a gender in `type`, the public Armory page in `enum`. */
const gender = (value: any) => {
  const known = GENDERS[value?.type ?? value?.enum];
  return known ? { gender: known } : {};
};

/** Blizzard files renders under the character ID modulo 256; the profile media endpoint returns these same URLs. */
export function characterRenders(region: ForeverRegion, id: number) {
  const base = `https://render.worldofwarcraft.com/forever-${region}/character/${id % 256}/${id}`;
  return { avatarUrl: `${base}-avatar.jpg`, renderUrl: `${base}-main-raw.png` };
}

/** Parses `/profile/wow/character/{slug}`. `lastModified` is the character's save time. */
export function parseCharacterSummary(value: unknown, expected: ForeverIdentity, lastModified: Date | null, now = Date.now()): ForeverProfile {
  const character = record(value);
  const { name } = fullName(character, expected.slug);
  let guild: ForeverProfile["guild"] = null;
  if (character.guild != null) {
    const source = record(character.guild);
    guild = { region: expected.region, slug: normalizeSlug(source.slug), name: label(source.name) };
  }
  const id = blizzardId(character.id);
  return { ...expected, name, level: level(character.level),
    className: label(character.character_class?.name), race: label(character.race?.name), faction: label(character.faction?.name),
    ruleset: label(character.ruleset?.name), guild, ...gender(character.gender),
    sourceUpdatedAt: lastModified && lastModified.getTime() <= now + 300_000 ? lastModified : new Date(now),
    ...(id ? { blizzardId: id, avatarUrl: characterRenders(expected.region, id).avatarUrl } : {}) };
}

export interface PlayableNames { classes: ReadonlyMap<number, string>; races: ReadonlyMap<number, string> }
/** Parses `/data/wow/guild/{slug}/roster`. Members carry class and race IDs, named from the static indexes. */
export function parseRoster(value: unknown, expected: ForeverIdentity, names: PlayableNames): ForeverMember[] {
  const response = record(value);
  if (normalizeSlug(record(response.guild).slug) !== expected.slug) throw new ArmoryError("identity_mismatch");
  if (!Array.isArray(response.members) || response.members.length > 2000) throw new ArmoryError("invalid_data");
  const members = new Map<string, ForeverMember>();
  for (const entry of response.members) {
    const character = record(record(entry).character);
    const identity = fullName(character, normalizeSlug(character.slug));
    const id = blizzardId(character.id);
    // Guilds have ten ranks; anything else is left out rather than shown wrong.
    const rank = record(entry).rank;
    members.set(identity.slug, { region: expected.region, ...identity, level: level(character.level),
      className: label(names.classes.get(character.playable_class?.id)),
      race: names.races.get(character.playable_race?.id), faction: FACTIONS[character.faction?.type],
      ...(id ? { blizzardId: id } : {}), ...(Number.isInteger(rank) && rank >= 0 && rank <= 9 ? { rank: rank as number } : {}) });
  }
  return [...members.values()];
}

type Rgba = { r: number; g: number; b: number; a: number };
/** The same crest shape retail guilds store; image names match the shared crest artwork files. */
export interface ForeverGuildCrest {
  emblem: { id: number; imageName: string; color: Rgba };
  border: { id: number; imageName: string; color: Rgba };
  background: { color: Rgba };
}
export interface ForeverGuildData {
  name: string | null; faction: string | null; ruleset: string | null; crest: ForeverGuildCrest | null; foundedAt: Date | null;
}
function rgba(value: unknown): Rgba {
  const color = record(record(value).rgba);
  const channel = (key: string, max: number) => {
    const number = color[key];
    if (typeof number !== "number" || number < 0 || number > max) throw new ArmoryError("invalid_data");
    return number;
  };
  return { r: channel("r", 255), g: channel("g", 255), b: channel("b", 255), a: channel("a", 1) };
}
function crestPart(value: unknown, kind: "emblem" | "border") {
  const part = record(value);
  if (!Number.isInteger(part.id) || part.id < 0 || part.id > 100_000) throw new ArmoryError("invalid_data");
  return { id: part.id as number, imageName: `${kind}_${String(part.id).padStart(2, "0")}.png`, color: rgba(part.color) };
}
const optionalName = (value: unknown) => typeof value === "string" && value.trim() && value.length <= 150 ? value : null;
/** Parses `/data/wow/guild/{slug}`: identity, faction, ruleset, crest and founding time. */
export function parseGuildData(payload: unknown): ForeverGuildData {
  const guild = record(payload);
  const crest = guild.crest ? record(guild.crest) : null;
  const founded = typeof guild.created_timestamp === "number" ? new Date(guild.created_timestamp) : null;
  return {
    name: optionalName(guild.name), faction: optionalName(guild.faction?.name), ruleset: optionalName(guild.ruleset?.name),
    crest: crest ? { emblem: crestPart(crest.emblem, "emblem"), border: crestPart(crest.border, "border"), background: { color: rgba(record(crest.background).color) } } : null,
    foundedAt: founded && Number.isFinite(founded.getTime()) ? founded : null,
  };
}

export function retryAfter(value: string | null, now = Date.now()): number {
  if (!value) return 0;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.max(0, Math.min(ms, 7 * 86400_000)) : 0;
}

/** Reads a text body, bounding even chunked responses before decoding. */
export async function boundedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new ArmoryError("invalid_data");
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const chunk = await reader.read(); if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > maxBytes) { await reader.cancel(); throw new ArmoryError("invalid_data"); }
    chunks.push(chunk.value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
/** Reads a JSON body, bounding even chunked responses before decoding. */
export async function boundedJson(response: Response, maxBytes: number): Promise<unknown> {
  const text = await boundedText(response, maxBytes);
  try { return JSON.parse(text); } catch { throw new ArmoryError("invalid_data"); }
}

type ApiResponse = { notModified: true } | { notModified: false; body: unknown; lastModified: Date | null };
/** One bounded, authenticated API request. `since` sends If-Modified-Since; an unchanged resource answers 304. */
async function api(region: ForeverRegion, path: string, namespace: "profile" | "static" | "static-classic1x", since?: Date | null): Promise<ApiResponse> {
  const { default: blizzard } = await import("../../services/blizzard.service");
  const separator = path.includes("?") ? "&" : "?";
  const url = `https://${region}.api.blizzard.com${path}${separator}namespace=${namespace === "static-classic1x" ? "static-classic1x" : `${namespace}-forever`}-${region}&locale=${region === "eu" ? "en_GB" : "en_US"}`;
  try {
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(20_000), headers: {
      Authorization: `Bearer ${await blizzard.getAccessToken()}`, ...(since ? { "If-Modified-Since": since.toUTCString() } : {}),
    } });
    if (response.status === 304) { await response.body?.cancel(); return { notModified: true }; }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ArmoryError(response.status === 404 ? "not_found" : "upstream_error", response.status, retryAfter(response.headers.get("retry-after")));
    }
    // Achievement documents are the largest.
    const body = await boundedJson(response, 4_000_000);
    const modified = Date.parse(response.headers.get("last-modified") ?? "");
    return { notModified: false, body, lastModified: Number.isFinite(modified) ? new Date(modified) : null };
  } catch (error) {
    if (error instanceof ArmoryError) throw error;
    throw new ArmoryError("unavailable");
  }
}
async function json(region: ForeverRegion, path: string, namespace: "profile" | "static" | "static-classic1x" = "profile") {
  const response = await api(region, path, namespace);
  if (response.notModified) throw new ArmoryError("invalid_data");
  return response.body;
}
const characterPath = (identity: ForeverIdentity, section = "") =>
  `/profile/wow/character/${encodeURIComponent(normalizeSlug(identity.slug))}${section ? `/${section}` : ""}`;
const guildPath = (identity: ForeverIdentity, section = "") =>
  `/data/wow/guild/${encodeURIComponent(normalizeSlug(identity.slug))}${section ? `/${section}` : ""}`;

/**
 * The character summary, or null when Blizzard has not saved the character since `since`.
 * Since 30 November 2026 the profile API answers 404 for some characters whose public Armory page still shows
 * current saves. On a 404 the page is read instead; when it cannot stand in, the API's 404 stands.
 */
export async function fetchForeverCharacter(identity: ForeverIdentity, since?: Date | null): Promise<ForeverProfile | null> {
  let response: ApiResponse;
  try { response = await api(identity.region, characterPath(identity), "profile", since); }
  catch (error) {
    if (!(error instanceof ArmoryError) || error.status !== 404) throw error;
    const profile = await fromArmoryPage(identity, error, html => parseCharacterPage(html, identity));
    // Unchanged since our copy, as the API's 304 would say.
    return since && profile.sourceUpdatedAt.getTime() <= since.getTime() ? null : profile;
  }
  return response.notModified ? null : parseCharacterSummary(response.body, identity, response.lastModified);
}

/**
 * Equipment from the public Armory page, for a character whose profile sections answer 404 (see fetchForeverCharacter).
 * The page embeds each equipped item in the profile API's own shape, so this returns an `/equipment` document.
 */
export function fetchForeverPageEquipment(identity: ForeverIdentity, notFound: ArmoryError): Promise<unknown> {
  return fromArmoryPage(identity, notFound, html => {
    const gear = record(pageCharacter(html, identity).character.gear);
    return { character: { slug: identity.slug }, equipped_items: Object.values(gear) };
  });
}

/** Reads the public Armory page with `parse`. When the page cannot stand in, `notFound` (the API's 404) stands. */
async function fromArmoryPage<T>(identity: ForeverIdentity, notFound: ArmoryError, parse: (html: string) => T): Promise<T> {
  let response: Response;
  try { response = await fetch(armoryUrl(identity), { redirect: "error", signal: AbortSignal.timeout(20_000) }); }
  catch { throw notFound; }
  if (!response.ok) {
    await response.body?.cancel();
    // Rate limits pause the queue like the API's. The page answers 500 for a character that does not exist,
    // so other failures keep the 404 that marks a missing character.
    const wait = retryAfter(response.headers.get("retry-after"));
    if (response.status === 429 || wait) throw new ArmoryError("upstream_error", response.status, wait);
    throw notFound;
  }
  try { return parse(await boundedText(response, 4_000_000)); }
  catch { throw notFound; }
}

/** The character the public Armory page embeds as `characterProfileInitialState`, checked against `expected`. */
function pageCharacter(html: string, expected: ForeverIdentity): { character: Record<string, any>; name: string } {
  // Parse JSON only; never evaluate code from the page.
  const script = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(match => match[1])
    .find(text => /^\s*var characterProfileInitialState\s*=/.test(text));
  if (!script) throw new ArmoryError("invalid_data");
  let state: Record<string, any>;
  try { state = record(JSON.parse(script.slice(script.indexOf("{")).replace(/;\s*$/, ""))); }
  catch { throw new ArmoryError("invalid_data"); }
  const character = record(state.character);
  const { name } = fullName(character, expected.slug);
  if (character.region !== expected.region) throw new ArmoryError("identity_mismatch");
  if (character.isOutdated === true) throw new ArmoryError("stale_data");
  return { character, name };
}

/** Parses the character summary from the public Armory page. */
export function parseCharacterPage(html: string, expected: ForeverIdentity, now = Date.now()): ForeverProfile {
  const { character, name } = pageCharacter(html, expected);
  const savedAt = character.lastUpdatedTimestamp?.epoch;
  if (!Number.isSafeInteger(savedAt) || savedAt <= 0 || savedAt > now + 300_000) throw new ArmoryError("stale_data");
  let guild: ForeverProfile["guild"] = null;
  if (character.guild != null) {
    const source = record(character.guild);
    guild = { region: expected.region, slug: normalizeSlug(source.slug), name: label(source.name) };
  }
  // The portrait is filed under ".../{id % 256}/{id}-avatar.jpg", where id is Blizzard's character ID.
  const portrait = typeof character.avatar?.url === "string" ? character.avatar.url
    .match(/^https:\/\/render\.worldofwarcraft\.com\/forever-(eu|us)\/character\/(?:\d+\/)?(\d+)\/(\d+)-avatar\.jpg$/) : null;
  const id = portrait && portrait[1] === expected.region && Number(portrait[3]) % 256 === Number(portrait[2]) ? blizzardId(Number(portrait[3])) : undefined;
  return { ...expected, name, level: level(character.level),
    className: label(character.class?.name), race: label(character.race?.name), faction: label(character.faction?.name),
    ruleset: label(character.ruleset?.name), guild, ...gender(character.gender), sourceUpdatedAt: new Date(savedAt),
    ...(id ? { blizzardId: id, avatarUrl: characterRenders(expected.region, id).avatarUrl } : {}) };
}

export type ForeverProfileSection = "equipment" | "specializations" | "professions" | "pvp-summary" | "appearance" | "achievements" | "achievements/statistics";
export function fetchForeverSection(identity: ForeverIdentity, section: ForeverProfileSection): Promise<unknown> {
  return json(identity.region, characterPath(identity, section));
}
/** The achievements document, or null when it has not changed since `since`. */
export async function fetchForeverAchievements(identity: ForeverIdentity, since?: Date | null): Promise<{ body: unknown; modifiedAt: Date | null } | null> {
  const response = await api(identity.region, characterPath(identity, "achievements"), "profile", since);
  return response.notModified ? null : { body: response.body, modifiedAt: response.lastModified };
}

/** Forever guilds have no realm; the profile API addresses them by slug alone. */
export async function fetchForeverGuild(identity: ForeverIdentity): Promise<ForeverGuildData> {
  return parseGuildData(await json(identity.region, guildPath(identity)));
}

const NAMES_TTL = 24 * 3600_000, NAMES_RETRY = 3600_000;
const playableNames = new Map<ForeverRegion, { names: Promise<PlayableNames>; at: number }>();
async function loadPlayableNames(region: ForeverRegion): Promise<PlayableNames> {
  const index = async (path: string, key: "classes" | "races") => {
    const entries = (record(await json(region, path, "static"))[key] ?? []) as unknown[];
    return new Map(entries.map(record).map(entry => [entry.id as number, label(entry.name)]));
  };
  const [classes, races] = await Promise.all([index("/data/wow/playable-class/index", "classes"), index("/data/wow/playable-race/index", "races")]);
  return { classes, races };
}
/** Class and race names change only with game patches; the indexes are read once a day, or sooner for an unseen ID. */
async function namesFor(region: ForeverRegion, ids: { classes: number[]; races: number[] }): Promise<PlayableNames> {
  const cached = playableNames.get(region);
  const fresh = cached && Date.now() - cached.at < NAMES_TTL;
  if (fresh) {
    const names = await cached.names.catch(() => null);
    const complete = names && ids.classes.every(id => names.classes.has(id)) && ids.races.every(id => names.races.has(id));
    if (names && (complete || Date.now() - cached.at < NAMES_RETRY)) return names;
  }
  const entry = { names: loadPlayableNames(region), at: Date.now() };
  playableNames.set(region, entry);
  entry.names.catch(() => { if (playableNames.get(region) === entry) playableNames.delete(region); });
  return entry.names;
}
export async function fetchForeverRoster(identity: ForeverIdentity): Promise<ForeverRoster> {
  const response = await api(identity.region, guildPath(identity, "roster"), "profile");
  if (response.notModified) throw new ArmoryError("invalid_data");
  const payload = record(response.body);
  const characters: Record<string, any>[] = Array.isArray(payload.members) ? payload.members.map((entry: unknown) => record(record(entry).character)) : [];
  const ids = (key: string) => [...new Set(characters.map(c => c[key]?.id).filter((id): id is number => Number.isInteger(id)))];
  const names = await namesFor(identity.region, { classes: ids("playable_class"), races: ids("playable_race") });
  return { members: parseRoster(payload, identity, names), modifiedAt: response.lastModified };
}

// Forever reuses vanilla item IDs, but its static catalog only holds items it changed or added.
// Unchanged vanilla items resolve from the Classic Era catalog.
const ITEM_NAMESPACES = ["static", "static-classic1x"] as const;
export interface ForeverItemData { level: number; name: string | null; namespace: string }
/**
 * Whether a catalog's name is the item Forever shows: the same name, or its base name when Forever shows the
 * item with a random suffix ("Heavy Lamellar Helm" for "Heavy Lamellar Helm of the Tiger").
 */
export const sameItemName = (shown: string, catalog: string | null | undefined) => !!catalog && (catalog === shown || shown.startsWith(`${catalog} of `));

/** `expectedName` guards the Classic fallback: an ID is accepted only when it names the same item Forever shows. */
export async function fetchForeverItem(id: number, expectedName?: string | null, region: ForeverRegion = "eu"): Promise<ForeverItemData | null> {
  if (!Number.isSafeInteger(id) || id <= 0) throw new ArmoryError("invalid_data");
  for (const namespace of ITEM_NAMESPACES) {
    let payload: unknown;
    try { payload = await json(region, `/data/wow/item/${id}`, namespace); }
    catch (error) { if (error instanceof ArmoryError && error.status === 404) continue; throw error; }
    const item = record(payload);
    if (item.id !== id || !Number.isInteger(item.level) || item.level < 1 || item.level > 1000) throw new ArmoryError("invalid_data");
    const name = typeof item.name === "string" ? item.name.slice(0, 200) : null;
    if (expectedName && !sameItemName(expectedName, name)) continue;
    return { level: item.level, name, namespace: namespace === "static" ? `static-forever-${region}` : `static-classic1x-${region}` };
  }
  return null;
}

/** Icons the profile pages show; the profile API names these but leaves their artwork to the media endpoints. */
export type ForeverMediaKind = "item" | "spell" | "playable-specialization" | "profession" | "achievement";
export const FOREVER_MEDIA_KINDS: readonly ForeverMediaKind[] = ["item", "spell", "playable-specialization", "profession", "achievement"];
/** The icon URL, or null when Blizzard has no media for it. Only Blizzard's render host is accepted. */
export async function fetchForeverMedia(kind: ForeverMediaKind, id: number, region: ForeverRegion = "eu"): Promise<string | null> {
  if (!Number.isSafeInteger(id) || id <= 0) throw new ArmoryError("invalid_data");
  let payload: unknown;
  try { payload = await json(region, `/data/wow/media/${kind}/${id}`, "static"); }
  catch (error) { if (error instanceof ArmoryError && error.status === 404) return null; throw error; }
  const assets = Array.isArray(record(payload).assets) ? record(payload).assets as unknown[] : [];
  const icon = assets.map(asset => asset && typeof asset === "object" ? asset as Record<string, unknown> : {}).find(asset => asset.key === "icon")?.value;
  if (typeof icon !== "string") return null;
  try {
    const url = new URL(icon);
    return url.origin === "https://render.worldofwarcraft.com" && !url.username && !url.search && /\.(?:jpg|png)$/.test(url.pathname) ? url.href : null;
  } catch { return null; }
}
