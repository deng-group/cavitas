import type { Mat3 } from "../types";

/**
 * Points in empty space carried by the atoms around them (`spec/rendering/cavities.md`, "carried by the framework").
 *
 * A point is attached once, to the atoms whose surfaces are nearest it across the cell's faces, and moves with them on every frame. Two kinds are carried. A point of a wall takes the move of the atom surface it stands on, blended over atoms about as near. The centre of a sphere is not a weighted mean of its atoms' moves: it is the point widest from them, so it is brought back to that point among the same atoms.
 *
 * Coordinates are continuous along a run (no atom jumps a cell between frames), so a move is a plain difference and no minimum image is taken after the attachment.
 */
export interface Bodies {
  /** Every site's coordinates on the frame attached to, three a site. */
  positions: ArrayLike<number>;
  /** The sites that carry, and the radius of each. */
  sites: Int32Array;
  radii: Float32Array;
  matrix: Mat3;
  inverse: Mat3;
}

/** The nearest atom surfaces of a point: the site, its radius, and the whole-cell offset of the image that is near. */
export interface Nearest {
  count: number;
  site: Int32Array;
  radius: Float32Array;
  gap: Float32Array;
  offset: Float32Array;
}

const BIN = 3;
const MOST_BINS = 64;

/** The carrying atoms in bins over the cell, asked for the surfaces nearest a point. */
export class Surroundings {
  private readonly shape: [number, number, number];
  private readonly first: Int32Array;
  private readonly order: Int32Array;
  private readonly home: Float32Array;
  private readonly shift: Float32Array;
  private readonly width: number;
  private readonly widest: number;

  constructor(private readonly bodies: Bodies) {
    const { inverse, matrix, positions, sites, radii } = bodies;
    const heights = [0, 1, 2].map(axis => 1 / Math.hypot(inverse[0][axis], inverse[1][axis], inverse[2][axis]));
    this.shape = heights.map(height => Math.max(1, Math.min(MOST_BINS, Math.floor(height / BIN)))) as [number, number, number];
    this.width = Math.min(...heights.map((height, axis) => height / this.shape[axis]));
    let widest = 0;
    for (const radius of radii) widest = Math.max(widest, radius);
    this.widest = widest;
    const [n0, n1, n2] = this.shape;
    this.home = new Float32Array(sites.length * 3);
    this.shift = new Float32Array(sites.length * 3);
    const bin = new Int32Array(sites.length);
    this.first = new Int32Array(n0 * n1 * n2 + 1);
    for (let body = 0; body < sites.length; body += 1) {
      const at = 3 * sites[body];
      const x = positions[at], y = positions[at + 1], z = positions[at + 2];
      const whole = [0, 1, 2].map(axis => Math.floor(x * inverse[0][axis] + y * inverse[1][axis] + z * inverse[2][axis]));
      const inside = [0, 1, 2].map(axis => x * inverse[0][axis] + y * inverse[1][axis] + z * inverse[2][axis] - whole[axis]);
      for (let d = 0; d < 3; d += 1) {
        const back = -(whole[0] * matrix[0][d] + whole[1] * matrix[1][d] + whole[2] * matrix[2][d]);
        this.shift[3 * body + d] = back;
        this.home[3 * body + d] = positions[at + d] + back;
      }
      const [a, b, c] = inside.map((value, axis) => Math.min(this.shape[axis] - 1, Math.floor(value * this.shape[axis])));
      bin[body] = (a * n1 + b) * n2 + c;
      this.first[bin[body] + 1] += 1;
    }
    for (let at = 1; at < this.first.length; at += 1) this.first[at] += this.first[at - 1];
    const next = this.first.slice();
    this.order = new Int32Array(sites.length);
    for (let body = 0; body < sites.length; body += 1) this.order[next[bin[body]]++] = body;
  }

