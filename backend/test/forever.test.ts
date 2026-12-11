import assert from "node:assert/strict";
import test from "node:test";
import { ArmoryError, armoryUrl, characterRenders, fetchForeverCharacter, fetchForeverPageEquipment, parseArmoryInput, parseArmoryUrl, parseCharacterPage, parseCharacterSummary, parseRoster, retryAfter } from "../src/features/forever/forever-armory";
import { parseEquipment } from "../src/features/forever/forever-details";
import { armoryQueueHealth, coveredMemberSchedule, detailRecheckDelay, failureDelay, guestNetwork, MINUTE, nextLowLevelRecheckAt, nextRosterFetchAt, refreshDelay, refreshState, ROSTER_INTERVAL, validateProgress } from "../src/features/forever/forever-policy";

const identity = { region: "eu" as const, slug: "test-hero" };
// The shape of `/profile/wow/character/{slug}` in profile-forever-eu, trimmed to the fields read.
const summary = { id: 2118448, name: "Test", surname: "Hero", level: 12, character_class: { id: 2, name: "Paladin" }, race: { id: 1, name: "Human" },
  faction: { type: "ALLIANCE", name: "Alliance" }, ruleset: { id: 1, name: "Normal" }, gender: { type: "FEMALE", name: "Female" },
  guild: { id: 66128, name: "Test Guild", slug: "test-guild" } };
const savedAt = new Date("2026-11-05T10:00:00Z");

test("name or link inputs preserve Unicode and keep guild and character identities separate", () => {
  assert.deepEqual(parseArmoryInput("  Gerthald   Näätä  "), { region: "eu", slug: "gerthald-näätä" });
  assert.deepEqual(parseArmoryInput("Fel", "guild"), { region: "eu", slug: "fel" });
  assert.deepEqual(parseArmoryInput("High Order", "guild"), { region: "eu", slug: "high-order" });
  assert.deepEqual(parseArmoryInput(armoryUrl(identity)), identity);
  assert.deepEqual(parseArmoryInput(armoryUrl(identity, "guild"), "guild"), identity);
  for (const value of ["Single", "", "https://example.com/First-Last", "first/last name", "javascript: bad", { name: "Test Hero" }]) assert.throws(() => parseArmoryInput(value), ArmoryError);
  assert.throws(() => parseArmoryInput(armoryUrl(identity, "guild")), ArmoryError);
  assert.throws(() => parseArmoryInput(armoryUrl(identity), "guild"), ArmoryError);
});

