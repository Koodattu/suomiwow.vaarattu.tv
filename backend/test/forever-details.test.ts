import assert from "node:assert/strict";
import test from "node:test";
import { averageItemLevel, creditedGuild, detailMediaKeys, gearTooltip, groupKills, mergeBossKills, mergeRaidCriteria, parseAchievements, parseAppearance, parseCharacterMedia,
  parseEquipment, parseProfessions, parsePvpSummary, parseSpecializations, parseStatistics, type KillEntry, type StoredBoss } from "../src/features/forever/forever-details";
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
    stats: [{ type: { type: "STAMINA" }, display: { display_string: "+10 Stamina" } }, { type: { type: "STRENGTH" }, display: { display_string: "+17 Strength" } },
      { type: { type: "HIT_RATING" }, display: { display_string: "Improves your chance to hit by 1%." }, is_equip_bonus: true },
      { type: { type: "MANA_REGENERATION" }, display: { display_string: "+2 Mana Regeneration per 5 sec" }, is_equip_bonus: true }],
    enchantments: [{ display_string: "Enchanted: +7 Strength", enchantment_id: 927 }],
    set: { item_set: { name: "Battlegear of Valor", id: 210 }, display_string: "Battlegear of Valor (2/8)",
      items: [{ item: { name: "Gauntlets of Valor", id: 16737 }, is_equipped: true }, { item: { name: "Helm of Valor", id: 16731 } }],
      effects: [{ display_string: "Set: +200 Armor.", required_count: 2, is_active: true }, { display_string: "(4) Set: +40 Attack Power.", required_count: 4 }] },
    durability: { value: 40, display_string: "Durability 40 / 40" }, sell_price: { value: 10402 },
    requirements: { level: { value: 54, display_string: "Requires Level 54" },
      playable_classes: { links: [{ name: "Warrior", id: 1 }], display_string: "Classes: Warrior" } },
    description: "Forged for the valiant.",
  }),
  item("MAIN_HAND", 281587, "Greatflank Flayer", { inventory_type: { type: "TWOHWEAPON" },
    weapon: { damage: { display_string: "63 - 118 Damage" }, attack_speed: { display_string: "Speed 2.30" } },
    transmog: { item: { key: { href: "…" }, name: "Knight's Lance", id: 281296 }, display_string: "Transmogrified to:\nKnight's Lance",
      item_modified_appearance_id: 311887 } }),
  item("FINGER_2", 3, "Band", { inventory_type: { type: "FINGER" } }),
  item("MYSTERY", 2, "Unknown slot"),
  { slot: { type: "HEAD" }, name: "Missing id" },
] };

test("equipment keeps each part of the tooltip apart; icons are left to the media lookup", () => {
  const gear = parseEquipment(equipment, slug);
  assert.deepEqual(gear.map(entry => entry.slot), ["hand", "rightFinger", "weapon"], "in paperdoll order, unknown slots skipped");
  assert.deepEqual(gear[0], { slot: "hand", id: 16737, name: "Gauntlets of Valor", quality: "RARE", inventoryType: "HAND", subclass: "Plate",
    set: "Battlegear of Valor (2/8)", requiredLevel: 54, binding: "Binds when equipped", unique: null, armor: "386 Armor", weapon: null,
    stats: [{ type: "STAMINA", text: "+10 Stamina" }, { type: "STRENGTH", text: "+17 Strength" }, { type: "HIT_RATING", text: "Improves your chance to hit by 1%." },
      { type: "MANA_REGENERATION", text: "+2 Mana Regeneration per 5 sec" }],
    enchants: ["Enchanted: +7 Strength"], spells: [], durability: "Durability 40 / 40", sellPrice: 10402,
    requirements: ["Classes: Warrior"], description: "Forged for the valiant.",
    setItems: [{ name: "Gauntlets of Valor", equipped: true }, { name: "Helm of Valor", equipped: false }],
    setBonuses: [{ count: 2, text: "Set: +200 Armor.", active: true }, { count: 4, text: "Set: +40 Attack Power.", active: false }] });
  assert.deepEqual(gear[2].weapon, { damage: "63 - 118 Damage", speed: "Speed 2.30", dps: null });
  assert.equal(gear[2].transmog, 311887, "a transmog keeps the appearance it shows");
  assert.throws(() => parseEquipment({ ...equipment, character: { ...character, slug: "someone-else" } }, slug));
});

