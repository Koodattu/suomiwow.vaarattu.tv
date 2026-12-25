import { ArmoryError } from "./forever-armory";
import { createHash } from "node:crypto";
import { isIPv6 } from "node:net";

export const MINUTE = 60_000;
export const ROSTER_INTERVAL = 15 * MINUTE;
export const ROSTER_COVERAGE = 45 * MINUTE;
// Rosters carry the level of every member below 60, so only level 60s and characters outside an approved
// roster get individual profile checks. An unchanged profile answers 304, so frequent checks stay cheap.
export const LEVEL_60_INTERVAL = 2 * 60 * MINUTE;
export const ACTIVE_INTERVAL = 10 * MINUTE;
export const IDLE_INTERVAL = 60 * MINUTE;
export const LOW_LEVEL_RECHECK_INTERVAL = 6 * 60 * MINUTE;
// Blizzard publishes no profile below level 10.
export const MIN_PROFILE_LEVEL = 10;
// Unknown levels still need an initial lookup; known low levels are roster-only.
export const profileFetchEligibility = { $or: [{ level: { $gte: MIN_PROFILE_LEVEL } },
  { level: null, $or: [{ rosterLevel: { $gte: MIN_PROFILE_LEVEL } }, { rosterLevel: null }] }] };
export function mayFetchProfile(level?: number | null, rosterLevel?: number | null) {
  const observedLevel = level ?? rosterLevel;
  return observedLevel == null || observedLevel >= MIN_PROFILE_LEVEL;
}
// Profile details (gear, talents, professions, statistics, achievements) are read from MIN_PROFILE_LEVEL up.
// Level 60s are read after every save the profile worker sees. Below 60 there is no save signal, so characters
// are checked on a schedule that thins out with distance from 60; a check of one not played since costs one
// request. Each tier has its own queue, and level 60s go first, then the higher tier.
export const DETAIL_TIERS = [
  { min: 40, max: 60, recheck: 12 * 60 * MINUTE },
  { min: MIN_PROFILE_LEVEL, max: 40, recheck: 7 * 24 * 60 * MINUTE },
] as const;
export const detailTierLevels = (tier: typeof DETAIL_TIERS[number]) => ({ $gte: tier.min, $lt: tier.max });
export function detailRecheckDelay(level: number): number {
  return (DETAIL_TIERS.find(tier => level >= tier.min) ?? DETAIL_TIERS[DETAIL_TIERS.length - 1]).recheck;
}
// Blizzard changes Forever's items in patches and hotfixes, so item levels (Blizzard's) and effect lines (Wowhead's)
// are read again this often. About 9,000 items make some 3,000 requests a day to each.
export const ITEM_RECHECK = 3 * 24 * 60 * MINUTE;
export const lowLevelCharacters = { $or: [{ level: { $gte: 1, $lt: MIN_PROFILE_LEVEL } },
  { level: null, rosterLevel: { $gte: 1, $lt: MIN_PROFILE_LEVEL } }] };

// Outside every approved roster, a profile that has failed for a week most likely no longer exists under
// this name: the character was deleted or renamed (a forced rename shows as "Player…" first). Its last
// guild would otherwise keep claiming it, and its slow retries would never end.
export const MISSING_AFTER = 7 * 24 * 60 * MINUTE;
export function missingCharacters(now: Date) {
  const cutoff = new Date(now.getTime() - MISSING_AFTER);
  return { status: "tracked" as const, rosterCoverageUntil: null, failures: { $gte: 5 }, errorCode: { $in: ["not_found", "upstream_error"] },
    $or: [{ lastFetchedAt: { $lt: cutoff } }, { lastFetchedAt: null, createdAt: { $lt: cutoff } }] };
}
// Blizzard answers "not found" for a guild that was renamed or disbanded. Its members are usually in another guild we
// track by then, where they would be counted twice.
export const GUILD_MISSING_AFTER = 3 * 24 * 60 * MINUTE;
/** Guilds Blizzard has not found for three days. They are still checked daily and return with their first roster. */
export function missingGuilds(now: Date) {
  const cutoff = new Date(now.getTime() - GUILD_MISSING_AFTER);
  return { errorCode: "not_found", $or: [{ lastFetchedAt: { $lt: cutoff } }, { lastFetchedAt: null, createdAt: { $lt: cutoff } }] };
}

function identityPhase(identity: { region: string; slug: string }, interval: number) {
  return createHash("sha256").update(`${identity.region}:${identity.slug}`).digest().readUInt32BE(0) % interval;
}
// A roster covers its members below 60, so they get no profile reads; but only the profile names a character's
// gender, which picks its 3D model. A member without one is read once, at a time spread over six hours so a newly
// approved guild does not hold up the queue. A read that fails or finds no gender is tried again a week later.
export const GENDER_READ_SPREAD = 6 * 60 * MINUTE;
export const GENDER_READ_RETRY = 7 * 24 * 60 * MINUTE;
type CoveredMember = { region: string; slug: string; gender?: string | null; genderRequestedAt?: Date | null; lastAttemptAt?: Date | null; nextFetchAt?: Date | null };
/** The profile schedule of a roster member below 60: none, or a read for its gender. */
export function coveredMemberSchedule(character: CoveredMember, level: number, now = Date.now()): { nextFetchAt: Date | null; genderRequestedAt?: Date } {
  if (character.gender || level < MIN_PROFILE_LEVEL) return { nextFetchAt: null };
  const requested = character.genderRequestedAt?.getTime();
  if (requested !== undefined) {
    // Still waiting for its read: keep its place in the queue.
    if (!character.lastAttemptAt || character.lastAttemptAt.getTime() < requested) return { nextFetchAt: character.nextFetchAt ?? new Date(now) };
    if (now - requested < GENDER_READ_RETRY) return { nextFetchAt: null };
  }
  return { nextFetchAt: new Date(now + identityPhase(character, GENDER_READ_SPREAD)), genderRequestedAt: new Date(now) };
}
export function nextLowLevelRecheckAt(identity: { region: string; slug: string }, now = Date.now()): Date {
  return new Date(now + 60 * MINUTE + identityPhase(identity, 60 * MINUTE));
}

