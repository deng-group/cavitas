/**
 * The skeleton of the empty space: every empty sphere touching four atoms, and the paths between them that touch three.
 *
 * It holds every widest point at a vertex and every narrowest passage on an edge (the Voronoi S-network, or Apollonius
 * diagram). The centres of spheres touching three atoms lie on one conic; an edge is followed along it to the first
 * atom that touches, in closed form: a near atom gives a first guess, and an atom found inside the guessed sphere is
 * met earlier and replaces it until none is left. The same method as `cavitas/cavity/engine/skeleton.py`.
 *
 * Atoms are displaced by about `JITTER`, and the cell's corners too, since the copies of one atom move together, so
 * that no five surfaces are ever equally near; clearance moves by about that much.
 */
import { Crystal, inverseOf, reachOf, type Cell } from "./crystal";

export const JITTER = 1e-6;
const EMPTY = 1e-10, TRIES = 6;
/** Two centres on the same four atoms nearer than this are one vertex reached along two edges. */
const SAME_PLACE = 1e-4;

/** A growing list of numbers kept from frame to frame. */
class Column<T extends Float64Array | Int32Array> {
  constructor(public values: T, private readonly make: (n: number) => T) {}
  room(n: number): T {
    if (n > this.values.length) { const next = this.make(Math.max(n, Math.ceil(this.values.length * 1.6))); next.set(this.values as never); this.values = next; }
    return this.values;
  }
}
const floats = () => new Column(new Float64Array(1024), (n) => new Float64Array(n)), ints = () => new Column(new Int32Array(1024), (n) => new Int32Array(n));

export class Network {
  readonly crystal = new Crystal();
  vertices = 0; edges = 0; givenUp = 0;
  /** Vertex centres in the home cell and radii. */
  readonly centre = floats(); readonly radius = floats();
  /** Four atoms of each vertex in order, and the lattice shift of each. */
  private readonly atoms = ints(); private readonly shifts = ints(); private readonly explored = ints();
  /** Edges: from, to, lattice offset (three), narrowest radius and where. */
  readonly from = ints(); readonly to = ints(); readonly offset = ints(); readonly narrow = floats(); readonly where = floats();
  private table = new Int32Array(4096);
  private seed = 1;
  private readonly t = new Int32Array(16); private readonly placed = new Int32Array(3);

