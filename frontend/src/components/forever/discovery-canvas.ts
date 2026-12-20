import { circleRadius, discoveryRoute, foundBy, memberOffset, START, type DiscoveryCircle, type DiscoveryPlace, type ForeverDiscovery, type layoutDiscovery } from "@/lib/forever-discovery";

/** How long the whole history takes to play. Every movement below is a share of it, so scrubbing shows the same as playing. */
export const PLAY_SECONDS = 24;
const TRAVEL_SECONDS = .5, BURST_SECONDS = .35, GLOW_SECONDS = 1;
/** Time after the last discovery until its dots have settled. */
export const SETTLE_SECONDS = GLOW_SECONDS;

const MAX_SCALE = 48;
/** Pixels per unit from which character names fit next to their dots. */
const NAMES_SCALE = 22;
const CAMERA_MS = 180;
const colors = { found: "#6cc8ef", manual: "#d7b875", unknown: "#8496a5", fill: "#10283a", startFill: "#33291a", line: "#9c8a5e", manualLine: "#33495b",
  route: "#ffe3a0", text: "#eee9dc", halo: "#0a1620", glow: "#ffffff" };

const ease = (value: number) => 1 - (1 - Math.min(1, Math.max(0, value))) ** 3;

type Circle = { x: number; y: number; radius: number; lit: boolean };
type Options = {
  data: ForeverDiscovery; layout: ReturnType<typeof layoutDiscovery>;
  /** Minutes from the first discovery to the last. */
  span: number;
  /** One per class, then one for an unknown class. */
  classColors: string[]; startLabel: string;
  /** Moves the camera at once instead of gliding. */
  still: boolean;
  onPick: (place: DiscoveryPlace | null) => void;
};

