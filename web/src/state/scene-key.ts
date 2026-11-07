import type { SceneDocument } from "../types";
import { sitesOf } from "../document/sites";

/**
 * A stable name for the structure a scene is of, used to file the state it was
 * left in.
 *
 * Remembered scene state is only worth anything if it comes back to the scene it
 * came from: a cavity hidden in one framework must not hide a differently shaped
 * cavity that happens to share its label in another. So the key is taken from
 * what makes this structure *this structure* — its cell, its framework atoms and
 * where they sit, the names of its cavities and guests, and the caption the
 * caller gave it — and from nothing else.
 *
 * What is left out is the point. Style, camera and repeat are all absent, so
 * rerunning the same cell with a different `cavity_opacity` still finds the
 * state the last run left. Guest positions are absent too: a guest is the thing
 * the panel exists to move, and a scene that changed identity every time one was
 * dragged would remember nothing.
 */

/** Enough digits to separate two lattices, few enough to survive a round trip. */
const CELL_DIGITS = 4;

/** Fractional coordinates are a fraction of a cell, so they need fewer. */
const SITE_DIGITS = 3;

/** Two FNV-1a hashes over a string's code units, fed a piece at a time, from two starting points. */
function hasher() {
  let high = 0x811c9dc5;
  let low = 0x9e3779b9;
  return {
    feed(text: string): void {
      for (let index = 0; index < text.length; index += 1) {
        const unit = text.charCodeAt(index);
        high = Math.imul(high ^ unit, 0x01000193);
        low = Math.imul(low ^ unit, 0x01000193);
      }
    },
    digest: () => (high >>> 0).toString(16).padStart(8, "0") + (low >>> 0).toString(16).padStart(8, "0"),
  };
}

/**
 * Everything that makes this structure itself, fed to `hash` as one string would be, piece by piece: at a million
 * sites the string was a few hundred megabytes of garbage for one key.
 *
 * The site count is written out beside the symbols because the symbols are
 * joined without a separator: "HHe" and "HHe" agree, and saying how many there
 * were is what stops two different splits of the same letters from agreeing too.
 */
function feedIdentity(document: SceneDocument, hash: ReturnType<typeof hasher>): void {
  const guests = new Set(document.guestIndices);
  const sites = sitesOf(document);
  hash.feed(`${document.title ?? ""}|`);
  hash.feed([...document.lattice.lengths, ...document.lattice.angles].map((value) => value.toFixed(CELL_DIGITS)).join(","));
  hash.feed(`|${sites.length}|`);
  let first = true;
  for (let index = 0; index < sites.length; index += 1) {
    if (guests.has(index)) continue;
    const [a, b, c] = sites.fractional(index);
    hash.feed(`${first ? "" : ";"}${sites.symbol(index)}${a.toFixed(SITE_DIGITS)},${b.toFixed(SITE_DIGITS)},${c.toFixed(SITE_DIGITS)}`);
    first = false;
  }
  hash.feed(`|${document.cavities.map((cavity) => cavity.label).join(",")}|${document.guests.map((guest) => guest.label).join(",")}`);
  if (document.periodicContext) hash.feed(`|${document.periodicContext.id ?? ""}`);
}

/**
 * The scene's key: sixteen hex digits, the same for the same structure.
 *
 * Two independently seeded 32-bit hashes rather than one, because the store
 * holds a handful of scenes and a collision would hand one structure another's
 * hidden cavities — a wrong picture rather than a missing one. Sixty-four bits
 * puts that beyond reach without waiting on `crypto.subtle`, which is a promise
 * and would make reading the store asynchronous for no gain.
 */
export function sceneIdentity(document: SceneDocument): string {
  const hash = hasher();
  feedIdentity(document, hash);
  return hash.digest();
}
