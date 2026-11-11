/**
 * The embed's core: the scene decoded and drawn as the viewer draws it at its defaults, turned by the viewer's trackball (`spec/library/embed.md`).
 *
 * Every number that decides the look is the viewer's own, imported: the `soft` lighting band, the default light, the cell's ink and the trackball. What only a feature needs is in `features/`.
 */
import { CELL_EDGE_COLOR, DEFAULT_LIGHT, LIGHTING_FLOOR } from "../settings/constants";
import { multiply, rotate, trackball } from "../viewer/quaternion";
import type { Data, Gesture, Vec3 } from "./api";

const api = cavitasEmbed;
const D: Data = typeof api.D === "string" ? JSON.parse(api.D) : api.D;
api.D = D;
const FLOOR = LIGHTING_FLOOR.soft;
const [right, up] = DEFAULT_LIGHT.map((degrees) => (degrees * Math.PI) / 180);
const LIGHT = [Math.sin(right) * Math.cos(up), Math.sin(up), Math.cos(right) * Math.cos(up)];
const EDGES = [[0, 1], [0, 2], [0, 4], [1, 3], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [4, 6], [5, 7], [6, 7]];

api.css = (text) => {
  const style = document.createElement("style");
  style.textContent = text;
  document.head.appendChild(style);
};
api.css("html,body{margin:0;height:100%;overflow:hidden;background:#fff}canvas{display:block;width:100%;height:100%;touch-action:none;cursor:grab;outline:none}");
api.icon = (path, size = 18, filled = false) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" ${filled ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2"'}><path d="${path}"/></svg>`;
const cv = document.getElementById("v") as HTMLCanvasElement;
const g = cv.getContext("2d")!;
Object.assign(api, {
  cv,
  framed: window.parent !== window,
  edge: {},
  fog: 0,
  bottom: 0,
  before: [],
  after: [],
  press: [],
  copies: [],
  q: [0, 0, 0, 1],
  Z: 1,
  O: [0, 0],
});

const bits = atob(D.p);
let at = 0;
api.read = (count) => {
  let value = 0;
  for (let i = 0; i < count; i++, at++) value = value * 2 + ((bits.charCodeAt(at >> 3) >> (7 - (at & 7))) & 1);
  return value;
};
const X: number[][] = [];
const E: number[] = [];
D.e.forEach((element, code) => {
  for (let i = 0; i < element[3]; i++) {
    E.push(code);
    X.push([0, 1, 2].map((axis) => D.o[axis] + api.read(D.b[axis]) * D.s[axis]));
  }
});
api.X = X;
api.E = E;
api.base = X.length;

api.lattice = (axis) => D.L.slice(3 * axis, 3 * axis + 3);
const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => [0, 1, 2].map((j) => D.O[j] + (n & 1) * D.L[j] + ((n >> 1) & 1) * D.L[3 + j] + (n >> 2) * D.L[6 + j]));
const C = [0, 1, 2].map((j) => (Math.min(...corners.map((p) => p[j])) + Math.max(...corners.map((p) => p[j]))) / 2);
const rgb = D.e.map((element) => [1, 3, 5].map((k) => parseInt(element[1].substr(k, 2), 16)));
let extentX = 1;
let extentY = 1;

function view(point: number[]): Vec3 {
  return rotate(api.q, [point[0] - C[0], point[1] - C[1], point[2] - C[2]]);
}
function screen(v: number[]): [number, number] {
  return [api.w / 2 + api.O[0] + api.s * v[0], (api.h - api.bottom) / 2 + api.O[1] - api.s * v[1]];
}
function lit(colour: number[], normal: number[], depth: number): number[] {
  const light = FLOOR + (1 - FLOOR) * Math.max(normal[0] * LIGHT[0] + normal[1] * LIGHT[1] + normal[2] * LIGHT[2], 0);
  const haze = 1 - Math.exp(-depth * depth);
  return colour.map((value) => Math.round(value * light * (1 - haze) + 255 * haze));
}
const sprites = rgb.map((colour) => {
  const size = 128;
  const sprite = document.createElement("canvas");
  sprite.width = sprite.height = size;
  const pen = sprite.getContext("2d")!;
  const image = pen.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const a = (x + 0.5) / 64 - 1;
      const b = 1 - (y + 0.5) / 64;
      const r = a * a + b * b;
      const o = 4 * (y * size + x);
      const shade = lit(colour, [a, b, Math.sqrt(Math.max(1 - r, 0))], 0);
      image.data[o] = shade[0];
      image.data[o + 1] = shade[1];
      image.data[o + 2] = shade[2];
      image.data[o + 3] = 255 * Math.min(Math.max((1 - Math.sqrt(r)) * 64, 0), 1);
    }
  }
  pen.putImageData(image, 0, 0);
  return sprite;
});

