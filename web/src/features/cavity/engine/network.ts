/**
 * The skeleton of the empty space: every empty sphere touching four atoms, and the paths between them that touch three.
 *
 * It holds every widest point at a vertex and every narrowest passage on an edge (the Voronoi S-network, or Apollonius
 * diagram). The centres of spheres touching three atoms lie on one conic; an edge is followed along it to the first
 * atom that touches, in closed form: a near atom gives a first guess, and an atom found inside the guessed sphere is
 * met earlier and replaces it until none is left. The same method as `cavitas/cavity/engine/skeleton.py`.
 *
 * Atoms are displaced by about `JITTER` so that no five surfaces are ever equally near; clearance moves by no more.
 */
import { Crystal, reachOf, type Cell } from "./crystal";

export const JITTER = 1e-6;
const EMPTY = 1e-10, SEED_ATOMS = 12, TRIES = 6, ALIKE = 1e-3, FLAT = 1e-2;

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
  private readonly atoms = ints(); private readonly shifts = ints(); private readonly larger = ints(); private readonly explored = ints();
  /** Edges: from, to, lattice offset (three), narrowest radius and where. */
  readonly from = ints(); readonly to = ints(); readonly offset = ints(); readonly narrow = floats(); readonly where = floats();
  private table = new Int32Array(4096);
  private seed = 1;
  private readonly t = new Int32Array(16); private readonly placed = new Int32Array(3);

  /** Follow the whole network of a frame. */
  build(cell: Cell, frac: Float64Array, radii: Float64Array): void {
    const { crystal } = this, shaken = new Float64Array(frac.length);
    for (let attempt = 0; attempt < TRIES; attempt++) {
      this.seed = attempt + 1;
      // A shake of JITTER angstrom, in fractions of the cell.
      crystal.set(cell, frac, radii);
      const v = crystal.inverse;
      for (let a = 0; a < radii.length; a++) {
        const x = this.random() * JITTER, y = this.random() * JITTER, z = this.random() * JITTER;
        for (let k = 0; k < 3; k++) shaken[3 * a + k] = frac[3 * a + k]! + x * v[k]! + y * v[3 + k]! + z * v[6 + k]!;
      }
      crystal.set(cell, shaken, radii);
      this.whole();
      if (this.givenUp === 0 && this.vertices > 0) return;
    }
  }
  private random(): number {
    let t = (this.seed = (this.seed + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return 2 * (((t ^ (t >>> 14)) >>> 0) / 4294967296) - 1;
  }

  private whole(): void {
    const { crystal } = this, c = crystal.cell, counts = [0, 3, 6].map((r) => Math.max(1, Math.round(Math.hypot(c[r]!, c[r + 1]!, c[r + 2]!) / 3)));
    for (;;) {
      this.vertices = this.edges = this.givenUp = 0; this.table.fill(0);
      const places: [number, number, number, number][] = [];
      for (let i = 0; i < counts[0]!; i++) for (let j = 0; j < counts[1]!; j++) for (let k = 0; k < counts[2]!; k++) {
        const u = (i + 0.37) / counts[0]!, v = (j + 0.37) / counts[1]!, w = (k + 0.37) / counts[2]!;
        const x = u * c[0]! + v * c[3]! + w * c[6]!, y = u * c[1]! + v * c[4]! + w * c[7]!, z = u * c[2]! + v * c[5]! + w * c[8]!;
        places.push([x, y, z, crystal.nearest(x, y, z)]);
      }
      places.sort((a, b) => b[3] - a[3]);
      let needed = 0;
      // The widest places reach the whole network; a place none of its spheres covers may belong to a part not reached yet.
      for (const [index, [x, y, z, clear]] of places.entries()) {
        if (index > 0 && clear <= 0) break;
        if (this.covered(x, y, z)) continue;
        this.seeds(x, y, z);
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

  /** Every empty sphere touching four of the atoms nearest to a point starts the walk. */
  private seeds(x: number, y: number, z: number): void {
    const { crystal } = this;
    crystal.near(x, y, z, 4 * SEED_ATOMS);
    const { ha, hb, hc } = crystal, c = crystal.cell, ox = ha * c[0]! + hb * c[3]! + hc * c[6]!, oy = ha * c[1]! + hb * c[4]! + hc * c[7]!, oz = ha * c[2]! + hb * c[5]! + hc * c[8]!;
    const near = Array.from(crystal.found.subarray(0, crystal.count), (i) => ({ i, d: Math.hypot(crystal.x[i]! + ox - x, crystal.y[i]! + oy - y, crystal.z[i]! + oz - z) - crystal.r[i]! }))
      .sort((a, b) => a.d - b.d).slice(0, SEED_ATOMS).map(({ i }) => i);
    const t = this.t, known = this.vertices;
    const put = (slot: number, i: number) => { t[4 * slot] = crystal.owner[i]!; t[4 * slot + 1] = crystal.shift[3 * i]! + ha; t[4 * slot + 2] = crystal.shift[3 * i + 1]! + hb; t[4 * slot + 3] = crystal.shift[3 * i + 2]! + hc; };
    for (let a = 0; a < near.length; a++) for (let b = a + 1; b < near.length; b++) for (let g = b + 1; g < near.length; g++) for (let d = g + 1; d < near.length; d++) {
      for (let which = 0; which < 2; which++) {
        put(0, near[a]!); put(1, near[b]!); put(2, near[g]!); put(3, near[d]!);
        if (!this.touchFour()) break;
        const s = this.four, at = 4 * which, rho = s[at + 3]!;
        if (!(rho > 0) || Math.abs(crystal.nearest(s[at]!, s[at + 1]!, s[at + 2]!) - rho) > 0.1 * EMPTY) continue;
        this.enter(s[at]!, s[at + 1]!, s[at + 2]!, rho);
      }
    }
    for (let v = known; v < this.vertices; v++) this.walk(v);
  }

  /** Both spheres touching the four atoms in `t`, smaller first, as x, y, z, radius twice; false when they lie in a plane. */
  private readonly four = new Float64Array(8);
  private touchFour(): boolean {
    const { t, crystal, four } = this, { frac, cell: c, radii } = crystal, p = this.p4;
    for (let i = 0; i < 4; i++) {
      const a = t[4 * i]!, u = frac[3 * a]! + t[4 * i + 1]!, v = frac[3 * a + 1]! + t[4 * i + 2]!, w = frac[3 * a + 2]! + t[4 * i + 3]!;
      p[3 * i] = u * c[0]! + v * c[3]! + w * c[6]!; p[3 * i + 1] = u * c[1]! + v * c[4]! + w * c[7]!; p[3 * i + 2] = u * c[2]! + v * c[5]! + w * c[8]!;
    }
    const x0 = p[0]!, y0 = p[1]!, z0 = p[2]!, r0 = radii[t[0]!]!;
    const ax = p[3]! - x0, ay = p[4]! - y0, az = p[5]! - z0, bx = p[6]! - x0, by = p[7]! - y0, bz = p[8]! - z0, gx = p[9]! - x0, gy = p[10]! - y0, gz = p[11]! - z0;
    const c0x = by * gz - bz * gy, c0y = bz * gx - bx * gz, c0z = bx * gy - by * gx, det = ax * c0x + ay * c0y + az * c0z;
    this.det = det;
    if (Math.abs(det) < 1e-12) return false;
    const c1x = gy * az - gz * ay, c1y = gz * ax - gx * az, c1z = gx * ay - gy * ax, c2x = ay * bz - az * by, c2y = az * bx - ax * bz, c2z = ax * by - ay * bx;
    const r1 = radii[t[4]!]!, r2 = radii[t[8]!]!, r3 = radii[t[12]!]!;
    const k0 = 0.5 * (ax * ax + ay * ay + az * az - r1 * r1 + r0 * r0) / det, k1 = 0.5 * (bx * bx + by * by + bz * bz - r2 * r2 + r0 * r0) / det, k2 = 0.5 * (gx * gx + gy * gy + gz * gz - r3 * r3 + r0 * r0) / det;
    const m0 = (r0 - r1) / det, m1 = (r0 - r2) / det, m2 = (r0 - r3) / det;
    const ux = k0 * c0x + k1 * c1x + k2 * c2x, uy = k0 * c0y + k1 * c1y + k2 * c2y, uz = k0 * c0z + k1 * c1z + k2 * c2z, vx = m0 * c0x + m1 * c1x + m2 * c2x, vy = m0 * c0y + m1 * c1y + m2 * c2y, vz = m0 * c0z + m1 * c1z + m2 * c2z;
    const qa = vx * vx + vy * vy + vz * vz - 1, qb = 2 * (ux * vx + uy * vy + uz * vz - r0), qc = ux * ux + uy * uy + uz * uz - r0 * r0, q = -0.5 * (qb + (qb >= 0 ? 1 : -1) * Math.sqrt(qb * qb - 4 * qa * qc));
    let one = q / qa, two = qc / q;
    if (one > two) [one, two] = [two, one];
    for (const [at, rho] of [[0, one], [4, two]] as const) { four[at] = x0 + ux + vx * rho; four[at + 1] = y0 + uy + vy * rho; four[at + 2] = z0 + uz + vz * rho; four[at + 3] = rho; }
    return true;
  }
  private readonly p4 = new Float64Array(12);
  private det = 0;

  /** The number of the vertex whose atoms are in `t`, stored if new. The lattice offset from the stored copy goes to `placed`, and `t` is left in order. */
  private enter(x: number, y: number, z: number, rho: number): number {
    const { t, crystal, placed } = this;
    for (let i = 1; i < 4; i++) for (let j = i; j > 0 && this.after(4 * (j - 1), 4 * j); j--) for (let k = 0; k < 4; k++) { const h = t[4 * j + k]!; t[4 * j + k] = t[4 * j - 4 + k]!; t[4 * j - 4 + k] = h; }
    const a = t[1]!, b = t[2]!, g = t[3]!;
    let hash = 17;
    for (let i = 0; i < 4; i++) { hash = Math.imul(hash, 31) + t[4 * i]! | 0; hash = Math.imul(hash, 31) + (t[4 * i + 1]! - a) * 961 + (t[4 * i + 2]! - b) * 31 + t[4 * i + 3]! - g | 0; }
    hash ^= hash >>> 15; hash = Math.imul(hash, 0x2c1b3c6d); hash ^= hash >>> 12;
    let slot = (hash >>> 0) % this.table.length;
    // Two spheres can touch the same four atoms, so which of them it is belongs to the name. It is asked only when the atoms match.
    let which = -1;
    for (let held = this.table[slot]!; held; held = this.table[slot]!) {
      const v = held - 1;
      if (this.same(v, a, b, g)) {
        if (which < 0) which = this.whichSphere(x, y, z, rho);
        if (this.larger.values[v] === which) {
          const s = this.shifts.values;
          placed[0] = a - s[12 * v]!; placed[1] = b - s[12 * v + 1]!; placed[2] = g - s[12 * v + 2]!;
          return v;
        }
      }
      slot = (slot + 1) % this.table.length;
    }
    if (which < 0) which = this.whichSphere(x, y, z, rho);
    const v = this.vertices++, inv = crystal.inverse, c = crystal.cell;
    const ha = Math.floor(x * inv[0]! + y * inv[3]! + z * inv[6]!), hb = Math.floor(x * inv[1]! + y * inv[4]! + z * inv[7]!), hc = Math.floor(x * inv[2]! + y * inv[5]! + z * inv[8]!);
    const centre = this.centre.room(3 * v + 3), atoms = this.atoms.room(4 * v + 4), shifts = this.shifts.room(12 * v + 12);
    centre[3 * v] = x - ha * c[0]! - hb * c[3]! - hc * c[6]!; centre[3 * v + 1] = y - ha * c[1]! - hb * c[4]! - hc * c[7]!; centre[3 * v + 2] = z - ha * c[2]! - hb * c[5]! - hc * c[8]!;
    this.radius.room(v + 1)[v] = rho; this.larger.room(v + 1)[v] = which; this.explored.room(v + 1)[v] = 0;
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
  /** The smaller or the larger of the two spheres touching four atoms; two of one size, mirrored in a plane the atoms nearly share, are told apart by their side of it. */
  private whichSphere(x: number, y: number, z: number, rho: number): number {
    const solved = this.touchFour(), { four, p4: p } = this, small = four[3]!, large = four[7]!;
    // Four atoms nearly in a plane leave the two sizes to rounding, and their spheres are mirror images: the side decides.
    if (solved && Math.abs(this.det) > FLAT && !(Number.isFinite(small) && Number.isFinite(large) && large - small <= ALIKE)) {
      return Number.isFinite(small) && Number.isFinite(large) && Math.abs(large - rho) < Math.abs(small - rho) ? 1 : 0;
    }
    const ax = p[3]! - p[0]!, ay = p[4]! - p[1]!, az = p[5]! - p[2]!, bx = p[6]! - p[0]!, by = p[7]! - p[1]!, bz = p[8]! - p[2]!;
    return (x - p[0]!) * (ay * bz - az * by) + (y - p[1]!) * (az * bx - ax * bz) + (z - p[2]!) * (ax * by - ay * bx) > 0 ? 3 : 2;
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

  /** How near an atom must come to be met before the end guessed so far. Along an open conic the radius is widest at an end, and the centre strays from the straight line by no more than the radius's change times the bend. */
  private measure(): void {
    if (this.closed) { this.bound = this.needed = Infinity; return; }
    const wide = Math.max(this.rho0, this.nextRho), root = Math.sqrt(Math.max(this.b * this.b - 4 * this.a * this.c, 0));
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
  private readonly complete = (seen: number): boolean => this.reach < Infinity && seen >= (this.closed ? 2 * (this.rho0 + this.crystal.largest) + 6 : this.needed + this.crystal.largest);

  /** Follow the edge of vertex `v` that leaves atom `fourth` behind. The far end goes to `end` (centre, radius, narrowest radius, where) and `met`; false when rounding made it impossible. */
  private follow(v: number, fourth: number): boolean {
    const { crystal, three, left } = this, { frac, cell: g, radii } = crystal, atoms = this.atoms.values, shifts = this.shifts.values, p = this.p4;
    for (let i = 0, slot = 0; i < 4; i++) {
      const out = i === fourth ? left : three, at = i === fourth ? 0 : 4 * slot, where = i === fourth ? 9 : 3 * slot++, a = atoms[4 * v + i]!, sa = shifts[12 * v + 3 * i]!, sb = shifts[12 * v + 3 * i + 1]!, sc = shifts[12 * v + 3 * i + 2]!;
      out[at] = a; out[at + 1] = sa; out[at + 2] = sb; out[at + 3] = sc;
      const u = frac[3 * a]! + sa, w = frac[3 * a + 1]! + sb, t = frac[3 * a + 2]! + sc;
      p[where] = u * g[0]! + w * g[3]! + t * g[6]!; p[where + 1] = u * g[1]! + w * g[4]! + t * g[7]!; p[where + 2] = u * g[2]! + w * g[5]! + t * g[8]!;
    }
    const x = this.centre.values[3 * v]!, y = this.centre.values[3 * v + 1]!, z = this.centre.values[3 * v + 2]!, rho = this.radius.values[v]!;
    const ox = this.ox = p[0]!, oy = this.oy = p[1]!, oz = this.oz = p[2]!, r0 = this.r0 = radii[three[0]!]!, r1 = radii[three[4]!]!, r2 = radii[three[8]!]!;
    const ax = p[3]! - ox, ay = p[4]! - oy, az = p[5]! - oz, bx = p[6]! - ox, by = p[7]! - oy, bz = p[8]! - oz;
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const size = Math.sqrt(nx * nx + ny * ny + nz * nz); nx /= size; ny /= size; nz /= size; this.nx = nx; this.ny = ny; this.nz = nz;
    const d1 = r1 - r0, d2 = r2 - r0, g11 = ax * ax + ay * ay + az * az, g12 = ax * bx + ay * by + az * bz, g22 = bx * bx + by * by + bz * bz, det = g11 * g22 - g12 * g12;
    const k1 = 0.5 * (g11 - r1 * r1 + r0 * r0), k2 = 0.5 * (g22 - r2 * r2 + r0 * r0), e0 = (g22 * k1 - g12 * k2) / det, f0 = (g11 * k2 - g12 * k1) / det, e1 = (g12 * d2 - g22 * d1) / det, f1 = (g12 * d1 - g11 * d2) / det;
    const px = this.px = e0 * ax + f0 * bx, py = this.py = e0 * ay + f0 * by, pz = this.pz = e0 * az + f0 * bz, qx = this.qx = e1 * ax + f1 * bx, qy = this.qy = e1 * ay + f1 * by, qz = this.qz = e1 * az + f1 * bz;
    const a = this.a = 1 - (qx * qx + qy * qy + qz * qz), b = this.b = 2 * (r0 - (px * qx + py * qy + pz * qz)), c = this.c = r0 * r0 - (px * px + py * py + pz * pz);
    this.closed = a < 0; this.lowest = -Math.min(r0, r1, r2);
    const height = (x - ox) * nx + (y - oy) * ny + (z - oz) * nz, begin = this.begin = this.along(rho, height);
    const rise = a < 0 ? -height / Math.sqrt(-a) : 2 * height / (2 * a * rho + b), lift = a < 0 ? Math.sqrt(-a) * (rho + b / (2 * a)) : 1;
    const leaving = ((x - p[9]!) * (qx * rise + nx * lift) + (y - p[10]!) * (qy * rise + ny * lift) + (z - p[11]!) * (qz * rise + nz * lift)) / Math.max(rho + radii[left[0]!]!, 1e-12);
    this.way = leaving >= rise ? 1 : -1;
    // Ring by ring outwards, until no atom farther off can come near any sphere on the way to the end found so far.
    this.reach = this.bound = this.needed = Infinity; this.x0 = x; this.y0 = y; this.z0 = z; this.rho0 = rho; this.bend = Math.sqrt(qx * qx + qy * qy + qz * qz);
    crystal.sweep(x, y, z, this.meet, this.complete);
    if (this.reach === Infinity) return false;
    const { end, met } = this;
    for (;;) {
      const r = this.nextRho, cx = this.gx, cy = this.gy, cz = this.gz;
      end[0] = cx; end[1] = cy; end[2] = cz; end[3] = r;
      // The sweep saw every atom that could matter unless it needed copies from beyond the margin, or the way is a closed curve.
      if (!this.closed && this.needed + crystal.largest <= crystal.margin || crystal.nearest(cx, cy, cz) >= r - EMPTY) break;
      const { atom, sa, sb, sc } = crystal, u = frac[3 * atom]! + sa, w = frac[3 * atom + 1]! + sb, t = frac[3 * atom + 2]! + sc;
      if (met[0] === atom && met[1] === sa && met[2] === sb && met[3] === sc) return false;
      if (!this.touch(atom, sa, sb, sc, u * g[0]! + w * g[3]! + t * g[6]!, u * g[1]! + w * g[4]! + t * g[7]!, u * g[2]! + w * g[5]! + t * g[8]!, radii[atom]!) || this.trial >= this.reach) return false;
      this.keep(atom, sa, sb, sc);
    }
    const root = Math.sqrt(Math.max(b * b - 4 * a * c, 0)), u1 = (-b - root) / (2 * a), u2 = (-b + root) / (2 * a), plane = Math.abs(a) < 1e-14 ? -c / b : a < 0 ? Math.min(u1, u2) : Math.max(u1, u2);
    const turn = this.way * (Math.PI - begin), crossed = a < 0 ? turn - 2 * Math.PI * Math.floor(turn / (2 * Math.PI)) < this.reach : begin * (begin + this.way * this.reach) < 0;
    const least = Math.min(rho, end[3]!);
    if (crossed && plane < least) { end[4] = plane; end[5] = ox + px + qx * plane; end[6] = oy + py + qy * plane; end[7] = oz + pz + qz * plane; }
    else { end[4] = least; const here = rho <= end[3]!; end[5] = here ? x : end[0]!; end[6] = here ? y : end[1]!; end[7] = here ? z : end[2]!; }
    return true;
  }
}
export { reachOf };
