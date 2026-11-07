/**
 * Conservative screen-cell proofs that four opaque atoms stand in front of a brick.
 * Each recorded disc contains the entire clipped cell, not just its centre. A
 * queried rectangle visits every cell it touches, including its partial edges.
 * A failed proof draws more geometry; it never removes a visible atom.
 */

/** Opaque atoms that must stand wholly in front of a brick before it goes undrawn. */
export const BURIED = 4;
/** The side of a cell, in device pixels. */
export const CELL = 8;

export interface Burial {
  /** Start a frame over a drawing buffer of this size, nothing yet covered. */
  reset(width: number, height: number): void;
  /** Whether the rectangle from (`x0`, `y0`) to (`x1`, `y1`) has `BURIED` atoms in front of `front` wherever it reaches. */
  buried(x0: number, y0: number, x1: number, y1: number, front: number): boolean;
  /** An opaque atom's disc of radius `r` at (`x`, `y`), its back at depth `back`. */
  cover(x: number, y: number, r: number, back: number): void;
}

export function burialFor(): Burial {
  let columns = 0;
  let rows = 0;
  let width = 0;
  let height = 0;
  // Preserve the computed back: float32 rounding towards the camera can create a false depth proof.
  let backs = new Float64Array(0);

  return {
    reset(w, h) {
      width = w; height = h;
      columns = Math.max(1, Math.ceil(width / CELL));
      rows = Math.max(1, Math.ceil(height / CELL));
      if (backs.length < columns * rows * BURIED) backs = new Float64Array(columns * rows * BURIED);
      backs.fill(Infinity, 0, columns * rows * BURIED);
    },

    buried(x0, y0, x1, y1, front) {
      if ((!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(front)) || x1 < x0 || y1 < y0 ||
          x1 <= 0 || y1 <= 0 || x0 >= width || y0 >= height) return false;
      const c0 = Math.max(0, Math.floor(x0 / CELL));
      const c1 = Math.min(columns - 1, Math.floor(x1 / CELL));
      const r0 = Math.max(0, Math.floor(y0 / CELL));
      const r1 = Math.min(rows - 1, Math.floor(y1 / CELL));
      if (c0 > c1 || r0 > r1) return false;
      for (let row = r0; row <= r1; row += 1) {
        for (let column = c0; column <= c1; column += 1) {
          if (!(backs[(row * columns + column) * BURIED + BURIED - 1] < front)) return false;
        }
      }
      return true;
    },

    cover(x, y, r, back) {
      if ((!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r) || !Number.isFinite(back)) || r <= 0) return;
      const x0 = Math.max(0, Math.floor((x - r) / CELL));
      const x1 = Math.min(columns - 1, Math.floor((x + r) / CELL));
      if (x0 > x1) return;
      const y0 = Math.max(0, Math.floor((y - r) / CELL));
      const y1 = Math.min(rows - 1, Math.floor((y + r) / CELL));
      for (let row = y0; row <= y1; row += 1) {
        const dy = Math.max(Math.abs(row * CELL - y), Math.abs(Math.min((row + 1) * CELL, height) - y));
        for (let column = x0; column <= x1; column += 1) {
          const dx = Math.max(Math.abs(column * CELL - x), Math.abs(Math.min((column + 1) * CELL, width) - x));
          // A disc is convex: its farthest cell corner certifies every point, including MSAA samples.
          // Equality supplies no interior coverage at the tangent, so leave that cell unproved.
          if (dx * dx + dy * dy >= r * r) continue;
          const at = (row * columns + column) * BURIED;
          if (back >= backs[at + BURIED - 1]) continue;
          let slot = BURIED - 1;
          while (slot > 0 && backs[at + slot - 1] > back) {
            backs[at + slot] = backs[at + slot - 1];
            slot -= 1;
          }
          backs[at + slot] = back;
        }
      }
    },
  };
}

/**
 * Whether counting atoms onto the screen pays for the quads it leaves out.
 *
 * Counting is a pass over every opaque atom on show, most of it fetching the
 * atom. What it saves is the quads of
 * the bricks it buries, at the machine's price per quad. Atoms smaller than a
 * cell bury next to nothing, since a disc must contain a whole cell to count
 * there, and a GPU's quads are cheap: a million sites spent much of every
 * moved frame counting and buried nothing. So the atoms are never counted where
 * burying every quad on show would not repay the pass. Otherwise the plan
 * counts once and learns what that saved. While counting saved less than it
 * cost, the plan waits until the atoms have grown `GROWN` times on the screen
 * before it counts again. Leaving the count out only draws more; it hides
 * nothing.
 */
const GROWN = 1.25;
/** What counting one atom costs, in milliseconds, until a count has been timed. */
const PER_ATOM = 1e-4;

export interface Worth {
  /** Whether to count `atoms` atoms drawn `scale` px to an ångström, when burying every quad on show would save `most` ms. */
  counts(atoms: number, scale: number, most: number): boolean;
  /** Counting `atoms` atoms at `scale` took `ms` and left out quads worth `saved` ms. */
  learn(atoms: number, scale: number, ms: number, saved: number): void;
}

export function worthFor(): Worth {
  let perAtom = PER_ATOM;
  let idleUntil = 0;
  return {
    counts: (atoms, scale, most) => most > atoms * perAtom && scale >= idleUntil,
    learn(atoms, scale, ms, saved) {
      if (atoms > 0 && ms > 0) perAtom = ms / atoms;
      idleUntil = saved > ms ? 0 : scale * GROWN;
    },
  };
}