/** Draws the discovery map and handles moving around it. Its owner sets the time and the selection. */
export function createDiscoveryCanvas(canvas: HTMLCanvasElement, { data, layout, span, classColors, startLabel, still, onPick }: Options) {
  const context = canvas.getContext("2d")!;
  const { guilds } = data;
  const travel = TRAVEL_SECONDS * span / PLAY_SECONDS, burst = BURST_SECONDS * span / PLAY_SECONDS, glow = GLOW_SECONDS * span / PLAY_SECONDS;
  const membersOf = (guild: number) => guild === START ? data.start : guilds[guild].members;
  const circleOf = (guild: number): DiscoveryCircle => guild === START ? layout.start : layout.guilds[guild];
  const nameOf = ({ guild, member }: DiscoveryPlace) => member !== null ? membersOf(guild)[member][0] : guild === START ? startLabel : guilds[guild].name;
  const dotAt = (guild: number, member: number) => {
    const circle = circleOf(guild), offset = memberOffset(member, guild === START);
    return { x: circle.x + offset.x, y: circle.y + offset.y };
  };

  // One list per colour, so a frame changes the fill only a few times for tens of thousands of dots.
  const dots = classColors.map(() => [] as { guild: number; x: number; y: number; minute: number }[]);
  for (let guild = START; guild < guilds.length; guild++) {
    membersOf(guild).forEach(([, classIndex, minute], member) => {
      dots[classIndex < 0 ? classColors.length - 1 : classIndex].push({ guild, minute, ...memberOffset(member, guild === START) });
    });
  }
  const bySize = [START, ...guilds.map((_, index) => index).sort((a, b) => guilds[b].members.length - guilds[a].members.length)];

  let width = 0, height = 0, ratio = 1, frame = 0, drawnAt = 0, destroyed = false;
  let minute = 0, selected: DiscoveryPlace | null = null, hovered: DiscoveryPlace | null = null, cursor = { x: 0, y: 0 };
  let trail = trailOf(null);
  const camera = { x: 0, y: 0, scale: 1 };
  /** Where the camera is heading; "all" keeps everything found so far in view. */
  let target: typeof camera | "all" | null = "all";

  const invalidate = () => { if (!frame && !destroyed) frame = requestAnimationFrame(draw); };
  const toScreen = (x: number, y: number) => ({ x: (x - camera.x) * camera.scale + width / 2, y: (y - camera.y) * camera.scale + height / 2 });
  const toWorld = (x: number, y: number) => ({ x: (x - width / 2) / camera.scale + camera.x, y: (y - height / 2) / camera.scale + camera.y });
  const fit = (extent: number) => Math.min(width, height) / 2 / (extent + 14);

  function everything() {
    let extent = layout.start.radius * 2;
    layout.guilds.forEach((circle, index) => {
      if (guilds[index].minute <= minute) extent = Math.max(extent, Math.hypot(circle.x, circle.y) + circle.radius);
    });
    return { x: 0, y: 0, scale: fit(extent) };
  }

  /** The trail of a place: the route from the start to it, and the guilds found through it. */
  function trailOf(place: DiscoveryPlace | null) {
    const route = new Set(place && place.guild !== START ? discoveryRoute(guilds, place.guild) : []);
    const led = new Set(place ? guilds.flatMap(({ from, by, manual }, index) =>
      from === place.guild && !manual && (place.member === null || by === place.member) ? [index] : []) : []);
    const circles = new Set(place ? [place.guild, ...route, ...led] : []);
    if ([...route].some(index => guilds[index].from === START)) circles.add(START);
    return { route, led, circles };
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
    const members = membersOf(guild), start = guild === START, count = foundBy(members, minute);
    const before = circleRadius(foundBy(members, minute - burst), start);
    return count ? Math.max(before, circleRadius(count, start) * ease((minute - members[count - 1][2]) / burst)) : before;
  }

  function draw(now: number) {
    frame = 0;
    if (!width || !height) return;
    moveCamera(Math.min(100, now - drawnAt)); drawnAt = now;
    const { scale } = camera;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);

    const { route, led, circles } = trail;
    const emphasized = (index: number) => route.has(index) || led.has(index);
    const shown = new Map<number, Circle>();
    for (let guild = START; guild < guilds.length; guild++) {
      if (guild !== START && guilds[guild].minute > minute) continue;
      const circle = circleOf(guild), point = toScreen(circle.x, circle.y), radius = grownRadius(guild) * scale;
      if (point.x + radius > 0 && point.x - radius < width && point.y + radius > 0 && point.y - radius < height) shown.set(guild, { ...point, radius, lit: !selected || circles.has(guild) });
    }

    const travellers: { x: number; y: number; color: string }[] = [];
    const drawLine = (index: number, emphasis: boolean) => {
      const { from, by, manual, likely, minute: foundAt } = guilds[index];
      if (from === null) return;
      // The line reaches a guild at the moment it was found.
      const progress = ease((minute - foundAt) / travel + 1);
      if (progress <= 0) return;
      const origin = by !== null ? dotAt(from, by) : circleOf(from), goal = layout.guilds[index];
      const a = toScreen(origin.x, origin.y), b = toScreen(origin.x + (goal.x - origin.x) * progress, origin.y + (goal.y - origin.y) * progress);
      if (Math.max(a.x, b.x) < 0 || Math.min(a.x, b.x) > width || Math.max(a.y, b.y) < 0 || Math.min(a.y, b.y) > height) return;
      context.strokeStyle = emphasis ? colors.route : manual ? colors.manualLine : colors.line;
      context.lineWidth = emphasis ? 2.5 : manual ? .75 : 1.25;
      context.setLineDash(likely ? [5, 5] : []);
      context.beginPath(); context.moveTo(a.x, a.y); context.lineTo(b.x, b.y); context.stroke();
      if (progress < 1 && !manual) travellers.push({ ...b, color: by !== null ? classColors[membersOf(from)[by][1]] ?? colors.glow : colors.glow });
    };
    context.globalAlpha = selected ? .25 : 1;
    guilds.forEach((_, index) => { if (!emphasized(index)) drawLine(index, false); });

    context.globalAlpha = 1;
    for (const [guild, circle] of shown) {
      context.fillStyle = guild === START ? colors.startFill : colors.fill;
      context.beginPath(); context.arc(circle.x, circle.y, circle.radius, 0, Math.PI * 2); context.fill();
    }
    // The selected route runs over the circles, from the very character that led onwards.
    guilds.forEach((_, index) => {
      if (!emphasized(index)) return;
      context.globalAlpha = route.has(index) ? 1 : .6;
      drawLine(index, true);
    });

    const size = Math.max(.8, Math.min(scale * .62, 14));
    const drawDot = (x: number, y: number, radius: number) => {
      if (radius < 2) { context.fillRect(x - radius, y - radius, radius * 2, radius * 2); return; }
      context.beginPath(); context.arc(x, y, radius, 0, Math.PI * 2); context.fill();
    };
    const fresh: { x: number; y: number; strength: number }[] = [];
    for (const lit of selected ? [false, true] : [true]) {
      context.globalAlpha = lit ? 1 : .22;
      dots.forEach((list, color) => {
        context.fillStyle = classColors[color];
        for (const dot of list) {
          const age = minute - dot.minute;
          if (age < 0) continue;
          const circle = shown.get(dot.guild);
          if (!circle || circle.lit !== lit) continue;
          const out = age >= burst ? scale : scale * ease(age / burst);
          const x = circle.x + dot.x * out, y = circle.y + dot.y * out;
          drawDot(x, y, dot.guild === START ? size * 1.5 : size);
          if (lit && age < glow) fresh.push({ x, y, strength: 1 - age / glow });
        }
      });
    }
    context.fillStyle = colors.glow;
    for (const dot of fresh) { context.globalAlpha = dot.strength * .85; drawDot(dot.x, dot.y, size + .6); }

    for (const [guild, circle] of shown) {
      const unknown = guild !== START && guilds[guild].from === null;
      context.globalAlpha = circle.lit ? 1 : .3;
      context.strokeStyle = guild === START || guilds[guild].manual ? colors.manual : unknown ? colors.unknown : colors.found;
      context.lineWidth = guild === selected?.guild ? 3 : guild === START ? 2 : 1;
      // A dash pattern only reads as one on a circle of some size.
      context.setLineDash(unknown && circle.radius > 6 ? [3, 4] : []);
      context.beginPath(); context.arc(circle.x, circle.y, circle.radius, 0, Math.PI * 2); context.stroke();
    }
    context.setLineDash([]); context.globalAlpha = 1;
    for (const traveller of travellers) { context.fillStyle = traveller.color; drawDot(traveller.x, traveller.y, 3.5); }
    if (selected && selected.member !== null) {
      const dot = dotAt(selected.guild, selected.member), point = toScreen(dot.x, dot.y);
      context.strokeStyle = colors.glow; context.lineWidth = 2;
      context.beginPath(); context.arc(point.x, point.y, size * (selected.guild === START ? 1.5 : 1) + 4, 0, Math.PI * 2); context.stroke();
    }
    drawLabels(shown, route, size);
  }

  /** Names that fit without covering one another, the selection and the largest circles first. */
  function drawLabels(shown: ReadonlyMap<number, Circle>, route: ReadonlySet<number>, size: number) {
    const taken: { left: number; right: number; top: number; bottom: number }[] = [];
    context.textAlign = "center"; context.textBaseline = "middle"; context.lineJoin = "round";
    context.strokeStyle = colors.halo; context.lineWidth = 4;
    const label = (text: string, centre: number, y: number, font: number, color: string) => {
      context.font = `600 ${font}px Arial, sans-serif`;
      const half = context.measureText(text).width / 2 + 3;
      const x = Math.min(width - half, Math.max(half, centre));
      const box = { left: x - half, right: x + half, top: y - font * .7, bottom: y + font * .7 };
      if (taken.some(other => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top)) return;
      taken.push(box);
      context.strokeText(text, x, y);
      context.fillStyle = color; context.fillText(text, x, y);
    };
    if (selected && selected.member !== null && shown.has(selected.guild)) {
      const dot = dotAt(selected.guild, selected.member), point = toScreen(dot.x, dot.y);
      label(nameOf(selected), point.x, point.y - size - 16, 14, colors.route);
    }
    if (hovered && shown.has(hovered.guild)) label(nameOf(hovered), cursor.x, Math.max(12, cursor.y - 20), 14, colors.route);
    for (const guild of new Set(selected ? [selected.guild, ...route, ...bySize] : bySize)) {
      const circle = shown.get(guild);
      if (!circle || (selected ? !circle.lit : circle.radius < 15)) continue;
      label(nameOf({ guild, member: null }), circle.x, circle.y - circle.radius - 9, guild === START ? 14 : 12, guild === START ? colors.manual : colors.text);
    }
    if (camera.scale < NAMES_SCALE) return;
    for (const [guild, circle] of shown) membersOf(guild).slice(0, foundBy(membersOf(guild), minute)).forEach(([name], member) => {
      const offset = memberOffset(member, guild === START), x = circle.x + offset.x * camera.scale, y = circle.y + offset.y * camera.scale;
      if (x > 0 && x < width && y > 0 && y < height) label(name, x, y + size + 9, 11, colors.text);
    });
  }

  function placeAt(x: number, y: number): DiscoveryPlace | null {
    const point = toWorld(x, y), reach = 5 / camera.scale;
    for (let guild = START; guild < guilds.length; guild++) {
      if (guild !== START && guilds[guild].minute > minute) continue;
      const circle = circleOf(guild);
      if (Math.hypot(point.x - circle.x, point.y - circle.y) > grownRadius(guild) + reach) continue;
      const spacing = guild === START ? 2.2 : 1;
      let member: number | null = null, best = spacing;
      // Dots can be told apart once they are a few pixels across.
      if (camera.scale * spacing >= 5) for (let index = foundBy(membersOf(guild), minute) - 1; index >= 0; index--) {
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

  const resize = new ResizeObserver(() => {
    const first = !width;
    ratio = Math.min(2, window.devicePixelRatio || 1); width = canvas.clientWidth; height = canvas.clientHeight;
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    if (first) Object.assign(camera, everything());
    invalidate();
  });
  resize.observe(canvas);

  return {
    setMinute(value: number) { minute = value; invalidate(); },
    select(place: DiscoveryPlace | null) { selected = place; trail = trailOf(place); hovered = null; invalidate(); },
    /** Brings the whole trail of a place into view. */
    focus(place: DiscoveryPlace) {
      const circles = [...trailOf(place).circles].map(circleOf);
      const left = Math.min(...circles.map(circle => circle.x - circle.radius)), right = Math.max(...circles.map(circle => circle.x + circle.radius));
      const top = Math.min(...circles.map(circle => circle.y - circle.radius)), bottom = Math.max(...circles.map(circle => circle.y + circle.radius));
      target = { x: (left + right) / 2, y: (top + bottom) / 2, scale: Math.min(MAX_SCALE / 4, width / (right - left + 20), height / (bottom - top + 20)) };
      invalidate();
    },
    zoom(factor: number) { zoomAt(factor); },
    showAll() { target = "all"; invalidate(); },
    destroy() { destroyed = true; cancelAnimationFrame(frame); resize.disconnect(); listeners.abort(); },
  };
}
export type DiscoveryCanvas = ReturnType<typeof createDiscoveryCanvas>;