  /** Follow the whole network of a frame. */
  build(cell: Cell, frac: Float64Array, radii: Float64Array): void {
    const { crystal } = this, shaken = new Float64Array(frac.length), bent = new Float64Array(9);
    for (let attempt = 0; attempt < TRIES; attempt++) {
      this.seed = attempt + 1;
      // A shake of JITTER angstrom, in fractions of the cell.
      crystal.set(cell, frac, radii);
      const v = crystal.inverse;
      for (let a = 0; a < radii.length; a++) {
        const x = this.random() * JITTER, y = this.random() * JITTER, z = this.random() * JITTER;
        for (let k = 0; k < 3; k++) shaken[3 * a + k] = frac[3 * a + k]! + x * v[k]! + y * v[3 + k]! + z * v[6 + k]!;
      }
      for (let k = 0; k < 9; k++) bent[k] = cell[k]! + this.random() * JITTER;
      crystal.set(bent, shaken, radii);
      this.whole();
      this.straighten(cell);
      if (this.givenUp === 0 && this.vertices > 0) return;
    }
  }
  /** Places found in the shaken cell, brought into the real one. */
  private straighten(cell: Cell): void {
    const { crystal } = this, v = crystal.inverse;
    for (const [places, count] of [[this.centre.values, this.vertices], [this.where.values, this.edges]] as const) for (let i = 0; i < 3 * count; i += 3) {
      const x = places[i]!, y = places[i + 1]!, z = places[i + 2]!, a = x * v[0]! + y * v[3]! + z * v[6]!, b = x * v[1]! + y * v[4]! + z * v[7]!, g = x * v[2]! + y * v[5]! + z * v[8]!;
      for (let k = 0; k < 3; k++) places[i + k] = a * cell[k]! + b * cell[3 + k]! + g * cell[6 + k]!;
    }
    crystal.cell.set(cell as ArrayLike<number>); crystal.inverse = inverseOf(cell);
  }
  private random(): number {
    let t = (this.seed = (this.seed + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return 2 * (((t ^ (t >>> 14)) >>> 0) / 4294967296) - 1;
  }

  private whole(): void {
    const { crystal } = this, c = crystal.cell, counts = [0, 3, 6].map((r) => Math.max(1, Math.round(Math.hypot(c[r]!, c[r + 1]!, c[r + 2]!) / 3)));
    // No place is farther than half a step's diagonal from a start, and clearance changes by no more than the distance.
    let apart = 0;
    for (const [i, j, k] of [[1, 1, 1], [1, 1, -1], [1, -1, 1], [-1, 1, 1]] as const) {
      const u = i / counts[0]!, v = j / counts[1]!, w = k / counts[2]!;
      apart = Math.max(apart, 0.5 * Math.hypot(u * c[0]! + v * c[3]! + w * c[6]!, u * c[1]! + v * c[4]! + w * c[7]!, u * c[2]! + v * c[5]! + w * c[8]!));
    }
    for (;;) {
      this.vertices = this.edges = this.givenUp = 0; this.table.fill(0);
      const places: [number, number, number, number][] = [];
      for (let i = 0; i < counts[0]!; i++) for (let j = 0; j < counts[1]!; j++) for (let k = 0; k < counts[2]!; k++) {
        const u = (i + 0.37) / counts[0]!, v = (j + 0.37) / counts[1]!, w = (k + 0.37) / counts[2]!;
        const x = u * c[0]! + v * c[3]! + w * c[6]!, y = u * c[1]! + v * c[4]! + w * c[7]!, z = u * c[2]! + v * c[5]! + w * c[8]!;
        places.push([x, y, z, crystal.nearest(x, y, z)]);
      }
      places.sort((a, b) => b[3] - a[3]);
      let needed = places[0]![3] + apart + crystal.largest;
      if (needed > crystal.margin) { crystal.spread(needed); continue; }
      // The widest places reach the whole network; a place none of its spheres covers may belong to a part not reached yet.
      for (const [index, [x, y, z, clear]] of places.entries()) {
        if (index > 0 && clear <= 0) break;
        if (this.covered(x, y, z)) continue;
        this.rise(x, y, z);
        needed = this.widest() + crystal.largest;
        if (needed > crystal.margin) break;
      }
      if (needed <= crystal.margin) return;
      crystal.spread(needed + 0.5); // the widest sphere reaches past the copies kept, so a nearer atom may have been missed
    }
  }
  widest(): number { let top = 0; for (let v = 0; v < this.vertices; v++) top = Math.max(top, this.radius.values[v]!); return top; }

  private covered(x: number, y: number, z: number): boolean {
    const { crystal } = this, c = crystal.cell, v = crystal.inverse, p = this.centre.values, r = this.radius.values;
    for (let i = 0; i < this.vertices; i++) {
      if (r[i]! <= 0) continue;
      let dx = x - p[3 * i]!, dy = y - p[3 * i + 1]!, dz = z - p[3 * i + 2]!;
      const a = Math.round(dx * v[0]! + dy * v[3]! + dz * v[6]!), b = Math.round(dx * v[1]! + dy * v[4]! + dz * v[7]!), g = Math.round(dx * v[2]! + dy * v[5]! + dz * v[8]!);
      dx -= a * c[0]! + b * c[3]! + g * c[6]!; dy -= a * c[1]! + b * c[4]! + g * c[7]!; dz -= a * c[2]! + b * c[5]! + g * c[8]!;
      if (dx * dx + dy * dy + dz * dz < r[i]! * r[i]!) return true;
    }
    return false;
  }

  /** The sphere at a point grows away from the atom that sets it until it touches a second, away from both until it touches a third, and along the edge of the three to a fourth; the network is followed from there. */
  private rise(x: number, y: number, z: number): void {
    const { crystal, three, left, met, end, t } = this, known = this.vertices, first = Int32Array.of(0, 0, 0, 0), second = new Int32Array(4), a = new Float64Array(3), b = new Float64Array(3);
    const place = (atom: Int32Array, to: Float64Array) => {
      const { frac, cell: c } = crystal, u = frac[3 * atom[0]!]! + atom[1]!, v = frac[3 * atom[0]! + 1]! + atom[2]!, w = frac[3 * atom[0]! + 2]! + atom[3]!;
      for (let k = 0; k < 3; k++) to[k] = u * c[k]! + v * c[3 + k]! + w * c[6 + k]!;
    };
    const rho = crystal.nearest(x, y, z);
    first[0] = crystal.atom; first[1] = crystal.sa; first[2] = crystal.sb; first[3] = crystal.sc;
    place(first, a);
    const r0 = crystal.radii[first[0]!]!, away = Math.hypot(x - a[0]!, y - a[1]!, z - a[2]!), still = away < 1e-9, u = [still ? 1 : (x - a[0]!) / away, still ? 0 : (y - a[1]!) / away, still ? 0 : (z - a[2]!) / away];
    /** The radius at which the sphere growing away from the first atom touches another. */
    const touches = (atom: Int32Array): number => {
      place(atom, b);
      const dx = a[0]! - b[0]!, dy = a[1]! - b[1]!, dz = a[2]! - b[2]!, r = crystal.radii[atom[0]!]!, along = dx * u[0]! + dy * u[1]! + dz * u[2]!, closing = 2 * (r - r0 - along);
      const size = (dx * dx + dy * dy + dz * dz + 2 * along * r0 + r0 * r0 - r * r) / closing;
      return closing > 0 && size > Math.max(rho - EMPTY, -r) ? size : Infinity;
    };
    // Copies of the first atom itself always stand in the way somewhere, so there is a first guess.
    let wide = Infinity;
    const other = new Int32Array(4);
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) {
      other[0] = first[0]!; other[1] = first[1]! + i; other[2] = first[2]! + j; other[3] = first[3]! + k;
      const size = touches(other);
      if (size < wide) { wide = size; second.set(other); }
    }
    const c = [0, 0, 0];
    for (;;) {
      for (let k = 0; k < 3; k++) c[k] = a[k]! + u[k]! * (r0 + wide);
      if (crystal.nearest(c[0]!, c[1]!, c[2]!) >= wide - EMPTY) break;
      other[0] = crystal.atom; other[1] = crystal.sa; other[2] = crystal.sb; other[3] = crystal.sc;
      const size = touches(other);
      if (!(size < wide)) break;
      wide = size; second.set(other);
    }
    // Away from two atoms: the centres in the plane through both and the sphere's own, on the conic where both are touched.
    place(second, b);
    const r1 = crystal.radii[second[0]!]!, line = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], length = Math.hypot(...line), slope = (r0 - r1) / length, level = 0.5 * (length + (r0 * r0 - r1 * r1) / length);
    for (let k = 0; k < 3; k++) line[k]! /= length;
    const run = (c[0]! - a[0]!) * line[0]! + (c[1]! - a[1]!) * line[1]! + (c[2]! - a[2]!) * line[2]!;
    let side = c.map((v, k) => v - a[k]! - run * line[k]!), size = Math.hypot(...side);
    if (size < 1e-9) {
      const least = line.reduce((best, v, k) => (Math.abs(v) < Math.abs(line[best]!) ? k : best), 0), e = [0, 1, 2].map((k) => (k === least ? 1 : 0));
      side = [line[1]! * e[2]! - line[2]! * e[1]!, line[2]! * e[0]! - line[0]! * e[2]!, line[0]! * e[1]! - line[1]! * e[0]!]; size = Math.hypot(...side);
    }
    this.ox = a[0]!; this.oy = a[1]!; this.oz = a[2]!; this.r0 = r0; this.nx = side[0]! / size; this.ny = side[1]! / size; this.nz = side[2]! / size;
    this.px = line[0]! * level; this.py = line[1]! * level; this.pz = line[2]! * level; this.qx = line[0]! * slope; this.qy = line[1]! * slope; this.qz = line[2]! * slope;
    this.a = 1 - slope * slope; this.b = 2 * (r0 - level * slope); this.c = r0 * r0 - level * level; this.closed = false; this.lowest = -Math.min(r0, r1);
    three.set(first, 0); three.set(second, 4); three[8] = left[0] = -1;
    this.begin = (c[0]! - a[0]!) * this.nx + (c[1]! - a[1]!) * this.ny + (c[2]! - a[2]!) * this.nz; this.way = 1;
    if (!this.travel(c[0]!, c[1]!, c[2]!, wide)) return;
    // Along the edge of three, the way the sphere grows.
    three.set(met, 8);
    for (let i = 0; i < 3; i++) { place(three.subarray(4 * i, 4 * i + 4), b); this.p4.set(b, 3 * i); }
    const [ex, ey, ez, wider] = end as unknown as [number, number, number, number], growth = this.conic(ex, ey, ez, wider);
    this.way = growth.rise >= 0 ? 1 : -1;
    if (!this.travel(ex, ey, ez, wider)) return;
    t.set(three, 0); t.set(met, 12);
    this.enter(end[0]!, end[1]!, end[2]!, end[3]!);
    for (let v = known; v < this.vertices; v++) this.walk(v);
  }
  private readonly p4 = new Float64Array(12);

