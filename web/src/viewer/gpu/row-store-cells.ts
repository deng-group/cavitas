/**
 * The cells of the shared row store (`spec/rendering/md60.md`, "Shared row store"): every site is given an 8 A cell of
 * the frame the rows were first encoded at, the cells numbered along a Hilbert curve, so rows sorted by their site's
 * cell lie near one another and a culling block of 256 rows (and each of its quarters) holds a few face-adjacent cells'
 * sites, whose box is small. A Z-order (Morton) run jumps across the crystal where it crosses an octant, so its blocks'
 * boxes were heavy-tailed. The Hilbert index is computed by Skilling's transpose algorithm; sorting culling blocks by
 * it is this project's own construction.
 */

/** The cell, in angstroms: the stream's tile. */
export const SORT_CELL = 8;

/** A site's place, written into `out`; false where it is not known. */
export type SiteXyz = (site: number, out: Float64Array) => boolean;

/** Each site's cell. */
export interface SiteCells {
  sites: number;
  cells: number;
  /** Site to cell; `cells` for a site whose place was not known, which no cell holds. */
  cellOf: Uint32Array | Uint16Array;
  /** The known places' box at the frame the cells were made from: lowest corner then highest (empty: Infinity, -Infinity). */
  box?: Float64Array;
}

/** Bits of a cell index on each axis: 1024 cells a side. */
const CELL_BITS = 10;

/**
 * The 30-bit Hilbert index of a cell (Skilling, "Programming the Hilbert Curve", 2004): the axes turned into the
 * curve's transposed form (inverse undo, then Gray encoding), whose bits interleaved from the top are the index.
 * Consecutive indices are face-adjacent cells, and every aligned cube of 2^k cells a side is one run of indices.
 * @param x cell index along x, 0 to 1023
 * @param y along y
 * @param z along z
 * @returns the index, 0 to 2^30 - 1
 */
export function hilbertIndex(x: number, y: number, z: number): number {
  const axes = [x & 0x3ff, y & 0x3ff, z & 0x3ff];
  const top = 1 << (CELL_BITS - 1);
  for (let q = top; q > 1; q >>= 1) {
    const p = q - 1;
    for (let axis = 0; axis < 3; axis += 1) {
      if (axes[axis] & q) { axes[0] ^= p; continue; }
      const swap = (axes[0] ^ axes[axis]) & p;
      axes[0] ^= swap;
      axes[axis] ^= swap;
    }
  }
  axes[1] ^= axes[0];
  axes[2] ^= axes[1];
  let flip = 0;
  for (let q = top; q > 1; q >>= 1) if (axes[2] & q) flip ^= q - 1;
  let index = 0;
  for (let bit = CELL_BITS - 1; bit >= 0; bit -= 1) {
    for (let axis = 0; axis < 3; axis += 1) index = index * 2 + (((axes[axis] ^ flip) >> bit) & 1);
  }
  return index;
}

/**
 * The indices of `keys` in ascending key order, ties in index order: a stable radix sort, three passes of ten bits.
 * @param keys 30-bit keys
 */
export function radixOrder(keys: Uint32Array): Uint32Array {
  let order = new Uint32Array(keys.length);
  for (let at = 0; at < order.length; at += 1) order[at] = at;
  let next = new Uint32Array(keys.length);
  const counts = new Uint32Array(1024);
  for (let shift = 0; shift < 30; shift += 10) {
    counts.fill(0);
    for (let at = 0; at < order.length; at += 1) counts[(keys[order[at]] >>> shift) & 1023] += 1;
    let sum = 0;
    for (let digit = 0; digit < 1024; digit += 1) { const c = counts[digit]; counts[digit] = sum; sum += c; }
    for (let at = 0; at < order.length; at += 1) next[counts[(keys[order[at]] >>> shift) & 1023]++] = order[at];
    [order, next] = [next, order];
  }
  return order;
}

/**
 * Each site's 30-bit Hilbert index of its `SORT_CELL` cell, from the lowest corner of the known places; unknown ones
 * last (a known cell takes the sentinel's index only 8 km from the lowest corner).
 * `box` receives the known places' lowest then highest corner.
 */
function cellKeys(sites: number, siteXyz: SiteXyz, box: Float64Array): Uint32Array {
  const places = new Float32Array(sites * 3);
  const known = new Uint8Array(sites);
  const low = [Infinity, Infinity, Infinity];
  box.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
  const out = new Float64Array(3);
  for (let site = 0; site < sites; site += 1) {
    if (!siteXyz(site, out) || !Number.isFinite(out[0] + out[1] + out[2])) continue;
    known[site] = 1;
    for (let axis = 0; axis < 3; axis += 1) {
      places[site * 3 + axis] = out[axis];
      low[axis] = Math.min(low[axis], places[site * 3 + axis]);
      box[3 + axis] = Math.max(box[3 + axis], places[site * 3 + axis]);
    }
  }
  box.set(low, 0);
  const keys = new Uint32Array(sites).fill(0x3fffffff);
  for (let site = 0; site < sites; site += 1) {
    if (!known[site]) continue;
    const cell = (axis: number) => Math.max(0, Math.min(1023, Math.floor((places[site * 3 + axis] - low[axis]) / SORT_CELL)));
    keys[site] = Math.min(hilbertIndex(cell(0), cell(1), cell(2)), 0x3ffffffe);
  }
  return keys;
}

/**
 * Every site's cell, numbered along the Hilbert curve, from the sites' places now.
 * @param sites how many sites
 * @param siteXyz each site's place
 */
export function siteCellsOf(sites: number, siteXyz: SiteXyz): SiteCells {
  const box = new Float64Array(6);
  const keys = cellKeys(sites, siteXyz, box);
  const order = radixOrder(keys);
  const cellOf = new Uint32Array(sites);
  let cells = 0;
  let previous = -1;
  let held = 0;
  for (let at = 0; at < sites; at += 1) {
    const key = keys[order[at]];
    if (key === 0x3fffffff) break;
    if (key !== previous) { cells += 1; previous = key; }
    cellOf[order[at]] = cells - 1;
    held = at + 1;
  }
  for (let at = held; at < sites; at += 1) cellOf[order[at]] = cells;
  return { sites, cells, cellOf: cells < 0x10000 ? Uint16Array.from(cellOf) : cellOf, box };
}

/** The cell of a site index given as a float (a row's site word); `cells` where it is outside the sites. */
export function cellOfSite(cells: SiteCells, site: number): number {
  const index = Math.round(site);
  return index >= 0 && index < cells.sites ? cells.cellOf[index] : cells.cells;
}

/**
 * The rows in cell order (ties in row order).
 * @param count rows
 * @param cellOfRow a row's cell
 * @returns store row to original row
 */
export function orderByCells(count: number, cellOfRow: (row: number) => number): Uint32Array {
  const keys = new Uint32Array(count);
  for (let row = 0; row < count; row += 1) keys[row] = Math.min(cellOfRow(row), 0x3fffffff);
  return radixOrder(keys);
}
