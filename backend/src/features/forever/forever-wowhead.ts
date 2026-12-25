import { randomUUID } from "node:crypto";
import logger from "../../utils/logger";
import { ArmoryError, boundedJson, boundedText, retryAfter, sameItemName } from "./forever-armory";
import { ForeverItem, ForeverWowheadTalentTree } from "./forever-details.models";
import { ForeverWorker } from "./forever.models";
import { ITEM_RECHECK } from "./forever-policy";

// Blizzard's Forever API leaves out most "Equip:" effects: in a sample of 162 worn items on 5 December 2026,
// 123 lacked at least one effect that Wowhead shows. Wowhead's tooltip service (the one its tooltip script reads,
// unofficial for other sites) has them. Each item ID is read every ITEM_RECHECK, at most one request every two seconds,
// and only the effect lines and item level are kept; profiles add the effects Blizzard left out, and the level where
// Blizzard's Forever item catalog has none.
const INTERVAL = 2_000;
const IDLE = 60_000;
const HOUR = 3600_000;
const MISSING_RETRY = 7 * 24 * HOUR;
// Any other failure may mean Wowhead is down or limiting us, so the worker waits before the next item.
const FAILURE_PAUSE = 10 * 60_000;
const EFFECT = /^(Equip|Use|Chance on hit):/;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
const decode = (text: string) => text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
  if (entity[0] !== "#") return ENTITIES[entity.toLowerCase()] ?? match;
  const code = entity[1] === "x" || entity[1] === "X" ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
});

export interface WowheadItem { effects: string[]; level: number | null }
/**
 * A Wowhead tooltip's effect lines ("Equip:", "Use:", "Chance on hit:") as plain text, in tooltip order, and its
 * item level. Null when the tooltip names a different item than the one Forever shows (a random suffix aside).
 * Set bonuses are left out.
 */
export function parseWowheadItem(payload: unknown, expectedName?: string | null): WowheadItem | null {
  const body = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  if (typeof body.tooltip !== "string" || typeof body.name !== "string") throw new ArmoryError("invalid_data");
  if (expectedName && !sameItemName(expectedName, body.name)) return null;
  const level = Number(/Item Level (?:<!--ilvl-->)?(\d{1,4})\b/.exec(body.tooltip)?.[1]);
  const text = body.tooltip.replace(/<!--[\s\S]*?-->/g, "").replace(/<br\s*\/?>|<\/(?:div|p|tr|td|th|table)>/gi, "\n").replace(/<[^>]*>/g, "");
  const lines = decode(text).split("\n").map(line => line.replace(/\s+/g, " ").trim());
  const effects = [...new Set(lines.filter(line => EFFECT.test(line) && line.length <= 300))].slice(0, 12);
  return { effects, level: level >= 1 && level <= 1000 ? level : null };
}

/** An item's effect lines and level from Wowhead's Forever tooltips, or null when Wowhead does not have the item. */
export async function fetchWowheadItem(id: number, expectedName?: string | null): Promise<WowheadItem | null> {
  if (!Number.isSafeInteger(id) || id <= 0) throw new ArmoryError("invalid_data");
  let response: Response;
  try {
    response = await fetch(`https://nether.wowhead.com/forever/tooltip/item/${id}`, { redirect: "error", signal: AbortSignal.timeout(20_000) });
  } catch { throw new ArmoryError("unavailable"); }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 404) return null;
    throw new ArmoryError("upstream_error", response.status, retryAfter(response.headers.get("retry-after")));
  }
  try { return parseWowheadItem(await boundedJson(response, 500_000), expectedName); }
  catch (error) { throw error instanceof ArmoryError ? error : new ArmoryError("unavailable"); }
}