  /** The number of the vertex whose atoms are in `t`, stored if new. The lattice offset from the stored copy goes to `placed`, and `t` is left in order. */
  private enter(x: number, y: number, z: number, rho: number): number {
    const { t, crystal, placed } = this;
    for (let i = 1; i < 4; i++) for (let j = i; j > 0 && this.after(4 * (j - 1), 4 * j); j--) for (let k = 0; k < 4; k++) { const h = t[4 * j + k]!; t[4 * j + k] = t[4 * j - 4 + k]!; t[4 * j - 4 + k] = h; }
    const a = t[1]!, b = t[2]!, g = t[3]!;
    let hash = 17;
    for (let i = 0; i < 4; i++) { hash = Math.imul(hash, 31) + t[4 * i]! | 0; hash = Math.imul(hash, 31) + (t[4 * i + 1]! - a) * 961 + (t[4 * i + 2]! - b) * 31 + t[4 * i + 3]! - g | 0; }
    hash ^= hash >>> 15; hash = Math.imul(hash, 0x2c1b3c6d); hash ^= hash >>> 12;
    let slot = (hash >>> 0) % this.table.length;
    const inv = crystal.inverse, c = crystal.cell;
    for (let held = this.table[slot]!; held; held = this.table[slot]!) {
      const v = held - 1;
      if (this.same(v, a, b, g)) {
        const s = this.shifts.values, p = this.centre.values, u = placed[0] = a - s[12 * v]!, w = placed[1] = b - s[12 * v + 1]!, q = placed[2] = g - s[12 * v + 2]!;
        // Two spheres can touch the same four atoms: they are told apart by where they are.
        const dx = p[3 * v]! + u * c[0]! + w * c[3]! + q * c[6]! - x, dy = p[3 * v + 1]! + u * c[1]! + w * c[4]! + q * c[7]! - y, dz = p[3 * v + 2]! + u * c[2]! + w * c[5]! + q * c[8]! - z;
        if (dx * dx + dy * dy + dz * dz < SAME_PLACE * SAME_PLACE) return v;
      }
      slot = (slot + 1) % this.table.length;
    }
    const v = this.vertices++;
    const ha = Math.floor(x * inv[0]! + y * inv[3]! + z * inv[6]!), hb = Math.floor(x * inv[1]! + y * inv[4]! + z * inv[7]!), hc = Math.floor(x * inv[2]! + y * inv[5]! + z * inv[8]!);
    const centre = this.centre.room(3 * v + 3), atoms = this.atoms.room(4 * v + 4), shifts = this.shifts.room(12 * v + 12);
    centre[3 * v] = x - ha * c[0]! - hb * c[3]! - hc * c[6]!; centre[3 * v + 1] = y - ha * c[1]! - hb * c[4]! - hc * c[7]!; centre[3 * v + 2] = z - ha * c[2]! - hb * c[5]! - hc * c[8]!;
    this.radius.room(v + 1)[v] = rho; this.explored.room(v + 1)[v] = 0;
    for (let i = 0; i < 4; i++) { atoms[4 * v + i] = t[4 * i]!; shifts[12 * v + 3 * i] = t[4 * i + 1]! - ha; shifts[12 * v + 3 * i + 1] = t[4 * i + 2]! - hb; shifts[12 * v + 3 * i + 2] = t[4 * i + 3]! - hc; }
    placed[0] = ha; placed[1] = hb; placed[2] = hc;
    this.table[slot] = v + 1;
    if (2 * this.vertices > this.table.length) this.regrow();
    return v;
  }
  private after(i: number, j: number): boolean { const { t } = this; for (let k = 0; k < 4; k++) if (t[i + k] !== t[j + k]) return t[i + k]! > t[j + k]!; return false; }
  private same(v: number, a: number, b: number, g: number): boolean {
    const { t } = this, atoms = this.atoms.values, s = this.shifts.values, at = 12 * v;
    for (let i = 0; i < 4; i++) {
      if (atoms[4 * v + i] !== t[4 * i] || s[at + 3 * i]! - s[at]! !== t[4 * i + 1]! - a || s[at + 3 * i + 1]! - s[at + 1]! !== t[4 * i + 2]! - b || s[at + 3 * i + 2]! - s[at + 2]! !== t[4 * i + 3]! - g) return false;
    }
    return true;
  }
  private regrow(): void {
    const old = this.table, next = new Int32Array(old.length * 2), atoms = this.atoms.values, s = this.shifts.values;
    for (let v = 0; v < this.vertices; v++) {
      const at = 12 * v;
      let hash = 17;
      for (let i = 0; i < 4; i++) { hash = Math.imul(hash, 31) + atoms[4 * v + i]! | 0; hash = Math.imul(hash, 31) + (s[at + 3 * i]! - s[at]!) * 961 + (s[at + 3 * i + 1]! - s[at + 1]!) * 31 + s[at + 3 * i + 2]! - s[at + 2]! | 0; }
      hash ^= hash >>> 15; hash = Math.imul(hash, 0x2c1b3c6d); hash ^= hash >>> 12;
      let slot = (hash >>> 0) % next.length;
      while (next[slot]) slot = (slot + 1) % next.length;
      next[slot] = v + 1;
    }
    this.table = next;
  }

