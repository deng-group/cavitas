import type { FieldShape } from "./field-pyramid";

/**
 * What a march reads of a region field: one texel of eight bytes a grid cube, which tells it all there is to know of the cube (`spec/rendering/mark-march.md`, "One read a cube").
 *
 * The march reads the field as a blend of a cube's eight samples with weights that are never negative and sum to one (the six-tetrahedron interpolant, `gl/region-sampling.ts`), so a cube whose eight samples lie on one side of the level holds no crossing. Two such cubes that touch share a sample and so lie on the same side.
 *
 * - **A cube the surface may pass through** holds its eight samples. The march evaluates the interpolant from them itself, at every sample it takes inside the cube.
 * - **Any other cube** holds eight distances, one for each way a ray may be heading (the signs of its direction): how many cubes along every axis that way, its own included, lie on its side. A ray leaves that block no sooner than it has crossed the room left in its own cube and the rest of the block along one axis, and every sample before that is known without a look. The cube's side is the top bit of all eight bytes, which is what its samples would have there; bytes whose top bits differ are samples.
 *
 * Measured the way the ray is heading, a wall the ray has passed or runs beside does not shorten its leaps as a distance measured every way does.
 *
 * After the proximity clouds of D. Cohen and Z. Sheffer, "Proximity clouds: an acceleration technique for 3D grid traversal", The Visual Computer 11(1):27-38 (1994), and the Chebyshev distance maps of L. J. Deakin and M. A. Knackstedt, "Efficient ray casting of volumetric images using distance maps for empty space skipping", Computational Visual Media 6(1):53-63 (2020), doi:10.1007/s41095-019-0155-y.
 */

const reds = new WeakMap<Uint8Array, Uint8Array<ArrayBuffer>>();

/** The field alone out of the RGBA bytes `data`, a byte a sample; made once for each array. The channels' solid is one body, so what is drawn of it reads neither a region's number nor its share, and a read of the field alone moves a quarter of the bytes. */
export function fieldReds(data: Uint8Array): Uint8Array<ArrayBuffer> {
  let red = reds.get(data);
  if (!red) {
    reds.set(data, red = new Uint8Array(data.length >> 2));
    for (let at = 0; at < red.length; at += 1) red[at] = data[4 * at];
  }
  return red;
}

/** The longest distance a byte beside the side's bit holds, in cubes. */
export const FARTHEST = 127;
/** Samples from here up are inside: the level stands at 127.5. */
const INSIDE = 128;
const known = new WeakMap<Uint8Array, Uint32Array<ArrayBuffer>>();

/**
 * The cubes of `data`, the RGBA bytes of a field (in red) of `size` samples along the texture axes x, y, z, two words a cube in the samples' order; made once for each array.
 *
 * Byte `b` of a cube is the sample, or the way, whose steps are +1 along texture z, y and x where bits 0, 1 and 2 of `b` are set: the fractional axes' order, which the texture axes reverse.
 */
export function fieldCubes(data: Uint8Array, size: FieldShape): Uint32Array<ArrayBuffer> {
  let cubes = known.get(data);
  if (!cubes) known.set(data, cubes = made(data, size));
  return cubes;
}

