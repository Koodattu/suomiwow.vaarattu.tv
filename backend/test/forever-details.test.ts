import assert from "node:assert/strict";
import test from "node:test";
import { averageItemLevel, creditedGuild, detailMediaKeys, groupKills, mergeBossKills, mergeRaidCriteria, parseAchievements, parseEquipment,
  parseProfessions, parsePvpSummary, parseSpecializations, parseStatistics, type KillEntry, type StoredBoss } from "../src/features/forever/forever-details";
import { FOREVER_RAIDS, raidClearAchievement, raidCriterion, raidFor } from "../src/features/forever/forever-raid-catalog";

// Fixtures follow the profile-forever-eu payload shapes observed on 1 December 2026, trimmed to the fields read.
const character = { key: { href: "…" }, name: "Testi", id: 1, surname: "Hahmo", slug: "testi-hahmo" };
const slug = "testi-hahmo";
const item = (slot: string, id: number, name: string, extra: Record<string, unknown> = {}) => ({
  item: { id }, slot: { type: slot, name: slot }, name, quality: { type: "RARE", name: "Rare" }, media: { key: { href: "…" }, id },
  inventory_type: { type: "HAND", name: "Hands" }, item_subclass: { name: "Plate" }, ...extra,
});
const equipment = { character, equipped_items: [
  item("HANDS", 16737, "Gauntlets of Valor", {
    binding: { type: "ON_EQUIP", name: "Binds when equipped" }, armor: { value: 386, display: { display_string: "386 Armor" } },
    stats: [{ display: { display_string: "+17 Strength" } }, { display: { display_string: "+10 Stamina" } }],
    enchantments: [{ display_string: "Enchanted: +7 Strength", enchantment_id: 927 }],
    set: { item_set: { name: "Battlegear of Valor", id: 210 }, display_string: "Battlegear of Valor (2/8)",
      effects: [{ display_string: "Set: +200 Armor.", required_count: 2, is_active: true }] },
    requirements: { level: { value: 54, display_string: "Requires Level 54" } },
  }),
  item("MAIN_HAND", 281587, "Greatflank Flayer", { inventory_type: { type: "TWOHWEAPON" },
    weapon: { damage: { display_string: "63 - 118 Damage" }, attack_speed: { display_string: "Speed 2.30" } } }),
  item("FINGER_2", 3, "Band", { inventory_type: { type: "FINGER" } }),
  item("MYSTERY", 2, "Unknown slot"),
  { slot: { type: "HEAD" }, name: "Missing id" },
] };

test("equipment keeps each slot's tooltip, enchants and set bonuses; icons are left to the media lookup", () => {
  const gear = parseEquipment(equipment, slug);
  assert.deepEqual(gear.map(entry => entry.slot), ["hand", "rightFinger", "weapon"], "in paperdoll order, unknown slots skipped");
  assert.deepEqual(gear[0], { slot: "hand", id: 16737, name: "Gauntlets of Valor", quality: "RARE", inventoryType: "HAND", subclass: "Plate",
    set: "Battlegear of Valor (2/8)", requiredLevel: 54,
    lines: ["Binds when equipped", "386 Armor", "+17 Strength", "+10 Stamina", "Enchanted: +7 Strength", "(2) Set: +200 Armor."] });
  assert.deepEqual(gear[2].lines, ["63 - 118 Damage", "Speed 2.30"]);
  assert.throws(() => parseEquipment({ ...equipment, character: { ...character, slug: "someone-else" } }, slug));
});

test("talents come from the active group, with the IDs their icons are looked up by", () => {
  const talent = (id: number, name: string, rank: number, spell: number) =>
    ({ talent: { name, id }, spell_tooltip: { spell: { name, id: spell }, description: "…" }, talent_rank: rank });
  const specs = parseSpecializations({ character, specialization_groups: [
    { is_active: false, specializations: [{ specialization: { name: "Fury", id: 72 }, specialization_name: "Fury", spent_points: 31, talents: [] }] },
    { is_active: true, specializations: [
      { specialization: { name: "Arms", id: 71 }, specialization_name: "Arms", spent_points: 31,
        talents: [talent(5, "Deflection", 5, 16466), { talent: { name: "No rank", id: 6 } }] },
      { specialization: { name: "Broken" } },
    ] },
  ] }, slug);
  assert.deepEqual(specs, [{ id: 71, name: "Arms", points: 31, talents: [{ id: 5, name: "Deflection", rank: 5, spellId: 16466 }] }]);
  assert.deepEqual(parseSpecializations({ character }, slug), [], "no talents spent");
});