api.fit = () => {
  const seen = corners.map(view);
  extentX = Math.max(...seen.map((v) => v[0])) - Math.min(...seen.map((v) => v[0])) + 6;
  extentY = Math.max(...seen.map((v) => v[1])) - Math.min(...seen.map((v) => v[1])) + 6;
  api.Z = 1;
  api.O = [0, 0];
  api.draw();
};
api.look = (zAxis, yAxis) => {
  const z = unit(zAxis);
  const along = yAxis[0] * z[0] + yAxis[1] * z[1] + yAxis[2] * z[2];
  const y = unit([yAxis[0] - along * z[0], yAxis[1] - along * z[1], yAxis[2] - along * z[2]]);
  api.q = quaternionOf([cross(y, z), y, z]);
  api.fit();
};
api.zoomAt = (factor, x, y) => {
  const cx = api.w / 2;
  const cy = (api.h - api.bottom) / 2;
  api.Z *= factor;
  api.O = [x - cx - factor * (x - cx - api.O[0]), y - cy - factor * (y - cy - api.O[1])];
};
api.rollAt = (radians, x, y) => {
  const vx = (x - api.w / 2 - api.O[0]) / api.s;
  const vy = -(y - (api.h - api.bottom) / 2 - api.O[1]) / api.s;
  const c = Math.cos(radians);
  const n = Math.sin(radians);
  api.q = multiply([0, 0, Math.sin(radians / 2), Math.cos(radians / 2)], api.q);
  api.O = [api.O[0] + api.s * (vx - (c * vx - n * vy)), api.O[1] - api.s * (vy - (n * vx + c * vy))];
};

function centre(): number[] {
  const sum = [0, 0, 0];
  let count = 0;
  for (const point of X) {
    const [x, y] = screen(view(point));
    if (x < 0 || x > api.w || y < 0 || y > api.h - api.bottom) continue;
    sum[0] += point[0];
    sum[1] += point[1];
    sum[2] += point[2];
    count++;
  }
  return count ? sum.map((value) => value / count) : C;
}
api.turn = (pointer, x0, y0) => {
  const start = api.q;
  const panned = api.O;
  const pivot = centre();
  const before = view(pivot);
  return {
    move(event) {
      if (event.pointerId !== pointer) return;
      api.q = trackball(start, (event.offsetX - x0) / api.w, (event.offsetY - y0) / api.h);
      const after = view(pivot);
      api.O = [panned[0] + api.s * (before[0] - after[0]), panned[1] - api.s * (before[1] - after[1])];
    },
  };
};

let queued = false;
api.draw = () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(paint);
};
let halves: [number, number, [string, number] | undefined][] = [];

function paint(): void {
  queued = false;
  for (const hook of api.before) hook();
  const ratio = devicePixelRatio || 1;
  api.w = cv.clientWidth;
  api.h = cv.clientHeight;
  cv.width = api.w * ratio;
  cv.height = api.h * ratio;
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  api.s = api.Z * Math.min(api.w / extentX, (api.h - api.bottom) / extentY);
  const s = api.s;
  const V = X.map(view);
  let front = -1e9;
  let back = 1e9;
  for (const v of V) {
    front = Math.max(front, v[2]);
    back = Math.min(back, v[2]);
  }
  const fog = (depth: number) => (api.fog * (front - depth)) / Math.max(front - back, 1e-6);
  g.strokeStyle = CELL_EDGE_COLOR;
  g.lineWidth = 1;
  g.beginPath();
  for (const edge of EDGES) {
    edge.forEach((corner, k) => {
      const [x, y] = screen(view(corners[corner]));
      if (k) g.lineTo(x, y);
      else g.moveTo(x, y);
    });
  }
  g.stroke();
  const items: [number, number, number[] | null][] = [];
  V.forEach((v, atom) => items.push([v[2], atom, null]));
  halves.forEach((half, index) => {
    const middle = view([0, 1, 2].map((k) => (X[half[0]][k] + X[half[1]][k]) / 2));
    items.push([(V[half[0]][2] + middle[2]) / 2, -1 - index, middle]);
  });
  items.sort((a, b) => a[0] - b[0]);
  g.lineCap = "butt";
  for (const [depth, which, middle] of items) {
    if (middle) {
      const [atom, , ring] = halves[-1 - which];
      const a = V[atom];
      const d = [middle[0] - a[0], middle[1] - a[1], middle[2] - a[2]];
      const length = Math.hypot(d[0], d[1], d[2]);
      const radius = D.e[E[atom]][2];
      const leaves = Math.sqrt(Math.max(radius * radius - D.r * D.r, 0)) / length;
      if (leaves >= 1) continue;
      const p = screen([a[0] + d[0] * leaves, a[1] + d[1] * leaves]);
      const q = screen(middle);
      let px = -d[1];
      let py = d[0];
      const across = Math.hypot(px, py) || 1;
      px /= across;
      py /= across;
      if (ring) {
        g.strokeStyle = ring[0];
        g.lineWidth = 2 * (D.r + ring[1]) * s;
        g.beginPath();
        g.moveTo(p[0], p[1]);
        g.lineTo(q[0], q[1]);
        g.stroke();
      }
      const shade = g.createLinearGradient(q[0] - px * D.r * s, q[1] + py * D.r * s, q[0] + px * D.r * s, q[1] - py * D.r * s);
      for (let k = -4; k < 5; k++) {
        const u = k / 4;
        shade.addColorStop((u + 1) / 2, `rgb(${lit(rgb[E[atom]], [u * px, u * py, Math.sqrt(1 - u * u)], fog(depth))})`);
      }
      g.strokeStyle = shade;
      g.lineWidth = 2 * D.r * s;
      g.beginPath();
      g.moveTo(p[0], p[1]);
      g.lineTo(q[0], q[1]);
      g.stroke();
    } else {
      const [x, y] = screen(V[which]);
      const radius = D.e[E[which]][2] * s;
      const ring = api.edge[which];
      if (ring) {
        g.fillStyle = ring[0];
        g.beginPath();
        g.arc(x, y, radius + ring[1] * s, 0, 7);
        g.fill();
      }
      g.drawImage(sprites[E[which]], x - radius, y - radius, 2 * radius, 2 * radius);
      const haze = 1 - Math.exp(-(fog(depth) ** 2));
      if (haze > 0.004) {
        g.fillStyle = `rgba(255,255,255,${haze})`;
        g.beginPath();
        g.arc(x, y, radius, 0, 7);
        g.fill();
      }
    }
  }
  for (const hook of api.after) hook(g);
}

