import { ArmoryError, type ForeverIdentity } from "./forever-armory";
import { RAID_ACHIEVEMENTS } from "./forever-raid-catalog";

// Parsers for the official profile API sections of a level 60 character: equipment, talents,
// professions, PvP, statistics and achievements. Everything here is pure so it can be tested
// against captured payloads without a database.

export const GEAR_SLOTS = ["head", "neck", "shoulder", "back", "chest", "shirt", "tabard", "wrist", "hand", "waist", "leg", "foot",
  "leftFinger", "rightFinger", "leftTrinket", "rightTrinket", "weapon", "offhand", "ranged"] as const;
export type GearSlot = typeof GEAR_SLOTS[number];
// Average item level uses the 17 equipment slots WoW itself averages; shirt and tabard are cosmetic.
export const ITEM_LEVEL_SLOTS = GEAR_SLOTS.filter(slot => slot !== "shirt" && slot !== "tabard");
const API_SLOTS: Record<string, GearSlot> = {
  HEAD: "head", NECK: "neck", SHOULDER: "shoulder", BACK: "back", CHEST: "chest", SHIRT: "shirt", TABARD: "tabard", WRIST: "wrist",
  HANDS: "hand", WAIST: "waist", LEGS: "leg", FEET: "foot", FINGER_1: "leftFinger", FINGER_2: "rightFinger",
  TRINKET_1: "leftTrinket", TRINKET_2: "rightTrinket", MAIN_HAND: "weapon", OFF_HAND: "offhand", RANGED: "ranged",
};

// Icons are not part of the profile API; they are resolved once per ID into `forever_media` and
// joined when a page is read. Profiles saved before the move to the API carry their icons inline.
// Each part of the tooltip is kept apart so pages can lay it out as the game does (see gearTooltip).
export interface ForeverSetBonus { count: number; text: string; active: boolean }
export interface ForeverGearItem {
  slot: GearSlot; id: number; name: string; quality: string; icon?: string | null;
  inventoryType: string | null; subclass: string | null; set: string | null; requiredLevel: number | null;
  binding?: string | null; unique?: string | null; armor?: string | null;
  weapon?: { damage: string | null; speed: string | null; dps: string | null } | null;
  /** Blizzard's stat type (INTELLECT, SPELL_DAMAGE_DONE, …) with its display text. */
  stats?: { type: string; text: string }[];
  enchants?: string[]; spells?: string[]; durability?: string | null; sellPrice?: number | null;
  /** Requirements other than level, such as "Classes: Priest". */
  requirements?: string[];
  /** The gold flavour text. */
  description?: string | null;
  setItems?: { name: string; equipped: boolean }[]; setBonuses?: ForeverSetBonus[];
  /** The flattened tooltip text of items stored before the parts above were kept; newer reads leave it out. */
  lines?: string[];
  /** The look the item is transmogrified to: Blizzard's item modified appearance ID. */
  transmog?: number;
}
/** One customization choice, such as a skin colour or hair style, by Blizzard's option and choice IDs. */
export interface ForeverCustomization { optionId: number; choiceId: number }
export interface ForeverTalent { id: number; spellId?: number; name: string; rank: number; icon?: string | null }
export interface ForeverSpec { id?: number; name: string; points: number; icon?: string | null; talents: ForeverTalent[] }
export interface ForeverProfession { id?: number; name: string; icon?: string | null; skill: number; max: number; primary: boolean }
export interface ForeverArmoryDetails {
  gear: ForeverGearItem[]; specs: ForeverSpec[]; professions: ForeverProfession[];
  honorableKills: number | null; pvpRank: number | null; renderUrl: string | null;
  /** Absent until the appearance section has been read. */
  customizations?: ForeverCustomization[];
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json | null => value && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown, max = 200): string | null => typeof value === "string" && value.trim() && value.length <= max ? value.trim() : null;
const integer = (value: unknown): number | null => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;

function checkCharacter(document: Json | null, slug: string) {
  const character = object(document?.character);
  if (typeof character?.slug !== "string" || character.slug.normalize("NFC") !== slug) throw new ArmoryError("invalid_data");
}

/** Each entry's value as read by `read`, skipping entries without one; at most `max`. */
function listOf<T>(values: unknown, read: (entry: Json) => T | null, max = 24): T[] {
  return array(values).flatMap(value => { const entry = object(value), result = entry && read(entry); return result ? [result] : []; }).slice(0, max);
}

