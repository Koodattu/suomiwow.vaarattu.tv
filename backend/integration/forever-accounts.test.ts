import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import mongoose from "mongoose";
import type { ForeverProfileSection } from "../src/features/forever/forever-armory";
import { ForeverCharacter, ForeverWorker } from "../src/features/forever/forever.models";
import { ForeverAccountSignal, ForeverCharacterDetail } from "../src/features/forever/forever-details.models";
import { initializeForever } from "../src/features/forever/forever.worker";
import { ForeverBlizzardRunner } from "../src/features/forever/forever-blizzard.worker";
import { characterDetail } from "../src/features/forever/forever.service";
import { foreverRaidsCache } from "../src/features/forever/forever-raids";
import { foreverRecordsCache } from "../src/features/forever/forever-records";
import { foreverLeaderboardCache } from "../src/features/forever/forever-leaderboard";

const uri = process.env.FOREVER_TEST_MONGODB_URI;

test("profile details are read by level tier, and alts matched by shared account-wide completion times (isolated replica-set database)", { skip: !uri }, async t => {
  await mongoose.connect(uri!, { dbName: `forever_test_${randomUUID().replace(/-/g, "")}`, serverSelectionTimeoutMS: 5000 });
  t.after(async () => {
    await Promise.all([foreverRaidsCache.stop(), foreverRecordsCache.stop(), foreverLeaderboardCache.stop()]);
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  // Account-wide completions are whole minutes; exploration carries exact seconds.
  const minute = Math.floor((Date.now() - 30 * 86_400_000) / 60_000) * 60_000;
  const ids = [62031, 62024, 62028, 62018, 62012, 61997, 61998];
  const completed = (id: number, at: number) => ({ id, achievement: { id, name: `Achievement ${id}` }, criteria: { is_completed: true }, completed_timestamp: at });
  const account = (count: number, changed: Record<number, number> = {}) =>
    ids.slice(0, count).map((id, index) => completed(id, changed[id] ?? minute + index * 60_000));
  const achievements: Record<string, ReturnType<typeof completed>[]> = {
    "paa-hahmo": [...account(7), completed(855, minute + 17_000)],
    "vanha-alt": account(5),
    "uusi-alt": [...account(6), completed(855, minute + 31_000)],
    // Four shared completions is not enough evidence.
    "vieras-hahmo": account(4),
    "pieni-alt": account(7),
  };
  const base = { region: "eu", status: "tracked", source: "admin", className: "Mage", nextFetchAt: new Date(Date.now() + 86_400_000) } as const;
  // Inserted lowest priority first, so the read order below comes from the level tiers, not insertion order.
  const [tiny, , newAlt, stranger, oldAlt, main] = await ForeverCharacter.insertMany([
    { ...base, slug: "vauva-alt", name: "Vauva", level: 5 },
    { ...base, slug: "pieni-alt", name: "Pieni", level: 20 },
    { ...base, slug: "uusi-alt", name: "Uusi", level: 35 },
    { ...base, slug: "vieras-hahmo", name: "Vieras", level: 40 },
    { ...base, slug: "vanha-alt", name: "Vanha", level: 45 },
    { ...base, slug: "paa-hahmo", name: "Pää", level: 60 },
  ]);
  // Achievements already stored with profile details seed the account data once.
  await ForeverCharacterDetail.create({ _id: oldAlt._id, region: "eu", slug: "vanha-alt", blizzard: { fetchedAt: new Date(),
    achievements: [...account(5).map(entry => ({ id: entry.id, name: entry.achievement.name, completedAt: new Date(entry.completed_timestamp) })),
      { id: 855, name: "Explore Moonglade", completedAt: new Date(minute + 5_000) }] } });
  await initializeForever();
  assert.deepEqual((await ForeverAccountSignal.findById(oldAlt._id).lean())?.tokens, account(5).map(entry => `${entry.id}:${entry.completed_timestamp}`).sort());

  const modifiedAt = new Date(minute + 3_600_000);
  const reads: string[] = [];
  const payload = (slug: string, section: ForeverProfileSection): unknown => {
    const character = { slug };
    switch (section) {
      case "equipment": return { character, equipped_items: [] };
      case "specializations": return { character, specialization_groups: [] };
      case "professions": return { character, primaries: [] };
      case "pvp-summary": return { character, honorable_kills: 0, pvp_rank: 0 };
      case "appearance": return { character, customizations: [] };
      case "character-media": return { character, assets: [] };
      case "achievements": return { character, total_points: 0, achievements: achievements[slug] };
      case "achievements/statistics": return { character, categories: [] };
    }
  };
  const requests: string[] = [];
  const runner = new ForeverBlizzardRunner({
    // Images are left out: characters whose addresses are old are read apart from the tiers too (forever-details.test.ts).
    section: async (identity, section) => { if (section !== "character-media") requests.push(`${identity.slug}:${section}`); return payload(identity.slug, section); },
    item: async () => null, media: async () => null,
    // Every section shares the last save time: an unchanged one answers 304.
    achievements: async (identity, since) => {
      reads.push(`${identity.slug}:${since?.toISOString() ?? "first"}`);
      requests.push(`${identity.slug}:achievements`);
      return since ? null : { body: payload(identity.slug, "achievements"), modifiedAt };
    },
  });
  const drain = async () => {
    for (let index = 0; index < 6; index++) {
      await ForeverWorker.updateOne({ _id: "blizzard" }, { $set: { nextRequestAt: new Date(0) } });
      await runner.tick();
    }
  };
  await drain();
  // Within a tier, the longest due goes first; never-read characters in the order they were added.
  assert.deepEqual(reads, ["paa-hahmo:first", "vieras-hahmo:first", "vanha-alt:first", "pieni-alt:first", "uusi-alt:first"],
    "one character per turn: level 60s first, then 40 to 59, then 10 to 39; below 10 never");
  assert.equal(requests.length, 5 * 7, "a first read takes all seven other sections");
  const due = async (id: mongoose.Types.ObjectId) => (await ForeverCharacter.findById(id).lean())?.statsNextCheckAt;
  const hours = (date: Date | null | undefined) => date ? Math.round((date.getTime() - Date.now()) / 3_600_000) : date;
  assert.equal(await due(main._id), null, "a level 60 waits for its next save");
  assert.equal(hours(await due(oldAlt._id)), 12);
  assert.equal(hours(await due(newAlt._id)), 7 * 24);
  assert.equal(await due(tiny._id), undefined);
  assert.equal((await ForeverCharacterDetail.findById(newAlt._id).lean())?.blizzard?.modifiedAt?.getTime(), modifiedAt.getTime());
  assert.equal((await ForeverAccountSignal.findById(main._id).lean())?.tokens.length, 7, "every details read saves account data");

  const names = async (id: mongoose.Types.ObjectId) => ((await characterDetail(String(id))).alts).map(alt => alt.name);
  assert.deepEqual(await names(main._id), ["Vanha", "Uusi", "Pieni"], "highest level first; four shared completions do not match");
  assert.deepEqual(await names(newAlt._id), ["Pää", "Vanha", "Pieni"]);
  assert.deepEqual(await names(stranger._id), []);

  // A character not played since its last read costs one request and keeps what was read before.
  await ForeverCharacter.updateOne({ _id: newAlt._id }, { $set: { statsNextCheckAt: new Date(0) } });
  reads.length = 0; requests.length = 0;
  await drain();
  assert.deepEqual(reads, [`uusi-alt:${modifiedAt.toISOString()}`]);
  assert.equal(requests.length, 1);
  assert.equal(hours(await due(newAlt._id)), 7 * 24);
  assert.equal((await ForeverAccountSignal.findById(newAlt._id).lean())?.tokens.length, 6);

  // A character that matches an alt but disagrees with the main makes the evidence unreliable: nothing is shown.
  achievements["ristiriita"] = account(7, { [ids[6]]: minute + 86_400_000 });
  await ForeverCharacter.create({ ...base, slug: "ristiriita", name: "Ristiriita", level: 50 });
  await drain();
  assert.deepEqual(await names(main._id), []);
  assert.deepEqual(await names(newAlt._id), []);
});
