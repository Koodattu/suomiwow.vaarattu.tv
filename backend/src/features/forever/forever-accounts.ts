import mongoose from "mongoose";
import { ArmoryError, type ForeverRegion } from "./forever-armory";
import { ForeverAccountSignal, ForeverCharacterDetail } from "./forever-details.models";
import { ForeverCharacter } from "./forever.models";
import { foreverVisibility } from "./forever-visibility";

// Account-wide achievements (class and profession milestones, Spelunker, PvP ranks and the like) are earned once
// per account and show on each of its characters with the same completion time, rounded to the whole minute.
// Per-character achievements such as zone exploration carry exact seconds, so a whole-minute time marks an
// account-wide completion. A per-character one landing on :00 is rare and can at worst hide a match.
//
// Two characters belong to one account when they share at least MIN_SHARED account-wide completions and never
// disagree on when one was completed. In production data, pairs sharing four never disagreed while pairs sharing
// one to three mostly did (popular milestones are often reached in the same minute), so five leaves a margin.
// An alt only learns the account's newer completions when it is next played, so a completion one character
// lacks is not evidence against a match.
export const MIN_SHARED = 5;
// No real account comes near this; a larger group means the evidence is unreliable, so nothing is shown.
const MAX_ACCOUNT_SIZE = 50;
const MAX_TOKENS = 500;

type Completion = { id: number; at: number };

/** Account-wide completions as `<achievement id>:<epoch ms>` tokens. An achievement listed with two
 * different times is dropped rather than guessed. */
function tokensFrom(completions: Completion[], now: number): string[] {
  const times = new Map<number, number | null>();
  for (const { id, at } of completions) {
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(at) || at <= 0 || at % 60_000 !== 0 || at > now + 300_000) continue;
    const seen = times.get(id);
    times.set(id, seen === undefined || seen === at ? at : null);
  }
  return [...times].flatMap(([id, at]) => at === null ? [] : [`${id}:${at}`]).sort().slice(0, MAX_TOKENS);
}

/** Parses `/achievements` into account-wide completion tokens. */
export function accountTokens(payload: unknown, slug: string, now = Date.now()): string[] {
  const document = payload as { character?: { slug?: unknown }; achievements?: unknown } | null;
  if (typeof document?.character?.slug !== "string" || document.character.slug.normalize("NFC") !== slug || !Array.isArray(document.achievements)) {
    throw new ArmoryError("invalid_data");
  }
  return tokensFrom((document.achievements as { id?: unknown; completed_timestamp?: unknown; criteria?: { is_completed?: unknown } }[])
    .flatMap(entry => entry?.criteria?.is_completed === false ? [] : [{ id: entry?.id as number, at: entry?.completed_timestamp as number }]), now);
}

function completionTimes(tokens: readonly string[]): Map<number, number> {
  return new Map(tokens.map(token => token.split(":").map(Number) as [number, number]));
}
function contradicts(a: Map<number, number>, b: Map<number, number>): boolean {
  for (const [id, at] of a) if (b.has(id) && b.get(id) !== at) return true;
  return false;
}
/** Whether two characters' account-wide completions show they share an account. */
export function sameAccount(a: readonly string[], b: readonly string[]): boolean {
  const first = completionTimes(a), second = completionTimes(b);
  let shared = 0;
  for (const [id, at] of first) {
    if (!second.has(id)) continue;
    if (second.get(id) !== at) return false;
    shared++;
  }
  return shared >= MIN_SHARED;
}
/** Whether no two members disagree on any account-wide completion. */
export function consistentAccount(members: readonly (readonly string[])[]): boolean {
  const times = members.map(completionTimes);
  return times.every((a, index) => times.slice(index + 1).every(b => !contradicts(a, b)));
}

