import { START, memberOffset, type DiscoveryLayout, type ForeverDiscovery } from "@/lib/forever-discovery";

// Everything on the map except its text is drawn by the graphics card: each star, line and circle knows when it was found, so a
// frame only sends the time and the camera. Times are seconds of playback, positions are layout units.

/** How long a line travels to a guild, a character flies to its place, and either glows. */
export const TRAVEL_SECONDS = .7, BURST_SECONDS = .45, GLOW_SECONDS = 1.2;
const MAX_RINGS = 16, LINE_STEPS = 28;
/** A star's radius for each pixel per layout unit, up to its largest. */
const STAR = .62, MAX_STAR = 14, MIN_STAR = .85;

export const starSize = (scale: number, start: boolean) => Math.max(MIN_STAR, Math.min(scale * STAR, MAX_STAR)) * (start ? 1.5 : 1);
export const ease = (value: number) => 1 - (1 - Math.min(1, Math.max(0, value))) ** 3;

const common = `#version 300 es
precision highp float;
uniform vec4 uView; // camera x and y, pixels per unit, device pixels per pixel
uniform vec2 uSize;
uniform float uNow;
const vec3 HORDE = vec3(.86, .36, .31), ALLIANCE = vec3(.36, .62, .95), NEUTRAL = vec3(.52, .59, .65), GOLD = vec3(1., .84, .5);
float ease(float value) { return 1. - pow(1. - clamp(value, 0., 1.), 3.); }
vec4 clip(vec2 pixel) { return vec4(pixel.x / uSize.x * 2., -pixel.y / uSize.y * 2., 0., 1.); }
vec2 onScreen(vec2 world) { return (world - uView.xy) * uView.z; }
vec3 factionColor(float faction) { return faction < .5 ? HORDE : faction < 1.5 ? ALLIANCE : NEUTRAL; }
`;

const background = {
  vertex: `${common}
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }`,
  // The ground the guilds stand on: a band for each ring, tinted by the faction whose side it is.
  fragment: `${common}
uniform float uRings[${MAX_RINGS}];
uniform int uRingCount;
uniform float uReach, uFront, uStart, uAllianceHalf, uDim;
out vec4 color;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 cell = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(cell), hash(cell + vec2(1, 0)), f.x), mix(hash(cell + vec2(0, 1)), hash(cell + 1.), f.x), f.y);
}
void main() {
  vec2 pixel = gl_FragCoord.xy / uView.w - uSize / 2.;
  vec2 world = vec2(pixel.x, -pixel.y) / uView.z + uView.xy;
  float distance = length(world), angle = abs(atan(world.y, world.x));
  float alliance = uAllianceHalf < 0. ? .5 : 1. - smoothstep(uAllianceHalf - .1, uAllianceHalf + .1, angle);
  vec3 tint = uAllianceHalf < 0. ? NEUTRAL : mix(HORDE, ALLIANCE, alliance);
  float inside = 1. - smoothstep(uReach - 2., uReach + 2., distance);
  float band = 0., line = 0.;
  for (int ring = 0; ring < uRingCount; ring++) {
    band += step(uRings[ring], distance);
    if (uRings[ring] <= uReach + .5) line = max(line, 1. - smoothstep(.4, 1.3, abs(distance - uRings[ring]) * uView.z));
  }
  float cloud = noise(world * .012) * .65 + noise(world * .035 + 7.) * .35;
  float ground = (.05 + mod(band, 2.) * .035) * (.35 + cloud * 1.3) * inside;
  float front = uFront * (exp(-abs(distance - uReach) * uView.z / 5.) * .4 + inside * exp(-(uReach - distance) / 16.) * .1);
  float heart = exp(-max(0., distance - uStart) / (uStart * .8)) * .3;
  vec3 light = tint * ground + mix(tint, vec3(1), .35) * line * .24 + GOLD * (front + heart);
  color = vec4(light, max(light.r, max(light.g, light.b))) * uDim;
}`,
};