function gearItem(value: unknown): ForeverGearItem | null {
  const item = object(value);
  const slot = API_SLOTS[text(object(item?.slot)?.type, 40) ?? ""];
  const id = integer(object(item?.item)?.id), name = text(item?.name);
  if (!item || !slot || !id || !name) return null;
  const armor = object(item.armor), weapon = object(item.weapon), set = object(item.set);
  const armorValue = integer(armor?.value), transmog = integer(object(item.transmog)?.item_modified_appearance_id);
  return {
    ...(transmog ? { transmog } : {}),
    slot, id, name, quality: text(object(item.quality)?.type, 40) ?? "COMMON",
    inventoryType: text(object(item.inventory_type)?.type, 40), subclass: text(object(item.item_subclass)?.name, 60),
    set: text(set?.display_string) ?? text(object(set?.item_set)?.name), requiredLevel: integer(object(object(item.requirements)?.level)?.value),
    binding: text(object(item.binding)?.name), unique: text(item.unique_equipped),
    armor: text(object(armor?.display)?.display_string) ?? (armorValue ? `${armorValue} Armor` : null),
    weapon: weapon ? { damage: text(object(weapon.damage)?.display_string), speed: text(object(weapon.attack_speed)?.display_string),
      dps: text(object(weapon.dps)?.display_string) } : null,
    stats: listOf(item.stats, stat => {
      const type = text(object(stat.type)?.type, 60), line = text(object(stat.display)?.display_string, 300);
      return type && line ? { type, text: line } : null;
    }),
    enchants: listOf(item.enchantments, enchantment => text(enchantment.display_string, 300)),
    spells: listOf(item.spells, spell => text(spell.description, 300)),
    durability: text(object(item.durability)?.display_string), sellPrice: integer(object(item.sell_price)?.value),
    requirements: Object.entries(object(item.requirements) ?? {}).flatMap(([kind, requirement]) => {
      const line = kind === "level" ? null : text(object(requirement)?.display_string, 300);
      return line ? [line] : [];
    }).slice(0, 6),
    description: text(item.description, 300),
    setItems: listOf(set?.items, entry => { const piece = text(object(entry.item)?.name); return piece ? { name: piece, equipped: entry.is_equipped === true } : null; }, 12),
    // Inactive bonuses read "(3) Set: …" and active ones "Set: …"; the count is kept apart.
    setBonuses: listOf(set?.effects, effect => {
      const count = integer(effect.required_count), line = text(effect.display_string, 300);
      return count && line ? { count, text: line.replace(/^\(\d+\)\s*/, ""), active: effect.is_active === true } : null;
    }, 12),
  };
}

export interface ForeverItemTooltip {
  /** Binding and uniqueness. */
  head: string[]; armor: string | null; weapon: { damage: string | null; speed: string | null; dps: string | null } | null;
  stats: string[]; enchants: string[]; durability: string | null;
  /** Shown before the level requirement, such as "Classes: Priest". */
  requirements: string[];
  /** Green lines: "Equip:", "Chance on hit:" and "Use:" effects, in that order. */
  effects: string[];
  description: string | null;
  set: { name: string; items: { name: string; equipped: boolean }[]; bonuses: { text: string; active: boolean }[] } | null;
  /** In copper. */
  sellPrice: number | null;
}

// Stats as the game lists them: base stats, resistances, then bonuses Wowhead also shows as plain lines.
// Any other stat (spell power, ratings, attack power) is a bonus Wowhead describes as an "Equip:" line.
const BASE_STATS = ["STRENGTH", "AGILITY", "STAMINA", "INTELLECT", "SPIRIT"];
const PLAIN_BONUSES = ["EXTRA_ARMOR", "MANA_REGENERATION", "HEALTH_REGENERATION"];
const statRank = (type: string) => {
  const index = BASE_STATS.indexOf(type);
  if (index >= 0) return index;
  if (type.endsWith("_RESISTANCE")) return BASE_STATS.length;
  return PLAIN_BONUSES.includes(type) ? BASE_STATS.length + 1 : -1;
};
const EFFECT_KINDS = ["Equip", "Chance on hit", "Use"];
const effectKind = (line: string) => /^(Equip|Chance on hit|Use):/.exec(line)?.[1];
const effectRank = (line: string) => { const index = EFFECT_KINDS.indexOf(effectKind(line) ?? ""); return index < 0 ? EFFECT_KINDS.length : index; };

