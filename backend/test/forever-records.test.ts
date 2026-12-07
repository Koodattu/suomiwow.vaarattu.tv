import assert from "node:assert/strict";
import test from "node:test";
import { foreverCharacterRanks, foreverRecords, foreverRecordsCache, type ForeverRecordRow } from "../src/features/forever/forever-records";

const row = (id: string, name: string, itemLevel: number, guild: string | null = "kilta"): ForeverRecordRow => ({
  id, region: "eu", slug: id, name, className: "Mage", race: "Human", faction: "Alliance", ruleset: "Normal", level: 60, avatarUrl: null,
  guild: guild ? { name: guild, slug: guild } : null, spec: null, talents: null, professions: [], renderUrl: `https://render.worldofwarcraft.com/forever-eu/character/${id}-main-raw.png`,
  lastSeenAt: null,
  values: { itemLevel, achievements: 100 - itemLevel }, itemLevelUnknown: 0,
});
const rows = [row("a", "Äijä", 60), row("b", "Bertta", 62), row("c", "Cecilia", 61, "muu"), row("d", "Daavid", 59), row("e", "Eemeli", 58)];

test("name search keeps global ranks and leaves the podium unchanged", async t => {
  t.mock.method(foreverRecordsCache, "get", async () => ({ rows }));
  const all = await foreverRecords({ board: "itemLevel" });
  assert.deepEqual(all.rows.map(entry => [entry.name, entry.rank]), [["Bertta", 1], ["Cecilia", 2], ["Äijä", 3], ["Daavid", 4], ["Eemeli", 5]]);
  const searched = await foreverRecords({ board: "itemLevel", search: "  ÄIJ " });
  assert.deepEqual(searched.rows.map(entry => [entry.name, entry.rank]), [["Äijä", 3]]);
  assert.equal(searched.total, 1);
  assert.deepEqual(searched.podium.map(entry => entry.name), ["Bertta", "Cecilia", "Äijä"]);
  assert.ok(searched.podium[0].renderUrl, "the podium carries renders");
  assert.equal("renderUrl" in searched.rows[0], false, "rows stay small");
  assert.equal("search" in searched.rows[0], false);
});

test("filters narrow the podium but keep global ranks", async t => {
  t.mock.method(foreverRecordsCache, "get", async () => ({ rows }));
  const guild = await foreverRecords({ board: "itemLevel", guild: "kilta" });
  assert.deepEqual(guild.podium.map(entry => [entry.name, entry.rank]), [["Bertta", 1], ["Äijä", 3], ["Daavid", 4]]);
  await assert.rejects(foreverRecords({ board: "itemLevel", search: "x".repeat(101) }), { code: "invalid_input" });
});

test("a character's ranks cover every board it appears on", async t => {
  t.mock.method(foreverRecordsCache, "get", async () => ({ rows }));
  assert.deepEqual(await foreverCharacterRanks("c"), [
    { board: "itemLevel", rank: 2, total: 5, value: 61 },
    { board: "achievements", rank: 4, total: 5, value: 39 },
  ]);
  assert.deepEqual(await foreverCharacterRanks("missing"), []);
});
