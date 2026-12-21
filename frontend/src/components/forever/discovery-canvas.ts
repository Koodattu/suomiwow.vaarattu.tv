import { circleRadius, discoveryBranches, discoveryRoute, memberOffset, START, START_SPACING, type DiscoveryCircle, type DiscoveryLayout, type DiscoveryPlace, type ForeverDiscovery } from "@/lib/forever-discovery";
import { BURST_SECONDS, createDiscoveryRenderer, ease, starSize, type DiscoveryRenderer } from "./discovery-renderer";

const MAX_SCALE = 48;
/** Pixels per unit from which character names fit next to their dots. */
const NAMES_SCALE = 22;
const CAMERA_MS = 180, FADE_MS = 260;
/** Brightness, from 0 to 255, of the characters outside a selection or a class filter. */
const DIM_STAR = 34;
const colors = { manual: "#e3c27c", route: "#ffe3a0", text: "#eee9dc", quiet: "#9db2c3", halo: "#0a1620", glow: "#ffffff" };
/** Room kept clear around the picture for ring dates and names. */
const MARGIN = 14;
/** Pixels at the top that the counters cover. */
const COVERED = 80;

type Circle = { x: number; y: number; radius: number; lit: boolean };
type Options = {
  data: ForeverDiscovery; layout: DiscoveryLayout;
  /** Converts minutes of the history to seconds of playback and back. */
  clock: { second: (minute: number) => number; minute: (second: number) => number };
  /** One per class, then one for an unknown class. */
  classColors: string[]; startLabel: string;
  /** The dates on the rings and beside the pointer. */
  ringLabel: (minute: number) => string; dateLabel: (minute: number) => string;
  /** Moves the camera at once instead of gliding, and keeps lights from running along the lines. */
  still: boolean;
  onPick: (place: DiscoveryPlace | null) => void;
};

/**
 * Draws the discovery map and handles moving around it. Its owner sets the time and the selection. The picture itself is drawn
 * on `ground`; `canvas` lies over it with the names, and takes the pointer.
 */