  nearest(x: number, y: number, z: number, count: number, into?: Nearest): Nearest {
    const found = into ?? { count: 0, site: new Int32Array(count), radius: new Float32Array(count), gap: new Float32Array(count), offset: new Float32Array(3 * count) };
    found.count = 0;
    const { matrix, inverse, sites, radii } = this.bodies;
    if (!sites.length) return found;
    const [n0, n1, n2] = this.shape;
    const b0 = Math.floor((x * inverse[0][0] + y * inverse[1][0] + z * inverse[2][0]) * n0);
    const b1 = Math.floor((x * inverse[0][1] + y * inverse[1][1] + z * inverse[2][1]) * n1);
    const b2 = Math.floor((x * inverse[0][2] + y * inverse[1][2] + z * inverse[2][2]) * n2);
    for (let shell = 0; ; shell += 1) {
      for (let i = -shell; i <= shell; i += 1) for (let j = -shell; j <= shell; j += 1) {
        const edge = Math.abs(i) === shell || Math.abs(j) === shell;
        for (let k = -shell; k <= shell; k += edge || shell === 0 ? 1 : 2 * shell) {
          const c0 = Math.floor((b0 + i) / n0), c1 = Math.floor((b1 + j) / n1), c2 = Math.floor((b2 + k) / n2);
          const bin = ((b0 + i - c0 * n0) * n1 + (b1 + j - c1 * n1)) * n2 + (b2 + k - c2 * n2);
          const from = this.first[bin], to = this.first[bin + 1];
          if (from === to) continue;
          const ox = c0 * matrix[0][0] + c1 * matrix[1][0] + c2 * matrix[2][0];
          const oy = c0 * matrix[0][1] + c1 * matrix[1][1] + c2 * matrix[2][1];
          const oz = c0 * matrix[0][2] + c1 * matrix[1][2] + c2 * matrix[2][2];
          for (let at = from; at < to; at += 1) {
            const body = this.order[at];
            const dx = this.home[3 * body] + ox - x, dy = this.home[3 * body + 1] + oy - y, dz = this.home[3 * body + 2] + oz - z;
            const gap = Math.sqrt(dx * dx + dy * dy + dz * dz) - radii[body];
            if (found.count === count && gap >= found.gap[count - 1]) continue;
            let place = found.count < count ? found.count++ : count - 1;
            for (; place > 0 && found.gap[place - 1] > gap; place -= 1) {
              found.gap[place] = found.gap[place - 1]; found.site[place] = found.site[place - 1]; found.radius[place] = found.radius[place - 1];
              found.offset.copyWithin(3 * place, 3 * place - 3, 3 * place);
            }
            found.gap[place] = gap; found.site[place] = sites[body]; found.radius[place] = radii[body];
            found.offset[3 * place] = this.shift[3 * body] + ox;
            found.offset[3 * place + 1] = this.shift[3 * body + 1] + oy;
            found.offset[3 * place + 2] = this.shift[3 * body + 2] + oz;
          }
        }
      }
      if (found.count === count && found.gap[count - 1] <= shell * this.width - this.widest) return found;
    }
  }
}

/** How many atom surfaces a wall point is held by, and over how much further than the nearest one they share it, Å. */
const WALL_ATOMS = 12;
const WALL_BLEND = 0.3;

/** Wall points held by the surfaces nearest them. A surface's share falls to nothing at the first one left out, so no point changes hands abruptly. */
export class WallAttachment {
  private readonly site: Int32Array;
  private readonly share: Float32Array;
  readonly count: number;

  /** `coarseness`: how many times further apart than they should be the points stand; each then speaks for more atoms, so more of them share it. */
  constructor(points: ArrayLike<number>, around: Surroundings, coarseness = 1) {
    const blend = WALL_BLEND * Math.max(1, coarseness);
    this.count = points.length / 3;
    this.site = new Int32Array(this.count * WALL_ATOMS);
    this.share = new Float32Array(this.count * WALL_ATOMS);
    let near: Nearest | undefined;
    for (let point = 0; point < this.count; point += 1) {
      near = around.nearest(points[3 * point], points[3 * point + 1], points[3 * point + 2], WALL_ATOMS + 1, near);
      const last = Math.exp((near.gap[0] - near.gap[WALL_ATOMS]) / blend);
      let sum = 0;
      for (let k = 0; k < WALL_ATOMS; k += 1) {
        const share = Math.exp((near.gap[0] - near.gap[k]) / blend) - last;
        this.site[point * WALL_ATOMS + k] = near.site[k];
        this.share[point * WALL_ATOMS + k] = share;
        sum += share;
      }
      // Every surface as far as the first left out: they share alike.
      for (let k = 0; k < WALL_ATOMS; k += 1) this.share[point * WALL_ATOMS + k] = sum > 1e-9 ? this.share[point * WALL_ATOMS + k] / sum : 1 / WALL_ATOMS;
    }
  }

  /** Each point's move from frame `rest` to frame `now`, three numbers a point, in the coordinates' own units. */
  moves(rest: ArrayLike<number>, now: ArrayLike<number>, into: Float32Array = new Float32Array(this.count * 3)): Float32Array {
    for (let point = 0, at = 0; point < this.count; point += 1) {
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < WALL_ATOMS; k += 1, at += 1) {
        const share = this.share[at], site = 3 * this.site[at];
        x += share * (now[site] - rest[site]); y += share * (now[site + 1] - rest[site + 1]); z += share * (now[site + 2] - rest[site + 2]);
      }
      into[3 * point] = x; into[3 * point + 1] = y; into[3 * point + 2] = z;
    }
    return into;
  }
}

