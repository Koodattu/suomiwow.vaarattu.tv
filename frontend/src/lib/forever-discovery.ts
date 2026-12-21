// How the tracked Forever population grew from the characters and guilds added by hand, and where each is drawn.

/** Name, index into `classes` (-1 when unknown) and minutes since `startedAt`. */
export type ForeverDiscoveryMember = [name: string, classIndex: number, minute: number];
export interface ForeverDiscoveryGuild {
  name: string; slug: string; faction: string | null; minute: number; manual: boolean;
  /** Index of the guild whose character led here, -1 for the starting characters, null when unknown. */
  from: number | null;
  /** That character's index among the members there. */
  by: number | null;
  likely: boolean; members: ForeverDiscoveryMember[];
}
export interface ForeverDiscovery {
  startedAt: string; classes: string[]; start: ForeverDiscoveryMember[]; guilds: ForeverDiscoveryGuild[]; unplaced: number;
}
/** A circle in the drawing; `START` is the circle of starting characters in the middle. */
export interface DiscoveryCircle { x: number; y: number; radius: number }
export const START = -1;
/** A guild (or `START`), with one of its characters when `member` is set. */
export interface DiscoveryPlace { guild: number; member: number | null }

/** Where a stretch of the history ends, both in time and in distance from the middle. */
export interface DiscoveryRing { minute: number; radius: number }
export interface DiscoveryLayout {
  start: DiscoveryCircle; guilds: DiscoveryCircle[]; rings: DiscoveryRing[]; extent: number;
  /** Half the angle of the Alliance side, which is centred on the right; null when only one faction is known. */
  allianceHalf: number | null;
  /** How far out the guilds found by this minute reach. */
  reach: (minute: number) => number;
}

const DAY = 24 * 60;
const MAX_RINGS = 12;
export const START_SPACING = 2.2;
const GUILD_GAP = 6;
/** How many times its own size a guild's share of a ring is. */
const ROOM = 1.9;
/** How many directions are tried for each guild. */
const SPOTS = 72;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** A character's offset from the middle of its circle. Each new one lands just outside the earlier ones, so circles grow outwards. */
export function memberOffset(index: number, start = false): { x: number; y: number } {
  const distance = Math.sqrt(index + .5) * (start ? START_SPACING : 1), angle = index * GOLDEN_ANGLE;
  return { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance };
}

/** How many of these members, oldest first, had been found by this minute. */
export function foundBy(members: ForeverDiscoveryMember[], minute: number): number {
  let low = 0, high = members.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (members[middle][2] <= minute) low = middle + 1; else high = middle;
  }
  return low;
}

export function circleRadius(members: number, start = false): number {
  return Math.sqrt(members) * (start ? START_SPACING : 1) + 2;
}

/** The guilds each guild led to, and how many lie behind it in all. */
export function discoveryBranches(guilds: ForeverDiscoveryGuild[]) {
  const children: number[][] = guilds.map(() => []), descendants = guilds.map(() => 0);
  // A guild always comes after the one that led to it, so going backwards finishes every branch before its root.
  for (let index = guilds.length - 1; index >= 0; index--) {
    const { from } = guilds[index];
    if (from === null || from === START) continue;
    children[from].unshift(index);
    descendants[from] += descendants[index] + 1;
  }
  return { children, descendants };
}

/** The guilds from the start (or the first guild with an unknown origin) to this one. */
export function discoveryRoute(guilds: ForeverDiscoveryGuild[], guild: number): number[] {
  const route: number[] = [];
  for (let current: number | null = guild; current !== null && current !== START; current = guilds[current].from) route.unshift(current);
  return route;
}

/** Days a ring spans: whole weeks, more of them as the history grows, so that there are never too many rings to read. */
function ringDays(days: number): number {
  let weeks = 1;
  while (days / (weeks * 7) > MAX_RINGS) weeks *= 2;
  return weeks * 7;
}

/** When the last guild or character was found. */
export function discoverySpan({ start, guilds }: ForeverDiscovery): number {
  return Math.max(1, guilds.at(-1)?.minute ?? 0, ...[start, ...guilds.map(guild => guild.members)].map(members => members.at(-1)?.[2] ?? 0));
}

