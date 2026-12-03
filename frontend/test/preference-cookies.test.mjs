import assert from "node:assert/strict";
import test from "node:test";
import Cookies from "js-cookie";
import { buildEventFilters, parsePreference, PREFERENCE_COOKIES, readPreferences } from "../src/lib/preference-cookies.ts";

const ALL_EVENT_TYPES = ["boss_kill", "best_pull", "hiatus", "regress", "reproge"];

test("a missing cookie gives the defaults", () => {
  assert.deepEqual(parsePreference("homePage", undefined), { showEvents: true, showLivestreams: true, showHighlights: true, showRaidingToday: true });
  assert.deepEqual(parsePreference("horseRace", undefined), { mode: "random", visibility: "auto", showCharacters: false, showBackground: false });
  assert.deepEqual(parsePreference("eventFilters", undefined), { selectedEventTypes: ALL_EVENT_TYPES, selectedDifficulties: ["mythic", "heroic"], selectedGuild: "" });
});

test("saved values are read back", () => {
  const cookie = JSON.stringify({ mode: "uma", visibility: "hide", showCharacters: true, showBackground: true });
  assert.deepEqual(parsePreference("horseRace", cookie), { mode: "uma", visibility: "hide", showCharacters: true, showBackground: true });
});

test("invalid values fall back per field and keep the valid ones", () => {
  const cookie = JSON.stringify({ mode: "unicorn", visibility: "show", showCharacters: "yes" });
  assert.deepEqual(parsePreference("horseRace", cookie), { mode: "random", visibility: "show", showCharacters: false, showBackground: false });
  assert.deepEqual(parsePreference("homePage", "{not json"), { showEvents: true, showLivestreams: true, showHighlights: true, showRaidingToday: true });
  assert.deepEqual(parsePreference("homePage", "[false]"), { showEvents: true, showLivestreams: true, showHighlights: true, showRaidingToday: true });
});

test("event selections drop unknown values, and an empty selection means all", () => {
  const cookie = JSON.stringify({ selectedEventTypes: ["hiatus", "dance"], selectedDifficulties: [], selectedGuild: 5 });
  assert.deepEqual(parsePreference("eventFilters", cookie), { selectedEventTypes: ["hiatus"], selectedDifficulties: ["mythic", "heroic"], selectedGuild: "" });
});

test("readPreferences reads each group from its own cookie", () => {
  const cookies = { [PREFERENCE_COOKIES.homePage]: JSON.stringify({ showHighlights: false }) };
  const preferences = readPreferences((name) => cookies[name]);
  assert.equal(preferences.homePage.showHighlights, false);
  assert.equal(preferences.homePage.showEvents, true);
  assert.equal(preferences.horseRace.mode, "random");
});

test("a cookie written in the browser parses the same on the server", () => {
  const saved = { selectedEventTypes: ["boss_kill"], selectedDifficulties: ["mythic"], selectedGuild: "Alt Äf Neljä; \"x\", 100%" };
  // js-cookie encodes the value when writing; Next decodes it with decodeURIComponent when reading.
  const written = Cookies.converter.write(JSON.stringify(saved), PREFERENCE_COOKIES.eventFilters);
  assert.doesNotMatch(written, /[;,\s"]/);
  assert.deepEqual(parsePreference("eventFilters", decodeURIComponent(written)), saved);
  assert.deepEqual(parsePreference("eventFilters", Cookies.converter.read(written, PREFERENCE_COOKIES.eventFilters)), saved);
});

test("buildEventFilters sends only narrowed filters", () => {
  assert.deepEqual(buildEventFilters({ selectedEventTypes: ALL_EVENT_TYPES, selectedDifficulties: ["mythic", "heroic"], selectedGuild: "" }), {});
  assert.deepEqual(buildEventFilters({ selectedEventTypes: ["hiatus"], selectedDifficulties: ["heroic"], selectedGuild: "Muisted" }), {
    types: ["hiatus"],
    difficulties: ["heroic"],
    guildName: "Muisted",
  });
});
