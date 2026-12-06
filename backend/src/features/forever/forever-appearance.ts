import logger from "../../utils/logger";
import { ArmoryError, type ForeverGender } from "./forever-armory";
import { gameTable, tableColumns } from "./forever-game-tables";
import { ForeverItem } from "./forever-details.models";
import { fetchTalentLayouts, storeTalentLayouts, type TalentLayout } from "./forever-talents";

// Profiles draw the character in 3D with Wowhead's model viewer, which needs each item's display ID and inventory
// type. Blizzard's API gives neither; Forever's game tables do, and wago.tools publishes them for each build
// (branch "wowf"). The worker reads three tables once a day and stores each item's display on its ForeverItem row;
// items first seen later are filled from the tables it holds within ten minutes. The same daily pass stores the
// talent trees (see forever-talents.ts).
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

export async function fetchItemDisplays(): Promise<Map<number, ItemDisplay>> {
  const [modifiedAppearances, appearances, items] = await Promise.all(["ItemModifiedAppearance", "ItemAppearance", "Item"].map(gameTable));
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
/** Keeps item displays and talent trees current: the tables are read daily, and new item rows filled every ten minutes. */
export class ForeverAppearanceRunner {
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private displays?: Map<number, ItemDisplay>;
  private loadedAt = 0;
  private talentsLoadedAt = 0;
  constructor(private readonly load: Loader = fetchItemDisplays, private readonly loadTalents: () => Promise<TalentLayout[]> = fetchTalentLayouts) {}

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
    // Talent trees are read on their own schedule, so a failed read of either set never holds back the other;
    // a failed talent read is retried on the next tick.
    if (now - this.talentsLoadedAt >= DAY) {
      try {
        await storeTalentLayouts(await this.loadTalents());
        this.talentsLoadedAt = now;
      } catch (error) { logger.error("[Forever] Talent tree update failed", error); }
    }
    const reload = !this.displays || now - this.loadedAt >= DAY;
    if (reload) {
      this.displays = await this.load();
      this.loadedAt = now;
    }
    await storeItemDisplays(this.displays!, !reload);
  }
}

export default new ForeverAppearanceRunner();