/** A value on the line through `knots`, which are sorted by `from`. */
function interpolate(knots: { x: number; y: number }[], x: number): number {
  let high = knots.findIndex(knot => knot.x > x);
  if (high < 0) high = knots.length;
  const before = knots[Math.max(0, high - 1)], after = knots[Math.min(knots.length - 1, high)];
  return after.x <= before.x ? before.y : before.y + (after.y - before.y) * Math.min(1, Math.max(0, (x - before.x) / (after.x - before.x)));
}

/**
 * Places the guilds like the growth rings of a tree: the further out, the later a guild was found, one ring for each week.
 * A ring is as wide as its guilds need. Horde and Alliance get a side each, as a character never leads across, and a guild
 * takes the free spot nearest to the one that led to it. The same data always gives the same picture.
 */
export function layoutDiscovery(data: ForeverDiscovery): DiscoveryLayout {
  const { guilds } = data, span = discoverySpan(data), days = ringDays(span / DAY);
  const start = { x: 0, y: 0, radius: circleRadius(data.start.length, true) };
  const radii = guilds.map(guild => circleRadius(guild.members.length));
  const weeks: number[][] = Array.from({ length: Math.floor(span / (days * DAY)) + 1 }, () => []);
  guilds.forEach((guild, index) => weeks[Math.floor(guild.minute / (days * DAY))].push(index));

  // A guild whose faction is not known goes with the guilds it led to, or the one that led to it.
  const sides = guilds.map(guild => guild.faction);
  for (let index = guilds.length - 1; index >= 0; index--) { const { from } = guilds[index]; if (from !== null && from !== START) sides[from] ??= sides[index]; }
  guilds.forEach(({ from }, index) => { if (from !== null && from !== START) sides[index] ??= sides[from]; });
  const share = (faction: string) => sides.reduce((sum, side, index) => sum + (side === faction ? (radii[index] + GUILD_GAP) ** 2 : 0), 0);
  const horde = share("Horde"), alliance = share("Alliance");
  // Alliance is centred on the right, Horde on the left.
  const allianceHalf = alliance && horde ? Math.PI * Math.min(.8, Math.max(.2, alliance / (alliance + horde))) : null;

  const { descendants } = discoveryBranches(guilds);
  for (let room = ROOM; ; room *= 1.12) {
    const layout = tryLayout(guilds, sides, radii, descendants, weeks, start, allianceHalf, room, days * DAY, span);
    if (layout) return layout;
  }
}

/** How far out the history has grown by a minute: past every guild found by then, and up to a ring once its time is over. */
function reachOf(guilds: ForeverDiscoveryGuild[], circles: DiscoveryCircle[], rings: DiscoveryRing[], from: number) {
  const knots = [...rings.map(({ minute, radius }) => ({ x: minute, y: radius })),
    ...circles.map(({ x, y, radius }, index) => ({ x: guilds[index].minute, y: Math.hypot(x, y) + radius }))].sort((a, b) => a.x - b.x);
  let furthest = from;
  for (const knot of knots) { furthest = Math.max(furthest, knot.y); knot.y = furthest; }
  const growth = [{ x: 0, y: from }, ...knots];
  return (minute: number) => interpolate(growth, minute);
}