  /** Follow the edges of a vertex, and leave the vertices they reach to the caller's loop. */
  private walk(v: number): void {
    for (let fourth = 0; fourth < 4; fourth++) {
      if (this.explored.values[v]! & (1 << fourth)) continue;
      if (!this.follow(v, fourth)) { this.givenUp++; continue; }
      const { t, end } = this, m = this.met;
      let slot = 0;
      for (let i = 0; i < 4; i++) if (i !== fourth) { t[4 * slot] = this.atoms.values[4 * v + i]!; for (let k = 0; k < 3; k++) t[4 * slot + 1 + k] = this.shifts.values[12 * v + 3 * i + k]!; slot++; }
      for (let k = 0; k < 4; k++) t[12 + k] = m[k]!;
      const other = this.enter(end[0]!, end[1]!, end[2]!, end[3]!);
      for (let i = 0; i < 4; i++) if (t[4 * i] === m[0] && t[4 * i + 1] === m[1] && t[4 * i + 2] === m[2] && t[4 * i + 3] === m[3]) this.explored.values[other]! |= 1 << i;
      const e = this.edges++, offset = this.offset.room(3 * e + 3), where = this.where.room(3 * e + 3);
      this.from.room(e + 1)[e] = v; this.to.room(e + 1)[e] = other; this.narrow.room(e + 1)[e] = end[4]!;
      for (let k = 0; k < 3; k++) { offset[3 * e + k] = this.placed[k]!; where[3 * e + k] = end[5 + k]!; }
    }
  }