test("Forever URL parsing canonicalizes Unicode and rejects retail, arbitrary hosts and malformed identities", () => {
  assert.deepEqual(parseArmoryUrl(armoryUrl(identity)), identity);
  assert.deepEqual(parseArmoryUrl("https://worldofwarcraft.blizzard.com/en-gb/forever/eu/armory/character/Ääni-Tuuli/?ignored=1"), { region: "eu", slug: "ääni-tuuli" });
  for (const url of ["https://example.org/en-gb/forever/eu/armory/character/test-hero", "http://worldofwarcraft.blizzard.com/en-gb/forever/eu/armory/character/test-hero", "https://worldofwarcraft.blizzard.com/en-gb/character/eu/realm/test", "https://worldofwarcraft.blizzard.com/en-gb/forever/eu/armory/character/a%2Fb", "https://worldofwarcraft.blizzard.com/en-gb/forever/eu/armory/character/a.b", "https://user@worldofwarcraft.blizzard.com/en-gb/forever/eu/armory/character/test-hero"]) {
    assert.throws(() => parseArmoryUrl(url), ArmoryError);
  }
});
test("character summaries keep the profile fields, the save time and Blizzard's character ID", () => {
  const result = parseCharacterSummary(summary, identity, savedAt);
  assert.deepEqual(result, { ...identity, name: "Test Hero", level: 12, className: "Paladin", race: "Human", faction: "Alliance", ruleset: "Normal",
    gender: "female", guild: { region: "eu", slug: "test-guild", name: "Test Guild" }, sourceUpdatedAt: savedAt, blizzardId: 2118448,
    avatarUrl: "https://render.worldofwarcraft.com/forever-eu/character/48/2118448-avatar.jpg" });
  assert.equal(parseCharacterSummary({ ...summary, guild: undefined }, identity, savedAt).guild, null);
  const now = Date.parse("2026-11-05T12:00:00Z");
  assert.equal(parseCharacterSummary(summary, identity, null, now).sourceUpdatedAt.getTime(), now, "without Last-Modified the read time stands in");
  assert.equal(parseCharacterSummary(summary, identity, new Date(now + 3600_000), now).sourceUpdatedAt.getTime(), now, "a future save time is not trusted");
  assert.equal("blizzardId" in parseCharacterSummary({ ...summary, id: "1" }, identity, savedAt), false);
  for (const gender of [undefined, null, { type: "OTHER" }]) assert.equal("gender" in parseCharacterSummary({ ...summary, gender }, identity, savedAt), false);
});
test("character identity follows Unicode names and rejects a different character or invalid fields", () => {
  const accented = { region: "eu" as const, slug: "gerthald-näätä" };
  assert.equal(parseCharacterSummary({ ...summary, name: "Gerthald", surname: "Näätä" }, accented, savedAt).name, "Gerthald Näätä");
  for (const invalid of [{ ...summary, name: "Another" }, { ...summary, surname: null }, { ...summary, level: 90 }, { ...summary, level: 0 },
    { ...summary, level: "12" }, { ...summary, ruleset: null }, { ...summary, character_class: {} }]) {
    assert.throws(() => parseCharacterSummary(invalid, identity, savedAt), ArmoryError);
  }
});
test("renders derive from the character ID as Blizzard files them", () => {
  // Both URLs were returned by the profile media endpoint for these IDs.
  assert.equal(characterRenders("eu", 2118448).renderUrl, "https://render.worldofwarcraft.com/forever-eu/character/48/2118448-main-raw.png");
  assert.equal(characterRenders("eu", 535990).avatarUrl, "https://render.worldofwarcraft.com/forever-eu/character/182/535990-avatar.jpg");
});
test("roster members are named from the static class and race indexes; mismatches are rejected", () => {
  const guild = { region: "eu" as const, slug: "test-guild" };
  const names = { classes: new Map([[2, "Paladin"]]), races: new Map([[1, "Human"]]) };
  const member = { character: { id: 535990, name: "Test", surname: "Hero", slug: "test-hero", level: 12,
    playable_class: { id: 2 }, playable_race: { id: 1 }, faction: { type: "ALLIANCE" } }, rank: 3 };
  const response = { guild: { name: "Test Guild", slug: "test-guild" }, members: [member, member] };
  assert.deepEqual(parseRoster(response, guild, names), [{ region: "eu", slug: "test-hero", name: "Test Hero", level: 12,
    className: "Paladin", race: "Human", faction: "Alliance", blizzardId: 535990, rank: 3 }]);
  for (const rank of [-1, 10, 2.5, "3", null]) {
    assert.equal("rank" in parseRoster({ ...response, members: [{ ...member, rank }] }, guild, names)[0], false, `rank ${rank} is left out`);
  }
  assert.throws(() => parseRoster(response, { ...guild, slug: "other-guild" }, names), ArmoryError);
  assert.throws(() => parseRoster(response, guild, { ...names, classes: new Map() }), ArmoryError, "an unknown class is not stored as a guess");
  assert.throws(() => parseRoster({ ...response, members: [{ ...member, character: { ...member.character, slug: "another-hero" } }] }, guild, names), ArmoryError);
  assert.throws(() => parseRoster({ ...response, members: [{ ...member, character: { ...member.character, level: 61 } }] }, guild, names), ArmoryError);
  assert.throws(() => parseRoster({ ...response, members: Array(2001).fill(member) }, guild, names), ArmoryError);
});