const links = {
  vertex: `${common}
uniform float uPass; // 0: ordinary lines, 1: the ones of the selection
layout(location = 0) in vec4 aFrom;  // first two points of the curve
layout(location = 1) in vec4 aTo;    // last two
layout(location = 2) in vec4 aInfo;  // when the guild was found, faction, probable, length
layout(location = 3) in vec3 aHead;
layout(location = 4) in float aState; // 0: ordinary, .5: a guild found through the selection, 1: the route to it
out float vAlong, vSide, vProgress, vLength, vProbable, vState, vHalf;
out vec3 vColor, vHead;
void main() {
  float along = float(gl_VertexID / 2) / ${LINE_STEPS}., side = gl_VertexID % 2 == 0 ? -1. : 1., rest = 1. - along;
  vec2 a = onScreen(aFrom.xy), b = onScreen(aFrom.zw), c = onScreen(aTo.xy), d = onScreen(aTo.zw);
  vec2 point = rest * rest * rest * a + 3. * rest * rest * along * b + 3. * rest * along * along * c + along * along * along * d;
  vec2 slope = 3. * rest * rest * (b - a) + 6. * rest * along * (c - b) + 3. * along * along * (d - c);
  // The line reaches a guild at the moment it was found.
  vProgress = ease((uNow - aInfo.x) / ${TRAVEL_SECONDS} + 1.);
  bool chosen = aState > .25;
  float width = chosen ? mix(1.8, 3., step(.75, aState)) : clamp(uView.z * .6, .9, 2.2);
  vHalf = width / 2. + (vProgress < 1. || chosen ? 5. : 1.);
  vSide = side * vHalf; vAlong = along; vLength = aInfo.w * uView.z; vProbable = aInfo.z; vState = aState; vHead = aHead;
  vColor = factionColor(aInfo.y);
  gl_Position = clip(point + normalize(vec2(-slope.y, slope.x) + 1e-5) * vSide);
  if (vProgress <= 0. || chosen != (uPass > .5)) gl_Position = vec4(2, 2, 2, 1);
}`,
  fragment: `${common}
uniform float uTime, uDim;
in float vAlong, vSide, vProgress, vLength, vProbable, vState, vHalf;
in vec3 vColor, vHead;
out vec4 color;
void main() {
  if (vAlong > vProgress) discard;
  bool chosen = vState > .25;
  float width = chosen ? mix(1.8, 3., step(.75, vState)) : clamp(uView.z * .6, .9, 2.2), off = abs(vSide);
  float core = 1. - smoothstep(width / 2. - .5, width / 2. + .5, off);
  if (vProbable > .5) core *= smoothstep(.0, .12, abs(fract(vAlong * vLength / 11.) - .5) - .18);
  vec3 body = chosen ? GOLD : mix(vColor, vec3(1), .25);
  float strength = chosen ? mix(.7, 1., step(.75, vState)) : .3 + .35 * vAlong;
  vec4 light = vec4(body, 1.) * core * strength;
  // Light runs along the chosen lines in the direction things were found.
  if (chosen && uTime >= 0.) {
    float pulse = pow(fract(vAlong * vLength / 150. - uTime * .55), 10.);
    pulse = max(pulse, 0.) * exp(-off * off / 7.);
    light += vec4(GOLD, .4) * pulse * .9;
  }
  if (vProgress < 1.) {
    float behind = (vProgress - vAlong) * vLength;
    light += vec4(mix(vHead, vec3(1), .4), .6) * exp(-behind / 26.) * exp(-off * off / 5.);
  }
  color = light * (chosen ? 1. : uDim);
}`,
};

