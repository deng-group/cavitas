/** Which atoms stand near which, across the cell's faces. Contract: spec/engine/extensions.md, Bonds and neighbours. */

/** Atoms beside each atom: those of atom `s` are the entries from `starts[s]` up to `starts[s + 1]`. */
export interface Neighbours {
  starts: Uint32Array;
  /** The atom each entry names. */
  sites: Uint32Array;
  /** Three whole numbers an entry: the copy of that atom, in cells from the copy of `s` it stands beside. */
  images: Int32Array;
  /** How far apart they are, in Å. */
  distances: Float32Array;
}

type Rows = readonly (readonly number[])[];

/** The inverse of a cell whose rows are its vectors; a place in Å times it is one in the cell's own coordinates. */
function inverseOf([a, b, c]: Rows): number[][] {
  const cross = (u: readonly number[], v: readonly number[]) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const faces = [cross(b, c), cross(c, a), cross(a, b)], volume = a[0] * faces[0][0] + a[1] * faces[0][1] + a[2] * faces[0][2];
  return faces.map((face) => face.map((value) => value / volume));
}

/** The same numbers with room for more. */
const grown = <T extends Uint32Array | Int32Array | Float32Array>(held: T, length: number): T => {
  const larger = new (held.constructor as new (length: number) => T)(length);
  larger.set(held);
  return larger;
};

/** How many atoms a bin holds on average, at least: fewer, and the walk over bins costs more than the distances it spares. */
const ATOMS_A_BIN = 3;

/**
 * Every pair of atoms at most `distance` Å apart, seen from each atom of `centres` (all where left out). An atom is no
 * neighbour of itself, but its copies in other cells are. A place that is NaN has no neighbours and is nobody's.
 *
 * The cell is cut into bins, wider than `distance` wherever the cell is, and the atoms are laid bin by bin, so the
 * atoms of one bin look through the same few stretches of memory; a small cell is walked as many copies as it takes.
 * Asked for every atom, each pair is looked at once and written for both.
 */