test("guild slots spread refreshes across fifteen minutes and remain stable after restarts", () => {
  const now = Date.parse("2026-11-08T10:00:00Z");
  const slots = Array.from({ length: 79 }, (_, index) => nextRosterFetchAt({ region: "eu", slug: `guild-${index}` }, now).getTime());
  assert.ok(slots.every(slot => slot > now && slot <= now + ROSTER_INTERVAL));
  assert.ok(new Set(slots.map(slot => Math.floor((slot - now) / MINUTE))).size >= 13);
  const guild = { region: "eu", slug: "el-forever" };
  const first = nextRosterFetchAt(guild, now);
  assert.equal(nextRosterFetchAt(guild, now).getTime(), first.getTime());
  assert.equal(nextRosterFetchAt(guild, first.getTime()).getTime(), first.getTime() + ROSTER_INTERVAL);
});

test("uncovered low-level discovery spreads over 1–2 hours", () => {
  const now = new Date("2026-11-09T10:00:00Z");
  const identities = Array.from({ length: 100 }, (_, i) => ({ region: "eu", slug: `member-${i}` }));
  const rechecks = identities.map(identity => nextLowLevelRecheckAt(identity, now.getTime()).getTime() - now.getTime());
  assert.ok(rechecks.every(delay => delay >= 60 * MINUTE && delay < 120 * MINUTE));
  assert.ok(new Set(rechecks.map(delay => Math.floor(delay / MINUTE))).size > 30);
  assert.equal(nextLowLevelRecheckAt(identity, now.getTime()).getTime(), nextLowLevelRecheckAt(identity, now.getTime()).getTime());
});

test("a roster member below 60 without a gender is read once, spread over six hours, and again a week after a miss", () => {
  const now = Date.parse("2026-12-06T16:00:00Z"), at = (minutes: number) => new Date(now + minutes * MINUTE);
  const member = { region: "eu", slug: "young-member" };
  const first = coveredMemberSchedule(member, 20, now);
  assert.equal(first.genderRequestedAt?.getTime(), now);
  const delays = Array.from({ length: 100 }, (_, i) => coveredMemberSchedule({ region: "eu", slug: `member-${i}` }, 20, now).nextFetchAt!.getTime() - now);
  assert.ok(delays.every(delay => delay >= 0 && delay < 6 * 60 * MINUTE));
  assert.ok(new Set(delays.map(delay => Math.floor(delay / (10 * MINUTE)))).size > 20, "spread over the six hours");
  assert.deepEqual(coveredMemberSchedule({ ...member, gender: "female" }, 20, now), { nextFetchAt: null }, "a known gender needs no read");
  assert.deepEqual(coveredMemberSchedule(member, 9, now), { nextFetchAt: null }, "no profile exists below 10");
  const queued = { ...member, genderRequestedAt: at(-30), nextFetchAt: at(90), lastAttemptAt: at(-60) };
  assert.deepEqual(coveredMemberSchedule(queued, 20, now), { nextFetchAt: at(90) }, "a later roster keeps the queued read");
  assert.deepEqual(coveredMemberSchedule({ ...queued, nextFetchAt: null }, 20, now), { nextFetchAt: new Date(now) });
  const missed = { ...queued, lastAttemptAt: at(-10), nextFetchAt: at(5) };
  assert.deepEqual(coveredMemberSchedule(missed, 20, now), { nextFetchAt: null }, "one read, even when it fails");
  const weekLater = now + 7 * 24 * 60 * MINUTE;
  assert.equal(coveredMemberSchedule(missed, 20, weekLater).genderRequestedAt?.getTime(), weekLater, "tried again after a week");
});