const circles = {
  vertex: `${common}
layout(location = 0) in vec2 aCentre;
layout(location = 1) in vec3 aStyle; // faction, kind (0: found, 1: added by hand, 2: unknown origin, 3: the start), when it was found
layout(location = 2) in vec3 aLive;  // radius so far, how lit it is, selected
out vec2 vOffset;
out float vRadius, vLit, vSelected, vKind, vAge;
out vec3 vFaction;
void main() {
  vRadius = aLive.x * uView.z; vLit = aLive.y; vSelected = aLive.z; vKind = aStyle.y; vAge = uNow - aStyle.z;
  vFaction = vKind > 2.5 ? GOLD : factionColor(aStyle.x);
  float reach = vRadius + 6. + max(vRadius * .7, vAge < 1. ? 24. + vRadius : 0.);
  vOffset = vec2(gl_VertexID % 2 == 0 ? -1. : 1., gl_VertexID < 2 ? -1. : 1.) * reach;
  gl_Position = vAge < 0. ? vec4(2, 2, 2, 1) : clip(onScreen(aCentre) + vOffset);
}`,
  fragment: `${common}
in vec2 vOffset;
in float vRadius, vLit, vSelected, vKind, vAge;
in vec3 vFaction;
out vec4 color;
void main() {
  float distance = length(vOffset), edge = distance - vRadius;
  float disc = 1. - smoothstep(-.6, .6, edge);
  vec3 ground = mix(vec3(.03, .07, .1), vFaction, .13);
  vec4 light = vec4(ground, 1.) * disc * .9;
  float width = vSelected > .5 ? 2.6 : vKind > 2.5 ? 1.8 : vKind > .5 && vKind < 1.5 ? 1.5 : 1.;
  float rim = 1. - smoothstep(width / 2. - .4, width / 2. + .6, abs(edge));
  // A dash pattern only reads as one on a circle of some size.
  if (vKind > 1.5 && vKind < 2.5 && vRadius > 5.) {
    float dashes = floor(vRadius * 6.283 / 8.);
    rim *= smoothstep(-.1, .1, abs(fract(atan(vOffset.y, vOffset.x) / 6.2832 * dashes) - .5) - .22);
  }
  vec3 line = vSelected > .5 || vKind > 2.5 || (vKind > .5 && vKind < 1.5) ? GOLD : mix(vFaction, vec3(1), .12);
  light = mix(light, vec4(line, 1.), rim * .95);
  float halo = edge > 0. ? exp(-edge / clamp(vRadius * .28, 3., 18.)) * .3 : 0.;
  light += vec4(line, .2) * halo * (1. - rim);
  if (vAge < 1.) {
    float wave = vRadius + ease(vAge) * (16. + vRadius * .8), fade = (1. - vAge) * (1. - vAge);
    light += vec4(mix(vFaction, vec3(1), .5), .3) * fade * exp(-pow(distance - wave, 2.) / 6.) * .8;
  }
  color = light * vLit;
}`,
};

const stars = {
  vertex: `${common}
uniform float uMix, uFiltered;
layout(location = 0) in vec4 aPlace; // centre of its circle, offset from it
layout(location = 1) in vec2 aInfo;  // when it was found, 1 for a starting character
layout(location = 2) in vec3 aColor;
layout(location = 3) in vec2 aLit;   // before and after the last change of selection
out vec3 vColor;
out float vRadius, vFresh, vLit, vReach, vGlow;
void main() {
  float age = uNow - aInfo.x;
  vFresh = max(0., 1. - age / ${GLOW_SECONDS}); vColor = aColor; vLit = mix(aLit.x, aLit.y, uMix);
  vRadius = clamp(uView.z * ${STAR}, ${MIN_STAR}, ${MAX_STAR}.) * (aInfo.y > .5 ? 1.5 : 1.) * (1. + vFresh * .6);
  // From afar the characters of a chosen class would be lost among the rest.
  vRadius *= 1. + uFiltered * smoothstep(.5, 1., vLit) * .9 * (1. - smoothstep(2., 6., uView.z));
  // Stars only have room to glow once they are apart.
  vGlow = smoothstep(2.5, 9., uView.z) * (.3 + vFresh * .5);
  vReach = vRadius * (vGlow > 0. ? 2.6 : 1.) + 1.;
  gl_PointSize = vReach * 2. * uView.w;
  gl_Position = age < 0. ? vec4(2, 2, 2, 1) : clip(onScreen(aPlace.xy + aPlace.zw * ease(age / ${BURST_SECONDS})));
}`,
  fragment: `${common}
in vec3 vColor;
in float vRadius, vFresh, vLit, vReach, vGlow;
out vec4 color;
void main() {
  float distance = length(gl_PointCoord - .5) * 2. * vReach;
  float core = 1. - smoothstep(vRadius - .6, vRadius + .6, distance);
  float glow = vGlow * exp(-distance * distance / (vRadius * vRadius * 1.6)) * (1. - smoothstep(vReach * .7, vReach, distance));
  float shine = max(0., 1. - distance / vRadius);
  vec3 body = mix(vColor, vec3(1), clamp(vFresh * .6 + shine * shine * .35, 0., 1.));
  color = vec4(body * core + vColor * glow * (1. - core), core) * vLit;
}`,
};

function compile(gl: WebGL2RenderingContext, source: { vertex: string; fragment: string }) {
  const program = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, source.vertex], [gl.FRAGMENT_SHADER, source.fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, text); gl.compileShader(shader); gl.attachShader(program, shader); gl.deleteShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? "Shader failed");
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program) ?? "Program failed");
  const locations = new Map<string, WebGLUniformLocation | null>();
  return { program, uniform: (name: string) => {
    if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
    return locations.get(name)!;
  } };
}