// Wowhead's own notes, such as "(Proc chance: 15%, 3s cooldown)" and "(100ms cooldown)", which the game does not show.
const withoutWowheadNotes = (line: string) => line.replace(/\s*\((?:Proc chance:[^)]*|[\d.]+(?:ms|s|m|h) cooldown)\)$/, "");
// Blizzard's amounts include the wearer's own talents ("160 to 197" where the item says "151 to 185"), so the same
// effect is told by its wording alone.
const wording = (line: string) => line.toLowerCase().replace(/\d[\d.,]*/g, "#").replace(/\s+/g, " ").trim();
/**
 * Blizzard's effects plus those of Wowhead's that Blizzard lacks. Blizzard omits most "Equip:" effects but never some of
 * an item's "Use:" or "Chance on hit:" effects, so Wowhead's of those kinds only stand in where Blizzard has none; the
 * two word some of them differently.
 */
function effectLines(own: readonly string[], wowhead: readonly string[] | null | undefined): string[] {
  const known = new Set(own.map(wording)), kinds = new Set(own.map(effectKind));
  const added = (wowhead ?? []).map(withoutWowheadNotes)
    .filter(line => effectKind(line) === "Equip" ? !known.has(wording(line)) : !kinds.has(effectKind(line)));
  return [...own, ...added].sort((a, b) => effectRank(a) - effectRank(b));
}

function setBlock(name: string | null, items: { name: string; equipped: boolean }[], bonuses: ForeverSetBonus[]): ForeverItemTooltip["set"] {
  if (!name && !bonuses.length) return null;
  // "Battlegear of Valor (2/8)": a bonus is active once that many pieces are worn.
  const worn = Number(/\((\d+)\/\d+\)\s*$/.exec(name ?? "")?.[1] ?? 0);
  return { name: name ?? "", items, bonuses: bonuses.map(bonus => ({ text: `(${bonus.count}) ${bonus.text}`, active: bonus.active || bonus.count <= worn })) };
}

const legacyBonus = (line: string) => /Bonus Armor$/.test(line) ? "EXTRA_ARMOR" : /Mana Regeneration/.test(line) ? "MANA_REGENERATION"
  : /Health Regeneration/.test(line) ? "HEALTH_REGENERATION" : "BONUS";
/** Items stored as flattened text, with the parts recovered from each line's wording. */
function fromLines(item: ForeverGearItem): ForeverGearItem {
  const parts = { binding: null as string | null, unique: null as string | null, armor: null as string | null,
    weapon: { damage: null as string | null, speed: null as string | null, dps: null as string | null },
    stats: [] as { type: string; text: string }[], enchants: [] as string[], spells: [] as string[], setBonuses: [] as ForeverSetBonus[] };
  for (const line of item.lines ?? []) {
    const bonus = /^\((\d+)\)\s*(?:\(\d+\)\s*)?(.+)$/.exec(line), stat = /^\+\d+ (Strength|Agility|Stamina|Intellect|Spirit|\w+ Resistance)$/.exec(line);
    if (/^(Binds|Soulbound)/.test(line)) parts.binding = line;
    else if (/^(Unique|Quest Item)/.test(line)) parts.unique = line;
    else if (/^\d+ Armor$/.test(line)) parts.armor = line;
    else if (/^\d+ - \d+ .*Damage$/.test(line)) parts.weapon.damage = line;
    else if (/^Speed \d/.test(line)) parts.weapon.speed = line;
    else if (/damage per second\)$/.test(line)) parts.weapon.dps = line;
    else if (/^Enchanted:/.test(line)) parts.enchants.push(line);
    else if (effectKind(line)) parts.spells.push(line);
    else if (bonus) parts.setBonuses.push({ count: Number(bonus[1]), text: bonus[2], active: false });
    // "+28 Attack Power" and the like are bonuses, as Blizzard's typed stats would say.
    else parts.stats.push({ type: stat ? stat[1].toUpperCase().replace(" ", "_") : legacyBonus(line), text: line });
  }
  const { weapon } = parts;
  return { ...item, ...parts, weapon: weapon.damage || weapon.speed || weapon.dps ? weapon : null };
}

