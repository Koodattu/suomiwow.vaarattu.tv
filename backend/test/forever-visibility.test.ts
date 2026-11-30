import assert from "node:assert/strict";
import test from "node:test";
import { ForeverGuild } from "../src/features/forever/forever.models";
import { foreverVisibility } from "../src/features/forever/forever-visibility";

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

test("visibility scoped to the shown characters reads only their hidden guilds and gives the full policy's answers", async t => {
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