/** Groups characters by account: each character's ID with the ID that stands for its account. */
export function accountGroups(characters: readonly { id: string; tokens: readonly string[] }[]): Map<string, string> {
  const parent = new Map(characters.map(character => [character.id, character.id]));
  const root = (id: string): string => { while (parent.get(id) !== id) id = parent.get(id)!; return id; };
  const byToken = new Map<string, number[]>();
  characters.forEach((character, index) => {
    const shared = new Map<number, number>();
    for (const token of character.tokens) {
      const others = byToken.get(token) ?? [];
      for (const other of others) shared.set(other, (shared.get(other) ?? 0) + 1);
      byToken.set(token, [...others, index]);
    }
    for (const [other, count] of shared) {
      if (count >= MIN_SHARED && sameAccount(character.tokens, characters[other].tokens)) parent.set(root(character.id), root(characters[other].id));
    }
  });
  return new Map(characters.map(character => [character.id, root(character.id)]));
}

export async function saveAccountTokens(id: mongoose.Types.ObjectId, region: ForeverRegion, tokens: string[], readAt: Date) {
  await ForeverAccountSignal.updateOne({ _id: id }, { $set: { region, tokens, readAt } }, { upsert: true });
}

/** Seeds account tokens from achievements already stored with profile details, once. */
export async function seedAccountSignals() {
  if (await ForeverAccountSignal.estimatedDocumentCount()) return;
  const now = Date.now();
  let batch: Parameters<typeof ForeverAccountSignal.bulkWrite>[0] = [];
  const flush = async () => {
    if (batch.length) await ForeverAccountSignal.bulkWrite(batch, { ordered: false });
    batch = [];
  };
  const details = ForeverCharacterDetail.find({ "blizzard.achievements.0": { $exists: true } })
    .select("region blizzard.fetchedAt blizzard.achievements").lean().cursor();
  for await (const detail of details) {
    const tokens = tokensFrom((detail.blizzard!.achievements as { id?: number | null; completedAt?: Date | null }[])
      .map(achievement => ({ id: achievement.id ?? 0, at: achievement.completedAt?.getTime() ?? 0 })), now);
    batch.push({ updateOne: { filter: { _id: detail._id }, update: { $setOnInsert: { region: detail.region, tokens, readAt: detail.blizzard!.fetchedAt } }, upsert: true } });
    if (batch.length >= 500) await flush();
  }
  await flush();
}

/** Other visible characters on the same account, highest level first. Empty unless the evidence is clean. */
export async function accountCharacters(id: mongoose.Types.ObjectId) {
  const root = await ForeverAccountSignal.findById(id).select("region tokens").lean();
  if (!root || root.tokens.length < MIN_SHARED) return [];
  // Grow the group through matches of matches: an alt played long ago may match only a character that
  // has been played since. Every member must still agree with every other.
  const members = new Map<string, string[]>([[String(id), root.tokens]]);
  const queue = [root.tokens];
  for (let tokens = queue.shift(); tokens && members.size <= MAX_ACCOUNT_SIZE; tokens = queue.shift()) {
    const candidates = await ForeverAccountSignal.find({ region: root.region, tokens: { $in: tokens },
      _id: { $nin: [...members.keys()].map(member => new mongoose.Types.ObjectId(member)) } }).select("tokens").lean();
    for (const candidate of candidates) {
      if (members.has(String(candidate._id)) || !sameAccount(tokens, candidate.tokens)) continue;
      members.set(String(candidate._id), candidate.tokens);
      queue.push(candidate.tokens);
    }
  }
  if (members.size < 2 || members.size > MAX_ACCOUNT_SIZE || !consistentAccount([...members.values()])) return [];
  const rows = await ForeverCharacter.find({ _id: { $in: [...members.keys()] }, status: "tracked" })
    .select("region slug name level className race faction guild avatarUrl blizzardId source independentlyTracked").lean();
  const visibility = await foreverVisibility(rows);
  const self = rows.find(row => row._id.equals(id));
  return rows
    // A renamed character read under both names is the same character, not an alt.
    .filter(row => !row._id.equals(id) && visibility.includes(row) && !(self?.blizzardId && row.blizzardId === self.blizzardId))
    .map(({ blizzardId: _blizzardId, source: _source, independentlyTracked: _independent, ...row }) => row)
    .sort((a, b) => (b.level ?? 0) - (a.level ?? 0) || (a.name ?? a.slug).localeCompare(b.name ?? b.slug));
}