/** The tooltip in the game's order, with Wowhead's effect lines (see forever-wowhead.ts) where Blizzard has none. */
export function gearTooltip(stored: ForeverGearItem, wowhead?: readonly string[] | null): ForeverItemTooltip {
  const item = stored.stats ? stored : fromLines(stored);
  const effects = effectLines(item.spells ?? [], wowhead);
  const stats = item.stats ?? [];
  // Blizzard lists bonuses such as spell power and hit as stats. Once Wowhead's "Equip:" lines are known they describe
  // the same bonuses as the game does; until then Blizzard's stand in, as green lines.
  const described = wowhead?.some(line => effectKind(line) === "Equip");
  const bonusStats = described ? [] : stats.filter(stat => statRank(stat.type) < 0).map(stat => stat.text);
  return {
    head: [item.binding, item.unique].filter((line): line is string => !!line), armor: item.armor ?? null, weapon: item.weapon ?? null,
    stats: stats.filter(stat => statRank(stat.type) >= 0).sort((a, b) => statRank(a.type) - statRank(b.type)).map(stat => stat.text),
    enchants: item.enchants ?? [], durability: item.durability ?? null, requirements: item.requirements ?? [],
    effects: [...bonusStats, ...effects], description: item.description ?? null,
    set: setBlock(item.set, item.setItems ?? [], item.setBonuses ?? []), sellPrice: item.sellPrice ?? null,
  };
}

/** Parses `/equipment`. Unknown slots and malformed items are skipped, never guessed. */
export function parseEquipment(payload: unknown, slug: string): ForeverGearItem[] {
  const document = object(payload);
  checkCharacter(document, slug);
  const bySlot = new Map<GearSlot, ForeverGearItem>();
  for (const value of array(document!.equipped_items)) {
    const item = gearItem(value);
    if (item && !bySlot.has(item.slot)) bySlot.set(item.slot, item);
  }
  return GEAR_SLOTS.flatMap(slot => bySlot.has(slot) ? [bySlot.get(slot)!] : []);
}

/** Parses `/specializations`: the active talent group's trees, in Blizzard's tree order. */
export function parseSpecializations(payload: unknown, slug: string): ForeverSpec[] {
  const document = object(payload);
  checkCharacter(document, slug);
  const groups = array(document!.specialization_groups).map(object);
  const group = groups.find(entry => entry?.is_active === true) ?? groups[0];
  return array(group?.specializations).flatMap(value => {
    const spec = object(value), specialization = object(spec?.specialization);
    const name = text(spec?.specialization_name, 60) ?? text(specialization?.name, 60), points = integer(spec?.spent_points);
    if (!spec || !name || points === null) return [];
    const talents = array(spec.talents).flatMap(entry => {
      const talent = object(entry), source = object(talent?.talent);
      const id = integer(source?.id), name = text(source?.name, 80), rank = integer(talent?.talent_rank);
      const spellId = integer(object(object(talent?.spell_tooltip)?.spell)?.id);
      return id && name && rank ? [{ id, name, rank, ...(spellId ? { spellId } : {}) }] : [];
    }).slice(0, 60);
    const id = integer(specialization?.id);
    return [{ ...(id ? { id } : {}), name, points, talents }];
  }).slice(0, 4);
}

/** Parses `/professions`. A profession can list several tiers; the highest trained skill is the one players compare. */
export function parseProfessions(payload: unknown, slug: string): ForeverProfession[] {
  const document = object(payload);
  checkCharacter(document, slug);
  const professions: ForeverProfession[] = [];
  for (const [key, primary] of [["primaries", true], ["secondaries", false]] as const) {
    for (const value of array(document![key])) {
      const entry = object(value), profession = object(entry?.profession), name = text(profession?.name, 60), id = integer(profession?.id);
      const tiers = array(entry?.tiers).map(object).flatMap(tier => {
        const skill = integer(tier?.skill_points), max = integer(tier?.max_skill_points);
        return skill !== null && max ? [{ skill, max }] : [];
      }).sort((a, b) => b.skill - a.skill);
      if (name && tiers[0]) professions.push({ ...(id ? { id } : {}), name, ...tiers[0], primary });
    }
  }
  return professions.slice(0, 8);
}