// Stable slots avoid a burst every quarter hour and survive process restarts.
export function nextRosterFetchAt(identity: { region: string; slug: string }, now = Date.now()): Date {
  const phase = identityPhase(identity, ROSTER_INTERVAL);
  const slot = Math.floor(now / ROSTER_INTERVAL) * ROSTER_INTERVAL + phase;
  return new Date(slot > now ? slot : slot + ROSTER_INTERVAL);
}

interface ArmoryQueueHealth {
  failedJobs?: string[];
  failureWindowStartedAt?: Date | null;
}

// Isolated launch failures must not stop unrelated profiles. Require ten distinct
// failed jobs without a healthy response within five minutes before pausing.
export function armoryQueueHealth(previous: ArmoryQueueHealth, job: string, error?: ArmoryError, now = Date.now()) {
  const healthy = { failedJobs: [] as string[], failureWindowStartedAt: null, pauseMs: 0 };
  if (!error) return healthy;
  if (error.retryAfterMs > 0 || [429, 401, 403].includes(error.status)) {
    return { ...healthy, pauseMs: Math.max(2 * MINUTE, error.retryAfterMs) };
  }
  // Missing, stale or mismatched individual profiles are not evidence of an outage.
  if (error.status === 404 || ["stale_data", "identity_mismatch"].includes(error.code)) return healthy;
  const startedAt = previous.failureWindowStartedAt?.getTime();
  const inWindow = startedAt != null && now - startedAt < 5 * MINUTE;
  const failedJobs = [...new Set([...(inWindow ? previous.failedJobs ?? [] : []), job])];
  if (failedJobs.length >= 10) return { ...healthy, pauseMs: 2 * MINUTE };
  return { failedJobs, failureWindowStartedAt: inWindow ? previous.failureWindowStartedAt! : new Date(now), pauseMs: 0 };
}

export function failureDelay(failures: number, error: ArmoryError, jitter = Math.random()): number {
  const base = error.status === 404 ? 15 * MINUTE : 2 * MINUTE;
  return Math.max(error.retryAfterMs, Math.min(24 * 60 * MINUTE, base * 2 ** Math.min(failures, 10)) * (1 + jitter * 0.2));
}
/** The next individual profile check, or null for a roster-covered character below 60. */
export function refreshDelay(level: number, lastLevelAt: Date, covered: boolean, now = Date.now()): number | null {
  if (level >= 60) return LEVEL_60_INTERVAL;
  if (covered) return null;
  return now - lastLevelAt.getTime() > 24 * 60 * MINUTE ? IDLE_INTERVAL : ACTIVE_INTERVAL;
}
export function validateProgress(previous: { level?: number | null; sourceUpdatedAt?: Date | null }, next: { level: number; sourceUpdatedAt: Date }): void {
  if ((previous.level != null && next.level < previous.level) ||
      (previous.sourceUpdatedAt && next.sourceUpdatedAt < previous.sourceUpdatedAt)) throw new ArmoryError("stale_data");
}

// Visitors, signed in or not, may ask for a refresh that goes ahead of the queues. One costs about nine Blizzard
// requests and one turn of the details worker, so each character has a cooldown, each visitor an hourly limit, and
// everyone together a limit that leaves the workers most of their turns.
export const REFRESH_COOLDOWN = 5 * MINUTE;
export const REFRESHES_PER_VISITOR = 10;
export const REFRESHES_PER_HOUR = 300;
type RefreshFields = { refreshRequestedAt?: Date | null; detailsRequestedAt?: Date | null; refreshCooldownUntil?: Date | null;
  errorCode?: string | null; statsFailures?: number | null };
/** Whether a refresh is under way, when the next may be asked for (null: now), and whether the latest read failed. */
export function refreshState(character: RefreshFields, now = Date.now()) {
  const until = character.refreshCooldownUntil;
  return { pending: !!(character.refreshRequestedAt || character.detailsRequestedAt),
    availableAt: until && until.getTime() > now ? until : null,
    failed: !!character.errorCode || !!character.statsFailures };
}
/** Guests count by address. One IPv6 connection owns a whole /64 network, so every address in it counts as the same guest. */
export function guestNetwork(address: string): string {
  if (!isIPv6(address)) return address;
  if (/^::ffff:[\d.]+$/i.test(address)) return address.slice(7);
  const [head, tail] = address.split("::").map(part => part ? part.split(":") : []);
  const groups = tail ? [...head, ...Array<string>(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  return groups.slice(0, 4).map(group => Number.parseInt(group, 16).toString(16)).join(":");
}