/** How many atom surfaces a sphere is held between; how softly the nearest of them is chosen, Å; how firmly a centre free to slide along an open way stays by its atoms, per Å; the steps that bring it to rest and the longest of them, Å. */
const SPHERE_ATOMS = 32;
const CONTACT_BLEND = 0.1;
const HOLD = 0.1;
const STEPS = 8;
const LONGEST_STEP = 0.3;

/** A sphere held between the surfaces around it: its centre stays the widest point among them and its radius their gap, each as a change from the sphere given. */
export class SphereAttachment {
  private readonly near: Nearest;
  private readonly atoms = new Float64Array(3 * SPHERE_ATOMS);
  private readonly settled = new Float64Array(4);
  private readonly found = new Float64Array(4);

  constructor(private readonly centre: readonly [number, number, number], around: Surroundings, rest: ArrayLike<number>) {
    this.near = around.nearest(centre[0], centre[1], centre[2], SPHERE_ATOMS);
    this.settle(rest, rest, this.settled);
  }

  /** The change of centre (three numbers) and of radius from frame `rest` to frame `now`. */
  change(rest: ArrayLike<number>, now: ArrayLike<number>, into: Float64Array): Float64Array {
    this.settle(rest, now, this.found);
    for (let k = 0; k < 4; k += 1) into[k] = this.found[k] - this.settled[k];
    return into;
  }

  /** Newton steps up the soft minimum of the gaps, from the centre moved with its atoms as one body. */
  private settle(rest: ArrayLike<number>, now: ArrayLike<number>, into: Float64Array): void {
    const { near, atoms } = this;
    const count = near.count;
    const drift = [0, 0, 0];
    for (let k = 0; k < count; k += 1) for (let d = 0; d < 3; d += 1) {
      const at = 3 * near.site[k] + d;
      atoms[3 * k + d] = now[at] + near.offset[3 * k + d];
      drift[d] += (now[at] - rest[at]) / count;
    }
    const hx = this.centre[0] + drift[0], hy = this.centre[1] + drift[1], hz = this.centre[2] + drift[2];
    let x = hx, y = hy, z = hz;
    const gapAt = (k: number): number => Math.hypot(x - atoms[3 * k], y - atoms[3 * k + 1], z - atoms[3 * k + 2]) - near.radius[k];
    for (let step = 0; step < STEPS; step += 1) {
      let least = Infinity;
      for (let k = 0; k < count; k += 1) least = Math.min(least, gapAt(k));
      let sum = 0, gx = 0, gy = 0, gz = 0, xx = 0, yy = 0, zz = 0, xy = 0, xz = 0, yz = 0;
      for (let k = 0; k < count; k += 1) {
        const gap = gapAt(k), share = Math.exp((least - gap) / CONTACT_BLEND), far = Math.max(1e-6, gap + near.radius[k]);
        const ux = (x - atoms[3 * k]) / far, uy = (y - atoms[3 * k + 1]) / far, uz = (z - atoms[3 * k + 2]) / far;
        sum += share; gx += share * ux; gy += share * uy; gz += share * uz;
        xx += share * ux * ux; yy += share * uy * uy; zz += share * uz * uz; xy += share * ux * uy; xz += share * ux * uz; yz += share * uy * uz;
      }
      gx /= sum; gy /= sum; gz /= sum;
      const own = HOLD + 0.3, sharp = 1 / CONTACT_BLEND;
      const a = sharp * (xx / sum - gx * gx) + own, b = sharp * (xy / sum - gx * gy), c = sharp * (xz / sum - gx * gz);
      const e = sharp * (yy / sum - gy * gy) + own, f = sharp * (yz / sum - gy * gz), i = sharp * (zz / sum - gz * gz) + own;
      const p = gx - HOLD * (x - hx), q = gy - HOLD * (y - hy), r = gz - HOLD * (z - hz);
      const A = e * i - f * f, B = c * f - b * i, C = b * f - c * e, det = a * A + b * B + c * C;
      let dx = (A * p + B * q + C * r) / det;
      let dy = (B * p + (a * i - c * c) * q + (b * c - a * f) * r) / det;
      let dz = (C * p + (b * c - a * f) * q + (a * e - b * b) * r) / det;
      const long = Math.hypot(dx, dy, dz), held = long > LONGEST_STEP ? LONGEST_STEP / long : 1;
      x += dx *= held; y += dy *= held; z += dz *= held;
      if (long < 1e-4) break;
    }
    let radius = Infinity;
    for (let k = 0; k < count; k += 1) radius = Math.min(radius, gapAt(k));
    into[0] = x; into[1] = y; into[2] = z; into[3] = radius;
  }
}
