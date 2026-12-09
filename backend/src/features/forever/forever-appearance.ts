import logger from "../../utils/logger";
import { ArmoryError, type ForeverGender } from "./forever-armory";
import { gameTable, tableColumns } from "./forever-game-tables";
import { ForeverAppearance } from "./forever-details.models";
import type { ForeverCustomization } from "./forever-details";
import { fetchTalentLayouts, storeTalentLayouts, type TalentLayout } from "./forever-talents";
import { fetchWowheadTalents, storeWowheadTalents, type WowheadTalentTree } from "./forever-wowhead";

// Profiles draw the character in 3D with Wowhead's model viewer, which needs each worn look's display ID, inventory
// type and sheath type. Blizzard's API names an item by its ID and a transmog by its item modified appearance ID;
// Forever's game tables map both to displays, and wago.tools publishes them for each build (branch "wowf"). The
// worker reads three tables once a day and mirrors every wearable appearance into `forever_appearances`. The same
// daily pass stores the talent trees (see forever-talents.ts) and Wowhead's talent descriptions (forever-wowhead.ts).
const TICK = 10 * 60_000;
const DAY = 24 * 3600_000;
// A build's tables list about 16,000 wearable items; far fewer means a broken download, which must not be stored.
const MIN_ITEMS = 1000;

/** How an appearance is drawn. Display 0 draws nothing: the "Hidden" transmogs use it. */
export interface ItemLook { displayId: number; inventoryType: number; sheatheType: number }
/** One wearable ItemModifiedAppearance row. `own` marks the look its item has when not transmogrified. */
export interface StoredAppearance extends ItemLook { item: number; own: boolean }
/** Gear items' own looks by item ID and transmog looks by item modified appearance ID. */
export interface CharacterLooks { items: ReadonlyMap<number, ItemLook>; transmogs: ReadonlyMap<number, ItemLook> }
export interface ForeverModelWeapon extends ItemLook {
  slot: "main" | "off" | "ranged";
  /** In hand, or put away on the back or hip. */
  drawn: boolean;
}
export interface ForeverModel {
  /** Wowhead's character model: one per race and gender. */
  modelId: number;
  /** Armour pieces. */
  items: [inventoryType: number, displayId: number][];
  /** Main hand, off hand, then ranged weapon, as far as worn and drawn on this class. */
  weapons: ForeverModelWeapon[];
  /** Skin colour, face, hair and the rest; empty draws the default look. */
  customizations: ForeverCustomization[];
}

/** Wearable appearances by item modified appearance ID, joined from the ItemModifiedAppearance, ItemAppearance and Item tables. */
export function itemAppearances(tables: { modifiedAppearances: string; appearances: string; items: string }): Map<number, StoredAppearance> {
  const displays = new Map(tableColumns(tables.appearances, ["ID", "ItemDisplayInfoID"]).map(([id, display]) => [id, display]));
  const items = new Map(tableColumns(tables.items, ["ID", "InventoryType", "SheatheType"])
    .map(([id, inventoryType, sheatheType]) => [id, { inventoryType, sheatheType }]));
  const result = new Map<number, StoredAppearance>();
  // An item's own look is its appearance without a modifier; the lowest order index wins.
  const own = new Map<number, { order: number; id: number }>();
  for (const [id, item, modifier, appearance, order] of tableColumns(tables.modifiedAppearances,
    ["ID", "ItemID", "ItemAppearanceModifierID", "ItemAppearanceID", "OrderIndex"])) {
    const displayId = displays.get(appearance), type = items.get(item);
    if (displayId === undefined || !type?.inventoryType) continue;
    result.set(id, { item, own: false, displayId, ...type });
    const previous = own.get(item);
    if (modifier === 0 && (!previous || order < previous.order)) own.set(item, { order, id });
  }
  for (const { id } of own.values()) result.get(id)!.own = true;
  return result;
}

export async function fetchItemAppearances(): Promise<Map<number, StoredAppearance>> {
  const [modifiedAppearances, appearances, items] = await Promise.all(["ItemModifiedAppearance", "ItemAppearance", "Item"].map(gameTable));
  const result = itemAppearances({ modifiedAppearances, appearances, items });
  if ([...result.values()].filter(appearance => appearance.own).length < MIN_ITEMS) throw new ArmoryError("invalid_data");
  return result;
}

/** Makes `forever_appearances` match the tables, writing only rows that changed. Returns the number of rows written. */
export async function storeAppearances(appearances: ReadonlyMap<number, StoredAppearance>): Promise<number> {
  const stored = new Map((await ForeverAppearance.find().lean()).map(row => [row._id as number, row]));
  const writes = [...appearances].flatMap(([_id, row]) => {
    const previous = stored.get(_id);
    if (previous && previous.item === row.item && previous.own === row.own && previous.displayId === row.displayId
      && previous.inventoryType === row.inventoryType && previous.sheatheType === row.sheatheType) return [];
    return [{ replaceOne: { filter: { _id }, replacement: { _id, ...row }, upsert: true } }];
  });
  // Mongoose skips operations that fail validation unless told to throw.
  if (writes.length) await ForeverAppearance.bulkWrite(writes, { ordered: false, throwOnValidationError: true });
  const gone = [...stored.keys()].filter(id => !appearances.has(id));
  if (gone.length) await ForeverAppearance.deleteMany({ _id: { $in: gone } });
  return writes.length + gone.length;
}