export function createDiscoveryCanvas(ground: HTMLCanvasElement, canvas: HTMLCanvasElement,
  { data, layout, clock, classColors, startLabel, ringLabel, dateLabel, still, onPick }: Options) {
  const context = canvas.getContext("2d")!, gl = ground.getContext("webgl2", { antialias: false, depth: false })!;
  const { guilds } = data, { children } = discoveryBranches(guilds);
  const membersOf = (guild: number) => guild === START ? data.start : guilds[guild].members;
  const circleOf = (guild: number): DiscoveryCircle => guild === START ? layout.start : layout.guilds[guild];
  const nameOf = ({ guild, member }: DiscoveryPlace) => member !== null ? membersOf(guild)[member][0] : guild === START ? startLabel : guilds[guild].name;
  const dotAt = (guild: number, member: number) => {
    const circle = circleOf(guild), offset = memberOffset(member, guild === START);
    return { x: circle.x + offset.x, y: circle.y + offset.y };
  };

  const guildSeconds = Float32Array.from(guilds, guild => clock.second(guild.minute));
  const memberSeconds = [data.start, ...guilds.map(guild => guild.members)].map(members => Float32Array.from(members, ([, , minute]) => clock.second(minute)));
  const isFound = (guild: number) => guild === START || guildSeconds[guild] <= second;
  const countAt = (guild: number, at: number) => {
    const seconds = memberSeconds[guild + 1];
    let low = 0, high = seconds.length;
    while (low < high) { const middle = (low + high) >> 1; if (seconds[middle] <= at) low = middle + 1; else high = middle; }
    return low;
  };

  const rendererOptions = { data, layout, guildSeconds, memberSeconds, classColors };
  let renderer: DiscoveryRenderer | null = createDiscoveryRenderer(gl, rendererOptions);
  const live = new Float32Array((guilds.length + 1) * 3);
  const bySize = [START, ...guilds.map((_, index) => index).sort((a, b) => guilds[b].members.length - guilds[a].members.length)];

  let width = 0, height = 0, ratio = 1, frame = 0, drawnAt = 0, destroyed = false;
  let second = 0, playing = false, front = 0, dimmed = 0, fade = 1;
  let selected: DiscoveryPlace | null = null, hovered: DiscoveryPlace | null = null, cursor = { x: 0, y: 0 }, classFilter: number | null = null;
  let trail = trailOf(null);
  const camera = { x: 0, y: 0, scale: 1 };
  /** Where the camera is heading; "all" keeps everything found so far in view. */
  let target: typeof camera | "all" | null = "all";

  const invalidate = () => { if (!frame && !destroyed) frame = requestAnimationFrame(draw); };
  const toScreen = (x: number, y: number) => ({ x: (x - camera.x) * camera.scale + width / 2, y: (y - camera.y) * camera.scale + height / 2 });
  const toWorld = (x: number, y: number) => ({ x: (x - width / 2) / camera.scale + camera.x, y: (y - height / 2) / camera.scale + camera.y });
  const fit = (extent: number) => Math.min(width, height) / 2 / (extent + MARGIN);
  const reached = () => layout.reach(clock.minute(second));
  const everything = () => ({ x: 0, y: 0, scale: fit(Math.min(layout.extent, Math.max(layout.start.radius * 2.5, reached() + 24))) });

  /** The trail of a place: the route from the start to it, and every guild that lies behind it. */
  function trailOf(place: DiscoveryPlace | null) {
    const route = new Set(place && place.guild !== START ? discoveryRoute(guilds, place.guild) : []), led = new Set<number>();
    const follow = (index: number) => { led.add(index); children[index].forEach(follow); };
    if (place) guilds.forEach(({ from, by, manual }, index) => {
      if (from === place.guild && !manual && (place.member === null || by === place.member)) follow(index);
    });
    const circles = new Set(place ? [place.guild, ...route, ...led] : []);
    if ([...route].some(index => guilds[index].from === START && !guilds[index].manual)) circles.add(START);
    return { route, led, circles };
  }
  const isLit = (guild: number) => !selected || trail.circles.has(guild);

  function highlight() {
    renderer?.highlight(guild => trail.route.has(guild) ? 1 : trail.led.has(guild) ? .5 : 0, (group, classIndex) =>
      isLit(group - 1) && (classFilter === null || classIndex === classFilter) ? 255 : DIM_STAR);
    fade = still ? 1 : 0;
    invalidate();
  }

  function moveCamera(elapsed: number) {
    if (!target) return;
    const goal = target === "all" ? everything() : target;
    const share = still ? 1 : 1 - Math.exp(-elapsed / CAMERA_MS);
    camera.x += (goal.x - camera.x) * share; camera.y += (goal.y - camera.y) * share;
    camera.scale *= (goal.scale / camera.scale) ** share;
    if (Math.abs(goal.scale / camera.scale - 1) > .001 || Math.hypot(goal.x - camera.x, goal.y - camera.y) * camera.scale > .3) { invalidate(); return; }
    Object.assign(camera, goal);
    if (target !== "all") target = null;
  }

  /** A circle as far as it has grown: it follows its newest dots outwards. */
  function grownRadius(guild: number) {
    const start = guild === START, count = countAt(guild, second), before = circleRadius(countAt(guild, second - BURST_SECONDS), start);
    return count ? Math.max(before, circleRadius(count, start) * ease((second - memberSeconds[guild + 1][count - 1]) / BURST_SECONDS)) : before;
  }

  function draw(now: number) {
    frame = 0;
    if (!width || !height) return;
    const elapsed = Math.min(100, now - drawnAt); drawnAt = now;
    moveCamera(elapsed);
    const approach = (value: number, goal: number) => still || Math.abs(goal - value) < .01 ? goal : value + (goal - value) * (1 - Math.exp(-elapsed / FADE_MS * 2.5));
    fade = Math.min(1, fade + elapsed / FADE_MS); front = approach(front, playing ? 1 : 0); dimmed = approach(dimmed, selected ? 1 : 0);
    // The light on the selected lines keeps moving, everything else comes to rest.
    if (fade < 1 || front !== (playing ? 1 : 0) || dimmed !== (selected ? 1 : 0) || (!still && selected && trail.circles.size > 1)) invalidate();

    const shown = new Map<number, Circle>();
    for (let guild = START; guild < guilds.length; guild++) {
      const found = isFound(guild), at = (guild + 1) * 3, radius = found ? grownRadius(guild) : 0, lit = isLit(guild);
      live[at] = radius; live[at + 1] = lit ? 1 : 1 - .72 * dimmed; live[at + 2] = selected?.guild === guild ? 1 : 0;
      if (!found) continue;
      const circle = circleOf(guild), point = toScreen(circle.x, circle.y), reach = radius * camera.scale;
      if (point.x + reach > 0 && point.x - reach < width && point.y + reach > 0 && point.y - reach < height) shown.set(guild, { ...point, radius: reach, lit });
    }
    renderer?.draw({ width, height, ratio, camera, second, reach: reached(), front, time: still ? -1 : now / 1000 % 1000, mix: fade, dimmed, filtered: classFilter !== null, circles: live });

    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    if (selected && selected.member !== null) {
      const dot = dotAt(selected.guild, selected.member), point = toScreen(dot.x, dot.y);
      context.strokeStyle = colors.glow; context.lineWidth = 2;
      context.beginPath(); context.arc(point.x, point.y, starSize(camera.scale, selected.guild === START) + 4, 0, Math.PI * 2); context.stroke();
    }
    drawLabels(shown);
  }

  /** Names that fit without covering one another, the selection and the largest circles first. */
  function drawLabels(shown: ReadonlyMap<number, Circle>) {
    const taken: { left: number; right: number; top: number; bottom: number }[] = [];
    context.textAlign = "center"; context.textBaseline = "middle"; context.lineJoin = "round";
    context.strokeStyle = colors.halo; context.lineWidth = 4;
    const label = (text: string, centre: number, y: number, font: number, color: string, weight = 600) => {
      context.font = `${weight} ${font}px Arial, sans-serif`;
      const half = context.measureText(text).width / 2 + 3;
      const x = Math.min(width - half, Math.max(half, centre));
      const box = { left: x - half, right: x + half, top: y - font * .7, bottom: y + font * .7 };
      if (taken.some(other => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top)) return;
      taken.push(box);
      context.strokeText(text, x, y);
      context.fillStyle = color; context.fillText(text, x, y);
    };
    const size = starSize(camera.scale, false);
    if (hovered && shown.has(hovered.guild)) {
      const { guild, member } = hovered, foundAt = member !== null ? membersOf(guild)[member][2] : guild === START ? null : guilds[guild].minute;
      const y = Math.max(foundAt === null ? 12 : 29, cursor.y - 20);
      label(nameOf(hovered), cursor.x, foundAt === null ? y : y - 17, 14, colors.route);
      if (foundAt !== null) label(dateLabel(foundAt), cursor.x, y + 2, 12, colors.text, 400);
    }
    if (selected && selected.member !== null && shown.has(selected.guild)) {
      const dot = dotAt(selected.guild, selected.member), point = toScreen(dot.x, dot.y);
      label(nameOf(selected), point.x, point.y - size - 16, 14, colors.route);
    }
    const name = (guild: number) => {
      const circle = shown.get(guild);
      if (circle && (selected ? circle.lit : circle.radius >= 15)) label(nameOf({ guild, member: null }), circle.x, circle.y - circle.radius - 9,
        guild === START ? 14 : 12, guild === START ? colors.manual : trail.route.has(guild) ? colors.route : colors.text);
    };
    if (selected) [selected.guild, ...trail.route].forEach(name);
    // The ring ends on the date written on it.
    const middle = toScreen(0, 0);
    for (const ring of layout.rings) {
      const y = middle.y - ring.radius * camera.scale;
      if (ring.radius <= reached() + .5 && y > 0 && y < height && middle.x > 0 && middle.x < width) label(ringLabel(ring.minute), middle.x, Math.max(9, y), 11, colors.quiet, 400);
    }
    bySize.forEach(name);
    if (camera.scale < NAMES_SCALE) return;
    for (const [guild, circle] of shown) membersOf(guild).slice(0, countAt(guild, second)).forEach(([text, classIndex], member) => {
      if (classFilter !== null && classIndex !== classFilter) return;
      const offset = memberOffset(member, guild === START), x = circle.x + offset.x * camera.scale, y = circle.y + offset.y * camera.scale;
      if (x > 0 && x < width && y > 0 && y < height) label(text, x, y + size + 9, 11, colors.text);
    });
  }

  function placeAt(x: number, y: number): DiscoveryPlace | null {
    const point = toWorld(x, y), reach = 5 / camera.scale;
    for (let guild = START; guild < guilds.length; guild++) {
      if (!isFound(guild)) continue;
      const circle = circleOf(guild);
      if (Math.hypot(point.x - circle.x, point.y - circle.y) > grownRadius(guild) + reach) continue;
      const spacing = guild === START ? START_SPACING : 1;
      let member: number | null = null, best = spacing;
      // Dots can be told apart once they are a few pixels across.
      if (camera.scale * spacing >= 5) for (let index = countAt(guild, second) - 1; index >= 0; index--) {
        const dot = dotAt(guild, index), distance = Math.hypot(dot.x - point.x, dot.y - point.y);
        if (distance < best) { best = distance; member = index; }
      }
      return { guild, member };
    }
    return null;
  }

  function zoomAt(factor: number, x = width / 2, y = height / 2) {
    const before = toWorld(x, y);
    camera.scale = Math.min(MAX_SCALE, Math.max(fit(layout.extent) * .6, camera.scale * factor));
    const after = toWorld(x, y);
    camera.x += before.x - after.x; camera.y += before.y - after.y;
    target = null; invalidate();
  }

  const pointers = new Map<number, { x: number; y: number }>();
  let moved = 0;
  const position = (event: MouseEvent) => {
    const box = canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const listeners = new AbortController(), { signal } = listeners;
  canvas.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    if (!pointers.size) moved = 0;
    pointers.set(event.pointerId, position(event));
    canvas.setPointerCapture(event.pointerId);
  }, { signal });
  canvas.addEventListener("pointermove", event => {
    const point = position(event), previous = pointers.get(event.pointerId);
    if (!previous) {
      cursor = point; hovered = event.pointerType === "touch" ? null : placeAt(point.x, point.y);
      canvas.style.cursor = hovered ? "pointer" : "grab";
      invalidate();
      return;
    }
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    moved += Math.hypot(point.x - previous.x, point.y - previous.y);
    // A click may wobble a little; a drag then starts from where the pointer is.
    pointers.set(event.pointerId, point);
    if (moved < 5) return;
    hovered = null;
    if (other) zoomAt(Math.hypot(point.x - other.x, point.y - other.y) / (Math.hypot(previous.x - other.x, previous.y - other.y) || 1), other.x, other.y);
    else {
      camera.x -= (point.x - previous.x) / camera.scale; camera.y -= (point.y - previous.y) / camera.scale;
      target = null; canvas.style.cursor = "grabbing"; invalidate();
    }
  }, { signal });
  canvas.addEventListener("pointerup", event => {
    if (!pointers.delete(event.pointerId) || pointers.size) return;
    const point = position(event);
    canvas.style.cursor = "grab";
    if (moved < 5) onPick(placeAt(point.x, point.y));
  }, { signal });
  canvas.addEventListener("pointercancel", event => { pointers.delete(event.pointerId); }, { signal });
  canvas.addEventListener("pointerleave", () => { if (hovered) { hovered = null; invalidate(); } }, { signal });
  canvas.addEventListener("wheel", event => {
    event.preventDefault();
    const point = position(event);
    zoomAt(Math.exp(-event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? .05 : .0015)), point.x, point.y);
  }, { signal, passive: false });

  const measure = () => {
    const first = !width;
    ratio = Math.min(2, window.devicePixelRatio || 1); width = canvas.clientWidth; height = canvas.clientHeight;
    for (const layer of [ground, canvas]) { layer.width = Math.round(width * ratio); layer.height = Math.round(height * ratio); }
    if (first) Object.assign(camera, everything());
    invalidate();
  };
  // Measured at once as well, so that the owner can point the camera somewhere straight away.
  measure();
  const resize = new ResizeObserver(measure);
  resize.observe(canvas);

  // The browser may take the graphics card away, from a tab left in the background for one, and give it back later.
  ground.addEventListener("webglcontextlost", event => { event.preventDefault(); renderer = null; }, { signal });
  ground.addEventListener("webglcontextrestored", () => { renderer = createDiscoveryRenderer(gl, rendererOptions); highlight(); }, { signal });

  /** Brings these circles into view. */
  const frameCircles = (guildsInView: Iterable<number>) => {
    const circles = [...guildsInView].map(circleOf);
    const left = Math.min(...circles.map(circle => circle.x - circle.radius)), right = Math.max(...circles.map(circle => circle.x + circle.radius));
    const top = Math.min(...circles.map(circle => circle.y - circle.radius)), bottom = Math.max(...circles.map(circle => circle.y + circle.radius));
    const scale = Math.min(MAX_SCALE / 4, width / (right - left + 30), Math.max(height / 2, height - COVERED) / (bottom - top + 30));
    target = { x: (left + right) / 2, y: (top + bottom) / 2 - Math.min(height / 2, COVERED) / 2 / scale, scale };
    invalidate();
  };

  return {
    /** Seconds of playback, and whether they are running. */
    setTime(value: number, running: boolean) { second = value; playing = running; invalidate(); },
    select(place: DiscoveryPlace | null) { selected = place; trail = trailOf(place); hovered = null; highlight(); },
    /** Lights only the characters of this class; null lights them all. */
    filter(classIndex: number | null) { classFilter = classIndex; highlight(); },
    /** Brings the whole trail of a place into view. */
    focus(place: DiscoveryPlace) { frameCircles(trailOf(place).circles); },
    /** Brings a guild and the one that led to it into view, or a character's guild alone. */
    focusStep({ guild, member }: DiscoveryPlace) {
      const from = guild === START || member !== null || guilds[guild].manual ? null : guilds[guild].from;
      frameCircles(from === null ? [guild] : [from, guild]);
    },
    zoom(factor: number) { zoomAt(factor); },
    showAll() { target = "all"; invalidate(); },
    destroy() { destroyed = true; cancelAnimationFrame(frame); resize.disconnect(); listeners.abort(); renderer?.destroy(); renderer = null; },
  };
}
export type DiscoveryCanvas = ReturnType<typeof createDiscoveryCanvas>;