const rgb = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255);
const factionIndex = (faction: string | null) => faction === "Horde" ? 0 : faction === "Alliance" ? 1 : 2;

/** The curve from a character to the guild it led to: it leaves outwards and arrives from the middle's side. */
function linkCurve(from: { x: number; y: number }, parent: { x: number; y: number }, to: { x: number; y: number }) {
  const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy) || 1;
  const bend = (x: number, y: number) => {
    const out = Math.hypot(x, y) || 1, bx = x / out + dx / length * 1.4, by = y / out + dy / length * 1.4, size = Math.hypot(bx, by) || 1;
    return { x: bx / size * length * .33, y: by / size * length * .33 };
  };
  const leave = parent.x || parent.y ? bend(parent.x, parent.y) : bend(to.x, to.y), arrive = bend(to.x, to.y);
  return { points: [from.x, from.y, from.x + leave.x, from.y + leave.y, to.x - arrive.x, to.y - arrive.y, to.x, to.y], length: length * 1.03 };
}

export type DiscoveryFrame = {
  width: number; height: number; ratio: number; camera: { x: number; y: number; scale: number };
  second: number;
  /** How far out the history has grown, and how brightly that edge glows. */
  reach: number; front: number;
  /** Seconds that move the light on the selected lines; negative keeps it off. */
  time: number;
  /** 0 to 1 since the last change of `lit`. */
  mix: number;
  /** Something is selected, so the rest steps back. */
  dimmed: number;
  /** Only the characters of one class are lit. */
  filtered: boolean;
  /** Radius, light and selection of each circle, the start first. */
  circles: Float32Array<ArrayBuffer>;
};

type Options = {
  data: ForeverDiscovery; layout: DiscoveryLayout;
  /** When the guilds and their members were found, in seconds of playback. Members are listed start first, then guild by guild. */
  guildSeconds: Float32Array; memberSeconds: Float32Array[];
  classColors: string[];
};