/** The stored looks of these items and transmogs; appearances the tables do not know are absent. */
export async function storedLooks(itemIds: readonly number[], transmogIds: readonly number[]): Promise<CharacterLooks> {
  const items = new Map<number, ItemLook>(), transmogs = new Map<number, ItemLook>();
  if (!itemIds.length && !transmogIds.length) return { items, transmogs };
  const wantedItems = new Set(itemIds), wantedTransmogs = new Set(transmogIds);
  const rows = await ForeverAppearance.find({ $or: [{ _id: { $in: [...wantedTransmogs] } }, { item: { $in: [...wantedItems] }, own: true }] }).lean();
  for (const row of rows) {
    const look = { displayId: row.displayId, inventoryType: row.inventoryType, sheatheType: row.sheatheType };
    if (wantedTransmogs.has(row._id as number)) transmogs.set(row._id as number, look);
    if (row.own && wantedItems.has(row.item)) items.set(row.item, look);
  }
  return { items, transmogs };
}

// Model IDs by race, male then female, as the ChrRaceXChrModel table lists them. Both Skyborne races share one.
const MODELS: Record<string, readonly [number, number]> = {
  Human: [1, 2], Orc: [3, 4], Dwarf: [5, 6], "Night Elf": [7, 8], Undead: [9, 10], Tauren: [11, 12], Gnome: [13, 14], Troll: [15, 16],
  "High Order Skyborne": [218, 219], "Windshaper Skyborne": [218, 219],
};
// Jewellery is not drawn on the character; weapons are placed apart (see characterModel).
const ARMOUR = new Set(["head", "shoulder", "back", "chest", "shirt", "tabard", "wrist", "hand", "waist", "leg", "foot"]);
// Inventory types of bows, thrown weapons, and guns, crossbows and wands. Relics, idols and librams are never drawn.
const RANGED_TYPES = new Set([15, 25, 26]);
// Classes whose ranged weapon is drawn: a hunter aims it with melee weapons put away; rogues and warriors hold their
// melee weapons with it slung on the back or hip. Other classes are drawn holding their melee weapons, as before.
const RANGED_CLASSES = new Set(["Hunter", "Rogue", "Warrior"]);

export interface ModelCharacter {
  race?: string | null; gender?: ForeverGender | null; className?: string | null; customizations?: readonly ForeverCustomization[] | null;
}
/** What the model viewer needs to draw the character, or null when its race or gender is unknown. */
export function characterModel(character: ModelCharacter, gear: readonly { slot: string; id: number; transmog?: number }[],
  looks: CharacterLooks): ForeverModel | null {
  const models = character.race ? MODELS[character.race] : undefined;
  if (!models || !character.gender) return null;
  // A transmog not yet in the tables shows the item's own look. Blizzard reports some ranged weapons as transmogrified
  // to the main hand's melee look, which the game does not allow; those are drawn as themselves.
  const look = (item: typeof gear[number]) => {
    const transmog = item.transmog ? looks.transmogs.get(item.transmog) : undefined;
    const shown = transmog && (item.slot !== "ranged" || RANGED_TYPES.has(transmog.inventoryType)) ? transmog : looks.items.get(item.id);
    return shown?.displayId ? shown : undefined;
  };
  const worn = (slot: string) => { const item = gear.find(entry => entry.slot === slot); return item ? look(item) : undefined; };
  const items = gear.flatMap(item => {
    const shown = ARMOUR.has(item.slot) ? look(item) : undefined;
    return shown ? [[shown.inventoryType, shown.displayId] as [number, number]] : [];
  });
  const rangedLook = RANGED_CLASSES.has(character.className ?? "") ? worn("ranged") : undefined;
  const ranged = rangedLook && RANGED_TYPES.has(rangedLook.inventoryType) ? rangedLook : undefined;
  const aiming = character.className === "Hunter" && !!ranged;
  const weapons: ForeverModelWeapon[] = [];
  for (const [slot, shown, drawn] of [["main", worn("weapon"), !aiming], ["off", worn("offhand"), !aiming], ["ranged", ranged, aiming]] as const) {
    if (shown) weapons.push({ slot, displayId: shown.displayId, inventoryType: shown.inventoryType, sheatheType: shown.sheatheType, drawn });
  }
  return { modelId: models[character.gender === "male" ? 0 : 1], items, weapons, customizations: [...character.customizations ?? []] };
}

type Loader = () => Promise<Map<number, StoredAppearance>>;
/** Keeps item appearances, talent trees and Wowhead's talent data current: each is read once a day, and retried every ten minutes after a failure. */
export class ForeverAppearanceRunner {
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private loadedAt = 0;
  private talentsLoadedAt = 0;
  private wowheadTalentsLoadedAt = 0;
  constructor(private readonly load: Loader = fetchItemAppearances, private readonly loadTalents: () => Promise<TalentLayout[]> = fetchTalentLayouts,
    private readonly loadWowheadTalents: () => Promise<WowheadTalentTree[]> = fetchWowheadTalents) {}

  start() {
    if (this.timer) return;
    const poll = () => {
      if (this.active) return;
      this.active = this.tick().catch(error => { logger.error("[Forever] Item appearance update failed", error); })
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
    // Each set is read on its own schedule, so a failed read of one never holds back the others.
    if (now - this.talentsLoadedAt >= DAY) {
      try {
        await storeTalentLayouts(await this.loadTalents());
        this.talentsLoadedAt = now;
      } catch (error) { logger.error("[Forever] Talent tree update failed", error); }
    }
    if (now - this.wowheadTalentsLoadedAt >= DAY) {
      try {
        await storeWowheadTalents(await this.loadWowheadTalents());
        this.wowheadTalentsLoadedAt = now;
      } catch (error) { logger.error("[Forever] Wowhead talent data update failed", error); }
    }
    if (now - this.loadedAt >= DAY) {
      await storeAppearances(await this.load());
      this.loadedAt = now;
    }
  }
}

export default new ForeverAppearanceRunner();