/** One attempt with this much room for each guild; null when some still cover one another. */
function tryLayout(guilds: ForeverDiscoveryGuild[], sides: (string | null)[], radii: number[], descendants: number[], weeks: number[][],
  start: DiscoveryCircle, allianceHalf: number | null, room: number, ringMinutes: number, span: number): DiscoveryLayout | null {
  const need = radii.map(radius => (radius + GUILD_GAP / 2) ** 2 * room);
  const wanted = guilds.map(() => 0), low = guilds.map(() => 0), high = guilds.map(() => 0);
  const rings: DiscoveryRing[] = [];
  let inner = start.radius + GUILD_GAP * 2;
  weeks.forEach((week, ring) => {
    const total = week.reduce((sum, index) => sum + need[index], 0), widest = Math.max(0, ...week.map(index => radii[index]));
    const outer = Math.max(Math.sqrt(inner ** 2 + total), inner + widest * 2 + GUILD_GAP * 2);
    let used = 0;
    for (const index of week) {
      low[index] = inner + radii[index] + GUILD_GAP / 2; high[index] = outer - radii[index] - GUILD_GAP / 2;
      const middle = Math.sqrt(inner ** 2 + (outer ** 2 - inner ** 2) * (used + need[index] / 2) / total);
      wanted[index] = Math.min(high[index], Math.max(low[index], middle));
      used += need[index];
    }
    rings.push({ minute: Math.min(span, (ring + 1) * ringMinutes), radius: outer });
    inner = outer;
  });

  const circles: DiscoveryCircle[] = radii.map(radius => ({ x: 0, y: 0, radius }));
  const origins = guilds.map(({ from }) => from === null ? null : from === START ? start : circles[from]);
  const crosses = (from: DiscoveryCircle, x: number, y: number, other: DiscoveryCircle) => {
    const dx = x - from.x, dy = y - from.y, along = ((other.x - from.x) * dx + (other.y - from.y) * dy) / (dx * dx + dy * dy || 1);
    return along > 0 && along < 1 && (from.x + dx * along - other.x) ** 2 + (from.y + dy * along - other.y) ** 2 < other.radius ** 2;
  };
  guilds.forEach((guild, index) => {
    const circle = circles[index], origin = guild.manual ? null : origins[index], parent = origin === start ? null : origin;
    // A child looks around its parent, the rest anywhere on their faction's side.
    const alliance = sides[index] === "Alliance", half = allianceHalf === null || (!alliance && sides[index] !== "Horde") ? Math.PI : alliance ? allianceHalf : Math.PI - allianceHalf;
    const side = allianceHalf !== null && !alliance ? Math.PI : 0, reach = Math.max(.02, half - (circle.radius + GUILD_GAP) / wanted[index]);
    const toward = parent ? Math.atan2(parent.y, parent.x) : 0;
    let best = Infinity, bestX = 0, bestY = 0;
    for (const shift of [0, -.5, .5]) for (let spot = 0; spot < SPOTS; spot++) {
      const turn = (spot + .5) / SPOTS * 2 - 1;
      let angle = side + turn * reach;
      if (parent) {
        // Closer spots are tried more densely than ones further off.
        angle = toward + Math.sign(turn) * turn ** 2 * Math.PI;
        const off = Math.atan2(Math.sin(angle - side), Math.cos(angle - side));
        if (Math.abs(off) > reach) angle = side + Math.sign(off) * reach;
      }
      const distance = Math.min(high[index], Math.max(low[index], wanted[index] + shift * (circle.radius + GUILD_GAP) * 2));
      const x = Math.cos(angle) * distance, y = Math.sin(angle) * distance;
      let cost = Math.abs(shift) * 4 + (parent ? Math.hypot(x - parent.x, y - parent.y) * 1.5 : 0);
      // The latest guilds are the likeliest to be in the way, so a taken spot is given up early.
      for (let other = index - 1; other >= 0 && cost < best; other--) {
        const placed = circles[other], apart = (x - placed.x) ** 2 + (y - placed.y) ** 2, touching = circle.radius + placed.radius + GUILD_GAP;
        if (apart < touching ** 2) cost += 60 + (touching - Math.sqrt(apart)) * 20;
        if (origin && placed !== origin && crosses(origin, x, y, placed)) cost += 25;
        const from = origins[other];
        if (from && !guilds[other].manual && crosses(from, placed.x, placed.y, { x, y, radius: circle.radius })) cost += 25;
        // Guilds that led to many keep apart, so that each branch has space of its own.
        if (!parent && descendants[index] && descendants[other]) cost += Math.min(descendants[index], descendants[other]) * 900 / Math.max(20, Math.sqrt(apart) - touching) ** 1.5;
      }
      if (cost < best) { best = cost; bestX = x; bestY = y; }
    }
    circle.x = bestX; circle.y = bestY;
  });

  for (let step = 0; step < 400; step++) {
    let covered = false;
    for (let a = 0; a < circles.length; a++) {
      const first = circles[a];
      for (let b = a + 1; b < circles.length; b++) {
        const second = circles[b], dx = second.x - first.x, dy = second.y - first.y, gap = first.radius + second.radius + GUILD_GAP;
        if (Math.abs(dx) >= gap || Math.abs(dy) >= gap) continue;
        const length = Math.sqrt(dx * dx + dy * dy) || .01;
        if (length >= gap - .01) continue;
        covered ||= length < gap - GUILD_GAP / 2;
        const push = (gap - length) / length / 2;
        first.x -= dx * push; first.y -= dy * push; second.x += dx * push; second.y += dy * push;
      }
    }
    circles.forEach((circle, index) => {
      const distance = Math.hypot(circle.x, circle.y) || .01, kept = Math.min(high[index], Math.max(low[index], distance)) / distance;
      covered ||= Math.abs(kept - 1) * distance > GUILD_GAP / 2;
      circle.x *= kept; circle.y *= kept;
    });
    if (!covered) return { start, guilds: circles, rings, extent: rings.at(-1)!.radius, allianceHalf, reach: reachOf(guilds, circles, rings, start.radius) };
  }
  return null;
}

