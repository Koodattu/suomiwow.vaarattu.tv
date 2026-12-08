import type { ForeverModelWeapon } from "./forever-api";

// Where the Wowhead viewer draws each weapon. Its items go into slots by inventory type; only three slots hold a
// weapon: main hand, off hand, and the quiver slot, which this page uses for a third weapon. A patched viewer (see
// ForeverModelViewer.tsx) places each of them on the attachment point chosen here, so a weapon can be in hand while
// another is put away. The numbers below are the viewer's own, read from the pinned build.
export const MAIN_SLOT = 21, OFF_SLOT = 22, SPARE_SLOT = 27;
// Inventory types the viewer files under the main and off hand slots.
const MAIN_TYPES = new Set([13, 17, 21, 25, 26]);
const OFF_TYPES = new Set([14, 15, 22, 23]);
const SHIELD = 14, BOW = 15, THROWN = 25;
// Attachment points on the character model.
const POINT = { shield: 0, rightHand: 1, leftHand: 2, backMain: 26, backOff: 27, backShield: 28, hipLeft: 32 };
// Where the viewer puts a weapon away by its sheath type: 2 for staves, 3 for one-handers on the hips, 9 for off-hand
// hip weapons; the rest go on the back.
const PUT_AWAY_MAIN: Record<number, number> = { 2: 30, 3: 32, 9: 33 };
const PUT_AWAY_OFF: Record<number, number> = { 2: 31, 3: 33, 9: 28 };

export interface ViewerWeapons {
  /** The viewer's `items` entries: [inventory type, display ID]. */
  items: [number, number][];
  /** Attachment point by viewer slot, for the patched viewer. */
  points: Record<number, number>;
  /** Hand poses: -1 closes the hand around the weapon in that slot; 1 leaves it open. */
  sheathMain: number;
  sheathOff: number;
  /**
   * For a viewer that cannot be patched: its own sheath types, which put every weapon away, and whether the third
   * weapon must be cleared because the quiver slot would draw it on the head. Null when every weapon is in hand.
   */
  fallback: { sheathMain: number; sheathOff: number; clearSpare: boolean } | null;
}

function point(weapon: ForeverModelWeapon): number {
  const { inventoryType, sheatheType } = weapon;
  if (weapon.drawn) {
    if (inventoryType === SHIELD) return POINT.shield;
    return inventoryType === BOW || weapon.slot === "off" ? POINT.leftHand : POINT.rightHand;
  }
  if (weapon.slot === "ranged") return inventoryType === THROWN ? POINT.hipLeft : POINT.backMain;
  if (weapon.slot === "off") return inventoryType === SHIELD ? POINT.backShield : PUT_AWAY_OFF[sheatheType] ?? POINT.backOff;
  return PUT_AWAY_MAIN[sheatheType] ?? POINT.backMain;
}

/** Viewer slots, items, attachment points and hand poses for the weapons the profile lists. */
export function viewerWeapons(weapons: readonly ForeverModelWeapon[]): ViewerWeapons {
  const slots = new Map<number, ForeverModelWeapon>();
  const natural = (weapon: ForeverModelWeapon) => weapon.slot === "main" ? MAIN_SLOT : weapon.slot === "off" ? OFF_SLOT
    : MAIN_TYPES.has(weapon.inventoryType) ? MAIN_SLOT : OFF_SLOT;
  // Weapons in hand take their own slot first; a put-away weapon whose slot is taken goes to the spare one.
  for (const weapon of [...weapons].sort((a, b) => Number(b.drawn) - Number(a.drawn))) {
    const slot = [natural(weapon), SPARE_SLOT].find(candidate => !slots.has(candidate));
    if (slot) slots.set(slot, weapon);
  }
  const items: [number, number][] = [], points: Record<number, number> = {};
  for (const [slot, weapon] of [...slots].sort(([a], [b]) => a - b)) {
    // The inventory type picks the viewer slot, so a weapon placed elsewhere is given that slot's own type.
    const type = slot === MAIN_SLOT ? (MAIN_TYPES.has(weapon.inventoryType) ? weapon.inventoryType : MAIN_SLOT)
      : slot === OFF_SLOT ? (OFF_TYPES.has(weapon.inventoryType) ? weapon.inventoryType : OFF_SLOT) : SPARE_SLOT;
    items.push([type, weapon.displayId]);
    points[slot] = point(weapon);
  }
  const main = slots.get(MAIN_SLOT), off = slots.get(OFF_SLOT);
  const pose = (weapon?: ForeverModelWeapon) => weapon && !weapon.drawn ? 1 : -1;
  return {
    items, points, sheathMain: pose(main), sheathOff: pose(off),
    fallback: weapons.every(weapon => weapon.drawn) ? null
      : { sheathMain: main?.sheatheType ?? -1, sheathOff: off?.sheatheType ?? -1, clearSpare: slots.has(SPARE_SLOT) },
  };
}
