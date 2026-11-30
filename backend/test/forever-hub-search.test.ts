import assert from "node:assert/strict";
import test from "node:test";
import { searchForeverNames } from "../src/features/forever/forever-hub";

const character = (slug: string, name: string) => ({ _id: `id-${slug}`, region: "eu", slug, name, level: 60, className: "Mage", avatarUrl: null, ruleset: "Normal", guild: { name: "Kilta" } });
const guild = (slug: string, name: string) => ({ _id: slug, region: "eu", slug, name, crest: null, faction: "Horde", rosterCount: 10 });
const characters = [character("b", "Mörkö Mage"), character("a", "Mörkö"), character("c", "Ämmä Mörköläinen"), character("d", "Bertta")];
const guilds = [guild("murtumaton", "Murtumaton"), guild("morot", "Mörköjen kilta")];

test("exact names come first, then names that start with the term, then the rest", () => {
  const found = searchForeverNames(characters, guilds, "  MÖRKÖ ");
  assert.deepEqual(found.characters.map(entry => entry.name), ["Mörkö", "Mörkö Mage", "Ämmä Mörköläinen"]);
  assert.deepEqual(found.guilds.map(entry => entry.name), ["Mörköjen kilta"]);
  assert.deepEqual(found.totals, { characters: 3, guilds: 1 });
  assert.deepEqual(found.characters[0], { id: "id-a", region: "eu", slug: "a", name: "Mörkö", level: 60, className: "Mage", avatarUrl: null, ruleset: "Normal", guild: "Kilta" });
});

test("the limit caps the rows but not the totals", () => {
  const found = searchForeverNames(characters, guilds, "m", "1");
  assert.equal(found.characters.length, 1);
  assert.equal(found.totals.characters, 3);
  assert.equal(searchForeverNames(characters, guilds, "m", "999").characters.length, 3, "large limits are capped, not rejected");
  assert.deepEqual(searchForeverNames(characters, guilds, "   "), { characters: [], guilds: [], totals: { characters: 0, guilds: 0 } });
  assert.throws(() => searchForeverNames(characters, guilds, "x".repeat(101)), { code: "invalid_input" });
});