/**
 * Turns the history into seconds of playback. Quiet stretches pass faster than busy ones, so the first evening, when dozens of
 * guilds were found, is not over in a blink.
 */
export function playClock(data: ForeverDiscovery, playSeconds: number) {
  const span = discoverySpan(data), found = [...data.guilds.map(guild => guild.minute), ...data.start.map(([, , minute]) => minute)].sort((a, b) => a - b);
  const steps = 240, knots = Array.from({ length: steps + 1 }, (_, step) => ({ x: step / steps * span, y: 0 }));
  let count = 0;
  for (const knot of knots) {
    while (count < found.length && found[count] <= knot.x) count++;
    knot.y = playSeconds * (.5 * knot.x / span + .5 * (found.length ? count / found.length : knot.x / span));
  }
  knots[0].y = 0;
  const inverse = knots.map(({ x, y }) => ({ x: y, y: x }));
  return { span, second: (minute: number) => interpolate(knots, minute), minute: (second: number) => interpolate(inverse, second) };
}

/** Characters found on each day, the first and the last of which are partial. */
export function dailyFinds(data: ForeverDiscovery): number[] {
  const days = Array.from({ length: Math.floor(discoverySpan(data) / DAY) + 1 }, () => 0);
  for (const members of [data.start, ...data.guilds.map(guild => guild.members)]) for (const [, , minute] of members) days[Math.floor(minute / DAY)]++;
  return days;
}

export type DiscoveryMilestone = { minute: number; kind: "characters" | "guilds" | "manual"; count: number };

/** Round numbers of characters and guilds, and the days many guilds were added by hand. */
export function discoveryMilestones(data: ForeverDiscovery): DiscoveryMilestone[] {
  const characters = [data.start, ...data.guilds.map(guild => guild.members)].flatMap(members => members.map(([, , minute]) => minute)).sort((a, b) => a - b);
  const reached = (kind: "characters" | "guilds", minutes: number[], counts: number[]) =>
    counts.flatMap(count => count <= minutes.length ? [{ kind, count, minute: minutes[count - 1] }] : []);
  const byDay = new Map<number, number[]>();
  for (const { manual, minute } of data.guilds) if (manual) byDay.set(Math.floor(minute / DAY), [...byDay.get(Math.floor(minute / DAY)) ?? [], minute]);
  return [
    ...reached("characters", characters, [1000, 5000, 10_000, 20_000, 30_000, 50_000, 75_000, 100_000]),
    ...reached("guilds", data.guilds.map(guild => guild.minute), [100, 200, 300, 400, 500, 750, 1000]),
    ...[...byDay.values()].flatMap(minutes => minutes.length >= 20 ? [{ kind: "manual" as const, count: minutes.length, minute: minutes[0] }] : []),
  ].sort((a, b) => a.minute - b.minute);
}

/** The guild at the end of the longest route from the start; the first one to get that far, null when no guild led to another. */
export function longestRoute(guilds: ForeverDiscoveryGuild[]): { guild: number; steps: number } | null {
  const steps: number[] = [];
  let best: { guild: number; steps: number } | null = null;
  guilds.forEach(({ from }, guild) => {
    steps[guild] = from === null || from === START ? 1 : steps[from] + 1;
    if (steps[guild] > (best?.steps ?? 1)) best = { guild, steps: steps[guild] };
  });
  return best;
}