test("professions keep the highest tier, PvP its kills and rank, and every icon is named once", () => {
  const professions = parseProfessions({ character,
    primaries: [{ profession: { name: "Mining", id: 186 }, tiers: [{ skill_points: 150, max_skill_points: 300 }, { skill_points: 285, max_skill_points: 300 }] }],
    secondaries: [{ profession: { name: "Cooking", id: 185 }, tiers: [{ skill_points: 300, max_skill_points: 300, known_recipes: [{ id: 1 }] }] },
      { profession: { name: "No tiers", id: 1 } }],
  }, slug);
  assert.deepEqual(professions, [{ id: 186, name: "Mining", skill: 285, max: 300, primary: true }, { id: 185, name: "Cooking", skill: 300, max: 300, primary: false }]);
  assert.deepEqual(parsePvpSummary({ character, honorable_kills: 773, pvp_rank: 4, pvp_map_statistics: [] }, slug), { honorableKills: 773, pvpRank: 4 });
  const gear = parseEquipment(equipment, slug);
  assert.deepEqual(detailMediaKeys({ gear: [...gear, gear[0]], professions,
    specs: [{ id: 71, name: "Arms", points: 31, talents: [{ id: 5, name: "Deflection", rank: 5, spellId: 16466 }, { id: 7, name: "Old", rank: 1 }] }] }),
  ["item:16737", "item:3", "item:281587", "playable-specialization:71", "spell:16466", "profession:186", "profession:185"]);
});

test("average item level counts empty slots as zero, two-handers twice, and reports unknown items", () => {
  const levels = new Map([[1, 60], [2, 66], [3, 70]]);
  const full = ["head", "neck", "shoulder", "back", "chest", "wrist", "hand", "waist", "leg", "foot", "leftFinger", "rightFinger",
    "leftTrinket", "rightTrinket", "weapon", "offhand", "ranged"].map(slot => ({ slot, id: 1 }));
  assert.deepEqual(averageItemLevel(full, levels), { average: 60, unknown: 0 });
  const twoHander = [...full.filter(entry => entry.slot !== "weapon" && entry.slot !== "offhand"), { slot: "weapon", id: 3, inventoryType: "TWOHWEAPON" }];
  assert.deepEqual(averageItemLevel(twoHander, levels), { average: Math.round((60 * 15 + 140) / 17 * 10) / 10, unknown: 0 });
  assert.deepEqual(averageItemLevel([{ slot: "head", id: 2 }, { slot: "shirt", id: 3 }], levels), { average: Math.round(66 / 17 * 10) / 10, unknown: 0 });
  assert.deepEqual(averageItemLevel([...full.slice(1), { slot: "head", id: 99 }], levels), { average: 60, unknown: 1 });
  assert.equal(averageItemLevel([], levels), null);
});

const statistics = (slug: string, statisticsRows: unknown[]) => ({ character: { slug }, categories: [
  { name: "Character", statistics: [], sub_categories: [{ name: "Gear", statistics: statisticsRows }] },
] });

test("statistics keep the curated records and dated boss kills; other, zero or malformed rows are ignored", () => {
  const at = Date.parse("2026-11-20T18:30:00Z");
  const parsed = parseStatistics(statistics("hahmo", [
    { id: 1, name: "Equipped epic items in item slots", quantity: 7 }, { id: 2, name: "Mounts owned", quantity: 3 },
    { id: 5, name: "Quests completed", quantity: 1023 }, { id: 6, name: "Total deaths", quantity: 195 }, { id: 7, name: "Beverages consumed", quantity: 2942 },
    { id: 3, name: "Total 10-player raids entered", quantity: 4 }, { id: 4, name: "Total 40-player raids entered", quantity: 2 },
    { id: 1093, name: "Ragnaros kills (Molten Core)", quantity: 1, last_updated_timestamp: at },
    { id: 1094, name: "Onyxia kills (Onyxia's Lair)", quantity: 0, last_updated_timestamp: at },
    { id: 1095, name: "Future kills (Somewhere)", quantity: 1, last_updated_timestamp: Date.now() + 3_600_000 },
    { id: 1096, name: "Broken", quantity: "x" },
  ]), "hahmo");
  assert.deepEqual(parsed.records, { epicsEquipped: 7, mounts: 3, questsCompleted: 1023, totalDeaths: 195, raidsEntered: 6 });
  assert.deepEqual(parsed.bosses, [{ id: 1093, boss: "Ragnaros", instance: "Molten Core", count: 1, lastKillAt: new Date(at) }]);
  assert.throws(() => parseStatistics(statistics("someone-else", []), "hahmo"));
  assert.throws(() => parseStatistics({ character: { slug: "hahmo" } }, "hahmo"));
});

test("achievements keep completed entries newest first with total points", () => {
  const parsed = parseAchievements({ character: { slug: "hahmo" }, total_points: 150, achievements: [
    { id: 1, achievement: { name: "Journeyman Tailor" }, completed_timestamp: 1000 },
    { id: 2, achievement: { name: "Artisan Tailor" }, completed_timestamp: 5000 },
    { id: 3, achievement: { name: "In progress" }, criteria: { is_completed: false }, completed_timestamp: 6000 },
    { id: 4, achievement: { name: "Never" } },
  ] }, "hahmo");
  assert.equal(parsed.points, 150);
  assert.deepEqual(parsed.achievements.map(row => row.name), ["Artisan Tailor", "Journeyman Tailor"]);
});

