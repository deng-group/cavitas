/** The layers' shapes as the solids `covering.ts` measures: each piece placed on the page as the card places it (`gl/pieces.ts`, `gl/ribbon.ts`), from the same rows and uniforms. */
import type { Matrix3, Vector2, Vector3, Vector4 } from "three";
import type { DrawnPiece } from "../engine/layers/renderer";
import { whereAt } from "../engine/layers/points";
import { PIECE_FLOATS, pointColumns, RIBBON, stretches, type PieceRows } from "../engine/layers/rows";
import type { Vec3 } from "../types";
import type { Cut, PieceSolid, Solid } from "./covering";

/** Steps along a stretch of a ribbon and corners round it, as it is drawn across a picture (`ribbon-strip.ts`). */
const STEPS = 8, SIDES = 16;

const mix = (a: Vec3, b: Vec3, share: number): Vec3 => [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share, a[2] + (b[2] - a[2]) * share];
const plus = (a: Vec3, b: Vec3, times = 1): Vec3 => [a[0] + b[0] * times, a[1] + b[1] * times, a[2] + b[2] * times];
const minus = (a: Vec3, b: Vec3): Vec3 => plus(a, b, -1);
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scaled = (a: Vec3, by: number): Vec3 => [a[0] * by, a[1] * by, a[2] * by];
const unit = (a: Vec3): Vec3 => scaled(a, 1 / Math.max(Math.hypot(...a), 1e-12));
const times = ({ elements: m }: Matrix3, v: Vec3): Vec3 => [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];
/** A direction across `line`. */
const aside = (line: Vec3): Vec3 => cross(line, Math.abs(line[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0]);

/** Triangles between rings of `round` corners each, closed over the first and the last. */
function lofted(rings: Vec3[][]): Vec3[] {
  const corners: Vec3[] = [], round = rings[0].length;
  for (let ring = 0; ring + 1 < rings.length; ring += 1) for (let side = 0; side < round; side += 1) {
    const [here, ahead] = [rings[ring], rings[ring + 1]], next = (side + 1) % round;
    corners.push(here[side], here[next], ahead[side], ahead[side], here[next], ahead[next]);
  }
  for (const face of [rings[0], rings.at(-1)!]) for (let side = 1; side + 1 < round; side += 1) corners.push(face[0], face[side], face[side + 1]);
  return corners;
}
const ring = (centre: Vec3, one: Vec3, other: Vec3): Vec3[] => Array.from({ length: SIDES }, (_, side) => {
  const angle = side * 2 * Math.PI / SIDES;
  return plus(plus(centre, one, Math.cos(angle)), other, Math.sin(angle));
});

/** The direction across the line from `start` to `end` that `guide` lies in. */
function beside(start: Vec3, end: Vec3, guide: Vec3): Vec3 {
  const line = unit(minus(end, start)), towards = minus(guide, start), off = plus(towards, line, -dot(towards, line));
  return unit(dot(off, off) < 1e-6 ? aside(line) : off);
}
const leaving = (way: Vec3, chord: Vec3): Vec3 => {
  const span = Math.hypot(...chord);
  return scaled(way, 2 * span / Math.max(1 + dot(way, chord) / span, 1));
};

/** `corners(half)` is the half of a stretch nearer its first point, 0, or its last, 1: the point whose number it has. */
interface Stretch { corners(half: 0 | 1): Vec3[]; start: Vec3; end: Vec3; reach: number }
/** The stretch after point `row` of a ribbon, or null where there is none: `RIBBON_VERTEX` of `gl/ribbon.ts`, a corner at a time. */
function stretch(row: number, endOf: (row: number, texel: number) => Vec3 | null, look: (row: number, at: number) => number, head: Vector2): Stretch | null {
  const flags = look(row, 15);
  if (!(flags & RIBBON.after)) return null;
  const before = Boolean(flags & RIBBON.before), beyond = Boolean(flags & RIBBON.beyond), square = Boolean(flags & RIBBON.square);
  const b = endOf(row, 0), c = endOf(row + 1, 0), guide = endOf(row, 1);
  if (!b || !c || !guide) return null;
  const a = (before && endOf(row - 1, 0)) || plus(b, minus(b, c)), d = (beyond && endOf(row + 2, 0)) || plus(c, minus(c, b));
  const start = mix(b, scaled(plus(plus(a, c), b, 2), 0.25), look(row, 14)), end = mix(c, scaled(plus(plus(b, d), c, 2), 0.25), look(row + 1, 14));
  const chord = minus(end, start);
  if (dot(chord, chord) < 1e-8) return null;
  const from = [0.5 * head.x * look(row, 8), 0.5 * head.y * look(row, 12)], to = [0.5 * head.x * look(row, 9), 0.5 * head.y * look(row, 13)];
  const corners = (half: 0 | 1): Vec3[] => {
    const agreeing = (way: Vec3): Vec3 => (dot(way, own) < 0 ? scaled(way, -1) : way), own = beside(b, c, guide);
    const earlier = before ? agreeing(beside(a, b, endOf(row - 1, 1) ?? a)) : own, later = beyond ? agreeing(beside(c, d, endOf(row + 1, 1) ?? c)) : own;
    let departs = unit(plus(minus(c, a), chord, 1e-6)), arrives = unit(plus(minus(d, b), chord, 1e-6));
    const line = unit(chord), mirrored = (way: Vec3): Vec3 => minus(scaled(line, 2 * dot(line, way)), way);
    if (!before && beyond) departs = mirrored(arrives);
    if (before && !beyond) arrives = mirrored(departs);
    const leave = leaving(departs, chord), arrive = leaving(arrives, chord);
    return lofted(Array.from({ length: STEPS / 2 + 1 }, (_, step) => {
      const s = half / 2 + step / STEPS, t = 1 - s;
      const centre = plus(plus(plus(scaled(start, t * t * (1 + 2 * s)), leave, s * t * t), end, s * s * (3 - 2 * s)), arrive, -s * s * t);
      const along = unit(plus(plus(scaled(chord, 6 * s * t), leave, t * (1 - 3 * s)), arrive, s * (3 * s - 2)));
      const turned = plus(plus(scaled(earlier, 0.5 * t * t), own, 0.5 + s * t), later, 0.5 * s * s), wide = unit(plus(turned, along, -dot(turned, along))), thin = cross(along, wide);
      const share = square ? s : s * s * (3 - 2 * s), reach = [0, 1].map((side) => from[side] + (to[side] - from[side]) * share);
      return Array.from({ length: SIDES }, (_, side) => {
        const angle = side * 2 * Math.PI / SIDES, across = Math.cos(angle), up = Math.sin(angle), out = square ? Math.max(Math.abs(across), Math.abs(up)) : 1;
        return plus(plus(centre, wide, across / out * reach[0]), thin, up / out * reach[1]);
      });
    }));
  };
  return { corners, start, end, reach: Math.SQRT2 * Math.max(...from, ...to) + 0.5 * Math.hypot(...chord) };
}

/** A shape's solid piece in the scene's own space: the ends it lies between, how far it reaches from the line between them, and the solid once it is moved by `shift`. */
interface Placed { low: Vec3; high: Vec3; solid(move: (point: Vec3) => Vec3): Solid }
const boxed = (points: Vec3[], reach: number): Pick<Placed, "low" | "high"> => ({
  low: [0, 1, 2].map((axis) => Math.min(...points.map((point) => point[axis])) - reach) as Vec3,
  high: [0, 1, 2].map((axis) => Math.max(...points.map((point) => point[axis])) + reach) as Vec3,
});
/** A closed body of triangles, made when a footprint comes near it. */
function body(points: Vec3[], reach: number, corners: () => Vec3[], closed = true): Placed {
  const box = boxed(points, reach);
  return { ...box, solid(move) {
    const moved = Array.from({ length: 8 }, (_, at) => move([at & 1 ? box.high[0] : box.low[0], at & 2 ? box.high[1] : box.low[1], at & 4 ? box.high[2] : box.low[2]]));
    const { low, high } = boxed(moved, 0);
    let made: Float64Array | undefined;
    return { form: "mesh", closed, within: [low, high], get corners() { return made ??= Float64Array.from(corners().flatMap(move)); } };
  } };
}

/** The first point a piece stands on, which names the atom it is of. */
function firstPoint(primitive: any, number: number): number {
  if (primitive.primitive === "lines") return primitive.segments[2 * number];
  return primitive.primitive === "mesh" ? primitive.triangles[3 * number] : number;
}

/** Every piece the layers draw now, in camera space. `site` answers where the atom a row names stands, or null where the frame has none. */
export function pieceSolids(drawn: readonly DrawnPiece[], site: (named: number) => Vec3 | null, inCamera: (point: Vec3) => Vec3): PieceSolid[] {
  const found: PieceSolid[] = [];
  for (const { layer, shape, kind, primitive, rows, to, uniforms: u } of drawn) {
    const opacity = u.groupOpacity.value as number, across = u.across.value as number, lattice = u.lattice.value as Matrix3, inverse = u.inverseLattice.value as Matrix3;
    if (!(opacity > 0)) continue;
    const ends = (held: PieceRows, row: number, texel: number): Vec3 | null => {
      const at = row * PIECE_FLOATS + texel * 4, { texels } = held, where = texels[at + 3], own: Vec3 = [texels[at], texels[at + 1], texels[at + 2]];
      if (where < -1.5) return own;
      const base = where < -0.5 ? [0, 0, 0] as Vec3 : site(where);
      return base && plus(times(lattice, own), base);
    };
    const between = <T>(read: (held: PieceRows) => T, blend: (a: T, b: T, share: number) => T): T => (across > 0 ? blend(read(rows), read(to), across) : read(rows));
    const endOf = (row: number, texel: number) => between((held) => ends(held, row, texel), (a, b, share) => a && b && mix(a, b, share));
    const look = (row: number, at: number) => between((held) => held.texels[row * PIECE_FLOATS + at], (a, b, share) => (at === 15 ? a : a + (b - a) * share));
    const head = u.head.value as Vector2, scale = u.radiusScale.value as Vector2, axes = [0, 3, 6].map((at) => (u.axes.value as Matrix3).elements.slice(at, at + 3) as unknown as Vec3);
    const radius = (row: number) => look(row, 8) * (scale.x + (scale.y - scale.x) * across);

    const place = (row: number): Placed | null => {
      if (kind === "ribbon") {
        const behind = look(row, 15) & RIBBON.before ? stretch(row - 1, endOf, look, head) : null, ahead = stretch(row, endOf, look, head), about = [behind, ahead].filter((each) => each !== null);
        return about.length ? body(about.flatMap(({ start, end }) => [start, end]), Math.max(...about.map(({ reach }) => reach)), () => [...behind?.corners(1) ?? [], ...ahead?.corners(0) ?? []]) : null;
      }
      let start = endOf(row, 0), end = kind === "sphere" || kind === "ellipsoid" || kind === "box" ? start : endOf(row, 1);
      if (!start || !end) return null;
      if (kind === "triangle") {
        const third = endOf(row, 2), corners = [start, end, third!];
        return third && body(corners, 0, () => corners, false);
      }
      if (kind === "sphere") {
        const at = start, wide = radius(row);
        return wide > 0 ? { ...boxed([at], wide), solid: (move) => ({ form: "ball", at: move(at), radius: wide }) } : null;
      }
      if (kind === "rod") {
        if (u.windowed.value > 0.5) {
          const [low, high] = (u.timeWindow.value as Vector2).toArray(), first = rows.texels[row * PIECE_FLOATS + 12], last = rows.texels[row * PIECE_FLOATS + 13];
          if (high < first || low > last) return null;
          const part = (time: number) => Math.min(1, Math.max(0, (time - first) / Math.max(last - first, 1e-9)));
          [start, end] = [mix(start, end, part(low)), mix(start, end, part(high))];
        }
        const from = start, till = end, wide = radius(row);
        return wide > 0 ? { ...boxed([from, till], wide), solid: (move) => ({ form: "rod", from: move(from), to: move(till), radius: wide }) } : null;
      }
      if (kind === "arrow") {
        const from = start, tip = end, line = minus(tip, from), long = Math.hypot(...line), wide = radius(row);
        if (long < 1e-9) return null;
        const along = unit(line), one = unit(aside(along)), other = cross(along, one), neck = plus(tip, along, -Math.min(head.x, long));
        const round = (centre: Vec3, reach: number) => ring(centre, scaled(one, reach), scaled(other, reach));
        return body([from, tip], Math.max(wide, head.y), () => lofted([round(from, wide), round(neck, wide), round(neck, head.y), round(tip, 0)]));
      }
      const reach = axes.reduce((sum, axis) => sum + Math.hypot(...axis), 0);
      if (kind === "box") {
        const from = start, face = (up: number): Vec3[] => [[0, 0], [1, 0], [1, 1], [0, 1]].map(([i, j]) => plus(plus(plus(from, axes[0], i), axes[1], j), axes[2], up));
        return body([from], reach, () => lofted([face(0), face(1)]));
      }
      const centre = start;
      return body([centre], reach, () => lofted(Array.from({ length: SIDES / 2 + 1 }, (_, step) => {
        const angle = step * 2 * Math.PI / SIDES;
        return ring(plus(centre, axes[2], Math.cos(angle)), scaled(axes[0], Math.sin(angle)), scaled(axes[1], Math.sin(angle)));
      })));
    };

    const wraps = u.wraps.value > 0.5, lower = u.lower.value as Vector3, upper = u.upper.value as Vector3, images = (u.images.value as Vector3).toArray() as Vec3;
    const travel = (u.travel.value as Vector3).toArray() as Vec3, first = (u.firstImage.value as Vector3).toArray() as Vec3;
    const cuts: Cut[] = [];
    /** Keep the side of a plane where `normal` · point is at most `level`. */
    const keep = (normal: Vec3, level: number) => {
      const on = inCamera(scaled(normal, level / dot(normal, normal))), turned = minus(inCamera(scaled(normal, level / dot(normal, normal) + 1)), on);
      cuts.push({ normal: turned, level: dot(turned, on) });
    };
    if (wraps) for (let axis = 0; axis < 3; axis += 1) {
      const row = [0, 3, 6].map((at) => inverse.elements[at + axis]) as Vec3;
      keep(row, upper.getComponent(axis));
      keep(scaled(row, -1), -lower.getComponent(axis));
    }
    if (u.cutOn.value > 0.5) { const plane = u.cutPlane.value as Vector4; keep([plane.x, plane.y, plane.z], plane.w); }

    const points = pointColumns(primitive)[0], firsts = primitive.primitive === "tube" ? stretches(points.count, primitive.paths) : null;
    for (let row = 0; row < rows.count; row += 1) {
      const placed = place(row);
      if (!placed) continue;
      const number = firsts ? firsts[row] : row, named = whereAt(points, firstPoint(primitive, number));
      let from = first;
      const corners = Array.from({ length: 8 }, (_, at) => times(inverse, [at & 1 ? placed.high[0] : placed.low[0], at & 2 ? placed.high[1] : placed.low[1], at & 4 ? placed.high[2] : placed.low[2]]));
      const reach = boxed(corners, 0);
      if (wraps) from = [0, 1, 2].map((axis) => Math.ceil(lower.getComponent(axis) - reach.high[axis])) as Vec3;
      for (let x = 0; x < images[0]; x += 1) for (let y = 0; y < images[1]; y += 1) for (let z = 0; z < images[2]; z += 1) {
        const image: Vec3 = [from[0] + x, from[1] + y, from[2] + z];
        if (wraps && image.some((step, axis) => step + reach.low[axis] >= upper.getComponent(axis))) continue;
        const shift = plus(times(lattice, image), travel);
        found.push({ solid: placed.solid((point) => inCamera(plus(point, shift))), cuts, identity: { kind: "piece", layer, shape, number, site: named >= 0 ? named : null, image: image.map((step) => step + 0), opacity } });
      }
    }
  }
  return found;
}