export function createDiscoveryRenderer(gl: WebGL2RenderingContext, { data, layout, guildSeconds, memberSeconds, classColors }: Options) {
  const { guilds, start } = data, groups = [start, ...guilds.map(guild => guild.members)], palette = classColors.map(rgb);
  const programs = { background: compile(gl, background), links: compile(gl, links), circles: compile(gl, circles), stars: compile(gl, stars) };
  const buffers: WebGLBuffer[] = [], arrays: WebGLVertexArrayObject[] = [];
  const vertexArray = () => { const array = gl.createVertexArray(); arrays.push(array); gl.bindVertexArray(array); return array; };
  /** Fills a buffer and describes the attributes packed in it, one after another. */
  const attributes = (values: AllowSharedBufferSource, sizes: number[], first: number, { perInstance = false, bytes = false, changing = false } = {}) => {
    const buffer = gl.createBuffer(), unit = bytes ? 1 : 4, stride = sizes.reduce((sum, size) => sum + size, 0) * unit;
    buffers.push(buffer);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, values, changing ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    let offset = 0;
    sizes.forEach((size, index) => {
      gl.enableVertexAttribArray(first + index);
      gl.vertexAttribPointer(first + index, size, bytes ? gl.UNSIGNED_BYTE : gl.FLOAT, bytes, stride, offset);
      if (perInstance) gl.vertexAttribDivisor(first + index, 1);
      offset += size * unit;
    });
    return buffer;
  };

  const linked = guilds.flatMap(({ from, manual }, index) => from === null || manual ? [] : [index]);
  const linkArray = vertexArray();
  attributes(new Float32Array(linked.flatMap(index => {
    const { from, by, likely, faction } = guilds[index], parent = from === START ? layout.start : layout.guilds[from!];
    const offset = by === null ? { x: 0, y: 0 } : memberOffset(by, from === START);
    const { points, length } = linkCurve({ x: parent.x + offset.x, y: parent.y + offset.y }, parent, layout.guilds[index]);
    const finder = by === null ? -1 : groups[from! + 1][by][1];
    return [...points, guildSeconds[index], factionIndex(faction), likely ? 1 : 0, length, ...palette.at(finder)!];
  })), [4, 4, 4, 3], 0, { perInstance: true });
  const linkStates = attributes(new Float32Array(linked.length), [1], 4, { perInstance: true, changing: true });

  const circleArray = vertexArray();
  attributes(new Float32Array([layout.start.x, layout.start.y, 2, 3, -10,
    ...guilds.flatMap(({ faction, manual, from }, index) => [layout.guilds[index].x, layout.guilds[index].y, factionIndex(faction), manual ? 1 : from === null ? 2 : 0, guildSeconds[index]])]),
  [2, 3], 0, { perInstance: true });
  const circleStates = attributes(new Float32Array((guilds.length + 1) * 3), [3], 2, { perInstance: true, changing: true });

  const count = groups.reduce((sum, members) => sum + members.length, 0);
  const places = new Float32Array(count * 9);
  let at = 0;
  groups.forEach((members, group) => {
    const circle = group ? layout.guilds[group - 1] : layout.start;
    members.forEach(([, classIndex], member) => {
      const { x, y } = memberOffset(member, !group);
      places.set([circle.x, circle.y, x, y, memberSeconds[group][member], group ? 0 : 1, ...palette.at(classIndex)!], at);
      at += 9;
    });
  });
  const starArray = vertexArray();
  attributes(places, [4, 2, 3], 0);
  const lit = new Uint8Array(count * 2).fill(255);
  const starStates = attributes(lit, [2], 3, { bytes: true, changing: true });
  gl.bindVertexArray(null);

  const rings = new Float32Array(MAX_RINGS);
  rings.set(layout.rings.slice(0, MAX_RINGS).map(ring => ring.radius));
  const update = (buffer: WebGLBuffer, values: AllowSharedBufferSource) => { gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferSubData(gl.ARRAY_BUFFER, 0, values); };

  return {
    /** Which lines belong to the selection, by guild, and how brightly each star shines, from 0 to 255. */
    highlight(lines: (guild: number) => 0 | .5 | 1, brightness: (group: number, classIndex: number) => number) {
      update(linkStates, new Float32Array(linked.map(lines)));
      let star = 0;
      groups.forEach((members, group) => { for (const [, classIndex] of members) { lit[star] = lit[star + 1]; lit[star + 1] = brightness(group, classIndex); star += 2; } });
      update(starStates, lit);
    },
    draw({ width, height, ratio, camera, second, reach, front, time, mix, dimmed, filtered, circles: live }: DiscoveryFrame) {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const activate = ({ program, uniform }: ReturnType<typeof compile>) => {
        gl.useProgram(program);
        gl.uniform4f(uniform("uView"), camera.x, camera.y, camera.scale, ratio);
        gl.uniform2f(uniform("uSize"), width, height);
        gl.uniform1f(uniform("uNow"), second);
        return uniform;
      };
      let uniform = activate(programs.background);
      gl.uniform1fv(uniform("uRings"), rings); gl.uniform1i(uniform("uRingCount"), Math.min(MAX_RINGS, layout.rings.length));
      gl.uniform1f(uniform("uReach"), reach); gl.uniform1f(uniform("uFront"), front); gl.uniform1f(uniform("uStart"), layout.start.radius);
      gl.uniform1f(uniform("uAllianceHalf"), layout.allianceHalf ?? -1); gl.uniform1f(uniform("uDim"), 1 - dimmed * .35);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const drawLinks = (pass: number) => {
        uniform = activate(programs.links);
        gl.uniform1f(uniform("uPass"), pass); gl.uniform1f(uniform("uTime"), time); gl.uniform1f(uniform("uDim"), 1 - dimmed * .82);
        gl.bindVertexArray(linkArray); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (LINE_STEPS + 1) * 2, linked.length);
      };
      drawLinks(0);
      activate(programs.circles); update(circleStates, live);
      gl.bindVertexArray(circleArray); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, guilds.length + 1);
      // The selected route runs over the circles, from the very character that led onwards.
      drawLinks(1);
      uniform = activate(programs.stars);
      gl.uniform1f(uniform("uMix"), mix); gl.uniform1f(uniform("uFiltered"), filtered ? 1 : 0);
      gl.bindVertexArray(starArray); gl.drawArrays(gl.POINTS, 0, count);
      gl.bindVertexArray(null);
    },
    destroy() {
      buffers.forEach(buffer => gl.deleteBuffer(buffer)); arrays.forEach(array => gl.deleteVertexArray(array));
      Object.values(programs).forEach(({ program }) => gl.deleteProgram(program));
    },
  };
}
export type DiscoveryRenderer = ReturnType<typeof createDiscoveryRenderer>;