const pointers = new Map<number, [number, number]>();
let gesture: Gesture | null = null;
cv.onpointerdown = (event) => {
  event.preventDefault();
  cv.focus({ preventScroll: true });
  try {
    cv.setPointerCapture(event.pointerId);
  } catch {
    // A pointer the browser no longer tracks (or one a script made) cannot be held; the gesture goes on without it, as the viewer's does.
  }
  pointers.set(event.pointerId, [event.offsetX, event.offsetY]);
  for (const taker of api.press) {
    const taken = taker(event, pointers);
    if (taken) {
      gesture = taken;
      return;
    }
  }
  if (pointers.size === 1) gesture = api.turn(event.pointerId, event.offsetX, event.offsetY);
};
cv.onpointermove = (event) => {
  if (!pointers.has(event.pointerId)) return;
  pointers.set(event.pointerId, [event.offsetX, event.offsetY]);
  if (!gesture) return;
  gesture.move(event);
  api.draw();
};
cv.onpointerup = cv.onpointercancel = (event) => {
  if (!pointers.delete(event.pointerId)) return;
  const left = [...pointers.keys()];
  gesture = !left.length ? null : gesture?.lift ? gesture.lift(left) : gesture;
};
cv.oncontextmenu = (event) => event.preventDefault();

api.start = () => {
  const skip = new Set(D.x.map((pair) => pair.join()));
  const bonds: [number, number][] = [];
  const flat = new Float64Array(X.flat());
  const cutoffs = new Float64Array(D.k);
  const kinds = D.e.length;
  for (let i = 0; i < X.length; i++) {
    for (let j = i + 1; j < X.length; j++) {
      const cutoff = cutoffs[E[i] * kinds + E[j]];
      if (!cutoff) continue;
      const u = flat[3 * j] - flat[3 * i];
      const v = flat[3 * j + 1] - flat[3 * i + 1];
      const w = flat[3 * j + 2] - flat[3 * i + 2];
      const d = u * u + v * v + w * w;
      if (d <= cutoff * cutoff && d > 0 && !skip.has(`${i},${j}`)) bonds.push([i, j]);
    }
  }
  bonds.push(...D.y);
  halves = [];
  for (const [i, j] of bonds) {
    const ring = api.edge[i] && api.edge[j] ? api.edge[i] : undefined;
    halves.push([i, j, ring], [j, i, ring]);
  }
  api.X0 = X.map((point) => point.slice());
  (cv as HTMLCanvasElement & { embed?: object }).embed = { atoms: X.length, bonds: bonds.length, camera: () => [api.q, api.O, api.Z] };
  onresize = api.draw;
  api.w = cv.clientWidth;
  api.h = cv.clientHeight;
  api.look(api.lattice(2), api.lattice(1));
};

function unit(v: number[]): number[] {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}
function cross(a: number[], b: number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
/** The unit quaternion of a rotation matrix given by its rows, the camera's axes in world coordinates. */
function quaternionOf(m: number[][]): number[] {
  const trace = m[0][0] + m[1][1] + m[2][2];
  if (trace > 0) {
    const k = 0.5 / Math.sqrt(trace + 1);
    return [(m[2][1] - m[1][2]) * k, (m[0][2] - m[2][0]) * k, (m[1][0] - m[0][1]) * k, 0.25 / k];
  }
  const i = m[0][0] > m[1][1] && m[0][0] > m[2][2] ? 0 : m[1][1] > m[2][2] ? 1 : 2;
  const j = (i + 1) % 3;
  const k = (i + 2) % 3;
  const r = Math.sqrt(1 + m[i][i] - m[j][j] - m[k][k]);
  const q = [0, 0, 0, (m[k][j] - m[j][k]) / (2 * r)];
  q[i] = r / 2;
  q[j] = (m[j][i] + m[i][j]) / (2 * r);
  q[k] = (m[k][i] + m[i][k]) / (2 * r);
  return q;
}