/** Effect lines by item ID; items not yet read from Wowhead are absent. */
export async function itemEffects(ids: readonly number[]): Promise<Map<number, string[]>> {
  if (!ids.length) return new Map();
  const rows = await ForeverItem.find({ _id: { $in: [...new Set(ids)] }, effects: { $type: "array" } }).select("effects").lean();
  return new Map(rows.map(row => [row._id as number, row.effects as string[]]));
}

// Talent descriptions and build links come from the data Wowhead's Forever talent calculator loads: one script of about
// 1 MB that lists every talent tree with each talent's text at every rank, keyed by Blizzard's talent IDs (trait
// definitions), and the version Wowhead's build links start with. It is read once a day with the talent trees
// (forever-appearance.ts). A build link lists each tree's ranks in row and column order, trees in the game's order, which
// matched the stored trees for every class and talent on 9 December 2026.
const TALENT_DATA_URL = "https://nether.wowhead.com/forever/data/talents-classic";
const TALENT_DATA_KEY = "wow.talentCalcClassic.classicplus.data";
// Nine classes with three trees each; fewer means a broken download, which must not replace the stored trees.
const MIN_TALENT_TREES = 27;

export interface WowheadTalentTree { _id: number; version: string; talents: { definition: number; descriptions: string[] }[] }

/** The JSON object that starts at `start`, found by matching braces outside strings. */
function objectAt(text: string, start: number): string {
  let depth = 0, quoted = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === "\\") index++;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return text.slice(start, index + 1);
  }
  throw new ArmoryError("invalid_data");
}

