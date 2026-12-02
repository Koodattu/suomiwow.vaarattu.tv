import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { ForeverCharacter, ForeverGuild, ForeverWorker } from "../src/features/forever/forever.models";
import { clearForeverVisibilityCache, foreverVisibility } from "../src/features/forever/forever-visibility";

const guilds = [
  { hidden: true, region: "eu", slug: "hidden-guild", roster: [{ slug: "left-hidden" }, { slug: "member" }] },
  { hidden: true, region: "us", slug: "far-guild", roster: [{ slug: "namesake" }] },
  { hidden: true, region: "eu", slug: "unrelated", roster: [{ slug: "someone-else" }] },
  { hidden: false, region: "eu", slug: "open-guild", roster: [{ slug: "open-member" }] },
];
type Filter = { hidden: boolean; $or?: [{ slug: { $in: string[] } }, { "roster.slug": { $in: string[] } }] };
const matches = (guild: (typeof guilds)[number], filter: Filter) => guild.hidden === filter.hidden && (!filter.$or
  || filter.$or[0].slug.$in.includes(guild.slug) || guild.roster.some(member => filter.$or![1]["roster.slug"].$in.includes(member.slug)));

const characters = [
  { name: "imported member of a hidden guild", region: "eu", slug: "member", source: "guild", guild: { slug: "hidden-guild" }, visible: false },
  { name: "guildless import still on a hidden roster", region: "eu", slug: "left-hidden", source: "guild", guild: null, visible: false },
  { name: "admin-added member of a hidden guild", region: "eu", slug: "admin-pick", source: "admin", guild: { slug: "hidden-guild" }, visible: true },
  { name: "confirmed individual", region: "eu", slug: "confirmed", source: "guild", independentlyTracked: true, guild: { slug: "hidden-guild" }, visible: true },
  { name: "member of a visible guild", region: "eu", slug: "open-member", source: "guild", guild: { slug: "open-guild" }, visible: true },
  { name: "same name on another region's hidden roster", region: "eu", slug: "namesake", source: "guild", guild: null, visible: true },
];

function mockRevision(t: TestContext, revision: () => number) {
  clearForeverVisibilityCache();
  t.mock.method(ForeverWorker, "findById", () => ({ select: () => ({ lean: async () => ({ leaderboardRevision: revision() }) }) }));
}

test("visibility scoped to the shown characters reads only their hidden guilds and gives the full policy's answers", async t => {
  mockRevision(t, () => 0);
  t.mock.method(ForeverCharacter, "distinct", async (_field: string, filter: { slug: { $in: string[] } }) => filter.slug.$in);
  const fetched: number[] = [];
  t.mock.method(ForeverGuild, "find", (filter: Filter) => {
    const rows = guilds.filter(guild => matches(guild, filter));
    fetched.push(rows.length);
    return { select() { return this; }, lean: async () => rows };
  });
  const full = await foreverVisibility();
  for (const character of characters) {
    const scoped = await foreverVisibility([character]);
    assert.equal(scoped.includes(character), character.visible, character.name);
    assert.equal(full.includes(character), character.visible, character.name);
  }
  assert.equal(fetched[0], 3, "the full policy reads every hidden guild");
  assert.ok(fetched.slice(1).every(count => count <= 2), "a single character never reads unrelated hidden guilds");
});

test("the full policy filters only stored characters' names and is reused until moderation or a minute passes", async t => {
  let revision = 0, guildReads = 0;
  mockRevision(t, () => revision);
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-02T10:00:00Z") });
  t.mock.method(ForeverGuild, "find", (filter: Filter) => {
    guildReads++;
    return { select() { return this; }, lean: async () => guilds.filter(guild => matches(guild, filter)) };
  });
  // Of all hidden roster names, only these two belong to stored characters.
  const stored = new Set(["eu/left-hidden", "eu/member"]);
  t.mock.method(ForeverCharacter, "distinct", async (_field: string, filter: { region: string; slug: { $in: string[] } }) =>
    filter.slug.$in.filter(slug => stored.has(`${filter.region}/${slug}`)));

  const imported = { source: { $nin: ["admin", "seed"] }, independentlyTracked: { $ne: true } };
  assert.deepEqual((await foreverVisibility()).filter, { $nor: [
    { ...imported, region: "eu", "guild.slug": { $in: ["hidden-guild", "unrelated"] } },
    { ...imported, region: "eu", guild: null, slug: { $in: ["left-hidden", "member"] } },
    { ...imported, region: "us", "guild.slug": { $in: ["far-guild"] } },
    { ...imported, region: "us", guild: null, slug: { $in: [] } },
  ] });
  assert.equal((await foreverVisibility()).includes(characters[1]), false, "roster names stay hidden for rows read in full");
  assert.equal(guildReads, 1, "repeated queries reuse the policy");

  revision++;
  await foreverVisibility();
  assert.equal(guildReads, 2, "moderation replaces the policy at once");
  t.mock.timers.tick(59_000);
  await foreverVisibility();
  assert.equal(guildReads, 2);
  t.mock.timers.tick(1_000);
  await foreverVisibility();
  assert.equal(guildReads, 3, "roster changes without moderation are picked up within a minute");
});
