/** The atoms of a periodic cell, and the exact nearest surface to any point. Copies are kept only as far out as the widest empty sphere needs, in bins, and every array is kept for the next frame. */

export type Cell = ArrayLike<number>; // nine numbers, the lattice vectors as rows
const BIN = 2.5;

export function inverseOf(m: Cell): Float64Array {
  const [a, b, c, d, e, f, g, h, i] = [m[0]!, m[1]!, m[2]!, m[3]!, m[4]!, m[5]!, m[6]!, m[7]!, m[8]!];
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-9)) throw new Error("cavitas: the cell has no volume");
  return Float64Array.of(A / det, (c * h - b * i) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, (c * d - a * f) / det, C / det, (b * g - a * h) / det, (a * e - b * d) / det);
}
export const volumeOf = (m: Cell): number => Math.abs(m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) + m[1]! * (m[5]! * m[6]! - m[3]! * m[8]!) + m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!));
/** How far one angstrom reaches along each fractional axis. */
export const reachOf = (inverse: Float64Array): number[] => [0, 1, 2].map((k) => Math.hypot(inverse[k]!, inverse[3 + k]!, inverse[6 + k]!));

export class Crystal {
  cell: Float64Array = new Float64Array(9);
  inverse: Float64Array = new Float64Array(9);
  n = 0;
  frac: Float64Array = new Float64Array(0);
  radii: Float64Array = new Float64Array(0);
  largest = 0;
  margin = 6;
  /** What the last `nearest` found. */
  height = 0; atom = 0; sa = 0; sb = 0; sc = 0;
  /** What the last `near` found: copies, and the lattice shift to add to theirs. */
  found = new Int32Array(256); count = 0; ha = 0; hb = 0; hc = 0;
  private distances = new Float64Array(256);
  private m = 0;
  x = new Float64Array(0); y = new Float64Array(0); z = new Float64Array(0); r = new Float64Array(0);
  owner = new Int32Array(0); shift = new Int8Array(0);
  private start = new Int32Array(0); items = new Int32Array(0);
  private low = [0, 0, 0]; private dims = [1, 1, 1];

  set(cell: Cell, frac: Float64Array, radii: Float64Array): void {
    this.cell.set(cell as ArrayLike<number>); this.inverse = inverseOf(cell);
    this.n = radii.length; this.frac = frac; this.radii = radii;
    this.largest = radii.reduce((a, b) => Math.max(a, b), 0);
    this.spread(this.margin);
  }

