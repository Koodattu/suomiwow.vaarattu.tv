import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import mongoose from "mongoose";
import { ForeverCharacter, ForeverGuild, ForeverWorker } from "../src/features/forever/forever.models";
import { ForeverAccountSignal, ForeverCharacterDetail, ForeverLogKill, ForeverLogReport } from "../src/features/forever/forever-details.models";
import { initializeForever } from "../src/features/forever/forever.worker";
import { ForeverLogsRunner, LogsRateLimited, type ListedReport } from "../src/features/forever/forever-logs.worker";
import type { LogReportPayload } from "../src/features/forever/forever-log-kills";
import { buildForeverRaids, characterLogKills, characterRaidProgress, foreverRaidsCache } from "../src/features/forever/forever-raids";
import { foreverRecordsCache } from "../src/features/forever/forever-records";
import { publicGuildDetail } from "../src/features/forever/forever-guilds";

const uri = process.env.FOREVER_TEST_MONGODB_URI;
const MINUTE = 60_000, opened = Date.parse("2026-12-09T23:00:00Z");
const BANDALAR = 3337, GLOOMLURKER = 3338, ONYXIA = 251084;

test("raid kills from logs and Blizzard become guild progress (isolated replica-set database)", { skip: !uri }, async t => {
  // The logs worker and the raid catalog both start from the real opening, so the clock does too.
  t.mock.timers.enable({ apis: ["Date"], now: opened + 60 * MINUTE });
  await mongoose.connect(uri!, { dbName: `forever_test_${randomUUID().replace(/-/g, "")}`, serverSelectionTimeoutMS: 5000 });
  t.after(async () => {
    await Promise.all([foreverRaidsCache.stop(), foreverRecordsCache.stop()]);
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await initializeForever();
  const raiders = (guild: string, count: number) => Array.from({ length: count }, (_, index) => `${guild}-${String.fromCharCode(97 + index)}`);
  const kilta = raiders("kilta", 20), muu = raiders("muu", 20), hiljainen = raiders("hiljainen", 14);
  const rosters = { kilta, muu, hiljainen };
  for (const [slug, members] of Object.entries(rosters)) {
    await ForeverGuild.create({ region: "eu", slug, name: slug, status: "approved", roster: members.map(member => ({ region: "eu", slug: member, name: member, level: 60 })) });
    await ForeverCharacter.insertMany(members.map(member => ({ region: "eu", slug: member, name: member, level: 60, status: "tracked", source: "guild",
      guild: { region: "eu", slug, name: slug } })));
  }
  const fullName = (slug: string) => slug.split("-").map(part => part[0].toUpperCase() + part.slice(1)).join(" ");
  const payload = (startTime: number, fights: { encounterID: number; at: number; players: string[] }[]): LogReportPayload => {
    const names = [...new Set(fights.flatMap(fight => fight.players))];
    return { startTime, masterData: { actors: names.map((slug, index) => ({ id: index + 1, name: fullName(slug) })) },
      fights: fights.map((fight, index) => ({ id: index + 1, encounterID: fight.encounterID, endTime: fight.at - startTime, friendlyPlayers: fight.players.map(slug => names.indexOf(slug) + 1) })) };
  };
  const bandalar = opened + 14 * MINUTE, onyxia = opened + 29 * MINUTE + 35_000;
  const reports = new Map<string, LogReportPayload>([
    ["kilta1", payload(opened - MINUTE, [{ encounterID: BANDALAR, at: bandalar, players: kilta }])],
    // The same kill from a second raider whose clock runs 134 seconds ahead.
    ["kilta2", payload(opened - MINUTE, [{ encounterID: BANDALAR, at: bandalar + 134_000, players: kilta }])],
    // Three of our players in a raid of forty, logged with dungeons and so filed under them.
    ["pugi", payload(opened, [{ encounterID: ONYXIA, at: onyxia + 4_000, players: [...muu.slice(0, 3), ...raiders("vieras", 37)] }])],
  ]);
  let listed: ListedReport[] = [];
  let overflowing = false;
  const listings: unknown[] = [], reads: string[] = [];
  let limited = false, crowded = (_between: { start: number; end: number }) => false;
  const logs = new ForeverLogsRunner({ hasBudget: async () => true,
    list: async (page, between) => {
      assert.ok(page <= 25, "Warcraft Logs refuses later pages");
      if (between && page === 25) return { reports: [], more: crowded(between) };
      listings.push(between ?? page);
      return { reports: listed, more: overflowing && !between };
    },
    report: async code => { if (limited) throw new LogsRateLimited(); reads.push(code); return reports.get(code) ?? null; } });
  const report = (code: string, zone: number, ended: number, region = "EU"): ListedReport => ({ code, endTime: ended, region: { slug: region }, zone: { id: zone } });

  listed = [report("kilta1", 3002, bandalar), report("kilta2", 3002, bandalar + 134_000), report("pugi", 3000, opened + 30 * MINUTE), report("jenkit", 3002, bandalar, "US")];
  await logs.tick();
  assert.deepEqual(reads.sort(), ["kilta1", "kilta2", "pugi"], "only EU reports are read");
  assert.equal((await ForeverLogReport.findById("kilta1").lean())?.followed, true);

  // The raid goes on live: the listing shows the report has grown, and it is read again. A player changed guild meanwhile.
  t.mock.timers.setTime(opened + 72 * MINUTE);
  const gloomlurker = opened + 70 * MINUTE;
  reports.set("kilta1", payload(opened - MINUTE, [{ encounterID: BANDALAR, at: bandalar, players: kilta }, { encounterID: GLOOMLURKER, at: gloomlurker, players: kilta }]));
  await ForeverCharacter.updateOne({ slug: "kilta-a" }, { $set: { guild: { region: "eu", slug: "muu", name: "muu" } } });
  listed = [report("kilta1", 3002, gloomlurker), report("kilta2", 3002, bandalar + 134_000)];
  listings.length = reads.length = 0;
  await logs.tick();
  assert.deepEqual([listings, reads], [[1], ["kilta1"]], "one page of the newest reports, and only the one that grew");
  const stored = await ForeverLogKill.findOne({ report: "kilta1", fight: 1 }).lean();
  assert.equal(stored?.players.find(player => player.slug === "kilta-a")?.guildSlug, "kilta", "a kill keeps the guild its players had");

  // Out of points: the report stays due and is read later.
  t.mock.timers.setTime(opened + 90 * MINUTE);
  limited = true;
  listed = [report("kilta1", 3002, opened + 88 * MINUTE)];
  await logs.tick();
  assert.deepEqual([(await ForeverWorker.findById("logs").lean())?.errorCode, (await ForeverLogReport.findById("kilta1").lean())?.nextReadAt instanceof Date], ["rate_limited", true]);

  // After a gap, reports are listed by start time from well before it, so a raid logged meanwhile is not missed.
  t.mock.timers.setTime(opened + 300 * MINUTE);
  limited = false;
  listed = [];
  listings.length = reads.length = 0;
  crowded = ({ start, end }) => start <= opened && end > opened && end - start > 10 * MINUTE;
  await logs.tick();
  assert.deepEqual(reads, ["kilta1"]);
  const catchingUp = async () => !!(await ForeverWorker.findById("logs").lean())?.logsCatchUp;
  while (await catchingUp()) await logs.tick();
  assert.equal((await ForeverWorker.findById("logs").lean())?.logsListedAt?.getTime(), opened + 300 * MINUTE);
  const slices = listings as { start: number; end: number }[];
  assert.ok(slices.some(slice => slice.end - slice.start < 10 * MINUTE), "a slice with too many reports is split");
  assert.ok(slices[0].start < opened - 2 * 60 * MINUTE && slices[slices.length - 1].end >= opened + 300 * MINUTE);
  assert.ok(slices.every((slice, index) => !index || slice.start === slices[index - 1].end), "without holes between slices");

  // Too many reports since the last listing to page through: listed by start time as well.
  t.mock.timers.setTime(opened + 311 * MINUTE);
  listed = [report("jenkit", 3002, opened + 311 * MINUTE, "US")];
  overflowing = true;
  await logs.tick();
  assert.equal(await catchingUp(), true);
  while (await catchingUp()) await logs.tick();
  overflowing = false;

  // Blizzard's evidence: Onyxia to the second for the three in the pug; an unlogged guild whose bosses show under both
  // achievement versions; and Kilta's own Bandalar, first seen hours after the logged kill. Raid achievements are
  // account-wide, so an alt of a Muu player shows Onyxia too, and Hiljainen's alts show its bosses.
  const unlogged = opened + 150 * MINUTE;
  const account = (index: number) => [1, 2, 3, 4, 5].map(id => `${id}:${opened - (index * 10 + id) * MINUTE}`);
  const bySlug = new Map((await ForeverCharacter.find().lean()).map(character => [character.slug, character]));
  const detail = (slug: string, blizzard: Record<string, unknown>) => ({ _id: bySlug.get(slug)!._id, region: "eu", slug, blizzard: { fetchedAt: new Date(), ...blizzard } });
  const seen = (minutes: number, ...ids: number[]) => ids.map(id => ({ id, seenAt: new Date(opened + minutes * MINUTE) }));
  await ForeverCharacterDetail.insertMany([
    ...muu.slice(0, 3).map(slug => detail(slug, { bosses: [{ id: 1098, boss: "Onyxia", instance: "Onyxia's Lair", count: 1, lastKillAt: new Date(onyxia), firstKillAt: new Date(onyxia),
      kills: [{ at: new Date(onyxia), guildSlug: "muu" }] }], raidClears: [{ id: 684, name: "Conqueror of the Lair", completedAt: new Date(Math.floor(onyxia / MINUTE) * MINUTE) }] })),
    ...hiljainen.slice(0, 10).map((slug, index) => detail(slug, { raidCriteria: [...seen(200 + index, 230806, 234187), ...index < 4 ? seen(300, 230801, 234182) : []] })),
    // Four alts of the first four: eight characters with the second boss, but only four players.
    ...hiljainen.slice(10).map(slug => detail(slug, { raidCriteria: seen(310, 230806, 230801) })),
    detail(muu[5], { raidClears: [{ id: 684, name: "Conqueror of the Lair", completedAt: new Date(Math.floor(onyxia / MINUTE) * MINUTE) }] }),
    detail(muu[6], { raidCriteria: seen(250, 230812) }),
    // Twenty of Kilta killed Onyxia without a public log; only the statistics date it.
    ...kilta.map(slug => detail(slug, { raidCriteria: seen(250, 230812, 230816), bosses: [{ id: 1098, boss: "Onyxia", instance: "Onyxia's Lair", count: 1,
      lastKillAt: new Date(unlogged), firstKillAt: new Date(unlogged), kills: [{ at: new Date(unlogged), guildSlug: "kilta" }] }] })),
  ]);
  await ForeverAccountSignal.insertMany([...hiljainen.map((slug, index) => [slug, index % 10] as const), [muu[6], 20] as const, [kilta[1], 20] as const]
    .map(([slug, index]) => ({ _id: bySlug.get(slug)!._id, region: "eu", tokens: account(index), readAt: new Date() })));
  const { raids, recent } = await buildForeverRaids();
  const raid = (key: string) => raids.find(entry => entry.key === key)!;
  const credits = (key: string) => raid(key).guilds.map(row => [row.guild.slug, row.bosses.map(boss => [boss.name, boss.approximate, boss.at])]);
  assert.deepEqual(credits("hyjal-summit"), [["kilta", [["Bandalar", false, new Date(bandalar).toISOString()], ["Old Gloomlurker", false, new Date(gloomlurker).toISOString()]]]]);
  assert.equal(raid("hyjal-summit").bosses[0].first?.participants, 20);
  assert.deepEqual(credits("onyxias-lair"), [["kilta", [["Onyxia", false, new Date(unlogged).toISOString()]]]], "three players of a forty-player raid are not their guild's kill");
  assert.deepEqual(credits("barrow-deeps"), [["hiljainen", [["Chillhowl", true, new Date(opened + 202 * MINUTE).toISOString()]]]],
    "without a log, half a raid of members must show the boss; both achievement versions count once");
  assert.equal(raid("barrow-deeps").bosses[0].first?.participants, 10);
  assert.deepEqual(recent.map(kill => [kill.boss, kill.guild.slug, kill.at, kill.participants.length, kill.log]), [
    ["Onyxia", "kilta", new Date(unlogged).toISOString(), 20, null],
    ["Old Gloomlurker", "kilta", new Date(gloomlurker).toISOString(), 20, { report: "kilta1", fight: 2 }],
    ["Bandalar", "kilta", new Date(bandalar).toISOString(), 20, { report: "kilta1", fight: 1 }]], "each guild kill once; a pickup group's Onyxia is not shown");

  const page = await publicGuildDetail("kilta");
  assert.deepEqual(page.overview.raids.map(entry => entry.killed), [0, 2, 1]);
  assert.deepEqual(page.overview.recentKills.map(kill => kill.boss), ["Onyxia", "Old Gloomlurker", "Bandalar"]);
  const own = await ForeverCharacterDetail.findOne({ slug: "kilta-b" }).lean();
  const progress = characterRaidProgress(own as Parameters<typeof characterRaidProgress>[0], await characterLogKills(["kilta-b"])).find(entry => entry.key === "hyjal-summit")!;
  assert.deepEqual(progress.bosses.filter(boss => boss.killed).map(boss => [boss.name, boss.firstKillAt?.getTime(), boss.seenAt]), [["Bandalar", bandalar, null], ["Old Gloomlurker", gloomlurker, null]],
    "a logged kill replaces the profile check's approximate time");

  // An alt of a logged raider: the boss was not its own kill.
  const alt = await ForeverCharacterDetail.findOne({ slug: muu[6] }).lean();
  const progressOf = async (slugs: string[]) => characterRaidProgress(alt as Parameters<typeof characterRaidProgress>[0], await characterLogKills(slugs))
    .find(entry => entry.key === "hyjal-summit")!.bosses.filter(boss => boss.killed).length;
  assert.deepEqual([await progressOf([muu[6]]), await progressOf([muu[6], "kilta-b"])], [1, 0]);

  // Once logs show every boss, the last of them is the full clear.
  const rest = raid("hyjal-summit").bosses.slice(1).map(boss => boss.name).filter(name => name !== "Old Gloomlurker");
  await ForeverLogKill.insertMany(rest.map((name, index) => ({ report: "kilta3", fight: index + 1, bossKey: `hyjal-summit:${name.toLowerCase()}`,
    at: new Date(opened + (300 + index) * MINUTE), players: kilta.map(slug => ({ slug, guildSlug: "kilta" })) })));
  const cleared = (await buildForeverRaids()).raids.find(entry => entry.key === "hyjal-summit")!;
  assert.deepEqual([cleared.guilds[0].killed, cleared.guilds[0].clearedAt, cleared.firstClear?.guild.slug],
    [13, new Date(opened + (300 + rest.length - 1) * MINUTE).toISOString(), "kilta"]);
});
