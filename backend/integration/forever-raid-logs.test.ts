import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import mongoose from "mongoose";
import warcraftLogsService from "../src/services/warcraftlogs.service";
import { ForeverCharacter, ForeverGuild, ForeverWorker } from "../src/features/forever/forever.models";
import { ForeverAccountSignal, ForeverCharacterDetail, ForeverLogGuild, ForeverLogKill, ForeverLogReport } from "../src/features/forever/forever-details.models";
import { initializeForever } from "../src/features/forever/forever.worker";
import { ForeverLogsRunner, LogsRateLimited, type ListedReport } from "../src/features/forever/forever-logs.worker";
import type { LogReportPayload } from "../src/features/forever/forever-log-kills";
import { buildForeverRaids, characterLogKills, characterRaidProgress, foreverRaidsCache } from "../src/features/forever/forever-raids";
import { foreverRecordsCache } from "../src/features/forever/forever-records";
import { publicGuildDetail } from "../src/features/forever/forever-guilds";

const uri = process.env.FOREVER_TEST_MONGODB_URI;
const MINUTE = 60_000, opened = Date.parse("2026-12-09T23:00:00Z");
const BANDALAR = 3337, GLOOMLURKER = 3338, ONYXIA = 251084;

test("large report lists stay within WCL complexity and retry incomplete listings", { skip: !uri }, async t => {
  await mongoose.connect(uri!, { dbName: `forever_test_${randomUUID().replace(/-/g, "")}`, serverSelectionTimeoutMS: 5000 });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const now = new Date();
  await ForeverWorker.create({ _id: "logs", nextRequestAt: now, logGuildsMatchedAt: now, logsSearchedAt: now,
    logRanksReadAt: now, logCatalogCheckedAt: now, logRecoveryCheckedAt: now });
  const ids = Array.from({ length: 103 }, (_, i) => i + 1);
  await ForeverLogGuild.create({ _id: "many", ids, uploaders: ids, nextListAt: now });
  let limited = true;
  t.mock.method(warcraftLogsService, "query", async (query: string) => {
    const sources = [...query.matchAll(/(\w+): reports\((guildID|userID): (\d+), limit: (\d+)\)/g)];
    assert.ok(sources.length);
    const complexity = 1 + sources.reduce((sum, [, , , , limit]) => sum + 5 * Number(limit), 0);
    assert.ok(complexity <= 50_000, `WCL query complexity ${complexity} exceeds 50000`);
    const reportData: Record<string, { data: ListedReport[] }> = {};
    for (const [, alias, kind, id, limit] of sources) {
      assert.equal(limit, "100");
      if (limited && kind === "userID" && id === "103") throw new LogsRateLimited();
      reportData[alias] = { data: [{ code: kind + id, endTime: now.getTime(), zone: null }] };
    }
    return { reportData };
  });

  const logs = new ForeverLogsRunner();
  await logs.tick();
  assert.equal((await ForeverWorker.findById("logs").lean())?.errorCode, "rate_limited");
  assert.deepEqual((await ForeverLogGuild.findById("many").lean())?.nextListAt, now);
  limited = false;
  await ForeverWorker.updateOne({ _id: "logs" }, { $set: { nextRequestAt: now } });
  await logs.tick();
  assert.deepEqual((await ForeverLogReport.distinct("_id")).sort(), ids.flatMap(id => ["guildID" + id, "userID" + id]).sort());
  assert.ok(await ForeverLogGuild.exists({ _id: "many", nextListAt: { $gt: now } }));
  assert.ok(await ForeverWorker.exists({ _id: "logs", lastSuccessAt: { $gte: now }, errorCode: null }));
});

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
    await ForeverGuild.create({ region: "eu", slug, name: slug, ruleset: "PvP", faction: "Horde", status: "approved", roster: members.map(member => ({ region: "eu", slug: member, name: member, level: 60 })) });
    await ForeverCharacter.insertMany(members.map(member => ({ region: "eu", slug: member, name: member, ruleset: "PvP", level: 60, status: "tracked", source: "guild",
      guild: { region: "eu", slug, name: slug } })));
  }
  const fullName = (slug: string) => slug.split("-").map(part => part[0].toUpperCase() + part.slice(1)).join(" ");
  const payload = (startTime: number, fights: { encounterID: number; at: number; players: string[] }[]): LogReportPayload => {
    const names = [...new Set(fights.flatMap(fight => fight.players))];
    return { startTime, masterData: { actors: names.map((slug, index) => ({ id: index + 1, name: fullName(slug) })) },
      fights: fights.map((fight, index) => ({ id: index + 1, encounterID: fight.encounterID, endTime: fight.at - startTime, friendlyPlayers: fight.players.map(slug => names.indexOf(slug) + 1) })) };
  };
  const bandalar = opened + 14 * MINUTE, gloomlurker = opened + 70 * MINUTE, onyxia = opened + 29 * MINUTE + 35_000;
  const reports = new Map<string, LogReportPayload>([
    ["kilta1", payload(opened - MINUTE, [{ encounterID: BANDALAR, at: bandalar, players: kilta }])],
    // The same kill from a second raider whose clock runs 134 seconds ahead.
    ["kilta2", payload(opened - MINUTE, [{ encounterID: BANDALAR, at: bandalar + 134_000, players: kilta }])],
    // Filed under dungeons: one really is a dungeon, the other a pickup Onyxia with three of Muu's players.
    ["luola", payload(opened, [{ encounterID: 10329, at: opened + 20 * MINUTE, players: kilta.slice(0, 5) }])],
    ["pugi", payload(opened, [{ encounterID: ONYXIA, at: onyxia + 4_000, players: [...muu.slice(0, 3), ...raiders("vieras", 37)] }])],
  ]);
  // The second raider uploads without a guild.
  reports.get("kilta2")!.owner = { id: 51 };
  const report = (code: string, zone: number, endTime: number): ListedReport => ({ code, endTime, zone: { id: zone } });
  // Kilta logs under its own name; Muu has no namesake on Warcraft Logs.
  const byGuild = new Map([[1, [report("kilta1", 3002, bandalar), report("kilta2", 3002, bandalar + 134_000), report("luola", 3000, opened + 20 * MINUTE), report("vanha", 3000, opened - MINUTE)]], [7, [] as ListedReport[]], [8, [] as ListedReport[]], [9, [] as ListedReport[]]]);
  const byUploader = new Map<number, ListedReport[]>();
  const byCharacter = new Map<string, ListedReport[]>();
  const worldRanks = new Map([[1, [{ raid: "hyjal-summit", rank: 27 }, { raid: "barrow-deeps", rank: 49 }]], [8, [{ raid: "barrow-deeps", rank: 300 }, { raid: "hyjal-summit", rank: 90 }]],
    [9, [{ raid: "barrow-deeps", rank: 400 }]]]);
  const matched: string[][] = [], listed: number[][] = [], uploaders: number[][] = [], asked: string[][] = [], reads: string[] = [], checked: string[] = [], ranked: number[][] = [];
  let limited = false, budget = true, catalogChecks = 0;
  const logs = new ForeverLogsRunner({ hasBudget: async () => budget,
    encounters: async () => { catalogChecks++; return [{ zone: 3003, id: 3488, name: "Umbrinoth" }, { zone: 3003, id: 9999, name: "Hidden" }]; },
    guildIds: async guilds => { matched.push(guilds.map(guild => `${guild.name}/${guild.ruleset}`)); return guilds.map(guild => guild.name === "kilta" ? 1 : null); },
    guildReports: async ids => { listed.push(ids); return ids.map(id => byGuild.get(id) ?? []); },
    uploaderReports: async ids => { uploaders.push(ids); return ids.map(id => byUploader.get(id) ?? []); },
    classicGuildIds: async name => { asked.push([name]); return name === "hiljainen" ? [7, 8] : []; },
    characterReports: async characters => { asked.push(characters.map(character => character.name)); return characters.map(character => byCharacter.get(character.name) ?? []); },
    worldRanks: async ids => { ranked.push(ids); if (limited) throw new Error("unreadable"); return ids.map(id => worldRanks.get(id) ?? []); },
    killed: async code => { checked.push(code); return (reports.get(code)?.fights ?? []).map(fight => fight.encounterID); },
    report: async code => { if (limited) throw new LogsRateLimited(); reads.push(code); return reports.get(code) ?? null; } });
  const clear = () => { for (const calls of [matched, listed, uploaders, asked, reads, checked, ranked]) calls.length = 0; };
  const at = async (minutes: number) => { t.mock.timers.setTime(opened + minutes * MINUTE); clear(); await logs.tick(); };

  await at(60);
  assert.deepEqual(matched, [["hiljainen/PvP", "kilta/PvP", "muu/PvP"]]);
  assert.deepEqual([listed, reads.sort(), checked], [[[1]], ["kilta1", "kilta2"], ["luola"]], "only our guild's own logs are read, and a dungeon report only for its kills");

  assert.deepEqual(ranked, [[1]]);

  await at(61);
  assert.deepEqual(ranked, [], "world ranks are read hourly");
  assert.deepEqual([uploaders, reads], [[[51]], []], "the uploader of a personal log is listed from then on");

  // The raid goes on live: its report has grown and is read again. A player changed guild meanwhile.
  reports.set("kilta1", payload(opened - MINUTE, [{ encounterID: BANDALAR, at: bandalar, players: kilta }, { encounterID: GLOOMLURKER, at: gloomlurker, players: kilta }]));
  byGuild.get(1)![0] = report("kilta1", 3002, gloomlurker);
  // So does the raider whose personal log was the guild's raid.
  reports.set("kilta4", payload(opened - MINUTE, [{ encounterID: GLOOMLURKER, at: gloomlurker + 20_000, players: kilta }]));
  byUploader.set(51, [report("kilta4", 3002, gloomlurker + 20_000), report("kilta2", 3002, bandalar + 134_000)]);
  await ForeverCharacter.updateOne({ slug: "kilta-a" }, { $set: { guild: { region: "eu", slug: "muu", name: "muu" } } });
  await at(65);
  assert.deepEqual([matched, listed, reads], [[], [], []], "a guild is listed every ten minutes");
  await at(72);
  assert.equal(matched.length, 1, "new Warcraft Logs pages are looked for every ten minutes");
  assert.deepEqual([listed, uploaders, reads], [[[1]], [[51]], ["kilta1", "kilta4"]], "only new reports and the one that grew are read, also from a raider who uploads without the guild");
  const stored = await ForeverLogKill.findOne({ report: "kilta1", fight: 1 }).lean();
  assert.equal(stored?.players.find(player => player.slug === "kilta-a")?.guildSlug, "kilta", "a kill keeps the guild its players had");

  // Out of points: the report stays due and is read later.
  byGuild.get(1)![0] = report("kilta1", 3002, opened + 80 * MINUTE);
  limited = true;
  await at(90);
  assert.deepEqual([(await ForeverWorker.findById("logs").lean())?.errorCode, (await ForeverLogReport.findById("kilta1").lean())?.nextReadAt instanceof Date], ["rate_limited", true]);
  limited = false;
  await at(100);
  assert.deepEqual(reads, ["kilta1"]);
  await at(150);
  assert.equal(listed.length, 1);
  await at(160);
  assert.equal(listed.length, 1, "also when nobody is raiding");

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
  assert.equal(recent[0].guild.faction, "Horde", "a guild without a crest shows its faction's emblem");
  const raid = (key: string) => raids.find(entry => entry.key === key)!;
  const credits = (key: string) => raid(key).guilds.map(row => [row.guild.slug, row.bosses.map(boss => [boss.name, boss.approximate, boss.at])]);
  assert.deepEqual(credits("hyjal-summit"), [["kilta", [["Bandalar", false, new Date(bandalar).toISOString()], ["Old Gloomlurker", false, new Date(gloomlurker).toISOString()]]]]);
  assert.equal(raid("hyjal-summit").bosses[0].first?.participants, 20);
  assert.deepEqual(credits("onyxias-lair"), [["kilta", [["Onyxia", false, new Date(unlogged).toISOString()]]]], "three players of a forty-player raid are not their guild's kill");
  assert.deepEqual(credits("barrow-deeps"), [["hiljainen", [["Chillhowl", true, new Date(opened + 202 * MINUTE).toISOString()]]]],
    "without a log, half a raid of members must show the boss; both achievement versions count once");
  assert.equal(raid("barrow-deeps").bosses[0].first?.participants, 10);
  assert.deepEqual(recent.map(kill => [kill.boss, kill.guild.slug, kill.at, kill.icon?.split("/").pop(), kill.log]), [
    ["Onyxia", "kilta", new Date(unlogged).toISOString(), "1084.jpg", null],
    ["Old Gloomlurker", "kilta", new Date(gloomlurker).toISOString(), "3338.jpg", { report: "kilta1", fight: 2 }],
    ["Bandalar", "kilta", new Date(bandalar).toISOString(), "3337.jpg", { report: "kilta1", fight: 1 }]], "each guild kill once; a pickup group's Onyxia is not shown");

  assert.deepEqual(raid("barrow-deeps").bosses.map(boss => boss.icon),
    [3491, 3486, 3489, 3483, 3484, 3487, 3485, 3490, 3488].map(id => `/icons/forever-bosses/${id}.jpg`));

  const { overall } = await buildForeverRaids();
  assert.deepEqual(overall.map(row => [row.guild.slug, row.killed, row.reachedAt]), [["kilta", 3, new Date(unlogged).toISOString()], ["hiljainen", 1, new Date(opened + 202 * MINUTE).toISOString()]],
    "guilds rank by their bosses in all raids together");

  const page = await publicGuildDetail("kilta");
  assert.deepEqual(page.overview.raids.map(entry => entry.killed), [0, 2, 1]);
  assert.deepEqual([page.overview.raidRank, page.overview.raids.map(entry => [entry.rank, entry.worldRank])], [1, [[null, null], [1, 27], [1, null]]],
    "its places among Finnish guilds, and in the world where it has a kill");
  assert.deepEqual(page.overview.raids.flatMap(entry => entry.bosses.flatMap(({ name, kill }) => kill ? [[name, kill.log]] : [])),
    [["Bandalar", { report: "kilta1", fight: 1 }], ["Old Gloomlurker", { report: "kilta1", fight: 2 }], ["Onyxia", null]], "each kill links its log, if there is one");
  const own = await ForeverCharacterDetail.findOne({ slug: "kilta-b" }).lean();
  const progress = characterRaidProgress(own as Parameters<typeof characterRaidProgress>[0], await characterLogKills(["kilta-b"])).find(entry => entry.key === "hyjal-summit")!;
  assert.deepEqual(progress.bosses.filter(boss => boss.killed).map(boss => [boss.name, boss.firstKillAt?.getTime(), boss.seenAt]), [["Bandalar", bandalar, null], ["Old Gloomlurker", gloomlurker, null]],
    "a logged kill replaces the profile check's approximate time");

  // Kills only Blizzard shows are looked up through the raiders: Hiljainen logs under another name on Warcraft Logs.
  assert.deepEqual(Object.entries((await buildForeverRaids()).unlogged).map(([slug, entry]) => [slug, entry.bosses, entry.raiders.length]),
    [["kilta", ["onyxias-lair:onyxia"], 20], ["hiljainen", ["barrow-deeps:chillhowl"], 10]]);
  const chillhowl = opened + 190 * MINUTE;
  reports.set("hiljaa", { ...payload(opened, [{ encounterID: 3491, at: chillhowl, players: hiljainen.slice(0, 10) }]), guild: { id: 9 } });
  const alone = report("yksin", 3003, chillhowl);
  for (const slug of hiljainen.slice(0, 3)) byCharacter.set(slug, [report("hiljaa", 3003, chillhowl)]);
  byCharacter.get("hiljainen-a")!.push(alone);
  await at(320);
  assert.deepEqual([asked.map(names => names.length), asked.flat().some(name => name.startsWith("muu"))], [[1, 20, 1, 10], false], "the name and raiders of each guild, and nobody's pickup raids");
  assert.equal(await ForeverLogReport.exists({ _id: "yksin" }), null, "one raider's own log is not the guild's");
  await at(331);
  assert.deepEqual([reads, (await ForeverLogGuild.findById("hiljainen").lean())?.ids], [["hiljaa"], [9]], "its Warcraft Logs guild is remembered");
  await at(332);
  assert.deepEqual([listed.some(ids => ids.includes(9)), asked], [true, []], "and listed directly from then on, without searching again");
  const found = (await buildForeverRaids()).raids.find(entry => entry.key === "barrow-deeps")!;
  assert.deepEqual(found.guilds.map(row => [row.guild.slug, row.bosses.map(boss => [boss.name, boss.approximate, boss.at])]),
    [["hiljainen", [["Chillhowl", false, new Date(chillhowl).toISOString()]]]]);

  await at(379);
  assert.equal(asked.length, 0, "an unexplained kill is not searched for again within the hour");

  // A new boss, logged under the guild's old Classic page, which its raiders' profiles do not show.
  const tangleclaw = opened + 400 * MINUTE;
  reports.set("vanhasivu", { ...payload(opened, [{ encounterID: 3486, at: tangleclaw, players: hiljainen.slice(0, 10) }]), guild: { id: 8 } });
  byGuild.set(8, [report("vanhasivu", 3003, tangleclaw)]);
  await ForeverCharacterDetail.updateMany({ slug: { $in: hiljainen.slice(4, 10) } }, { $push: { "blizzard.raidCriteria": { id: 230801, seenAt: new Date(opened + 420 * MINUTE) } } });
  // Kilta's raid is uploaded late, by a group of its last raiders.
  for (const slug of kilta.slice(-3)) byCharacter.set(slug, [report("myohassa", 3001, unlogged)]);
  await at(425);
  assert.deepEqual([asked.map(names => names.length), listed.some(ids => ids.includes(8))], [[20, 10], true], "then it is; namesakes are looked up once, then only listed");
  await at(426);
  assert.deepEqual([reads.sort(), (await ForeverLogGuild.findById("hiljainen").lean())?.ids], [["myohassa", "vanhasivu"], [9, 8]]);
  await at(490);
  assert.equal(asked.length, 0, "each wait is as long as the search has lasted");
  assert.deepEqual((await ForeverLogGuild.findById("hiljainen").lean())?.worldRanks, [{ raid: "barrow-deeps", rank: 400 }, { raid: "hyjal-summit", rank: 90 }],
    "of two Warcraft Logs guilds, the one followed first counts");
  // Ranks that cannot be read leave the old ones, and the logs are still listed.
  limited = true;
  await assert.rejects(at(551), /unreadable/);
  assert.deepEqual(asked.map(names => names.length), [20]);
  assert.deepEqual([ranked.length, listed.length, (await ForeverLogGuild.findById("kilta").lean())?.worldRanks.length], [1, 1, 2]);
  limited = false;
  await at(557);
  assert.deepEqual([ranked.length, (await ForeverWorker.findById("logs").lean())?.errorCode], [0, undefined], "and wait for the next hour");
  await ForeverLogKill.deleteMany({ report: "vanhasivu" });

  // An alt of a logged raider: the boss was not its own kill.
  const alt = await ForeverCharacterDetail.findOne({ slug: muu[6] }).lean();
  const progressOf = async (slugs: string[]) => characterRaidProgress(alt as Parameters<typeof characterRaidProgress>[0], await characterLogKills(slugs))
    .find(entry => entry.key === "hyjal-summit")!.bosses.filter(boss => boss.killed).length;
  assert.deepEqual([await progressOf([muu[6]]), await progressOf([muu[6], "kilta-b"])], [1, 0]);

  // Two guilds with two bosses each: the one that had both first is ahead.
  await ForeverLogKill.insertMany(["amethrax", "well of sorrow"].map((name, index) => ({ report: "muu1", fight: index + 1, bossKey: `barrow-deeps:${name}`,
    at: new Date(opened + (100 + index) * MINUTE), players: muu.slice(0, 10).map(slug => ({ slug, guildSlug: "muu" })) })));
  assert.deepEqual((await buildForeverRaids()).overall.map(row => [row.guild.slug, row.killed]), [["kilta", 3], ["muu", 2], ["hiljainen", 2]]);

  // The last boss is the full clear, though nobody in the guild was there for all of them: each half of it came every other night.
  const rest = raid("hyjal-summit").bosses.slice(1).map(boss => boss.name).filter(name => name !== "Old Gloomlurker");
  await ForeverLogKill.insertMany(rest.map((name, index) => ({ report: "kilta3", fight: index + 1, bossKey: `hyjal-summit:${name.toLowerCase()}`,
    at: new Date(opened + (300 + index) * MINUTE), players: [...(index % 2 ? kilta.slice(0, 10) : kilta.slice(10)).map(slug => ({ slug, guildSlug: "kilta" })), ...raiders("vieras", 10).map(slug => ({ slug }))] })));
  const after = await buildForeverRaids(), cleared = after.raids.find(entry => entry.key === "hyjal-summit")!;
  const last = new Date(opened + (300 + rest.length - 1) * MINUTE).toISOString();
  assert.deepEqual([cleared.guilds[0].killed, cleared.guilds[0].clearedAt, cleared.guilds[0].clearApproximate, cleared.firstClear?.guild.slug], [13, last, false, "kilta"]);
  assert.deepEqual(after.recent.filter(kill => kill.clear || kill.at === last).map(kill => [kill.clear, kill.boss, kill.at]), [[true, "", last], [false, rest[rest.length - 1], last]],
    "a full clear is shown once, above the kill that completed it");

  // Nine level 60s cannot fill the smallest raid on their own: their guild's logs are not looked for until there are ten.
  const pieni = raiders("pieni", 10);
  await ForeverGuild.create({ region: "eu", slug: "pieni", name: "pieni", ruleset: "PvP", faction: "Horde", status: "approved",
    roster: pieni.map((member, index) => ({ region: "eu", slug: member, name: member, level: index ? 60 : 59 })) });
  const small = await ForeverCharacter.insertMany(pieni.map(member => ({ region: "eu", slug: member, name: member, ruleset: "PvP", level: 60, status: "tracked", source: "guild",
    guild: { region: "eu", slug: "pieni", name: "pieni" } })));
  await ForeverCharacterDetail.insertMany(small.map(({ _id, slug }) => ({ _id, region: "eu", slug, blizzard: { fetchedAt: new Date(), raidCriteria: seen(600, 230806) } })));
  assert.ok((await buildForeverRaids()).unlogged.pieni);
  const lookedFor = () => [matched.flat().includes("pieni/PvP"), asked.flat().some(name => name.startsWith("pieni"))];
  await at(700);
  assert.deepEqual([matched.length, lookedFor()], [1, [false, false]]);
  await ForeverGuild.updateOne({ slug: "pieni" }, { $set: { "roster.0.level": 60 } });
  await at(711);
  assert.deepEqual(lookedFor(), [true, true]);
  await ForeverGuild.updateOne({ slug: "pieni" }, { $pull: { roster: { slug: "pieni-a" } } });
  await at(722);
  assert.equal(await ForeverLogGuild.exists({ _id: "pieni" }), null, "a guild that falls below ten is no longer followed");

  // Both versions of Conqueror of the Deeps cover only the first eight bosses.
  const completedAt = new Date(opened + 650 * MINUTE), ninth = new Date(opened + 710 * MINUTE);
  const blizzard = { raidCriteria: seen(660, 230806, 230801, 230802, 230804, 230803, 230805, 230807, 230800).map(entry => ({ ...entry, after: null })),
    raidClears: [62035, 64020].map(id => ({ id, completedAt })) };
  await ForeverCharacterDetail.updateMany({ slug: { $in: kilta } }, { $set: { "blizzard.raidCriteria": blizzard.raidCriteria, "blizzard.raidClears": blizzard.raidClears } });
  const deeps = async () => (await buildForeverRaids()).raids.find(entry => entry.key === "barrow-deeps")!;
  const profile = async () => characterRaidProgress({ _id: 1, slug: kilta[0], blizzard }, await characterLogKills([kilta[0]]))
    .find(entry => entry.key === "barrow-deeps")!;
  const eight = await deeps();
  assert.deepEqual([eight.guilds[0].killed, eight.guilds[0].clearedAt, eight.firstClear, (await profile()).clearedAt], [8, null, null, null]);
  await ForeverLogKill.create({ report: "secret", fight: 9, bossKey: "barrow-deeps:umbrinoth", at: ninth,
    players: kilta.slice(0, 10).map(slug => ({ slug, guildSlug: "kilta" })) });
  const nine = await deeps();
  assert.deepEqual([nine.guilds[0].killed, nine.guilds[0].clearedAt, nine.firstClear?.at, (await profile()).clearedAt],
    [9, ninth.toISOString(), ninth.toISOString(), ninth]);
  assert.equal((await buildForeverRaids()).overall[0].killed, 23);
  assert.deepEqual(nine.guilds.flatMap(row => row.bosses.filter(boss => boss.name === "Chillhowl").map(boss => [row.guild.slug, boss.rank])),
    [["kilta", 3], ["hiljainen", 1], ["pieni", 2]],
    "the first Chillhowl kill outranks a later one even when the latter guild cleared the raid first");

  const late = new Date(opened + 720 * MINUTE);
  await ForeverLogKill.create({ report: "joined", fight: 1, bossKey: "barrow-deeps:chillhowl", at: late,
    players: kilta.slice(0, 10).map(slug => ({ slug, guildSlug: "kilta" })) });
  assert.deepEqual((await profile()).clearedAt, late, "a character can kill a skipped boss after Umbrinoth");

  assert.equal(catalogChecks, 1);
  assert.deepEqual((await ForeverWorker.findById("logs").lean())?.logUnknownEncounters, [9999]);
  assert.deepEqual((await ForeverLogReport.findById("luola").lean())?.unmappedEncounters, [10329],
    "even an inexpensive dungeon check remembers encounters the catalog might add later");
  for (const code of ["past1", "past2"]) {
    reports.set(code, payload(opened, [{ encounterID: 3488, at: opened + 700 * MINUTE, players: muu.slice(0, 10) }]));
    await ForeverLogReport.create({ _id: code, raid: false, endTime: late, readAt: late, unmappedEncounters: [3488] });
  }
  budget = false;
  await at(1600);
  assert.deepEqual([reads, catalogChecks], [[], 1], "the shared points reserve blocks discovery and recovery");
  budget = true;
  await at(1605);
  assert.deepEqual([reads, catalogChecks], [["past1"], 2], "one daily catalog check and one targeted report, without a second kill query");
  await at(1606);
  assert.deepEqual(reads, []);
  await at(1610);
  assert.deepEqual(reads, ["past2"]);
  await at(1615);
  assert.deepEqual(reads, [], "unchanged reports are not recovered twice");
  assert.equal(await ForeverLogKill.countDocuments({ report: /^past/, bossKey: "barrow-deeps:umbrinoth" }), 2);

  // Reports from before encounter indexing: only retry Sonya reports that might be missing Umbrinoth.
  await ForeverWorker.updateOne({ _id: "logs" }, { $unset: { logRecoveryCheckedAt: 1 } });
  await ForeverLogReport.insertMany(["old", "unrelated", "secret"].map(_id => ({ _id, raid: true, endTime: late, readAt: late })));
  await ForeverLogKill.insertMany(["old", "secret"].map(report => ({ report, fight: 1, bossKey: "barrow-deeps:sonya darkhallow", at: late, players: [] })));
  await at(1620);
  assert.deepEqual(reads, ["old"]);
  await at(1625);
  assert.deepEqual(reads, [], "unavailable reports back off without occupying the live queue");
  reports.set("old", payload(opened, [{ encounterID: 3490, at: late.getTime(), players: kilta.slice(0, 10) },
    { encounterID: 3488, at: late.getTime() + MINUTE, players: kilta.slice(0, 10) }]));
  await at(1640);
  assert.deepEqual(reads, ["old"]);
  assert.equal(await ForeverLogKill.countDocuments({ report: "old" }), 2, "recovery retains the existing kill and adds only the missing one");
  await at(1645);
  assert.deepEqual(reads, []);
});