test("retry policy honors both Retry-After formats and increases delays without abandoning 404s", () => {
  assert.equal(retryAfter("120"), 120_000);
  assert.equal(retryAfter("Thu, 05 Nov 2026 12:01:00 GMT", Date.parse("2026-11-05T12:00:00Z")), 60_000);
  assert.equal(retryAfter("nonsense"), 0);
  assert.equal(failureDelay(0, new ArmoryError("not_found", 404), 0), 15 * MINUTE);
  assert.equal(failureDelay(2, new ArmoryError("not_found", 404), 0), 60 * MINUTE);
  assert.equal(failureDelay(0, new ArmoryError("limited", 429, 4 * 60 * MINUTE), 0), 4 * 60 * MINUTE);
  assert.ok(failureDelay(100, new ArmoryError("unavailable"), 0) <= 24 * 60 * MINUTE);
});
test("500 failures among 1,000 alternating profiles never pause the shared queue", () => {
  let health = armoryQueueHealth({}, "initial");
  for (let index = 0; index < 1_000; index++) {
    health = armoryQueueHealth(health, `character:${index}`, index % 2 === 0 ? new ArmoryError("upstream_error", 500) : undefined, index * 500);
    assert.equal(health.pauseMs, 0);
  }
});
test("outage detection requires ten distinct failures in a recent uninterrupted window", () => {
  const failure = new ArmoryError("upstream_error", 500);
  let health = armoryQueueHealth({}, "first", failure, 0);
  for (let index = 0; index < 20; index++) health = armoryQueueHealth(health, "first", failure, 500);
  assert.equal(health.failedJobs.length, 1); assert.equal(health.pauseMs, 0);
  for (let index = 1; index < 9; index++) {
    health = armoryQueueHealth(health, String(index), failure, 1_000);
    assert.equal(health.pauseMs, 0);
  }
  const outage = armoryQueueHealth(health, "tenth", failure, 2_000);
  assert.equal(outage.pauseMs, 2 * MINUTE); assert.deepEqual(outage.failedJobs, []);
  assert.equal(armoryQueueHealth(health, "after-gap", failure, 5 * MINUTE).failedJobs.length, 1);
  for (const error of [undefined, new ArmoryError("not_found", 404), new ArmoryError("stale_data"), new ArmoryError("identity_mismatch")]) {
    assert.deepEqual(armoryQueueHealth(health, "healthy-endpoint", error, 2_000).failedJobs, []);
  }
  assert.equal(armoryQueueHealth({}, "limited", new ArmoryError("upstream_error", 429, 3600_000)).pauseMs, 3600_000);
  assert.equal(armoryQueueHealth({}, "unavailable", new ArmoryError("upstream_error", 503, 180_000)).pauseMs, 180_000);
  for (const status of [401, 403, 429]) assert.equal(armoryQueueHealth({}, "blocked", new ArmoryError("upstream_error", status)).pauseMs, 2 * MINUTE);
});
test("profile details below 60 are rechecked less often the further a character is from 60", () => {
  const hours = (level: number) => detailRecheckDelay(level) / (60 * MINUTE);
  assert.deepEqual([59, 40, 39, 10].map(hours), [12, 12, 7 * 24, 7 * 24]);
});

test("progress and scheduling preserve observations", () => {
  const sourceUpdatedAt = new Date("2026-11-05T10:00:00Z");
  assert.throws(() => validateProgress({ level: 20, sourceUpdatedAt }, { level: 19, sourceUpdatedAt }), ArmoryError);
  assert.throws(() => validateProgress({ level: 20, sourceUpdatedAt }, { level: 21, sourceUpdatedAt: new Date("2026-11-04") }), ArmoryError);
  validateProgress({ level: 20, sourceUpdatedAt }, { level: 20, sourceUpdatedAt });
  assert.equal(refreshDelay(20, sourceUpdatedAt, false, sourceUpdatedAt.getTime()), 10 * MINUTE, "leveling without a roster");
  assert.equal(refreshDelay(20, sourceUpdatedAt, false, sourceUpdatedAt.getTime() + 2 * 86400_000), 60 * MINUTE, "idle without a roster");
  assert.equal(refreshDelay(20, sourceUpdatedAt, true, sourceUpdatedAt.getTime()), null, "a roster supplies levels below 60");
  assert.equal(refreshDelay(60, sourceUpdatedAt, true), 2 * 60 * MINUTE, "level 60s are checked for new saves either way");
});

test("a refresh is under way until both the profile and the details are read, then waits out its cooldown", () => {
  const requested = new Date(0), refreshCooldownUntil = new Date(5 * MINUTE);
  const state = (fields: Parameters<typeof refreshState>[0], now = MINUTE) => refreshState(fields, now);
  assert.deepEqual(state({}), { pending: false, availableAt: null, failed: false });
  assert.equal(state({ refreshRequestedAt: requested, detailsRequestedAt: requested }).pending, true);
  assert.equal(state({ detailsRequestedAt: requested }).pending, true, "the profile alone does not finish it");
  assert.deepEqual(state({ refreshCooldownUntil }), { pending: false, availableAt: refreshCooldownUntil, failed: false });
  assert.equal(state({ refreshCooldownUntil }, 5 * MINUTE).availableAt, null);
  assert.equal(state({ errorCode: "upstream_error" }).failed, true);
  assert.equal(state({ statsFailures: 1 }).failed, true);
});