/** Parses `/appearance`: the character's customization choices. Druid form colours are listed too; the model ignores them. */
export function parseAppearance(payload: unknown, slug: string): ForeverCustomization[] {
  const document = object(payload);
  checkCharacter(document, slug);
  return listOf(document!.customizations, entry => {
    const optionId = integer(object(entry.option)?.id), choiceId = integer(object(entry.choice)?.id);
    return optionId && choiceId ? { optionId, choiceId } : null;
  }, 40);
}

export interface ForeverCharacterImages { avatarUrl: string | null; renderUrl: string | null }
/**
 * Parses `/character-media`: the portrait and the full-body render, or null for one that is missing or not a character
 * image on Blizzard's render host. Blizzard replaces the files without changing their addresses, so each address
 * carries when it was read: browsers and our image cache then load the image again after every read. Blizzard ignores the query.
 */
export function parseCharacterMedia(payload: unknown, identity: ForeverIdentity, readAt: Date): ForeverCharacterImages {
  const document = object(payload);
  checkCharacter(document, identity.slug);
  const assets = new Map(listOf(document!.assets, asset => { const key = text(asset.key), url = text(asset.value, 300); return key && url ? [key, url] as const : null; }));
  const image = (key: string, extension: string) => {
    const url = assets.get(key);
    return url && new RegExp(`^https://render\\.worldofwarcraft\\.com/forever-${identity.region}/character/(?:\\d+/)+\\d+-${key}\\.${extension}$`).test(url)
      ? `${url}?v=${Math.floor(readAt.getTime() / 1000)}` : null;
  };
  return { avatarUrl: image("avatar", "jpg"), renderUrl: image("main-raw", "png") };
}

/** Parses `/pvp-summary`. */
export function parsePvpSummary(payload: unknown, slug: string): { honorableKills: number | null; pvpRank: number | null } {
  const document = object(payload);
  checkCharacter(document, slug);
  return { honorableKills: integer(document!.honorable_kills), pvpRank: integer(document!.pvp_rank) };
}

/** Every icon a details document refers to, as `forever_media` keys. */
export function detailMediaKeys(details: Pick<ForeverArmoryDetails, "gear" | "specs" | "professions"> & { achievements: readonly { id?: number | null }[] }): string[] {
  return [...new Set([
    ...details.gear.map(item => `item:${item.id}`),
    ...details.specs.flatMap(spec => [...(spec.id ? [`playable-specialization:${spec.id}`] : []),
      ...spec.talents.flatMap(talent => talent.spellId ? [`spell:${talent.spellId}`] : [])]),
    ...details.professions.flatMap(profession => profession.id ? [`profession:${profession.id}`] : []),
    ...details.achievements.flatMap(achievement => achievement.id ? [`achievement:${achievement.id}`] : []),
  ])];
}

export interface ItemLevelInput { slot: string; id: number; inventoryType?: string | null }
/**
 * Average item level across the 17 equipment slots. Empty slots count as zero, as in game;
 * a two-hander with an empty off hand counts for both hands. Items Blizzard's item data
 * doesn't know are excluded and reported, so callers can decide whether to rank the result.
 */
export function averageItemLevel(gear: readonly ItemLevelInput[], levels: ReadonlyMap<number, number>) {
  const bySlot = new Map(gear.map(item => [item.slot, item]));
  const twoHanded = bySlot.get("weapon")?.inventoryType === "TWOHWEAPON" && !bySlot.has("offhand");
  let sum = 0, counted = 0, unknown = 0;
  for (const slot of ITEM_LEVEL_SLOTS) {
    const item = slot === "offhand" && twoHanded ? bySlot.get("weapon") : bySlot.get(slot);
    if (!item) { counted++; continue; }
    const level = levels.get(item.id);
    if (level === undefined) { unknown++; continue; }
    sum += level; counted++;
  }
  if (!gear.length || !counted) return null;
  return { average: Math.round(sum / counted * 10) / 10, unknown };
}