  // One edge's conic: the middle of the three atoms' line of centres p + q rho, its normal, and height^2 = a rho^2 + b rho + c, from the first atom.
  private ox = 0; private oy = 0; private oz = 0; private r0 = 0;
  private px = 0; private py = 0; private pz = 0; private qx = 0; private qy = 0; private qz = 0; private nx = 0; private ny = 0; private nz = 0;
  private a = 0; private b = 0; private c = 0; private closed = false; private begin = 0; private way = 1; private lowest = 0;
  private reach = Infinity; private nextRho = 0; private nextHeight = 0;
  private readonly met = new Int32Array(4); private readonly end = new Float64Array(8);
  private readonly three = new Int32Array(12); private readonly left = new Int32Array(4);

  private along(rho: number, height: number): number { return this.closed ? Math.atan2(height / Math.sqrt(-this.a), rho + this.b / (2 * this.a)) : height; }

  /** Try an atom: where ahead on the edge does it first touch? Kept in `trial*` when it does. */
  private trial = 0; private trialRho = 0; private trialHeight = 0;
  private touch(atom: number, sa: number, sb: number, sc: number, x: number, y: number, z: number, radius: number): boolean {
    const { three, left, a, b, c } = this;
    for (let i = 0; i < 12; i += 4) if (three[i] === atom && three[i + 1] === sa && three[i + 2] === sb && three[i + 3] === sc) return false;
    const ex = x - this.ox, ey = y - this.oy, ez = z - this.oz, up = ex * this.nx + ey * this.ny + ez * this.nz;
    const k = 0.5 * (ex * ex + ey * ey + ez * ez - radius * radius + this.r0 * this.r0) - (this.px * ex + this.py * ey + this.pz * ez), m = this.r0 - radius - (this.qx * ex + this.qy * ey + this.qz * ez);
    // up * height = k + m rho, solved for the unknown with the larger coefficient, so an atom in the plane of the three loses no digits.
    let r1: number, r2: number, h1: number, h2: number;
    if (Math.abs(m) > Math.abs(up)) {
      const qa = a * up * up - m * m, qb = up * (b * m - 2 * a * k), qc = a * k * k - b * m * k + c * m * m, d = qb * qb - 4 * qa * qc;
      if (!(d >= 0)) return false;
      const q = -0.5 * (qb + (qb >= 0 ? 1 : -1) * Math.sqrt(d));
      h1 = q / qa; h2 = qc / q; r1 = (up * h1 - k) / m; r2 = (up * h2 - k) / m;
    } else {
      const qa = m * m - a * up * up, qb = 2 * k * m - b * up * up, qc = k * k - c * up * up, d = qb * qb - 4 * qa * qc;
      if (!(d >= 0)) return false;
      const q = -0.5 * (qb + (qb >= 0 ? 1 : -1) * Math.sqrt(d));
      r1 = q / qa; r2 = qc / q; h1 = (k + m * r1) / up; h2 = (k + m * r2) / up;
    }
    const least = Math.max(this.lowest, -radius);
    let one = r1 > least && Number.isFinite(h1) ? this.ahead(r1, h1) : Infinity, two = r2 > least && Number.isFinite(h2) ? this.ahead(r2, h2) : Infinity;
    if (left[0] === atom && left[1] === sa && left[2] === sb && left[3] === sc) {
      // The start itself is where the atom behind touches: that one place is not ahead, whatever rounding says.
      const away = (v: number) => (v === Infinity ? v : this.closed ? Math.min(v, 2 * Math.PI - v) : Math.abs(v));
      if (away(one) <= away(two)) one = Infinity; else two = Infinity;
    }
    if (!(one > 0)) one = Infinity;
    if (!(two > 0)) two = Infinity;
    if (one === Infinity && two === Infinity) return false;
    if (one <= two) { this.trial = one; this.trialRho = r1; this.trialHeight = h1; } else { this.trial = two; this.trialRho = r2; this.trialHeight = h2; }
    return true;
  }
  private ahead(rho: number, height: number): number {
    const v = this.way * (this.along(rho, height) - this.begin);
    return this.closed ? v - 2 * Math.PI * Math.floor(v / (2 * Math.PI)) : v;
  }
  private keep(atom: number, sa: number, sb: number, sc: number): void {
    this.reach = this.trial; this.nextRho = this.trialRho; this.nextHeight = this.trialHeight;
    this.met[0] = atom; this.met[1] = sa; this.met[2] = sb; this.met[3] = sc;
    const r = this.trialRho, h = this.trialHeight;
    this.gx = this.ox + this.px + this.qx * r + this.nx * h; this.gy = this.oy + this.py + this.qy * r + this.ny * h; this.gz = this.oz + this.pz + this.qz * r + this.nz * h;
  }
  /** Centre of the sphere guessed so far. */
  private gx = 0; private gy = 0; private gz = 0;
  /** The start, how fast the way bends, how far from the straight line between start and guess an atom's surface can matter, and how far from the start that is. */
  private x0 = 0; private y0 = 0; private z0 = 0; private rho0 = 0; private bend = 0; private bound = Infinity; private needed = Infinity;
  /** Radius of the widest sphere on a closed way, when the way goes through it. */
  private widest0 = -Infinity;