test("guests are counted by address, and an IPv6 guest by network", () => {
  assert.equal(guestNetwork("203.0.113.7"), "203.0.113.7");
  assert.equal(guestNetwork("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(guestNetwork("2001:db8:1:2:aaaa::1"), "2001:db8:1:2");
  assert.equal(guestNetwork("2001:0db8:0001:0002:1:2:3:4"), "2001:db8:1:2", "another address in the same network");
  assert.equal(guestNetwork("2001:db8::1"), "2001:db8:0:0");
  assert.equal(guestNetwork("2001::1:2:3:4:5"), "2001:0:0:1");
});

// The public Armory page embeds the character as `characterProfileInitialState`, trimmed here to the fields read.
const pageCharacter = { name: "Test", surname: "Hero", slug: "test-hero", region: "eu", level: 60, class: { id: 2, name: "Paladin" },
  race: { id: 1, name: "Human" }, faction: { id: 0, name: "Alliance" }, ruleset: { name: "Normal" }, gender: { id: 1, name: "Female", enum: "FEMALE", slug: "female" },
  guild: { name: "Test Guild", region: "eu", slug: "test-guild" }, lastUpdatedTimestamp: { epoch: savedAt.getTime() }, isOutdated: false,
  avatar: { url: "https://render.worldofwarcraft.com/forever-eu/character/6940/48/2118448-avatar.jpg" } };
const armoryPage = (character: Record<string, unknown>) =>
  `<html><script>var other = { "character": null };</script><script>var characterProfileInitialState = ${JSON.stringify({ character, summary: {} })};</script></html>`;
const pageProfile = { ...identity, name: "Test Hero", level: 60, className: "Paladin", race: "Human", faction: "Alliance", ruleset: "Normal", gender: "female",
  guild: { region: "eu", slug: "test-guild", name: "Test Guild" }, sourceUpdatedAt: savedAt, blizzardId: 2118448,
  avatarUrl: "https://render.worldofwarcraft.com/forever-eu/character/48/2118448-avatar.jpg" };

test("the public Armory page yields the same character summary, and rejects another, outdated or malformed character", () => {
  const now = savedAt.getTime() + 60_000;
  assert.deepEqual(parseCharacterPage(armoryPage(pageCharacter), identity, now), pageProfile);
  assert.equal(parseCharacterPage(armoryPage({ ...pageCharacter, guild: null }), identity, now).guild, null);
  for (const avatar of [null, { url: "https://render.worldofwarcraft.com/forever-eu/character/6940/47/2118448-avatar.jpg" },
    { url: "https://render.worldofwarcraft.com/forever-us/character/48/2118448-avatar.jpg" }, { url: "https://example.com/48/2118448-avatar.jpg" }]) {
    assert.equal("blizzardId" in parseCharacterPage(armoryPage({ ...pageCharacter, avatar }), identity, now), false);
  }
  for (const invalid of [{ ...pageCharacter, surname: "Other" }, { ...pageCharacter, region: "us" }, { ...pageCharacter, isOutdated: true },
    { ...pageCharacter, lastUpdatedTimestamp: { epoch: now + 3600_000 } }, { ...pageCharacter, lastUpdatedTimestamp: null }, { ...pageCharacter, level: 61 }]) {
    assert.throws(() => parseCharacterPage(armoryPage(invalid), identity, now), ArmoryError);
  }
  assert.throws(() => parseCharacterPage("<html>Error 500</html>", identity, now), ArmoryError);
});

test("a profile the API cannot find is read from the public Armory page; a page that cannot stand in keeps the 404", async (t) => {
  process.env.BLIZZARD_CLIENT_ID ??= "test-client";
  process.env.BLIZZARD_CLIENT_SECRET ??= "test-secret";
  const { default: blizzard } = await import("../src/services/blizzard.service");
  t.mock.method(blizzard, "getAccessToken", async () => "token");
  let api = new Response(null, { status: 404 });
  let page: () => Response = () => new Response(armoryPage(pageCharacter), { status: 200 });
  const requested: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requested.push(new URL(url).host);
    return new URL(url).host.endsWith("api.blizzard.com") ? api : page();
  });

  assert.deepEqual(await fetchForeverCharacter(identity), pageProfile);
  assert.deepEqual(requested, ["eu.api.blizzard.com", "worldofwarcraft.blizzard.com"]);
  api = new Response(null, { status: 404 });
  assert.equal(await fetchForeverCharacter(identity, savedAt), null, "not saved since our copy");
  api = new Response(null, { status: 404 });
  assert.deepEqual(await fetchForeverCharacter(identity, new Date(savedAt.getTime() - 1000)), pageProfile);

  // An unknown character's page answers 500; a page without the character data is no better.
  for (const failing of [() => new Response("<html>Error 500</html>", { status: 500 }), () => new Response("<html></html>", { status: 200 }),
    () => { throw new TypeError("fetch failed"); }]) {
    api = new Response(null, { status: 404 });
    page = failing;
    await assert.rejects(fetchForeverCharacter(identity), (error: ArmoryError) => error.code === "not_found" && error.status === 404);
  }
  api = new Response(null, { status: 404 });
  page = () => new Response(null, { status: 429, headers: { "retry-after": "60" } });
  await assert.rejects(fetchForeverCharacter(identity), (error: ArmoryError) => error.status === 429 && error.retryAfterMs === 60_000);

  requested.length = 0;
  api = new Response(null, { status: 500 });
  await assert.rejects(fetchForeverCharacter(identity), (error: ArmoryError) => error.code === "upstream_error" && error.status === 500);
  assert.deepEqual(requested, ["eu.api.blizzard.com"], "only a 404 falls back to the page");
});