/** The statistics worth comparing or showing. Blizzard publishes about a hundred; the rest are not stored. */
export interface ForeverRecords {
  epicsEquipped?: number; epicsAcquired?: number; mounts?: number; exalted?: number; battlegroundsWon?: number; duelsWon?: number;
  totalKills?: number; totalDeaths?: number; questsCompleted?: number;
  dungeonsEntered?: number; raidsEntered?: number; flightPaths?: number; fishCaught?: number;
}
const recordNames: Record<string, keyof ForeverRecords> = {
  "Equipped epic items in item slots": "epicsEquipped", "Epic items acquired": "epicsAcquired", "Mounts owned": "mounts",
  "Most factions at Exalted": "exalted", "Battlegrounds won": "battlegroundsWon", "Duels won": "duelsWon", "Total kills": "totalKills",
  "Total deaths": "totalDeaths", "Quests completed": "questsCompleted", "Total 5-player dungeons entered": "dungeonsEntered",
  "Flight paths taken": "flightPaths", "Fish caught": "fishCaught",
};
export interface ObservedBoss { id: number; boss: string; instance: string; count: number; lastKillAt: Date }

/** Parses `/achievements/statistics`. Statistics with no progress are omitted by Blizzard, so absence means zero. */
export function parseStatistics(payload: unknown, slug: string): { records: ForeverRecords; bosses: ObservedBoss[] } {
  const document = object(payload);
  checkCharacter(document, slug);
  if (!Array.isArray(document!.categories)) throw new ArmoryError("invalid_data");
  const records: ForeverRecords = {}, bosses = new Map<number, ObservedBoss>();
  const visit = (category: Json | null, depth: number) => {
    if (!category || depth > 4) return;
    for (const entry of array(category.statistics)) {
      const statistic = object(entry), id = integer(statistic?.id), name = text(statistic?.name);
      const quantity = typeof statistic?.quantity === "number" && Number.isFinite(statistic.quantity) && statistic.quantity >= 0 ? Math.round(statistic.quantity) : null;
      if (!id || !name || quantity === null) continue;
      const record = recordNames[name];
      if (record) records[record] = quantity;
      else if (/^Total \d+-player raids entered$/.test(name)) records.raidsEntered = (records.raidsEntered ?? 0) + quantity;
      const kill = name.match(/^(.+?) kills \((.+)\)$/i), at = integer(statistic?.last_updated_timestamp);
      if (kill && quantity >= 1 && at && at <= Date.now() + 300_000) {
        bosses.set(id, { id, boss: kill[1].trim(), instance: kill[2].trim(), count: quantity, lastKillAt: new Date(at) });
      }
    }
    for (const sub of array(category.sub_categories)) visit(object(sub), depth + 1);
  };
  for (const category of document!.categories as unknown[]) visit(object(category), 0);
  return { records, bosses: [...bosses.values()] };
}

export interface ForeverAchievement { id: number; name: string; completedAt: Date }
/**
 * Parses `/achievements`; only completed achievements with a completion time are kept.
 * `raidCriteria` lists the encounter criteria completed inside raid achievements, finished or not.
 * Blizzard gives these per-boss criteria no time of their own.
 */
export function parseAchievements(payload: unknown, slug: string): { points: number | null; achievements: ForeverAchievement[]; raidCriteria: number[]; raidClears: ForeverAchievement[] } {
  const document = object(payload);
  checkCharacter(document, slug);
  if (!Array.isArray(document!.achievements)) throw new ArmoryError("invalid_data");
  const achievements = (document!.achievements as unknown[]).flatMap(entry => {
    const achievement = object(entry), id = integer(achievement?.id), name = text(object(achievement?.achievement)?.name);
    const at = integer(achievement?.completed_timestamp);
    if (!id || !name || !at || object(achievement?.criteria)?.is_completed === false || at > Date.now() + 300_000) return [];
    return [{ id, name, completedAt: new Date(at) }];
  }).sort((a, b) => b.completedAt.getTime() - a.completedAt.getTime() || a.id - b.id);
  const raidCriteria = new Set<number>();
  for (const entry of document!.achievements as unknown[]) {
    const achievement = object(entry), id = integer(achievement?.id);
    if (!id || !RAID_ACHIEVEMENTS.has(id)) continue;
    for (const child of array(object(achievement?.criteria)?.child_criteria)) {
      const criterion = object(child), criterionId = integer(criterion?.id);
      if (criterionId && criterion?.is_completed === true) raidCriteria.add(criterionId);
    }
  }
  return { points: integer(document!.total_points), achievements: achievements.slice(0, 400), raidCriteria: [...raidCriteria].sort((a, b) => a - b),
    raidClears: achievements.filter(achievement => RAID_ACHIEVEMENTS.has(achievement.id)) };
}

