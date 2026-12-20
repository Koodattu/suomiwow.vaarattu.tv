import assert from "node:assert/strict";
import test from "node:test";
import { buildForeverDiscovery } from "../src/features/forever/forever-discovery";

const START = Date.parse("2026-11-05T16:00:00Z");
const at = (minutes: number, ms = 0) => new Date(START + minutes * 60_000 + ms);
const guild = (slug: string, createdAt: Date, extra = {}) => ({ slug, name: slug.toUpperCase(), createdAt, ...extra });
/** Added by a roster read `minutes` in, unless `extra` says otherwise. */
const character = (slug: string, guildSlug: string | null, minutes: number, extra = {}) => ({ slug, name: slug, className: "Mage", source: "guild",
  createdAt: at(minutes, 20), guild: guildSlug ? { slug: guildSlug } : null, history: [{ level: 10, observedAt: at(minutes), source: "roster" }], ...extra });
const seed = (slug: string, guildSlug: string | null, minutes: number, readAt: Date[]) => character(slug, guildSlug, minutes,
  { source: "seed", createdAt: at(minutes), history: readAt.map((observedAt, index) => ({ level: 10 + index, observedAt, source: "character" })) });
const everyone = () => true;

test("a guild comes from the character read when it was found, and its roster's characters from the guild", () => {
  const result = buildForeverDiscovery([guild("b", at(30, 60)), guild("a", at(5, 60))], [
    seed("siemen", "a", 0, [at(5)]),
    character("eka", "a", 10), character("toka", "a", 10),
    // Added through A, later read in B, which found B.
    character("muuttaja", "b", 10, { history: [{ level: 10, observedAt: at(10), source: "roster" }, { level: 11, observedAt: at(30), source: "character" }] }),
    character("kolmas", "b", 40),
  ], everyone);
  assert.deepEqual(result.start, [["siemen", 0, 0]]);
  assert.deepEqual(result.guilds.map(({ slug, from, by, likely, manual }) => ({ slug, from, by, likely, manual })), [
    { slug: "a", from: -1, by: 0, likely: false, manual: false },
    { slug: "b", from: 0, by: 1, likely: false, manual: false },
  ]);
  assert.deepEqual(result.guilds.map(row => row.members.map(([name]) => name)), [["eka", "muuttaja", "toka"], ["kolmas"]]);
  assert.deepEqual([result.startedAt, result.guilds[1].minute, result.unplaced], [at(0).toISOString(), 30, 0]);
});

test("a recorded finder decides over the timing of reads, until its record is gone", () => {
  const found = (foundBy: string) => buildForeverDiscovery([guild("a", at(5, 60), { foundBy })], [
    seed("lukija", "a", 0, [at(5)]), { ...seed("loytaja", null, 1, [at(2)]), _id: "id-1" }], everyone).guilds[0];
  assert.deepEqual([found("id-1").from, found("id-1").by, found("id-1").likely], [-1, 1, false]);
  assert.deepEqual([found("poistettu").from, found("poistettu").by], [-1, 0]);
});

test("a character that has left its guild since still counts when only its read can have found it", () => {
  const found = (lag: number) => buildForeverDiscovery([guild("a", at(5, lag))], [seed("lahtija", null, 0, [at(5)])], everyone).guilds[0];
  assert.deepEqual([found(100).from, found(100).by], [-1, 0]);
  assert.deepEqual([found(400).from, found(400).by], [null, null], "another read fits between the two");
});

test("a lone recruit that moved on is placed by the guildmates leveling in the read that added it", () => {
  const leveling = [10, 20, 25].map(minutes => ({ level: minutes, observedAt: at(minutes), source: "roster" }));
  const { guilds } = buildForeverDiscovery([guild("a", at(5), { proposedBy: "1" }), guild("b", at(30, 60))], [
    character("eka", "a", 10, { history: leveling }), character("toka", "a", 10, { history: leveling }),
    character("lahtija", "b", 20, { history: [leveling[1], { level: 30, observedAt: at(30), source: "character" }] })], everyone);
  assert.deepEqual([guilds[0].members.length, guilds[1].from, guilds[1].by], [3, 0, 2]);
});

test("characters from the first days, without a level source, are placed by those stored with them", () => {
  const early = (slug: string, guildSlug: string | null) => character(slug, guildSlug, 10, { history: [{ level: 10, observedAt: at(11) }] });
  const { guilds, unplaced } = buildForeverDiscovery([guild("a", at(5), { proposedBy: "1" })], [early("eka", "a"), early("toka", "a"), early("eronnut", null)], everyone);
  assert.deepEqual([guilds[0].members.length, unplaced], [3, 0]);
});

test("without a read on record the longest known member is likely, and nobody newer than the guild is", () => {
  const { guilds } = buildForeverDiscovery([guild("a", at(5)), guild("b", at(5))], [
    seed("vanha", "a", 0, [at(1)]), seed("vanhempi", "a", -5, [at(1)]), character("uusi", "b", 10)], everyone);
  assert.deepEqual([guilds[0].from, guilds[0].by, guilds[0].likely], [-1, 0, true]);
  assert.deepEqual([guilds[1].from, guilds[1].by, guilds[1].likely], [null, null, false]);
});

test("guilds added by hand start from the middle, and non-public characters are never named", () => {
  const result = buildForeverDiscovery([guild("kasin", at(5), { proposedBy: "123456" }), guild("a", at(6, 50))], [
    seed("piilo", "a", 0, [at(6)]), seed("jasen", "kasin", 0, [at(4)]), character("irtolainen", null, 20)], row => row.slug !== "piilo");
  assert.deepEqual(result.guilds.map(({ manual, from, by }) => ({ manual, from, by })), [{ manual: true, from: -1, by: null }, { manual: false, from: -1, by: null }]);
  assert.equal(result.unplaced, 1);
  assert.doesNotMatch(JSON.stringify(result), /piilo|123456|irtolainen/);
});

test("an empty population builds", () => {
  assert.deepEqual(buildForeverDiscovery([], [], everyone).guilds, []);
});