  spread(margin: number): void {
    this.margin = margin;
    const { cell: c, frac: f, n } = this, reach = reachOf(this.inverse).map((r) => r * margin), steps = reach.map((r) => Math.ceil(r) + 1);
    for (let round = 0; round < 2; round++) {
      let m = 0;
      for (let i = -steps[0]!; i <= steps[0]!; i++) for (let j = -steps[1]!; j <= steps[1]!; j++) for (let k = -steps[2]!; k <= steps[2]!; k++) {
        for (let a = 0; a < n; a++) {
          const u = f[3 * a]! + i, v = f[3 * a + 1]! + j, w = f[3 * a + 2]! + k;
          if (u < -reach[0]! || u > 1 + reach[0]! || v < -reach[1]! || v > 1 + reach[1]! || w < -reach[2]! || w > 1 + reach[2]!) continue;
          if (m < this.x.length) {
            this.x[m] = u * c[0]! + v * c[3]! + w * c[6]!; this.y[m] = u * c[1]! + v * c[4]! + w * c[7]!; this.z[m] = u * c[2]! + v * c[5]! + w * c[8]!;
            this.r[m] = this.radii[a]!; this.owner[m] = a; this.shift[3 * m] = i; this.shift[3 * m + 1] = j; this.shift[3 * m + 2] = k;
          }
          m++;
        }
      }
      const fits = m <= this.x.length;
      this.m = m;
      if (fits) break;
      const room = Math.ceil(m * 1.25);
      this.x = new Float64Array(room); this.y = new Float64Array(room); this.z = new Float64Array(room); this.r = new Float64Array(room);
      this.owner = new Int32Array(room); this.shift = new Int8Array(3 * room); this.items = new Int32Array(room);
    }
    const all = [this.x, this.y, this.z];
    for (let d = 0; d < 3; d++) {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < this.m; i++) { const v = all[d]![i]!; if (v < lo) lo = v; if (v > hi) hi = v; }
      this.low[d] = lo; this.dims[d] = Math.floor((hi - lo) / BIN) + 1;
    }
    const size = this.dims[0]! * this.dims[1]! * this.dims[2]!;
    if (this.start.length < size + 1) this.start = new Int32Array(Math.ceil(size * 1.25) + 1);
    this.start.fill(0);
    for (let i = 0; i < this.m; i++) this.start[this.bin(i) + 1]!++;
    for (let b = 0; b < size; b++) this.start[b + 1]! += this.start[b]!;
    for (let i = this.m - 1; i >= 0; i--) this.items[--this.start[this.bin(i) + 1]!] = i;
    // The loop above left each bin's start one place late.
    for (let b = 0; b < size; b++) this.start[b] = this.start[b + 1]!;
    this.start[size] = this.m;
  }
  private bin(i: number): number {
    const { low, dims } = this;
    return (Math.floor((this.x[i]! - low[0]!) / BIN) * dims[1]! + Math.floor((this.y[i]! - low[1]!) / BIN)) * dims[2]! + Math.floor((this.z[i]! - low[2]!) / BIN);
  }

  /** The point brought into the home cell; the shift taken off is kept in `ha`, `hb`, `hc`. */
  private hx = 0; private hy = 0; private hz = 0;
  private home(x: number, y: number, z: number): void {
    const v = this.inverse, c = this.cell;
    const a = this.ha = Math.floor(x * v[0]! + y * v[3]! + z * v[6]!), b = this.hb = Math.floor(x * v[1]! + y * v[4]! + z * v[7]!), g = this.hc = Math.floor(x * v[2]! + y * v[5]! + z * v[8]!);
    this.hx = x - a * c[0]! - b * c[3]! - g * c[6]!; this.hy = y - a * c[1]! - b * c[4]! - g * c[7]!; this.hz = z - a * c[2]! - b * c[5]! - g * c[8]!;
  }

  /** Visit the bins around the home point ring by ring. `take` handles one bin's copies; `done` is told how far out everything has been seen. */
  private rings(take: (from: number, to: number) => void, done: (seen: number) => boolean): void {
    const { low, dims, start, hx, hy, hz } = this, nx = dims[0]!, ny = dims[1]!, nz = dims[2]!;
    const fx = (hx - low[0]!) / BIN, fy = (hy - low[1]!) / BIN, fz = (hz - low[2]!) / BIN, bx = Math.floor(fx), by = Math.floor(fy), bz = Math.floor(fz);
    const edge = Math.min(fx - bx, bx + 1 - fx, fy - by, by + 1 - fy, fz - bz, bz + 1 - fz) * BIN, most = Math.max(bx, nx - 1 - bx, by, ny - 1 - by, bz, nz - 1 - bz);
    for (let ring = 0; ring <= most; ring++) {
      const x0 = Math.max(0, bx - ring), x1 = Math.min(nx - 1, bx + ring), y0 = Math.max(0, by - ring), y1 = Math.min(ny - 1, by + ring), z0 = Math.max(0, bz - ring), z1 = Math.min(nz - 1, bz + ring);
      for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) {
        const row = (i * ny + j) * nz;
        if (i - bx === ring || bx - i === ring || j - by === ring || by - j === ring) { take(start[row + z0]!, start[row + z1 + 1]!); continue; }
        if (bz - ring >= 0) take(start[row + bz - ring]!, start[row + bz - ring + 1]!);
        if (ring > 0 && bz + ring < nz) take(start[row + bz + ring]!, start[row + bz + ring + 1]!);
      }
      if (done(ring * BIN + edge)) return;
    }
  }

  /** Hand over the copies around a point, bin by bin and ring by ring, with the lattice shift and the vector to add to theirs, until `done` says enough has been seen. */
  sweep(px: number, py: number, pz: number, take: (from: number, to: number, ha: number, hb: number, hc: number, sx: number, sy: number, sz: number) => void, done: (seen: number) => boolean): void {
    this.home(px, py, pz);
    const { ha, hb, hc, cell: c } = this, sx = ha * c[0]! + hb * c[3]! + hc * c[6]!, sy = ha * c[1]! + hb * c[4]! + hc * c[7]!, sz = ha * c[2]! + hb * c[5]! + hc * c[8]!;
    this.rings((from, to) => { if (to > from) take(from, to, ha, hb, hc, sx, sy, sz); }, done);
  }

  private best = 0; private pick = 0;
  private readonly closer = (from: number, to: number): void => {
    const { items, x, y, z, r, hx, hy, hz } = this;
    let best = this.best, pick = this.pick;
    for (let at = from; at < to; at++) {
      const i = items[at]!, dx = x[i]! - hx, dy = y[i]! - hy, dz = z[i]! - hz, reach = best + r[i]!, square = dx * dx + dy * dy + dz * dz;
      if (reach > 0 && square < reach * reach) { best = Math.sqrt(square) - r[i]!; pick = i; }
      else if (reach <= 0) { const h = Math.sqrt(square) - r[i]!; if (h < best) { best = h; pick = i; } }
    }
    this.best = best; this.pick = pick;
  };
  private readonly enough = (seen: number): boolean => seen - this.largest >= this.best;

  /** Clearance of a point, with the atom and lattice shift of the surface that sets it in `atom`, `sa`, `sb`, `sc`. */
  nearest(px: number, py: number, pz: number): number {
    this.home(px, py, pz);
    this.best = 1e9;
    this.rings(this.closer, this.enough);
    const i = this.pick;
    this.atom = this.owner[i]!; this.sa = this.shift[3 * i]! + this.ha; this.sb = this.shift[3 * i + 1]! + this.hb; this.sc = this.shift[3 * i + 2]! + this.hc;
    return this.height = this.best;
  }

  private wanted = 0;
  private readonly gather = (from: number, to: number): void => {
    const { items, x, y, z, hx, hy, hz } = this;
    if (this.count + to - from > this.found.length) {
      const room = 2 * (this.count + to - from), found = new Int32Array(room), distances = new Float64Array(room);
      found.set(this.found); distances.set(this.distances); this.found = found; this.distances = distances;
    }
    for (let at = from; at < to; at++) {
      const i = items[at]!, dx = x[i]! - hx, dy = y[i]! - hy, dz = z[i]! - hz;
      this.found[this.count] = i; this.distances[this.count++] = dx * dx + dy * dy + dz * dz;
    }
  };
  private readonly plenty = (seen: number): boolean => {
    let within = 0;
    for (let i = 0; i < this.count; i++) if (this.distances[i]! <= seen * seen) within++;
    return within >= this.wanted;
  };
  /** At least the `k` copies whose centres are nearest to a point, in `found`, with their shift in `ha`, `hb`, `hc`. */
  near(px: number, py: number, pz: number, k: number): void {
    this.home(px, py, pz);
    this.count = 0; this.wanted = Math.min(k, this.m);
    this.rings(this.gather, this.plenty);
  }
  get copies(): number { return this.m; }
}