  /** How near an atom must come to be met before the end guessed so far: to the line between start and guess (`bound`), and to the start (`needed`). Along an open conic the radius is widest at an end, and the centre strays from the straight line by no more than the radius's change times the bend. */
  private measure(): void {
    const wide = Math.max(this.rho0, this.nextRho), root = Math.sqrt(Math.max(this.b * this.b - 4 * this.a * this.c, 0));
    if (this.closed) {
      // The angle on a closed curve is zero at its widest sphere, and the centre moves by no more than the bend times half the radius's range for each radian, nor farther than two spheres touching one atom can be apart.
      const half = root / (-2 * this.a), turn = this.reach, middle = this.begin + 0.5 * this.way * turn;
      this.widest0 = Math.abs(middle - 2 * Math.PI * Math.round(middle / (2 * Math.PI))) <= 0.5 * turn ? -this.b / (2 * this.a) + half : -Infinity;
      const most = Math.max(wide, this.widest0);
      this.needed = most + Math.min(this.bend * half * Math.min(turn, 2), most + this.rho0 + 2 * this.r0) + 1e-6;
      return;
    }
    const plane = Math.max((-this.b - root) / (2 * this.a), (-this.b + root) / (2 * this.a)), low = this.begin * this.nextHeight < 0 ? Math.min(plane, this.rho0, this.nextRho) : Math.min(this.rho0, this.nextRho);
    this.bound = wide + this.bend * (wide - low) + 1e-6;
    this.needed = this.bound + Math.hypot(this.gx - this.x0, this.gy - this.y0, this.gz - this.z0);
  }
  private readonly meet = (from: number, to: number, ha: number, hb: number, hc: number, sx: number, sy: number, sz: number): void => {
    const { items, x, y, z, r, owner, shift } = this.crystal, { x0, y0, z0 } = this;
    let lx = this.gx - x0, ly = this.gy - y0, lz = this.gz - z0, length = lx * lx + ly * ly + lz * lz;
    for (let at = from; at < to; at++) {
      const i = items[at]!, ax = x[i]! + sx, ay = y[i]! + sy, az = z[i]! + sz, radius = r[i]!;
      if (this.bound < Infinity) {
        const dx = ax - x0, dy = ay - y0, dz = az - z0, t = length > 0 ? Math.max(0, Math.min(1, (dx * lx + dy * ly + dz * lz) / length)) : 0, ex = dx - t * lx, ey = dy - t * ly, ez = dz - t * lz, near = this.bound + radius;
        if (near <= 0 || ex * ex + ey * ey + ez * ez >= near * near) continue;
      }
      const sa = shift[3 * i]! + ha, sb = shift[3 * i + 1]! + hb, sc = shift[3 * i + 2]! + hc;
      if (this.touch(owner[i]!, sa, sb, sc, ax, ay, az, radius) && this.trial < this.reach) {
        this.keep(owner[i]!, sa, sb, sc);
        this.measure();
        lx = this.gx - x0; ly = this.gy - y0; lz = this.gz - z0; length = lx * lx + ly * ly + lz * lz;
      }
    }
  };
  private readonly complete = (seen: number): boolean => this.reach < Infinity && seen >= this.needed + this.crystal.largest;