export function neighboursWithin(positions: ArrayLike<number>, cell: Rows, distance: number, centres?: ArrayLike<number>): Neighbours {
  const count = positions.length / 3, [aa, bb, cc] = cell, [fa, fb, fc] = inverseOf(cell);
  const heights = [fa, fb, fc].map((face) => 1 / Math.hypot(...face));
  const most = Math.max(1, count / ATOMS_A_BIN), widest = Math.max(distance, Math.cbrt((heights[0] * heights[1] * heights[2]) / most));
  const [n0, n1, n2] = heights.map((height) => Math.max(1, Math.floor(height / widest)));
  const [r0, r1, r2] = [n0, n1, n2].map((size, axis) => Math.ceil((distance * size) / heights[axis] - 1e-9));
  const total = n0 * n1 * n2;

  // Each atom's bin and place in the cell, and the whole cells from where it was given to there.
  const bin = new Int32Array(count), turns = new Int32Array(3 * count), inside = new Float64Array(3 * count), first = new Uint32Array(total + 1);
  for (let site = 0, at = 0; site < count; site += 1, at += 3) {
    const x = positions[at], y = positions[at + 1], z = positions[at + 2];
    if (Number.isNaN(x)) { bin[site] = -1; continue; }
    const u = x * fa[0] + y * fa[1] + z * fa[2], v = x * fb[0] + y * fb[1] + z * fb[2], w = x * fc[0] + y * fc[1] + z * fc[2];
    const i = Math.floor(u), j = Math.floor(v), k = Math.floor(w);
    turns[at] = i;
    turns[at + 1] = j;
    turns[at + 2] = k;
    inside[at] = x - i * aa[0] - j * bb[0] - k * cc[0];
    inside[at + 1] = y - i * aa[1] - j * bb[1] - k * cc[1];
    inside[at + 2] = z - i * aa[2] - j * bb[2] - k * cc[2];
    const own = (Math.min(n0 - 1, Math.floor((u - i) * n0)) * n1 + Math.min(n1 - 1, Math.floor((v - j) * n1))) * n2 + Math.min(n2 - 1, Math.floor((w - k) * n2));
    bin[site] = own;
    first[own + 1] += 1;
  }
  for (let at = 0; at < total; at += 1) first[at + 1] += first[at];
  const present = first[total], next = first.slice(0, total), order = new Uint32Array(present), laid = new Float64Array(3 * present);
  for (let site = 0; site < count; site += 1) {
    if (bin[site] < 0) continue;
    const slot = next[bin[site]]++;
    order[slot] = site;
    laid[3 * slot] = inside[3 * site];
    laid[3 * slot + 1] = inside[3 * site + 1];
    laid[3 * slot + 2] = inside[3 * site + 2];
  }
  const wanted = centres && new Uint8Array(count);
  if (wanted) for (let index = 0; index < centres.length; index += 1) wanted[centres[index]] = 1;

  // Found atom by atom in the order they are laid: those of slot `s` end at `ends[s]`.
  const ends = new Uint32Array(present), farthest = distance * distance;
  let others = new Uint32Array(Math.max(1024, 8 * (centres?.length ?? count))), copyOf = new Uint32Array(others.length), squares = new Float32Array(others.length), found = 0;
  /** The stretches of atoms a bin looks through: from, to, and the copy they stand in. */
  const stretches: number[] = [], copies: number[] = [];
  for (let b0 = 0; b0 < n0; b0 += 1) for (let b1 = 0; b1 < n1; b1 += 1) for (let b2 = 0; b2 < n2; b2 += 1) {
    const own = (b0 * n1 + b1) * n2 + b2, begin = first[own], end = first[own + 1];
    if (begin === end) continue;
    stretches.length = 0;
    for (let i = b0 - r0; i <= b0 + r0; i += 1) for (let j = b1 - r1; j <= b1 + r1; j += 1) {
      const s0 = Math.floor(i / n0), s1 = Math.floor(j / n1), row = ((i - s0 * n0) * n1 + (j - s1 * n1)) * n2;
      for (let s2 = Math.floor((b2 - r2) / n2); s2 * n2 <= b2 + r2; s2 += 1) {
        if (!wanted && (s0 || s1 || s2) < 0) continue;
        const low = first[row + Math.max(0, b2 - r2 - s2 * n2)], high = first[row + Math.min(n2, b2 + r2 + 1 - s2 * n2)];
        if (low === high) continue;
        let copy = 0;
        while (copy < copies.length && (copies[copy] !== s0 || copies[copy + 1] !== s1 || copies[copy + 2] !== s2)) copy += 3;
        if (copy === copies.length) copies.push(s0, s1, s2);
        stretches.push(low, high, copy);
      }
    }
    for (let slot = begin; slot < end; slot += 1) {
      if (!wanted || wanted[order[slot]]) for (let stretch = 0; stretch < stretches.length; stretch += 3) {
        const high = stretches[stretch + 1], copy = stretches[stretch + 2], s0 = copies[copy], s1 = copies[copy + 1], s2 = copies[copy + 2];
        const fx = s0 * aa[0] + s1 * bb[0] + s2 * cc[0] - laid[3 * slot], fy = s0 * aa[1] + s1 * bb[1] + s2 * cc[1] - laid[3 * slot + 1], fz = s0 * aa[2] + s1 * bb[2] + s2 * cc[2] - laid[3 * slot + 2];
        const itself = s0 || s1 || s2 ? -1 : slot, low = wanted || itself < 0 ? stretches[stretch] : Math.max(stretches[stretch], slot + 1);
        if (found + high - low > others.length) {
          const length = 2 * others.length + high;
          others = grown(others, length);
          copyOf = grown(copyOf, length);
          squares = grown(squares, length);
        }
        for (let other = low; other < high; other += 1) {
          const dx = laid[3 * other] + fx, dy = laid[3 * other + 1] + fy, dz = laid[3 * other + 2] + fz, square = dx * dx + dy * dy + dz * dz;
          if (square > farthest || other === itself) continue;
          others[found] = other;
          copyOf[found] = copy;
          squares[found++] = square;
        }
      }
      ends[slot] = found;
    }
  }

  const starts = new Uint32Array(count + 1), written = wanted ? found : 2 * found;
  for (let slot = 0, entry = 0; slot < present; slot += 1) {
    starts[order[slot] + 1] += ends[slot] - entry;
    for (; entry < ends[slot]; entry += 1) if (!wanted) starts[order[others[entry]] + 1] += 1;
  }
  for (let site = 0; site < count; site += 1) starts[site + 1] += starts[site];
  const free = starts.slice(0, count), sites = new Uint32Array(written), images = new Int32Array(3 * written), distances = new Float32Array(written);
  for (let slot = 0, entry = 0; slot < present; slot += 1) {
    const site = order[slot];
    for (; entry < ends[slot]; entry += 1) {
      const other = order[others[entry]], copy = copyOf[entry], apart = Math.sqrt(squares[entry]);
      const i = copies[copy] + turns[3 * site] - turns[3 * other], j = copies[copy + 1] + turns[3 * site + 1] - turns[3 * other + 1], k = copies[copy + 2] + turns[3 * site + 2] - turns[3 * other + 2];
      const at = free[site]++;
      sites[at] = other;
      images[3 * at] = i;
      images[3 * at + 1] = j;
      images[3 * at + 2] = k;
      distances[at] = apart;
      if (wanted) continue;
      const back = free[other]++;
      sites[back] = site;
      images[3 * back] = 0 - i;
      images[3 * back + 1] = 0 - j;
      images[3 * back + 2] = 0 - k;
      distances[back] = apart;
    }
  }
  return { starts, sites, images, distances };
}
