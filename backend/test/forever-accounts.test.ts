import assert from "node:assert/strict";
import test from "node:test";
import { accountGroups, accountTokens, consistentAccount, sameAccount } from "../src/features/forever/forever-accounts";

const slug = "lisko-disko", minute = Date.parse("2026-11-20T18:42:00Z");
const entry = (id: number, at: number, completed = true) => ({ id, achievement: { id }, criteria: { is_completed: completed }, completed_timestamp: at });
const tokens = (...ids: number[]) => ids.map(id => `${id}:${minute + id * 60_000}`);

test("only whole-minute completions count as account-wide", () => {
  const payload = { character: { slug }, achievements: [
    entry(62031, minute), // Novice Spelunker: account-wide, rounded to the minute
    entry(855, minute + 17_000), // Explore Moonglade: per character, exact seconds
    entry(61997, minute + 120_000, false), // not completed
    entry(62024, minute + 2 * 86_400_000), // in the future
  ] };
  assert.deepEqual(accountTokens(payload, slug, minute), [`62031:${minute}`]);
});

test("an achievement listed with two completion times is dropped, not guessed", () => {
  const payload = { character: { slug }, achievements: [entry(62031, minute), entry(62031, minute + 60_000), entry(62012, minute), entry(62012, minute)] };
  assert.deepEqual(accountTokens(payload, slug, minute), [`62012:${minute}`]);
});

test("another character's document is rejected", () => {
  assert.throws(() => accountTokens({ character: { slug: "toteemi-disko" }, achievements: [] }, slug));
  assert.throws(() => accountTokens({ character: { slug } }, slug));
});

test("five shared completions with no disagreement mean one account", () => {
  assert.equal(sameAccount(tokens(1, 2, 3, 4, 5), tokens(1, 2, 3, 4, 5, 6)), true);
  assert.equal(sameAccount(tokens(1, 2, 3, 4), tokens(1, 2, 3, 4)), false, "four shared is not enough");
  // An alt learns newer completions only when played, so one it lacks is no evidence against a match.
  assert.equal(sameAccount(tokens(1, 2, 3, 4, 5, 6, 7), tokens(1, 2, 3, 4, 5)), true);
  // The same achievement at another time means different accounts, however much else matches.
  assert.equal(sameAccount([...tokens(1, 2, 3, 4, 5, 6), `7:${minute}`], [...tokens(1, 2, 3, 4, 5, 6), `7:${minute + 60_000}`]), false);
});

test("characters are grouped by account, through matches of matches", () => {
  const groups = accountGroups([{ id: "main", tokens: tokens(1, 2, 3, 4, 5, 6, 7, 8, 9, 10) }, { id: "old-alt", tokens: tokens(1, 2, 3, 4, 5) },
    { id: "stranger", tokens: tokens(1, 2, 3, 4) }, { id: "new-alt", tokens: tokens(6, 7, 8, 9, 10) }, { id: "unread", tokens: [] }]);
  assert.equal(groups.get("old-alt"), groups.get("main"));
  assert.equal(groups.get("new-alt"), groups.get("main"));
  assert.equal(new Set(groups.values()).size, 3);
});

test("an account is shown only when no two members disagree", () => {
  const main = tokens(1, 2, 3, 4, 5, 6), alt = tokens(1, 2, 3, 4, 5), other = [...tokens(2, 3, 4, 5, 6), `1:${minute}`];
  assert.equal(consistentAccount([main, alt]), true);
  assert.equal(consistentAccount([main, alt, other]), false);
});