function made(data: Uint8Array, [nx, ny, nz]: FieldShape): Uint32Array<ArrayBuffer> {
  const count = nx * ny * nz;
  const words = new Uint32Array(2 * count);
  // Where the surface may pass, 0; elsewhere the longest distance, to be shortened below.
  const clear = new Uint8Array(count);
  const inside = new Uint8Array(count);
  for (let z = 0; z < nz; z += 1) {
    const above = z === nz - 1 ? 0 : z + 1;
    for (let y = 0; y < ny; y += 1) {
      const next = y === ny - 1 ? 0 : y + 1;
      const rows = [4 * (z * ny + y) * nx, 4 * (above * ny + y) * nx, 4 * (z * ny + next) * nx, 4 * (above * ny + next) * nx];
      let near = data[rows[0]] | (data[rows[1]] << 8) | (data[rows[2]] << 16) | (data[rows[3]] << 24);
      for (let x = 0; x < nx; x += 1) {
        const ahead = x === nx - 1 ? 0 : 4 * (x + 1);
        const far = data[rows[0] + ahead] | (data[rows[1] + ahead] << 8) | (data[rows[2] + ahead] << 16) | (data[rows[3] + ahead] << 24);
        const at = (z * ny + y) * nx + x;
        const some = (near | far) & 0x80808080;
        const all = near & far & 0x80808080;
        if (some === 0) clear[at] = FARTHEST;
        else if (all === (0x80808080 | 0)) { clear[at] = FARTHEST; inside[at] = INSIDE; }
        else { words[2 * at] = near; words[2 * at + 1] = far; }
        near = far;
      }
    }
  }
  const alongX = new Uint8Array(count);
  const alongY = new Uint8Array(count);
  const longest = Math.max(nx, ny, nz);
  const sweep: Sweep = { line: new Uint8Array(longest), reach: new Uint8Array(longest), places: new Int32Array(longest + FARTHEST), values: new Uint8Array(longest + FARTHEST) };
  for (const right of [0, 1]) {
    // Along x a distance is one more than the next cube's, round the cell twice so a line's ends know of each other.
    for (let row = 0; row < count; row += nx) {
      let open = true;
      for (let at = row; at < row + nx; at += 1) if (!clear[at]) { open = false; break; }
      let reach = FARTHEST;
      for (let turn = open ? nx - 1 : 2 * nx - 1; turn >= 0; turn -= 1) {
        const at = row + (right ? turn % nx : nx - 1 - (turn % nx));
        reach = clear[at] ? Math.min(FARTHEST, reach + 1) : 0;
        alongX[at] = reach;
      }
    }
    for (const up of [0, 1]) {
      for (let slab = 0; slab < count; slab += nx * ny) {
        for (let lane = slab; lane < slab + nx; lane += 1) {
          for (let at = 0; at < ny; at += 1) sweep.line[at] = alongX[lane + at * nx];
          block(sweep, ny, up);
          for (let at = 0; at < ny; at += 1) alongY[lane + at * nx] = sweep.reach[at];
        }
      }
      for (const forward of [0, 1]) {
        const way = forward + 2 * up + 4 * right;
        const word = way >> 2;
        const shift = 8 * (way & 3);
        const stride = nx * ny;
        for (let lane = 0; lane < stride; lane += 1) {
          for (let at = 0; at < nz; at += 1) sweep.line[at] = alongY[lane + at * stride];
          block(sweep, nz, forward);
          for (let at = 0; at < nz; at += 1) {
            const cube = lane + at * stride;
            if (clear[cube]) words[2 * cube + word] |= (sweep.reach[at] | inside[cube]) << shift;
          }
        }
      }
    }
  }
  return words;
}

/** One line of cubes: what its cubes hold so far, what they reach along it, and the cubes that may be the least of the block being grown, nearest last. */
interface Sweep { line: Uint8Array; reach: Uint8Array; places: Int32Array; values: Uint8Array }

/**
 * For each cube of a line, the longest block of cubes from it, one way along the line, whose every cube reaches as far as the block is long.
 *
 * From one cube to the next the block grows by one at most, so its least cube is kept as the least of a sliding window is, and a line costs the same whatever the distances. The line is begun as far round the cell as its longest block can be, so its ends know of each other.
 */
function block({ line, reach, places, values }: Sweep, length: number, forward: number): void {
  let first = 0;
  let last = 0;
  let size = 0;
  let longest = 0;
  for (let at = 0; at < length; at += 1) if (line[at] > longest) longest = line[at];
  for (let turn = length + longest - 1; turn >= 0; turn -= 1) {
    const at = forward ? turn % length : length - 1 - (turn % length);
    const own = line[at];
    if (own === 0) {
      first = last = size = 0;
      reach[at] = 0;
      continue;
    }
    while (last > first && values[last - 1] >= own) last -= 1;
    places[last] = turn;
    values[last] = own;
    last += 1;
    size = Math.min(FARTHEST, size + 1);
    while (places[first] >= turn + size) first += 1;
    while (values[first] < size) {
      size -= 1;
      while (places[first] >= turn + size) first += 1;
    }
    reach[at] = size;
  }
}