  /** The line of centres touching the three atoms in `three`, whose places are in `p4`; and how the radius and the height grow along it from the sphere at (x, y, z). */
  private conic(x: number, y: number, z: number, rho: number): { rise: number; lift: number } {
    const { three, p4: p } = this, { radii } = this.crystal;
    const ox = this.ox = p[0]!, oy = this.oy = p[1]!, oz = this.oz = p[2]!, r0 = this.r0 = radii[three[0]!]!, r1 = radii[three[4]!]!, r2 = radii[three[8]!]!;
    const ax = p[3]! - ox, ay = p[4]! - oy, az = p[5]! - oz, bx = p[6]! - ox, by = p[7]! - oy, bz = p[8]! - oz;
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const size = Math.sqrt(nx * nx + ny * ny + nz * nz); nx /= size; ny /= size; nz /= size; this.nx = nx; this.ny = ny; this.nz = nz;
    const d1 = r1 - r0, d2 = r2 - r0, g11 = ax * ax + ay * ay + az * az, g12 = ax * bx + ay * by + az * bz, g22 = bx * bx + by * by + bz * bz, det = g11 * g22 - g12 * g12;
    const k1 = 0.5 * (g11 - r1 * r1 + r0 * r0), k2 = 0.5 * (g22 - r2 * r2 + r0 * r0), e0 = (g22 * k1 - g12 * k2) / det, f0 = (g11 * k2 - g12 * k1) / det, e1 = (g12 * d2 - g22 * d1) / det, f1 = (g12 * d1 - g11 * d2) / det;
    const px = this.px = e0 * ax + f0 * bx, py = this.py = e0 * ay + f0 * by, pz = this.pz = e0 * az + f0 * bz, qx = this.qx = e1 * ax + f1 * bx, qy = this.qy = e1 * ay + f1 * by, qz = this.qz = e1 * az + f1 * bz;
    const a = this.a = 1 - (qx * qx + qy * qy + qz * qz), b = this.b = 2 * (r0 - (px * qx + py * qy + pz * qz)); this.c = r0 * r0 - (px * px + py * py + pz * pz);
    this.closed = a < 0; this.lowest = -Math.min(r0, r1, r2);
    const height = (x - ox) * nx + (y - oy) * ny + (z - oz) * nz;
    this.begin = this.along(rho, height);
    return { rise: a < 0 ? -height / Math.sqrt(-a) : 2 * height / (2 * a * rho + b), lift: a < 0 ? Math.sqrt(-a) * (rho + b / (2 * a)) : 1 };
  }

