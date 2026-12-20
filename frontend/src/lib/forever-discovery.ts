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

const START_SPACING = 2.2;
const GUILD_GAP = 8;
const LINK = 20;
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

/**
 * Places every guild near the one that led to it. Guilds that led nowhere pack around the middle, the rest start
 * outside them so their branches have room to grow outwards. Guilds without any connection fill the free space
 * between the branches. The same data always gives the same picture.
 */
export function layoutDiscovery(data: ForeverDiscovery): { start: DiscoveryCircle; guilds: DiscoveryCircle[]; extent: number } {
  const { guilds } = data, { children } = discoveryBranches(guilds);
  const start = { x: 0, y: 0, radius: circleRadius(data.start.length, true) };
  const radii = guilds.map(guild => circleRadius(guild.members.length));
  const space = guilds.map(() => 0);
  for (let index = guilds.length - 1; index >= 0; index--) space[index] = Math.max(radii[index] * 2 + GUILD_GAP, children[index].reduce((sum, child) => sum + space[child], 0));

  const isRoot = (index: number) => guilds[index].from === null || guilds[index].from === START;
  const roots = guilds.flatMap((_, index) => isRoot(index) ? [index] : []);
  const inner = roots.filter(index => guilds[index].from === START && !children[index].length);
  const outer = roots.filter(index => children[index].length);
  const loose = roots.filter(index => guilds[index].from === null && !children[index].length);
  const connected = guilds.flatMap((_, index) => loose.includes(index) ? [] : [index]);
  const packed = Math.sqrt(start.radius ** 2 + inner.reduce((sum, index) => sum + (radii[index] + GUILD_GAP / 2) ** 2, 0) / .72);

  const angles = guilds.map(() => 0), rest = guilds.map(() => 0);
  inner.forEach((index, order) => {
    angles[index] = order * GOLDEN_ANGLE;
    rest[index] = start.radius + (packed - start.radius) * Math.sqrt((order + .5) / inner.length);
  });
  const around = outer.reduce((sum, index) => sum + space[index], 0);
  let turn = 0;
  for (const index of outer) {
    angles[index] = (turn + space[index] / 2) / around * Math.PI * 2;
    turn += space[index];
    rest[index] = packed + radii[index] + LINK;
  }
  const circles: DiscoveryCircle[] = guilds.map((_, index) => ({ x: 0, y: 0, radius: radii[index] }));
  guilds.forEach((guild, index) => {
    const circle = circles[index];
    if (isRoot(index)) { circle.x = Math.cos(angles[index]) * rest[index]; circle.y = Math.sin(angles[index]) * rest[index]; return; }
    // Children fan out away from the middle.
    const parent = circles[guild.from!], siblings = children[guild.from!];
    const spread = Math.min(Math.PI * 1.1, .7 * (siblings.length - 1));
    angles[index] = angles[guild.from!] + (siblings.length > 1 ? (siblings.indexOf(index) / (siblings.length - 1) - .5) * spread : 0);
    rest[index] = parent.radius + circle.radius + LINK;
    circle.x = parent.x + Math.cos(angles[index]) * rest[index]; circle.y = parent.y + Math.sin(angles[index]) * rest[index];
  });

  const separate = (strength: number) => {
    for (let a = 0; a < connected.length; a++) {
      const first = circles[connected[a]], clear = start.radius + first.radius + GUILD_GAP, distance = Math.hypot(first.x, first.y) || 1;
      if (distance < clear) { first.x *= clear / distance; first.y *= clear / distance; }
      for (let b = a + 1; b < connected.length; b++) {
        const second = circles[connected[b]], dx = second.x - first.x, dy = second.y - first.y, gap = first.radius + second.radius + GUILD_GAP;
        if (Math.abs(dx) >= gap || Math.abs(dy) >= gap) continue;
        const length = Math.hypot(dx, dy) || .01;
        if (length >= gap) continue;
        const push = (gap - length) / length / 2 * strength;
        first.x -= dx * push; first.y -= dy * push; second.x += dx * push; second.y += dy * push;
      }
    }
  };
  for (let step = 0; step < 260; step++) {
    for (const index of connected) {
      const circle = circles[index], parent = isRoot(index) ? start : circles[guilds[index].from!];
      const dx = circle.x - parent.x, dy = circle.y - parent.y, length = Math.hypot(dx, dy) || .01;
      const pull = (rest[index] - length) / length * .08;
      circle.x += dx * pull; circle.y += dy * pull;
      if (parent !== start) { parent.x -= dx * pull * .3; parent.y -= dy * pull * .3; }
    }
    separate(.8);
  }
  for (let step = 0; step < 60; step++) separate(1);

  const placed = connected.map(index => circles[index]);
  loose.forEach((index, order) => {
    const circle = circles[index];
    for (let step = 0; ; step++) {
      const distance = packed + circle.radius + step * .5, angle = (order + step) * GOLDEN_ANGLE;
      circle.x = Math.cos(angle) * distance; circle.y = Math.sin(angle) * distance;
      if (placed.every(other => Math.hypot(other.x - circle.x, other.y - circle.y) >= other.radius + circle.radius + GUILD_GAP)) break;
    }
    placed.push(circle);
  });
  return { start, guilds: circles, extent: circles.reduce((max, circle) => Math.max(max, Math.hypot(circle.x, circle.y) + circle.radius), start.radius) };
}
