import logger from "../../utils/logger";
import { ArmoryError, boundedText, type ForeverGender } from "./forever-armory";
import { ForeverItem } from "./forever-details.models";

// Profiles draw the character in 3D with Wowhead's model viewer, which needs each item's display ID and inventory
// type. Blizzard's API gives neither; Forever's game tables do, and wago.tools publishes them for each build
// (branch "wowf"). The worker reads three tables once a day and stores each item's display on its ForeverItem row;
// items first seen later are filled from the tables it holds within ten minutes.
const TABLES = "https://wago.tools/db2";
const TICK = 10 * 60_000;
const DAY = 24 * 3600_000;
// A build's tables map about 16,000 items; far fewer means a broken download, which must not be stored.
const MIN_ITEMS = 1000;

export interface ItemDisplay { displayId: number; inventoryType: number }
export interface ForeverModel {
  /** Wowhead's character model: one per race and gender. */
  modelId: number;
  items: [inventoryType: number, displayId: number][];
}

/** Numeric columns of a wago.tools CSV table, picked by header name. Rows with a non-integer value are skipped. */
export function tableColumns(csv: string, columns: readonly string[]): number[][] {
  const [header = "", ...lines] = csv.split(/\r?\n/);
  const names = header.split(",");
  const indexes = columns.map(column => names.indexOf(column));
  if (indexes.some(index => index < 0)) throw new ArmoryError("invalid_data");
  const rows: number[][] = [];
  for (const line of lines) {
    const cells = line.split(",");
    const row = indexes.map(index => cells[index] ? Number(cells[index]) : Number.NaN);
    if (row.every(Number.isSafeInteger)) rows.push(row);
  }
  return rows;
}

/** Item ID to display, joined from the ItemModifiedAppearance, ItemAppearance and Item tables. */
export function itemDisplays(tables: { modifiedAppearances: string; appearances: string; items: string }): Map<number, ItemDisplay> {
  const displays = new Map(tableColumns(tables.appearances, ["ID", "ItemDisplayInfoID"]).map(([id, display]) => [id, display]));
  const types = new Map(tableColumns(tables.items, ["ID", "InventoryType"]).map(([id, type]) => [id, type]));
  // An item's own look is its appearance without a modifier; the lowest order index wins.
  const chosen = new Map<number, { order: number; appearance: number }>();
  for (const [item, modifier, appearance, order] of tableColumns(tables.modifiedAppearances, ["ItemID", "ItemAppearanceModifierID", "ItemAppearanceID", "OrderIndex"])) {
    const previous = chosen.get(item);
    if (modifier === 0 && (!previous || order < previous.order)) chosen.set(item, { order, appearance });
  }
  const result = new Map<number, ItemDisplay>();
  for (const [item, { appearance }] of chosen) {
    const displayId = displays.get(appearance), inventoryType = types.get(item);
    if (displayId && inventoryType) result.set(item, { displayId, inventoryType });
  }
  return result;
}

async function table(name: string): Promise<string> {
  let response: Response;
  try { response = await fetch(`${TABLES}/${name}/csv?branch=wowf`, { signal: AbortSignal.timeout(60_000) }); }
  catch { throw new ArmoryError("unavailable"); }
  if (!response.ok) {
    await response.body?.cancel();
    throw new ArmoryError("upstream_error", response.status);
  }
  return boundedText(response, 20_000_000);
}

export async function fetchItemDisplays(): Promise<Map<number, ItemDisplay>> {
  const [modifiedAppearances, appearances, items] = await Promise.all(["ItemModifiedAppearance", "ItemAppearance", "Item"].map(table));
  const displays = itemDisplays({ modifiedAppearances, appearances, items });
  if (displays.size < MIN_ITEMS) throw new ArmoryError("invalid_data");
  return displays;
}

/** Writes displays to item rows that differ. With `onlyMissing`, rows that already have one are not read. */
export async function storeItemDisplays(displays: ReadonlyMap<number, ItemDisplay>, onlyMissing = false): Promise<number> {
  const rows = await ForeverItem.find(onlyMissing ? { displayId: { $exists: false } } : {}).select("displayId inventoryType").lean();
  const writes = rows.flatMap(row => {
    const display = displays.get(row._id as number);
    if (!display || (display.displayId === row.displayId && display.inventoryType === row.inventoryType)) return [];
    return [{ updateOne: { filter: { _id: row._id }, update: { $set: display } } }];
  });
  if (writes.length) await ForeverItem.bulkWrite(writes, { ordered: false });
  return writes.length;
}

/** Stored displays by item ID; items the tables do not know are absent. */
export async function storedItemDisplays(ids: readonly number[]): Promise<Map<number, ItemDisplay>> {
  if (!ids.length) return new Map();
  const rows = await ForeverItem.find({ _id: { $in: [...new Set(ids)] }, displayId: { $gt: 0 } }).select("displayId inventoryType").lean();
  return new Map(rows.map(row => [row._id as number, { displayId: row.displayId!, inventoryType: row.inventoryType! }]));
}

// Model IDs by race, male then female, as the ChrRaceXChrModel table lists them. Both Skyborne races share one.
const MODELS: Record<string, readonly [number, number]> = {
  Human: [1, 2], Orc: [3, 4], Dwarf: [5, 6], "Night Elf": [7, 8], Undead: [9, 10], Tauren: [11, 12], Gnome: [13, 14], Troll: [15, 16],
  "High Order Skyborne": [218, 219], "Windshaper Skyborne": [218, 219],
};
// Jewellery and the ranged slot are not drawn on the character.
const SHOWN = new Set(["head", "shoulder", "back", "chest", "shirt", "tabard", "wrist", "hand", "waist", "leg", "foot", "weapon", "offhand"]);

/** What the model viewer needs to draw the character, or null when its race or gender is unknown. */
export function characterModel(race: string | null | undefined, gender: ForeverGender | null | undefined,
  gear: readonly { slot: string; id: number }[], displays: ReadonlyMap<number, ItemDisplay>): ForeverModel | null {
  const models = race ? MODELS[race] : undefined;
  if (!models || !gender) return null;
  return {
    modelId: models[gender === "male" ? 0 : 1],
    items: gear.flatMap(item => {
      const display = SHOWN.has(item.slot) ? displays.get(item.id) : undefined;
      return display ? [[display.inventoryType, display.displayId] as [number, number]] : [];
    }),
  };
}

type Loader = () => Promise<Map<number, ItemDisplay>>;
/** Keeps item displays current: the tables are read daily, and new item rows filled every ten minutes. */
export class ForeverAppearanceRunner {
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private displays?: Map<number, ItemDisplay>;
  private loadedAt = 0;
  constructor(private readonly load: Loader = fetchItemDisplays) {}

  start() {
    if (this.timer) return;
    const poll = () => {
      if (this.active) return;
      this.active = this.tick().catch(error => { logger.error("[Forever] Item display update failed", error); })
        .finally(() => { this.active = undefined; });
    };
    this.timer = setInterval(poll, TICK);
    poll();
  }

  async stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.active;
  }

  async tick(now = Date.now()) {
    const reload = !this.displays || now - this.loadedAt >= DAY;
    if (reload) {
      this.displays = await this.load();
      this.loadedAt = now;
    }
    await storeItemDisplays(this.displays!, !reload);
  }
}

export default new ForeverAppearanceRunner();
