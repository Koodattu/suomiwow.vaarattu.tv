import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import mongoose from "mongoose";
import { ArmoryError, type ForeverProfile, type ForeverProfileSection } from "../src/features/forever/forever-armory";
import { ForeverWowheadRunner } from "../src/features/forever/forever-wowhead";
import { ForeverAppearanceRunner, type StoredAppearance } from "../src/features/forever/forever-appearance";
import { ForeverCharacter, ForeverGuild, ForeverWorker } from "../src/features/forever/forever.models";
import { ForeverAppearance, ForeverCharacterDetail, ForeverItem, ForeverMedia, ForeverTalentTree, ForeverWowheadTalentTree } from "../src/features/forever/forever-details.models";
import { ForeverRunner, initializeForever } from "../src/features/forever/forever.worker";
import { ForeverBlizzardRunner } from "../src/features/forever/forever-blizzard.worker";
import { ITEM_RECHECK } from "../src/features/forever/forever-policy";
import { buildForeverRaids, foreverRaidsCache } from "../src/features/forever/forever-raids";
import { foreverRecords, foreverRecordsCache, itemLevels } from "../src/features/forever/forever-records";
import { publicGuildDetail } from "../src/features/forever/forever-guilds";
import { characterDetail } from "../src/features/forever/forever.service";
import { foreverLeaderboardCache, leaderboard } from "../src/features/forever/forever-leaderboard";

const uri = process.env.FOREVER_TEST_MONGODB_URI;