/** A description as plain text: Wowhead's markers (such as level scaling) and markup removed, line breaks kept. */
function talentText(html: unknown): string {
  if (typeof html !== "string") return "";
  const text = decode(html.replace(/<!--[\s\S]*?-->/g, "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, ""));
  return text.split("\n").map(line => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n").slice(0, 1000);
}

const isIndex = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
/** Each talent tree in Wowhead's calculator data. Any malformed talent fails the whole read, since it would shift build links. */
export function parseWowheadTalents(script: string): WowheadTalentTree[] {
  const call = script.indexOf(`WH.setPageData(${JSON.stringify(TALENT_DATA_KEY)},`);
  if (call < 0) throw new ArmoryError("invalid_data");
  let data: Record<string, unknown>;
  try { data = JSON.parse(objectAt(script, script.indexOf("{", call))); } catch { throw new ArmoryError("invalid_data"); }
  const version = data.hashVersion, trees = data.talents;
  if (typeof version !== "string" || !/^\w{1,20}$/.test(version) || !trees || typeof trees !== "object") throw new ArmoryError("invalid_data");
  const parsed = Object.entries(trees as Record<string, unknown>).map(([id, tree]) => {
    if (!/^\d{1,9}$/.test(id) || !tree || typeof tree !== "object") throw new ArmoryError("invalid_data");
    const talents = Object.values(tree as Record<string, Record<string, unknown> | null>).map(talent => {
      const ranks = talent?.ranks, descriptions = talent?.descriptions as Record<string, unknown> | undefined;
      if (!talent || !isIndex(talent.row) || !isIndex(talent.col) || !isIndex(talent.definition) || !talent.definition
        || !Array.isArray(ranks) || ranks.length < 1 || ranks.length > 9) throw new ArmoryError("invalid_data");
      return { row: talent.row, col: talent.col, definition: talent.definition,
        descriptions: ranks.map((_, rank) => talentText(descriptions?.[rank + 1])) };
    }).sort((a, b) => a.row - b.row || a.col - b.col);
    return { _id: Number(id), version, talents: talents.map(({ definition, descriptions }) => ({ definition, descriptions })) };
  });
  if (parsed.length < MIN_TALENT_TREES) throw new ArmoryError("invalid_data");
  return parsed;
}

export async function fetchWowheadTalents(): Promise<WowheadTalentTree[]> {
  let response: Response;
  try { response = await fetch(TALENT_DATA_URL, { redirect: "error", signal: AbortSignal.timeout(60_000) }); }
  catch { throw new ArmoryError("unavailable"); }
  if (!response.ok) {
    await response.body?.cancel();
    throw new ArmoryError("upstream_error", response.status, retryAfter(response.headers.get("retry-after")));
  }
  return parseWowheadTalents(await boundedText(response, 10_000_000));
}

/** Replaces the stored Wowhead talent trees with the given ones. */
export async function storeWowheadTalents(trees: readonly WowheadTalentTree[]) {
  await Promise.all(trees.map(tree => ForeverWowheadTalentTree.replaceOne({ _id: tree._id }, tree, { upsert: true })));
  await ForeverWowheadTalentTree.deleteMany({ _id: { $nin: trees.map(tree => tree._id) } });
}

type Fetcher = (id: number, expectedName?: string | null) => Promise<WowheadItem | null>;
/** Reads one queued item per turn under its own lease (`wowhead`), apart from the Blizzard worker. */
export class ForeverWowheadRunner {
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  constructor(private readonly fetchItem: Fetcher = fetchWowheadItem) {}

  start() {
    if (this.timer) return;
    const poll = () => {
      if (this.active) return;
      this.active = this.tick().catch(error => { logger.error("[Forever] Wowhead tooltip check failed", error); })
        .finally(() => { this.active = undefined; });
    };
    this.timer = setInterval(poll, INTERVAL);
    poll();
  }

  async stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.active;
  }

  async tick() {
    const now = new Date(), token = randomUUID();
    const lease = await ForeverWorker.findOneAndUpdate({
      _id: "wowhead", nextRequestAt: { $lte: now }, $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
    }, { $set: { leaseToken: token, leaseUntil: new Date(now.getTime() + 90_000), lastTickAt: now } });
    if (!lease) return;
    let nextRequestAt = new Date(now.getTime() + INTERVAL);
    try {
      const item = await ForeverItem.findOne({ effectsNextCheckAt: { $type: "date", $lte: now } }).sort({ effectsNextCheckAt: 1, _id: 1 })
        .select("name effectsMisses").lean();
      if (!item) { nextRequestAt = new Date(now.getTime() + IDLE); return; }
      const misses = item.effectsMisses ?? 0;
      try {
        const wowhead = await this.fetchItem(item._id as number, item.name);
        const checkedAt = new Date();
        await ForeverItem.updateOne({ _id: item._id }, wowhead
          ? { $set: { effects: wowhead.effects, wowheadLevel: wowhead.level, effectsCheckedAt: checkedAt,
            effectsNextCheckAt: new Date(checkedAt.getTime() + ITEM_RECHECK), effectsMisses: 0 } }
          : { $set: { effectsCheckedAt: checkedAt, effectsNextCheckAt: new Date(checkedAt.getTime() + MISSING_RETRY) }, $inc: { effectsMisses: 1 } });
        await ForeverWorker.updateOne({ _id: "wowhead", leaseToken: token }, { $set: { lastSuccessAt: checkedAt }, $unset: { errorCode: 1 } });
      } catch (error) {
        const failure = error instanceof ArmoryError ? error : new ArmoryError("unavailable");
        await ForeverItem.updateOne({ _id: item._id }, { $set: { effectsNextCheckAt: new Date(Date.now() + Math.min(MISSING_RETRY, HOUR * 2 ** Math.min(misses, 6))) },
          $inc: { effectsMisses: 1 } });
        nextRequestAt = new Date(Date.now() + Math.max(failure.retryAfterMs, FAILURE_PAUSE));
        await ForeverWorker.updateOne({ _id: "wowhead", leaseToken: token }, { $set: { errorCode: failure.code } });
      }
    } finally {
      await ForeverWorker.updateOne({ _id: "wowhead", leaseToken: token }, { $max: { nextRequestAt }, $unset: { leaseToken: 1, leaseUntil: 1 } });
    }
  }
}

export default new ForeverWowheadRunner();