test("tooltips follow the game's order and take Blizzard's missing effects from Wowhead", () => {
  const [gauntlets] = parseEquipment(equipment, slug);
  assert.deepEqual(gearTooltip(gauntlets), {
    head: ["Binds when equipped"], armor: "386 Armor", weapon: null, stats: ["+17 Strength", "+10 Stamina", "+2 Mana Regeneration per 5 sec"],
    enchants: ["Enchanted: +7 Strength"], durability: "Durability 40 / 40", requirements: ["Classes: Warrior"],
    effects: ["Improves your chance to hit by 1%."], description: "Forged for the valiant.",
    set: { name: "Battlegear of Valor (2/8)", items: [{ name: "Gauntlets of Valor", equipped: true }, { name: "Helm of Valor", equipped: false }],
      bonuses: [{ text: "(2) Set: +200 Armor.", active: true }, { text: "(4) Set: +40 Attack Power.", active: false }] },
    sellPrice: 10402,
  }, "base stats ordered as in game; until Wowhead is read, a bonus stat stands in for the missing Equip line");
  const hit = "Equip: Improves your chance to hit by 1%.", use = "Use: Increases attack power by 100 for 20 sec.";
  const spirit = "Equip: Increases Spirit by 16 in Cavernous or Underground areas.";
  const merged = gearTooltip({ ...gauntlets, spells: [spirit, use] }, [spirit, use, hit, "Chance on hit: Wounds the target. (Proc chance: 15%, 3s cooldown)"]);
  assert.deepEqual(merged.effects, [spirit, hit, "Chance on hit: Wounds the target.", use],
    "each line Blizzard lacks is added, even beside its own Equip line; lines it has are kept once; Wowhead's proc notes are dropped");
  assert.deepEqual(merged.stats, ["+17 Strength", "+10 Stamina", "+2 Mana Regeneration per 5 sec"], "mana regeneration is no Equip line, so it stays");
});

test("an effect both sources know is shown once, with Blizzard's amounts for the wearer", () => {
  const [gauntlets] = parseEquipment(equipment, slug);
  const effects = (own: string[], wowhead: string[]) => gearTooltip({ ...gauntlets, stats: [], spells: own }, wowhead).effects;
  // Abysswalker Greathammer on a paladin whose talents add 6% Holy damage, 25 December 2026.
  const holy = (damage: string) => `Chance on hit: Deal ${damage} Holy damage to the target. Deals 3 times as much damage to Undead and Demons.`;
  assert.deepEqual(effects([holy("160 to 197")], ["Equip: +36 Attack Power against Undead.", holy("151 to 185")]),
    ["Equip: +36 Attack Power against Undead.", holy("160 to 197")]);
  assert.deepEqual(effects(["Equip: Harmful spell casts have a chance to deal 100 Arcane or Shadow damage."],
    ["Equip: Improves your chance to get a critical strike by 1.0%.", "Equip: Harmful spell casts have a chance to deal 91 Arcane or Shadow damage. (10ms cooldown)"]),
  ["Equip: Harmful spell casts have a chance to deal 100 Arcane or Shadow damage.", "Equip: Improves your chance to get a critical strike by 1.0%."]);
  assert.deepEqual(effects(["Use: Increase Rage by 30. (1 Hr Cooldown)"], ["Use: Increase Rage by 30. (1 Hour Cooldown)"]), ["Use: Increase Rage by 30. (1 Hr Cooldown)"],
    "Blizzard's wording wins, with the game's own cooldown");
});

test("character images keep Blizzard's own address and change with every read", () => {
  const identity = { region: "eu" as const, slug }, readAt = new Date("2026-12-25T17:00:00Z");
  const media = (avatar: string, render?: string) => ({ character, assets: [{ key: "avatar", value: avatar }, ...render ? [{ key: "main-raw", value: render }] : []] });
  const base = "https://render.worldofwarcraft.com/forever-eu/character";
  assert.deepEqual(parseCharacterMedia(media(`${base}/6856/28/3181084-avatar.jpg`, `${base}/6856/28/3181084-main-raw.png`), identity, readAt),
    { avatarUrl: `${base}/6856/28/3181084-avatar.jpg?v=1798218000`, renderUrl: `${base}/6856/28/3181084-main-raw.png?v=1798218000` });
  assert.deepEqual(parseCharacterMedia(media(`${base}/66/6899778-avatar.jpg`), identity, readAt), { avatarUrl: `${base}/66/6899778-avatar.jpg?v=1798218000`, renderUrl: null },
    "characters not saved since early December keep the older address");
  for (const url of ["https://example.com/forever-eu/character/28/1-avatar.jpg", "https://render.worldofwarcraft.com/forever-us/character/28/1-avatar.jpg", `${base}/28/1-main-raw.png`]) {
    assert.equal(parseCharacterMedia(media(url), identity, readAt).avatarUrl, null);
  }
  assert.throws(() => parseCharacterMedia({ ...media(`${base}/28/1-avatar.jpg`), character: { ...character, slug: "someone-else" } }, identity, readAt));
});