  /** Move the empty sphere at (x, y, z) with radius `rho` along the conic, from `begin` the way `way`, until it touches one more atom than those in `three`; `left` is an atom it also touches at the start. The sphere there goes to `end` and the atom to `met`; false when rounding made it impossible. */
  private travel(x: number, y: number, z: number, rho: number): boolean {
    const { crystal, ox, oy, oz, px, py, pz, qx, qy, qz } = this, { frac, cell: g, radii } = crystal;
    // Ring by ring outwards, until no atom farther off can come near any sphere on the way to the end found so far.
    this.reach = this.bound = this.needed = Infinity; this.widest0 = -Infinity; this.x0 = x; this.y0 = y; this.z0 = z; this.rho0 = rho; this.bend = Math.sqrt(qx * qx + qy * qy + qz * qz);
    crystal.sweep(x, y, z, this.meet, this.complete);
    if (this.reach === Infinity) return false;
    const { end, met } = this;
    for (;;) {
      const r = this.nextRho, cx = this.gx, cy = this.gy, cz = this.gz;
      end[0] = cx; end[1] = cy; end[2] = cz; end[3] = r;
      // The sweep saw every atom that could matter unless it needed copies from beyond the margin.
      if (this.needed + crystal.largest <= crystal.margin) break;
      const wide = this.widest0;
      if (crystal.nearest(cx, cy, cz) >= r - EMPTY && (wide === -Infinity || crystal.nearest(ox + px + qx * wide, oy + py + qy * wide, oz + pz + qz * wide) >= wide - EMPTY)) {
        crystal.spread(this.needed + crystal.largest + 0.5);
        return this.travel(x, y, z, rho);
      }
      const { atom, sa, sb, sc } = crystal, u = frac[3 * atom]! + sa, w = frac[3 * atom + 1]! + sb, t = frac[3 * atom + 2]! + sc;
      if (met[0] === atom && met[1] === sa && met[2] === sb && met[3] === sc) return false;
      if (!this.touch(atom, sa, sb, sc, u * g[0]! + w * g[3]! + t * g[6]!, u * g[1]! + w * g[4]! + t * g[7]!, u * g[2]! + w * g[5]! + t * g[8]!, radii[atom]!) || this.trial >= this.reach) return false;
      this.keep(atom, sa, sb, sc); this.measure();
    }
    return true;
  }

  /** Follow the edge of vertex `v` that leaves atom `fourth` behind. The far end goes to `end` (centre, radius, narrowest radius, where) and `met`; false when rounding made it impossible. */
  private follow(v: number, fourth: number): boolean {
    const { crystal, three, left, end } = this, { frac, cell: g, radii } = crystal, atoms = this.atoms.values, shifts = this.shifts.values, p = this.p4;
    for (let i = 0, slot = 0; i < 4; i++) {
      const out = i === fourth ? left : three, at = i === fourth ? 0 : 4 * slot, where = i === fourth ? 9 : 3 * slot++, a = atoms[4 * v + i]!, sa = shifts[12 * v + 3 * i]!, sb = shifts[12 * v + 3 * i + 1]!, sc = shifts[12 * v + 3 * i + 2]!;
      out[at] = a; out[at + 1] = sa; out[at + 2] = sb; out[at + 3] = sc;
      const u = frac[3 * a]! + sa, w = frac[3 * a + 1]! + sb, t = frac[3 * a + 2]! + sc;
      p[where] = u * g[0]! + w * g[3]! + t * g[6]!; p[where + 1] = u * g[1]! + w * g[4]! + t * g[7]!; p[where + 2] = u * g[2]! + w * g[5]! + t * g[8]!;
    }
    const x = this.centre.values[3 * v]!, y = this.centre.values[3 * v + 1]!, z = this.centre.values[3 * v + 2]!, rho = this.radius.values[v]!;
    const { rise, lift } = this.conic(x, y, z, rho), { ox, oy, oz, px, py, pz, qx, qy, qz, nx, ny, nz, a, b, c, begin } = this;
    const leaving = ((x - p[9]!) * (qx * rise + nx * lift) + (y - p[10]!) * (qy * rise + ny * lift) + (z - p[11]!) * (qz * rise + nz * lift)) / Math.max(rho + radii[left[0]!]!, 1e-12);
    this.way = leaving >= rise ? 1 : -1;
    if (!this.travel(x, y, z, rho)) return false;
    const root = Math.sqrt(Math.max(b * b - 4 * a * c, 0)), u1 = (-b - root) / (2 * a), u2 = (-b + root) / (2 * a), plane = Math.abs(a) < 1e-14 ? -c / b : a < 0 ? Math.min(u1, u2) : Math.max(u1, u2);
    const turn = this.way * (Math.PI - begin), crossed = a < 0 ? turn - 2 * Math.PI * Math.floor(turn / (2 * Math.PI)) < this.reach : begin * (begin + this.way * this.reach) < 0;
    const least = Math.min(rho, end[3]!);
    if (crossed && plane < least) { end[4] = plane; end[5] = ox + px + qx * plane; end[6] = oy + py + qy * plane; end[7] = oz + pz + qz * plane; }
    else { end[4] = least; const here = rho <= end[3]!; end[5] = here ? x : end[0]!; end[6] = here ? y : end[1]!; end[7] = here ? z : end[2]!; }
    return true;
  }
}
export { reachOf };
