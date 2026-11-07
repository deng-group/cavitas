/**
 * The rows a plan draws, kept as one bit a row, read out in the whole scene's order.
 *
 * A list of drawn rows must keep the order the whole scene draws them in (`spec/rendering/full-view.md`), so it was
 * written by walking every row and asking its brick's level, about 3.6 M rows at M2, whatever share of them was
 * drawn. Here the bits are kept between plans and only the rows of bricks
 * whose level changed are flipped, found through an index of the rows by brick made once; the list is then read off
 * the set bits, so it costs the rows drawn and a pass over one word per 32 rows. A plan that changes most of the
 * scene sets every bit again in one walk, which is no dearer than the walk it replaces.
 */

/** Past this share of a set's rows changing level, the bits are set again in one walk rather than flipped. */
const REWALK = 0.25;

export interface RowBits {
  /**
   * Write into `list` every row whose brick's level is 1 in `levels`, ascending, and return how many there are.
   * `listed` is the levels the last write was made for, or null if there was none.
   */
  write(levels: Uint8Array, listed: Uint8Array | null, list: Float32Array): number;
}

/** `brickOf` names each row's brick; brick b's rows are `start[b]..start[b + 1]` of the set in brick order. */
export function rowBitsFor(brickOf: Uint32Array, start: Uint32Array): RowBits {
  const count = brickOf.length;
  const words = new Int32Array(Math.ceil(count / 32));
  let byBrick: Uint32Array | null = null;
  let written = false;

  const rowsByBrick = (): Uint32Array => {
    if (byBrick) return byBrick;
    const rows = new Uint32Array(count);
    const next = start.slice(0, start.length - 1);
    for (let row = 0; row < count; row += 1) rows[next[brickOf[row]]++] = row;
    return (byBrick = rows);
  };

  const walk = (levels: Uint8Array): void => {
    words.fill(0);
    for (let row = 0; row < count; row += 1) words[row >>> 5] |= levels[brickOf[row]] << (row & 31);
  };

  const flip = (levels: Uint8Array, listed: Uint8Array): boolean => {
    let changed = 0;
    for (let brick = 0; brick < levels.length; brick += 1) {
      if (levels[brick] !== listed[brick]) changed += start[brick + 1] - start[brick];
    }
    if (changed > count * REWALK) return false;
    const rows = rowsByBrick();
    for (let brick = 0; brick < levels.length; brick += 1) {
      if (levels[brick] === listed[brick]) continue;
      const on = levels[brick] === 1;
      for (let at = start[brick]; at < start[brick + 1]; at += 1) {
        const row = rows[at];
        if (on) words[row >>> 5] |= 1 << (row & 31);
        else words[row >>> 5] &= ~(1 << (row & 31));
      }
    }
    return true;
  };

  return {
    write(levels, listed, list) {
      if (!written || !listed || listed.length !== levels.length || !flip(levels, listed)) walk(levels);
      written = true;
      let listedRows = 0;
      for (let word = 0; word < words.length; word += 1) {
        let bits = words[word];
        const base = word << 5;
        while (bits !== 0) {
          const lowest = bits & -bits;
          list[listedRows++] = base + 31 - Math.clz32(lowest);
          bits ^= lowest;
        }
      }
      return listedRows;
    },
  };
}