test("tooltips of profiles stored as flattened lines keep their parts and the set count", () => {
  const legacy = { slot: "hand" as const, id: 1, name: "Old", quality: "RARE", inventoryType: "HAND", subclass: "Cloth", set: "Vestments (2/8)", requiredLevel: 50,
    lines: ["Binds when picked up", "40 Armor", "52 - 98 Damage", "Speed 2.90", "(25.9 damage per second)", "+12 Intellect", "+6 Stamina", "+28 Attack Power", "Enchanted: +5 Spirit",
      "Use: Heals you.", "(2) Set: +10 Armor.", "(4) (4) Set: +20 Armor."] };
  const tooltip = gearTooltip(legacy, ["Equip: Increases healing done by up to 15.", "Use: Heals you."]);
  assert.deepEqual(tooltip, {
    head: ["Binds when picked up"], armor: "40 Armor", weapon: { damage: "52 - 98 Damage", speed: "Speed 2.90", dps: "(25.9 damage per second)" },
    stats: ["+6 Stamina", "+12 Intellect"], enchants: ["Enchanted: +5 Spirit"], durability: null, requirements: [],
    effects: ["Equip: Increases healing done by up to 15.", "Use: Heals you."], description: null,
    set: { name: "Vestments (2/8)", items: [], bonuses: [{ text: "(2) Set: +10 Armor.", active: true }, { text: "(4) Set: +20 Armor.", active: false }] },
    sellPrice: null,
  }, "base stats in the game's order; the attack power bonus is described by Wowhead's Equip line");
  assert.deepEqual(gearTooltip({ ...legacy, lines: ["+28 Attack Power"] }).effects, ["+28 Attack Power"], "without one, the bonus stays as a green line");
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
  assert.deepEqual(detailMediaKeys({ gear: [...gear, gear[0]], professions, achievements: [{ id: 855 }, { id: 855 }],
    specs: [{ id: 71, name: "Arms", points: 31, talents: [{ id: 5, name: "Deflection", rank: 5, spellId: 16466 }, { id: 7, name: "Old", rank: 1 }] }] }),
  ["item:16737", "item:3", "item:281587", "playable-specialization:71", "spell:16466", "profession:186", "profession:185", "achievement:855"]);
});

test("the appearance section keeps each customization's option and choice", () => {
  const appearance = { character, playable_race: { name: "Windshaper Skyborne", id: 96 }, gender: { type: "FEMALE" }, customizations: [
    { option: { name: "Bear Form", id: 901 }, choice: { name: "White", id: 63115, display_order: 70 } },
    { option: { name: "Skin Color", id: 9034 }, choice: { id: 62211, display_order: 31 } },
    { option: { name: "Broken" }, choice: { id: 1 } },
  ] };
  assert.deepEqual(parseAppearance(appearance, slug), [{ optionId: 901, choiceId: 63115 }, { optionId: 9034, choiceId: 62211 }]);
  assert.deepEqual(parseAppearance({ character }, slug), []);
  assert.throws(() => parseAppearance({ ...appearance, character: { ...character, slug: "someone-else" } }, slug));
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
  assert.equal(creditedGuild(groups[1].entries, 5), "kilta");
  assert.equal(creditedGuild(groups[1].entries, 40), null, "three members in a raid of forty did not kill it as a guild");
  assert.equal(creditedGuild([entry("a", "kilta"), entry("b", "kilta")], 2), null, "two players are not a guild group");
  assert.equal(creditedGuild([entry("a", "x"), entry("b", "x"), entry("c", "x"), entry("d", "y"), entry("e", "y"), entry("f", null), entry("g", null)], 5), null,
    "a guild needs half the group");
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
  assert.equal(deeps.bosses.length, 9);
  assert.deepEqual(deeps.bosses.filter(boss => !boss.criteria.length).map(boss => boss.name), ["Umbrinoth"]);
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