test("boss kill history dates first kills only when tracking saw the first one", () => {
  const t0 = new Date("2026-12-01T19:00:00Z"), t1 = new Date("2026-12-08T19:05:00Z");
  const observed = (count: number, at: Date, id = 1) => ({ id, boss: "Lucifron", instance: "Molten Core", count, lastKillAt: at });
  const first = mergeBossKills([], [observed(1, t0), observed(4, t0, 2)], "kilta");
  assert.deepEqual(first.find(boss => boss.id === 1)!.firstKillAt, t0);
  assert.equal(first.find(boss => boss.id === 2)!.firstKillAt, null, "earlier kills predate tracking");
  const unchanged = mergeBossKills(first, [observed(1, t0)], "kilta");
  assert.equal(unchanged.find(boss => boss.id === 1)!.kills.length, 1, "a repeated reading is not another kill");
  const second = mergeBossKills(unchanged, [observed(2, t1)], "toinen");
  const lucifron = second.find(boss => boss.id === 1)!;
  assert.deepEqual([lucifron.count, lucifron.firstKillAt, lucifron.lastKillAt], [2, t0, t1]);
  assert.deepEqual(lucifron.kills.map(kill => [kill.at, kill.guildSlug]), [[t0, "kilta"], [t1, "toinen"]]);
  let many: StoredBoss[] = second;
  for (let index = 1; index <= 40; index++) many = mergeBossKills(many, [observed(2 + index, new Date(t1.getTime() + index * 604_800_000))], null);
  assert.equal(many.find(boss => boss.id === 1)!.kills.length, 30);
});

test("tracked members' kills dated together form one group kill credited to their guild", () => {
  const at = Date.parse("2026-12-01T20:00:00Z");
  const entry = (characterId: string, guildSlug: string | null, offset = 0, bossKey = "a"): KillEntry =>
    ({ bossKey, boss: "Ragnaros", instance: "Molten Core", at: at + offset, characterId, guildSlug });
  const groups = groupKills([entry("a", "kilta"), entry("b", "kilta", 1000), entry("c", "kilta", 90_000), entry("c", "kilta", 90_000),
    entry("d", "muu", 400_000), entry("e", "kilta", 0, "b")]);
  assert.deepEqual(groups.map(group => [group.bossKey, group.entries.map(row => row.characterId)]), [["a", ["d"]], ["a", ["a", "b", "c"]], ["b", ["e"]]]);
  assert.equal(creditedGuild(groups[1].entries), "kilta");
  assert.equal(creditedGuild([entry("a", "kilta"), entry("b", "kilta")]), null, "two players are not a guild group");
  assert.equal(creditedGuild([entry("a", "x"), entry("b", "x"), entry("c", "x"), entry("d", "y"), entry("e", "y"), entry("f", null), entry("g", null)]), null,
    "a guild needs half the tracked group");
});

test("raid achievements expose per-boss criteria and dated clears", () => {
  const parsed = parseAchievements({ character: { slug: "hahmo" }, achievements: [
    { id: 62035, achievement: { name: "Conqueror of the Deeps" }, criteria: { is_completed: false, child_criteria: [
      { id: 230806, is_completed: true }, { id: 230801, is_completed: false }, { id: 230802, is_completed: true }] } },
    { id: 684, achievement: { name: "Conqueror of the Lair" }, criteria: { is_completed: true }, completed_timestamp: 9000 },
    { id: 221565, achievement: { name: "Master of Alterac Valley" }, criteria: { child_criteria: [{ id: 221566, is_completed: true }] } },
  ] }, "hahmo");
  assert.deepEqual(parsed.raidCriteria, [230802, 230806], "only raid encounters, never other achievements' criteria");
  assert.deepEqual(parsed.raidClears.map(row => [row.id, row.completedAt.getTime()]), [[684, 9000]]);
});

test("the raid catalog maps Blizzard's criteria, clears and statistic names to the same bosses", () => {
  const deeps = FOREVER_RAIDS.find(raid => raid.key === "barrow-deeps")!;
  assert.equal(deeps.bosses.length, 8);
  assert.deepEqual(raidCriterion(230806), { raid: deeps, boss: "Chillhowl" });
  assert.deepEqual(raidCriterion(234187), { raid: deeps, boss: "Chillhowl" }, "both achievement versions");
  assert.equal(raidClearAchievement(64020), deeps);
  assert.equal(raidFor("the Barrow Deeps"), deeps);
  assert.equal(raidFor("Somewhere Else", "Sonya Darkhallow"), deeps, "a boss name identifies its raid");
  assert.equal(raidFor("Hyjal Summit")?.bosses.length, 13);
  assert.equal(raidFor("Deadmines", "Edwin VanCleef"), null);
  assert.equal(raidFor("Molten Core")?.legacy, true);
});

test("raid criteria keep the check window that first saw each boss", () => {
  const first = new Date("2026-12-09T20:00:00Z"), second = new Date("2026-12-10T08:00:00Z");
  const initial = mergeRaidCriteria([], [230806], first, null);
  assert.deepEqual(initial, [{ id: 230806, seenAt: first, after: null }], "seen on the first check: may predate tracking");
  const later = mergeRaidCriteria(initial, [230806, 230801], second, first);
  assert.deepEqual(later, [{ id: 230801, seenAt: second, after: first }, { id: 230806, seenAt: first, after: null }]);
});