test("equipment on the public Armory page reads as the profile API's equipment, and a page that cannot stand in keeps the 404", async (t) => {
  // The page keys each equipped item by slot, in the profile API's `equipped_items` entry shape.
  const hood = { item: { id: 100 }, slot: { type: "HEAD", name: "Head" }, name: "Known Hood", quality: { type: "RARE" }, inventory_type: { type: "HEAD" },
    item_subclass: { name: "Cloth" }, armor: { value: 68 }, stats: [{ type: { type: "INTELLECT" }, value: 10, display: { display_string: "+10 Intellect" } }],
    requirements: { level: { value: 54, display_string: "Requires Level 54" } }, durability: { display_string: "Durability 19 / 50" } };
  const staff = { item: { id: 200 }, slot: { type: "MAIN_HAND" }, name: "Known Staff", quality: { type: "EPIC" }, inventory_type: { type: "TWOHWEAPON" } };
  let page: () => Response = () => new Response(armoryPage({ ...pageCharacter, gear: { weapon: staff, head: hood } }), { status: 200 });
  t.mock.method(globalThis, "fetch", async () => page());
  const notFound = new ArmoryError("not_found", 404);

  const gear = parseEquipment(await fetchForeverPageEquipment(identity, notFound), identity.slug);
  assert.deepEqual(gear.map(item => [item.slot, item.id, item.name, item.quality]), [["head", 100, "Known Hood", "RARE"], ["weapon", 200, "Known Staff", "EPIC"]]);
  assert.deepEqual([gear[0].armor, gear[0].stats, gear[0].requiredLevel, gear[0].durability], ["68 Armor", [{ type: "INTELLECT", text: "+10 Intellect" }], 54, "Durability 19 / 50"]);

  for (const failing of [() => new Response("<html>Error 500</html>", { status: 500 }), () => new Response(armoryPage(pageCharacter), { status: 200 }),
    () => new Response(armoryPage({ ...pageCharacter, isOutdated: true, gear: { head: hood } }), { status: 200 }),
    () => new Response(armoryPage({ ...pageCharacter, surname: "Other", gear: { head: hood } }), { status: 200 })]) {
    page = failing;
    await assert.rejects(fetchForeverPageEquipment(identity, notFound), (error: unknown) => error === notFound);
  }
});