test("level 60 profile details, statistics, item levels, icons, raids and records (isolated replica-set database)", { skip: !uri }, async t => {
  await mongoose.connect(uri!, { dbName: `forever_test_${randomUUID().replace(/-/g, "")}`, serverSelectionTimeoutMS: 5000 });
  t.after(async () => {
    await Promise.all([foreverRaidsCache.stop(), foreverRecordsCache.stop(), foreverLeaderboardCache.stop()]);
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await initializeForever();
  const future = new Date(Date.now() + 86_400_000);
  const guild = { region: "eu" as const, slug: "kilta", name: "Kilta" };
  const members = ["jasen-yksi", "jasen-kaksi", "jasen-kolme"];
  await ForeverGuild.create({ ...guild, status: "approved", nextFetchAt: future,
    roster: members.map(slug => ({ region: "eu", slug, name: slug, level: 60, className: "Mage" })) });
  const hour = 3_600_000, dinged = Date.now() - hour;
  const base = { region: "eu", status: "tracked", level: 60, className: "Mage", nextFetchAt: future, lastLevelAt: new Date() };
  await ForeverCharacter.insertMany([
    ...members.map(slug => ({ ...base, slug, name: slug, source: "guild", guild })),
    { ...base, slug: "varuste-sankari", name: "Varuste Sankari", source: "admin", nextFetchAt: new Date(0), lastLevelAt: new Date(dinged),
      history: [{ level: 59, observedAt: new Date(dinged - hour) }, { level: 60, observedAt: new Date(dinged) }] },
  ]);

  // A new save of a level 60 makes its details due; the first API read is unconditional.
  const profile: ForeverProfile = { region: "eu", slug: "varuste-sankari", name: "Varuste Sankari", level: 60, className: "Mage",
    race: "Human", faction: "Alliance", ruleset: "Normal", gender: "male", sourceUpdatedAt: new Date(Date.now() - 60_000), guild: null, blizzardId: 2118448 };
  const since: (Date | null | undefined)[] = [];
  let summary: ForeverProfile | null = profile;
  const profiles = new ForeverRunner({ character: async (_identity, after) => { since.push(after); return summary; },
    roster: async () => { throw new Error("no roster expected"); } });
  await profiles.tick();
  const saved = await ForeverCharacter.findOne({ slug: "varuste-sankari" }).lean();
  assert.deepEqual([...since], [null], "the first read is unconditional");
  assert.equal(saved?.profileLevel, 60); assert.equal(saved?.blizzardId, 2118448); assert.equal(saved?.gender, "male");
  assert.ok(saved?.statsNextCheckAt && saved.statsNextCheckAt <= new Date(), "details are due");

  // The details worker reads eight sections per character, then item levels and icons.
  // Whole seconds, as Blizzard reports them; future times are rejected as invalid.
  const killAt = Math.floor((Date.now() - 10 * 86_400_000) / 1000) * 1000;
  let latestKill = killAt;
  const onyxiaAt = killAt + 3_600_000;
  const finishedAt = Math.floor((dinged - hour / 2) / 1000) * 1000;
  const images = "https://render.worldofwarcraft.com/forever-eu/character/6856/48/2118448";
  const names: (string | null | undefined)[] = [];
  const sections: string[] = [];
  const item = (slot: string, id: number, name: string, type: string) =>
    ({ item: { id }, slot: { type: slot }, name, quality: { type: "EPIC" }, inventory_type: { type }, item_subclass: { name: "Cloth" } });
  const payload = (slug: string, section: ForeverProfileSection): unknown => {
    const character = { slug };
    const own = slug === "varuste-sankari";
    switch (section) {
      case "equipment": return { character, equipped_items: own
        ? [{ ...item("HEAD", 100, "Known Hood", "HEAD"), transmog: { item: { id: 4000, name: "Red Mask" }, item_modified_appearance_id: 5000 } },
          item("MAIN_HAND", 200, "Known Staff", "TWOHWEAPON"), item("CHEST", 300, "Hidden Robe", "CHEST")] : [] };
      case "specializations": return { character, specialization_groups: own ? [{ is_active: true, specializations: [{ specialization: { id: 63, name: "Fire" },
        specialization_name: "Fire", spent_points: 31, talents: [{ talent: { id: 5, name: "Ignite" }, spell_tooltip: { spell: { id: 12846 } }, talent_rank: 5 }] }] }] : [] };
      case "professions": return { character, primaries: own ? [{ profession: { id: 197, name: "Tailoring" }, tiers: [{ skill_points: 300, max_skill_points: 300 }] }] : [] };
      case "pvp-summary": return { character, honorable_kills: own ? 12 : 0, pvp_rank: own ? 2 : 0 };
      case "appearance":
        // A failed appearance read must not hold back the rest of the profile.
        if (slug === "jasen-yksi") throw new ArmoryError("upstream_error", 500);
        return { character, customizations: own ? [{ option: { name: "Skin Color", id: 9034 }, choice: { id: 62211 } }] : [] };
      case "character-media":
        if (slug === "jasen-yksi") throw new ArmoryError("upstream_error", 500);
        return { character, assets: own ? [{ key: "avatar", value: `${images}-avatar.jpg` }, { key: "main-raw", value: `${images}-main-raw.png` }] : [] };
      case "achievements": return { character, total_points: 0, achievements: [
        { id: 9, achievement: { name: "Artisan Tailor" }, criteria: { is_completed: true }, completed_timestamp: killAt - 86_400_000 },
        ...own ? [{ id: 61996, achievement: { id: 61996, name: "Master Mage" }, criteria: { is_completed: true }, completed_timestamp: finishedAt }] : [],
        ...members.includes(slug) ? [
          // Elder Tangleclaw has no kill statistic here, only achievement progress.
          { id: 62035, achievement: { name: "Conqueror of the Deeps" }, criteria: { is_completed: false, child_criteria: [{ id: 230801, is_completed: true }] } },
          { id: 684, achievement: { name: "Conqueror of the Lair" }, criteria: { is_completed: true }, completed_timestamp: onyxiaAt },
        ] : [],
      ] };
      case "achievements/statistics": return { character, categories: [{ name: "Dungeons & Raids", sub_categories: [{ name: "Boss Kills", statistics: members.includes(slug) ? [
        { id: 501, name: "Chillhowl kills (Barrow Deeps)", quantity: slug === "jasen-yksi" && latestKill !== killAt ? 2 : 1,
          last_updated_timestamp: slug === "jasen-yksi" ? latestKill : killAt },
        { id: 1098, name: "Onyxia kills (Onyxia's Lair)", quantity: 1, last_updated_timestamp: onyxiaAt },
        // A full tracked group in a dungeon: kept as a statistic, never shown as a raid.
        { id: 502, name: "Edwin VanCleef kills (Deadmines)", quantity: 1, last_updated_timestamp: killAt - 3_600_000 },
      ] : [] }], statistics: [{ id: 1, name: "Equipped epic items in item slots", quantity: own ? 2 : 0 }, { id: 2, name: "Quests completed", quantity: own ? 900 : 0 }] }] };
    }
  };
  const fetchers: ConstructorParameters<typeof ForeverBlizzardRunner>[0] = {
    section: async (identity, section) => { sections.push(`${identity.slug}:${section}`); return payload(identity.slug, section); },
    item: async (id, name) => { names.push(name); return id === 300 ? null : { level: id === 100 ? 66 : 63, name: name ?? null, namespace: "static-forever-eu" }; },
    media: async (kind, id) => kind === "profession" ? null : `https://render.worldofwarcraft.com/forever-eu/icons/56/${kind}-${id}.jpg`,
    achievements: async (identity, since) => {
      assert.equal(since, null, "a level 60 is read unconditionally after a save");
      sections.push(`${identity.slug}:achievements`);
      return { body: payload(identity.slug, "achievements"), modifiedAt: null };
    },
  };
  const runner = new ForeverBlizzardRunner(fetchers);
  const drain = async () => {
    for (let index = 0; index < 12; index++) {
      await ForeverWorker.updateOne({ _id: "blizzard" }, { $set: { nextRequestAt: new Date(0) } });
      await runner.tick();
    }
  };
  await drain();
  // Images aside, which are also read apart from the rest while a character's addresses are old.
  const profileReads = () => sections.filter(section => !section.endsWith(":character-media"));
  assert.equal(profileReads().length, 4 * 7, "each level 60 is read once, seven sections each");
  const portrait = (await ForeverCharacter.findOne({ slug: "varuste-sankari" }).lean())!;
  assert.match(portrait.avatarUrl!, /\/6856\/48\/2118448-avatar\.jpg\?v=\d+$/);
  assert.ok(portrait.imagesReadAt);
  const customizations = async (slug: string) => (await ForeverCharacterDetail.findOne({ slug }).lean())?.armory?.customizations;
  assert.deepEqual(await customizations("varuste-sankari"), [{ optionId: 9034, choiceId: 62211 }]);
  assert.equal(await customizations("jasen-yksi"), undefined, "saved without a look after the appearance read failed");
  assert.deepEqual(names, ["Known Hood", "Known Staff", "Hidden Robe"], "lookups carry the name Forever shows");
  const items = await ForeverItem.find().sort({ _id: 1 }).lean();
  assert.deepEqual(items.map(item => [item._id, item.level ?? null, item.nextCheckAt instanceof Date]), [[100, 66, true], [200, 63, true], [300, null, true]]);
  assert.ok(Math.abs(items[0].nextCheckAt!.getTime() - Date.now() - ITEM_RECHECK) < 60_000, "a known level is read again, as patches change items");
  assert.ok(items[2].nextCheckAt!.getTime() > Date.now() + 6 * 86_400_000, "unknown items wait a week");
  const media = await ForeverMedia.find().sort({ _id: 1 }).lean();
  assert.deepEqual(media.map(entry => [entry._id, !!entry.icon, entry.nextCheckAt instanceof Date]), [["achievement:61996", true, false], ["achievement:684", true, false],
    ["achievement:9", true, false], ["item:100", true, false], ["item:200", true, false], ["item:300", true, false], ["playable-specialization:63", true, false], ["profession:197", false, true], ["spell:12846", true, false]]);
  assert.equal(await ForeverCharacter.countDocuments({ statsNextCheckAt: { $type: "null" } }), 4, "read until the next save");
  const settled = await ForeverCharacter.findOne({ slug: "varuste-sankari" }).lean();
  assert.deepEqual([settled?.estimatedLevel60At?.getTime(), settled?.level60NextCheckAt], [finishedAt, null], "the class milestone dates the finish");

  // Gear stored as flattened lines is read again, equipment only, in a turn no character needs, and only once.
  await ForeverCharacterDetail.updateOne({ slug: "varuste-sankari" }, { $set: { "armory.gear": [{ slot: "head", id: 100, name: "Known Hood",
    quality: "EPIC", inventoryType: "HEAD", subclass: "Cloth", set: null, requiredLevel: null, lines: ["Binds when picked up"] }] } });
  // A worker started after the change finds it; once none is left it stops looking.
  const upgrader = new ForeverBlizzardRunner(fetchers);
  for (let index = 0; index < 3; index++) {
    await ForeverWorker.updateOne({ _id: "blizzard" }, { $set: { nextRequestAt: new Date(0) } });
    await upgrader.tick();
  }
  assert.deepEqual(profileReads().slice(4 * 7), ["varuste-sankari:equipment"], "one request, once");
  const upgraded = (await ForeverCharacterDetail.findOne({ slug: "varuste-sankari" }).lean())!.armory!.gear as { name: string; stats?: unknown; lines?: unknown }[];
  assert.deepEqual(upgraded.map(item => [item.name, Array.isArray(item.stats), item.lines]), [["Known Hood", true, undefined],
    ["Hidden Robe", true, undefined], ["Known Staff", true, undefined]], "stored with its tooltip parts");

  // An address worked out from the character's ID, as before Blizzard moved its images, is replaced without a new save.
  const oldRender = "https://render.worldofwarcraft.com/forever-eu/character/48/2118448-main-raw.png";
  await ForeverCharacter.updateOne({ slug: "varuste-sankari" }, { $set: { avatarUrl: oldRender.replace("main-raw.png", "avatar.jpg") }, $unset: { imagesReadAt: 1 } });
  await ForeverCharacterDetail.updateOne({ slug: "varuste-sankari" }, { $set: { "armory.renderUrl": oldRender } });
  await ForeverWorker.updateOne({ _id: "blizzard" }, { $set: { nextRequestAt: new Date(0) } });
  await new ForeverBlizzardRunner(fetchers).tick();
  assert.match((await ForeverCharacter.findOne({ slug: "varuste-sankari" }).lean())!.avatarUrl!, /\/6856\//);
  assert.match((await ForeverCharacterDetail.findOne({ slug: "varuste-sankari" }).lean())!.armory!.renderUrl!, /\/6856\//);
  const read = sections.length;

  // Wowhead effects and levels: each due item is read once, one per turn, under its own lease.
  const staffEquip = "Equip: Increases damage and healing done by magical spells and effects by up to 36.";
  await ForeverItem.create({ _id: 400, name: "Legacy Ring", level: 60 });
  await initializeForever();
  const wowheadNames: (string | null | undefined)[] = [];
  const wowhead = new ForeverWowheadRunner(async (id, name) => {
    wowheadNames.push(name);
    if (id === 400) throw new ArmoryError("upstream_error", 429, 30 * 60_000);
    return id === 300 ? null : { effects: id === 200 ? [staffEquip] : [], level: id === 500 ? 52 : 99 };
  });
  const tickWowhead = async () => {
    await ForeverWorker.updateOne({ _id: "wowhead" }, { $set: { nextRequestAt: new Date(0) } });
    await wowhead.tick();
  };
  for (let index = 0; index < 4; index++) await tickWowhead();
  assert.deepEqual(wowheadNames.sort(), ["Hidden Robe", "Known Hood", "Known Staff", "Legacy Ring"], "items stored before this feature are queued too");
  const effectRows = await ForeverItem.find().sort({ _id: 1 }).lean();
  assert.deepEqual(effectRows.map(row => [row._id, row.effects ?? null, row.effectsNextCheckAt instanceof Date]),
    [[100, [], true], [200, [staffEquip], true], [300, null, true], [400, null, true]]);
  assert.ok(Math.abs(effectRows[1].effectsNextCheckAt!.getTime() - Date.now() - ITEM_RECHECK) < 60_000, "effects are read again, as patches change items");
  assert.ok(effectRows[2].effectsNextCheckAt!.getTime() > Date.now() + 6 * 86_400_000, "items Wowhead lacks wait a week");
  const wowheadWorker = await ForeverWorker.findById("wowhead").lean();
  assert.equal(wowheadWorker?.errorCode, "upstream_error");
  assert.ok(wowheadWorker!.nextRequestAt!.getTime() >= Date.now() + 29 * 60_000, "a rate limit pauses the worker for its Retry-After");
  // Items whose lookups were final before rechecks are scheduled again: Forever's own within hours, Classic's after them.
  await ForeverItem.create([{ _id: 500, name: "Forever Band", effects: [], effectsCheckedAt: new Date(), effectsNextCheckAt: null },
    { _id: 501, name: "Classic Band", level: 74, namespace: "static-classic1x-eu", effects: [], wowheadLevel: 70, nextCheckAt: null, effectsNextCheckAt: null }]);
  const scheduledAt = Date.now();
  await initializeForever();
  const [own, classic] = await ForeverItem.find({ _id: { $in: [500, 501] } }).sort({ _id: 1 }).lean();
  const hoursAway = (at: Date | null | undefined) => (at!.getTime() - scheduledAt) / hour;
  assert.ok(hoursAway(own.effectsNextCheckAt) > -.01 && hoursAway(own.effectsNextCheckAt) < 4.01);
  assert.ok(hoursAway(classic.effectsNextCheckAt) > 3.99 && hoursAway(classic.effectsNextCheckAt) < 8.01);
  assert.ok(hoursAway(classic.nextCheckAt) > -.01 && hoursAway(classic.nextCheckAt) < 6.01);
  assert.equal(own.nextCheckAt, undefined, "a level Blizzard never had keeps its own schedule");
  await initializeForever();
  assert.equal((await ForeverItem.findById(500).lean())!.effectsNextCheckAt!.getTime(), own.effectsNextCheckAt!.getTime(), "a restart keeps the schedule");
  await ForeverItem.updateOne({ _id: 500 }, { $set: { effectsNextCheckAt: new Date(0) } });
  await tickWowhead();
  assert.equal(wowheadNames[wowheadNames.length - 1], "Forever Band");
  assert.deepEqual([...await itemLevels([100, 500, 501])].sort((a, b) => a[0] - b[0]), [[100, 66], [500, 52], [501, 70]],
    "the Forever catalog's level wins, then Wowhead's, then Classic's");
  await tickWowhead();
  assert.equal(wowheadNames.length, 5, "nothing is read again before it is due");
  await ForeverItem.deleteOne({ _id: 501 });
  // Items with a random suffix that the earlier exact name check rejected are queued again for both lookups, once.
  const later = new Date(Date.now() + 7 * 86_400_000);
  await ForeverItem.create({ _id: 600, name: "Heavy Lamellar Helm of the Tiger", misses: 1, nextCheckAt: later, effectsMisses: 1, effectsNextCheckAt: later });
  await ForeverWorker.updateOne({ _id: "armory" }, { $unset: { suffixItemsRequeuedAt: 1 } });
  await initializeForever();
  const suffixed = await ForeverItem.findById(600).lean();
  assert.ok(suffixed!.nextCheckAt!.getTime() <= Date.now() && suffixed!.effectsNextCheckAt!.getTime() <= Date.now(), "a suffixed item is read again");
  await ForeverItem.updateOne({ _id: 600 }, { $set: { nextCheckAt: later, effectsNextCheckAt: later } });
  await initializeForever();
  assert.equal((await ForeverItem.findById(600).lean())!.nextCheckAt!.getTime(), later.getTime(), "only once");
  await ForeverItem.deleteOne({ _id: 600 });

  // An unchanged character answers 304 and costs nothing more.
  summary = null;
  await ForeverCharacter.updateOne({ slug: "varuste-sankari" }, { $set: { nextFetchAt: new Date(0) } });
  await ForeverWorker.updateOne({ _id: "armory" }, { $set: { nextRequestAt: new Date(0) } });
  await profiles.tick();
  assert.equal(since[1]?.getTime(), profile.sourceUpdatedAt.getTime(), "asks only for a newer save");
  const unchanged = await ForeverCharacter.findOne({ slug: "varuste-sankari" }).lean();
  assert.equal(unchanged?.statsNextCheckAt, null);
  assert.ok(unchanged!.nextFetchAt!.getTime() > Date.now() + hour, "level 60s are checked every two hours");
  await drain();
  assert.equal(sections.length, read, "nothing more is read");

  const raids = await buildForeverRaids();
  const deeps = raids.raids.find(raid => raid.key === "barrow-deeps")!;
  assert.deepEqual(deeps.guilds, [], "three of a raid's players are not a guild kill (guild credit: forever-raid-logs.test.ts)");
  assert.deepEqual(raids.recent, [], "nor are they listed as one");
  assert.deepEqual(raids.raids.map(raid => raid.key), ["barrow-deeps", "hyjal-summit", "onyxias-lair"], "dungeons never become raids");

  // Records include characters from level 40, whose details are read twice a day; item level ranks level 60s only.
  const stored = await ForeverCharacterDetail.findOne({ slug: "varuste-sankari" }).lean();
  const leveling = await ForeverCharacter.insertMany([45, 39].map(level => ({ ...base, slug: `nousija-${level}`, name: `Nousija ${level}`,
    source: "admin", level, statsNextCheckAt: future })));
  await ForeverCharacterDetail.insertMany(leveling.map(character => ({ ...stored, _id: character._id, slug: character.slug })));
  const records = await foreverRecords({ board: "itemLevel" });
  assert.deepEqual((await foreverRecords({ board: "questsCompleted" })).rows.map(row => [row.slug, row.values.questsCompleted]),
    [["nousija-45", 900], ["varuste-sankari", 900]]);
  assert.deepEqual(records.rows[0].spec, { name: "Fire", icon: "https://render.worldofwarcraft.com/forever-eu/icons/56/playable-specialization-63.jpg" });
  assert.deepEqual(records.rows[0].professions, [{ name: "Tailoring", skill: 300, max: 300, icon: null }]);
  assert.equal(records.rows[0].talents, null, "the split waits for the class's talent trees");
  // Hood 66 + staff 63 twice over 17 slots, with the hidden robe left out of the average.
  assert.deepEqual(records.rows.map(row => [row.slug, row.values.itemLevel, row.itemLevelUnknown]), [["varuste-sankari", Math.round((66 + 63 * 2) / 16 * 10) / 10, 1]]);
  assert.equal((await foreverRecords({ board: "achievements" })).total, 5);
  assert.equal(records.rows[0].lastSeenAt, profile.sourceUpdatedAt.toISOString(), "last seen is Blizzard's latest save");
  // Leveling rows take spec, professions and item level from the records.
  const [leveler] = (await leaderboard({ search: "varuste" })).characters;
  assert.deepEqual([leveler.slug, leveler.spec?.name, leveler.itemLevel, leveler.professions], ["varuste-sankari", "Fire", records.rows[0].values.itemLevel, records.rows[0].professions]);

  // Item appearances from the game tables are mirrored; the 3D model draws the hood's transmog and the staff, not the unknown robe.
  // The same pass stores talent trees and Wowhead's talent data, replacing any tree the sources no longer have.
  await ForeverTalentTree.create({ _id: 1, definitions: [5], tabs: [] });
  await ForeverWowheadTalentTree.create({ _id: 999, version: "vold", talents: [{ definition: 5, descriptions: ["Old"] }] });
  const tab = (definition: number, name: string) => ({ columns: 4, rows: 2, edges: [[0, 1]] as [number, number][], nodes: [
    { col: 1, row: 0, entries: [{ definition, spell: definition + 1000, name, icon: 135818, maxRanks: 5 }] },
    { col: 1, row: 1, entries: [{ definition: definition + 100, spell: definition + 1100, name: `${name} II`, icon: 0, maxRanks: 1 }] }] });
  const wowheadTree = (id: number, definition: number, name: string) => ({ _id: id, version: "vtest", talents: [
    { definition, descriptions: [1, 2, 3, 4, 5].map(rank => `${name} at ${rank}`) }, { definition: definition + 100, descriptions: [`${name} II`] }] });
  const tables = new Map<number, StoredAppearance>([[1100, { item: 100, own: true, displayId: 16137, inventoryType: 1, sheatheType: 0 }],
    [1200, { item: 200, own: true, displayId: 31613, inventoryType: 17, sheatheType: 2 }], [1999, { item: 999, own: true, displayId: 1, inventoryType: 1, sheatheType: 0 }],
    [5000, { item: 4000, own: true, displayId: 15308, inventoryType: 1, sheatheType: 0 }]]);
  const appearance = new ForeverAppearanceRunner(async () => new Map(tables),
    async () => [{ _id: 2, definitions: [5, 6, 7, 105, 106, 107], tabs: [tab(6, "Arcane Focus"), tab(5, "Ignite"), tab(7, "Frostbite")] }],
    async () => [wowheadTree(81, 6, "Arcane Focus"), wowheadTree(41, 5, "Ignite"), wowheadTree(61, 7, "Frostbite")]);
  await appearance.tick();
  assert.deepEqual((await ForeverTalentTree.find().lean()).map(tree => tree._id), [2]);
  assert.deepEqual((await ForeverWowheadTalentTree.find().sort({ _id: 1 }).lean()).map(tree => tree._id), [41, 61, 81]);
  assert.deepEqual((await ForeverAppearance.find().sort({ _id: 1 }).lean()).map(row => [row._id, row.item, row.displayId]),
    [[1100, 100, 16137], [1200, 200, 31613], [1999, 999, 1], [5000, 4000, 15308]]);
  // A day later the tables no longer list item 999; its row goes and the others are left as they are.
  tables.delete(1999);
  await appearance.tick(Date.now() + 25 * hour);
  assert.deepEqual((await ForeverAppearance.find().sort({ _id: 1 }).lean()).map(row => row._id), [1100, 1200, 5000]);
  const detail = await characterDetail("varuste-sankari");
  assert.deepEqual(detail.profile?.achievements.map(entry => [entry.name, entry.icon]),
    [["Master Mage", "https://render.worldofwarcraft.com/forever-eu/icons/56/achievement-61996.jpg"],
      ["Artisan Tailor", "https://render.worldofwarcraft.com/forever-eu/icons/56/achievement-9.jpg"]]);
  assert.deepEqual(detail.profile?.model, { modelId: 1, items: [[1, 15308]], customizations: [{ optionId: 9034, choiceId: 62211 }],
    weapons: [{ slot: "main", displayId: 31613, inventoryType: 17, sheatheType: 2, drawn: true }] });
  // The learned Ignite fills the middle tree, which takes its spec's name; the empty trees stay unnamed.
  assert.deepEqual(detail.profile?.talentTree?.tabs.map(tree => [tree.name, tree.points]), [[null, 0], ["Fire", 5], [null, 0]]);
  assert.deepEqual(detail.profile?.talentTree?.tabs[1].nodes, [
    { col: 1, row: 0, name: "Ignite", maxRanks: 5, rank: 5, icon: "https://render.worldofwarcraft.com/forever-eu/icons/56/135818.jpg",
      definition: 5, spell: 1005, description: "Ignite at 5" },
    { col: 1, row: 1, name: "Ignite II", maxRanks: 1, rank: 0, icon: null, definition: 105, spell: 1105, description: "Ignite II" }]);
  assert.equal(detail.profile?.talentTree?.wowheadBuild, "vtest-5", "an empty first tree leaves its place in Wowhead's link");
  assert.deepEqual(detail.profile?.gear.map(item => [item.name, item.itemLevel]), [["Known Hood", 66], ["Hidden Robe", null], ["Known Staff", 63]], "in paperdoll order");
  assert.equal(detail.profile?.itemLevel?.unknown, 1);
  assert.deepEqual(detail.profile?.gear.map(item => item.tooltip.effects), [[], [], [staffEquip]], "tooltips gain the effects Blizzard left out");
  assert.equal(detail.profile?.achievementCount, 2);
  assert.equal(detail.profile?.gear[0].icon, "https://render.worldofwarcraft.com/forever-eu/icons/56/item-100.jpg");
  assert.equal(detail.profile?.specs[0].talents[0].icon, "https://render.worldofwarcraft.com/forever-eu/icons/56/spell-12846.jpg");
  assert.deepEqual(detail.profile?.professions, [{ name: "Tailoring", skill: 300, max: 300, primary: true, icon: null }], "an icon Blizzard lacks stays empty");
  assert.deepEqual([detail.profile?.honorableKills, detail.profile?.pvpRank, detail.profile?.records?.questsCompleted], [12, 2, 900]);
  assert.match(detail.profile!.renderUrl!, /\/forever-eu\/character\/6856\/48\/2118448-main-raw\.png\?v=\d+$/);

  const guildPage = await publicGuildDetail("kilta");
  assert.equal(guildPage.overview.level60, 3);
  assert.deepEqual(guildPage.overview.raids.map(raid => [raid.instance, raid.killed]), [["Barrow Deeps", 0], ["Hyjal Summit", 0], ["Onyxia's Lair", 0]]);
  const memberDetail = await characterDetail("jasen-kaksi");
  const memberDeeps = memberDetail.profile!.raids[0];
  assert.deepEqual(memberDeeps.bosses.slice(0, 3).map(entry => [entry.name, entry.killed, entry.firstKillAt?.getTime() ?? null, !!entry.seenAt]),
    [["Chillhowl", true, killAt, false], ["Elder Tangleclaw", true, null, true], ["Khalith the Dreadspinner", false, null, false]]);

  // A later kill by one member adds a dated kill without moving the exact first kill.
  latestKill = killAt + 7 * 86_400_000; // A week later, still in the past.
  const member = await ForeverCharacter.findOneAndUpdate({ slug: "jasen-yksi" }, { $set: { statsNextCheckAt: new Date(0) } }).lean();
  await drain();
  const boss = (await ForeverCharacterDetail.findById(member!._id).lean())!.blizzard!.bosses[0];
  assert.deepEqual([boss.count, boss.firstKillAt?.getTime(), boss.kills.map(kill => kill.at.getTime())], [2, killAt, [killAt, latestKill]]);
});

test("gear of a character the profile API cannot find is read from the public Armory page (isolated replica-set database)", { skip: !uri }, async t => {
  await mongoose.connect(uri!, { dbName: `forever_test_${randomUUID().replace(/-/g, "")}`, serverSelectionTimeoutMS: 5000 });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await initializeForever();
  const base = { region: "eu", status: "tracked", level: 60, className: "Warlock", source: "admin", nextFetchAt: new Date(Date.now() + 86_400_000),
    lastLevelAt: new Date(), sourceUpdatedAt: new Date(Date.now() - 60_000) };
  const [shown, missing] = await ForeverCharacter.insertMany([
    { ...base, slug: "sivu-sankari", name: "Sivu Sankari", blizzardId: 8836401 },
    { ...base, slug: "poissa-sankari", name: "Poissa Sankari" },
  ]);
  const earlier = new Date(Date.now() - 7 * 86_400_000);
  await ForeverCharacterDetail.create({ _id: shown._id, region: "eu", slug: "sivu-sankari", armory: { fetchedAt: earlier,
    gear: [{ slot: "head", id: 99, name: "Old Hood", quality: "COMMON", inventoryType: "HEAD", subclass: "Cloth", set: null, requiredLevel: null, stats: [] }],
    specs: [{ name: "Affliction", points: 31, talents: [] }] } });

  const pages: string[] = [];
  const runner = new ForeverBlizzardRunner({
    achievements: async () => { throw new ArmoryError("not_found", 404); },
    section: async (_identity, section) => {
      assert.equal(section, "character-media", "no other section follows a missing achievements document");
      throw new ArmoryError("not_found", 404);
    },
    item: async () => null, media: async () => null,
    pageSections: async (identity, notFound) => {
      pages.push(identity.slug);
      if (identity.slug !== "sivu-sankari") throw notFound;
      const character = { slug: identity.slug };
      return { equipment: { character, equipped_items: [{ item: { id: 100 }, slot: { type: "HEAD" }, name: "Known Hood",
        quality: { type: "RARE" }, inventory_type: { type: "HEAD" }, item_subclass: { name: "Cloth" } }] },
      media: { character, assets: [{ key: "main-raw", value: "https://render.worldofwarcraft.com/forever-eu/character/6856/49/8836401-main-raw.png" }] } };
    },
  });
  for (let index = 0; index < 2; index++) {
    await ForeverWorker.updateOne({ _id: "blizzard" }, { $set: { nextRequestAt: new Date(0) } });
    await runner.tick();
  }
  assert.deepEqual(pages.sort(), ["poissa-sankari", "sivu-sankari"], "each character's page is read once");

  const detail = (await ForeverCharacterDetail.findById(shown._id).lean())!.armory!;
  assert.deepEqual((detail.gear as { name: string }[]).map(item => item.name), ["Known Hood"]);
  assert.deepEqual((detail.specs as { name: string }[]).map(spec => spec.name), ["Affliction"], "talents stay as last read");
  assert.ok(detail.fetchedAt.getTime() > earlier.getTime());
  assert.match(detail.renderUrl!, /\/6856\/49\/8836401-main-raw\.png\?v=\d+$/);
  assert.ok(await ForeverItem.exists({ _id: 100 }), "new items are queued for their item level");
  const [read, retried] = await Promise.all([shown._id, missing._id].map(id => ForeverCharacter.findById(id).lean()));
  assert.deepEqual([read?.statsNextCheckAt, read?.statsFailures], [null, 0], "read until the next save");
  assert.equal(retried?.statsFailures, 1);
  assert.ok(retried!.statsNextCheckAt!.getTime() > Date.now() + 23 * 3_600_000, "without a page the 404 waits a day");
  assert.equal((await ForeverWorker.findById("blizzard").lean())?.errorCode, undefined, "a missing profile is not a worker error");
});