export interface RaidCriterionSeen { id: number; seenAt: Date; after: Date | null }
/**
 * Keeps when each raid encounter criterion was first seen complete. The kill happened between
 * the previous check (`after`) and `seenAt`; without a previous check it may predate tracking.
 */
export function mergeRaidCriteria(previous: readonly RaidCriterionSeen[], completed: readonly number[], seenAt: Date, previousCheck: Date | null): RaidCriterionSeen[] {
  const known = new Map(previous.map(entry => [entry.id, entry]));
  for (const id of completed) if (!known.has(id)) known.set(id, { id, seenAt, after: previousCheck });
  return [...known.values()].sort((a, b) => a.id - b.id);
}

export interface StoredBoss {
  id: number; boss: string; instance: string; count: number; lastKillAt: Date;
  /** Known only when we saw the statistic at one kill; earlier kills happened before tracking. */
  firstKillAt: Date | null;
  kills: { at: Date; guildSlug: string | null }[];
}
const KILL_HISTORY = 30;

/**
 * Each statistic records the time of the latest kill. A count of one therefore dates the
 * first kill exactly, and every later change dates another kill. Raid lockouts allow one
 * kill per boss per reset, so polling more often than weekly observes every raid kill.
 */
export function mergeBossKills(previous: readonly StoredBoss[], observed: readonly ObservedBoss[], guildSlug: string | null): StoredBoss[] {
  const merged = new Map(previous.map(boss => [boss.id, { ...boss, kills: [...boss.kills] }]));
  for (const boss of observed) {
    const known = merged.get(boss.id);
    if (!known) {
      merged.set(boss.id, { ...boss, firstKillAt: boss.count === 1 ? boss.lastKillAt : null, kills: [{ at: boss.lastKillAt, guildSlug }] });
      continue;
    }
    const newer = boss.lastKillAt.getTime() > known.lastKillAt.getTime();
    if (newer) known.kills = [...known.kills, { at: boss.lastKillAt, guildSlug }].slice(-KILL_HISTORY);
    merged.set(boss.id, { ...known, boss: boss.boss, instance: boss.instance,
      count: Math.max(known.count, boss.count), lastKillAt: newer ? boss.lastKillAt : known.lastKillAt });
  }
  return [...merged.values()].sort((a, b) => a.instance.localeCompare(b.instance) || a.boss.localeCompare(b.boss));
}

/** `bossKey` identifies one encounter (a statistic, or a catalog raid boss or full clear). */
export interface KillEntry { bossKey: string; boss: string; instance: string; at: number; characterId: string; guildSlug: string | null }
export interface KillGroup { bossKey: string; boss: string; instance: string; at: number; entries: KillEntry[] }
/** Group members' kills of the same boss that Blizzard dated within the same two minutes. */
export function groupKills(entries: readonly KillEntry[], windowMs = 120_000): KillGroup[] {
  const sorted = [...entries].sort((a, b) => a.bossKey.localeCompare(b.bossKey) || a.at - b.at);
  const groups: KillGroup[] = [];
  for (const entry of sorted) {
    const group = groups[groups.length - 1];
    if (group && group.bossKey === entry.bossKey && entry.at - group.entries[group.entries.length - 1].at <= windowMs) {
      if (!group.entries.some(existing => existing.characterId === entry.characterId)) group.entries.push(entry);
    } else groups.push({ bossKey: entry.bossKey, boss: entry.boss, instance: entry.instance, at: entry.at, entries: [entry] });
  }
  return groups.sort((a, b) => b.at - a.at || a.bossKey.localeCompare(b.bossKey));
}

/**
 * A kill belongs to a guild whose members were at least half of the raid, and at least three. `raidSize` is the number
 * of players in the fight, or the size of the raid when only our own characters are known to have been there.
 */
export function creditedGuild(entries: readonly Pick<KillEntry, "guildSlug">[], raidSize: number): string | null {
  const counts = new Map<string, number>();
  for (const entry of entries) if (entry.guildSlug) counts.set(entry.guildSlug, (counts.get(entry.guildSlug) ?? 0) + 1);
  const [best] = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return best && best[1] >= 3 && best[1] * 2 >= Math.max(entries.length, raidSize) ? best[0] : null;
}
