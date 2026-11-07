/**
 * Which bonds the picture draws, as one rule for everything that asks: the
 * groups that draw sticks, the lattice box that places atoms beside their
 * partners, and the cuts Python reports.
 */
import type { SceneDocument } from "../types";

/**
 * The bonds each part names outright, keyed as the document writes a bond.
 *
 * A part usually gets its sticks for free — a bond both of whose atoms are its
 * is its — and this is the other case: a bond named on its own, so a part can be
 * two atoms and the line between them without owning anything else. The key
 * carries the image hop, because a bond to the atom in the next cell is a
 * different bond from the one to the atom in this one.
 */
export function bondKey(first: number, second: number, image?: readonly number[]): string {
  const [low, high] = first <= second ? [first, second] : [second, first];
  const hop = image && image.some((value) => value !== 0) ? ` ${image.join(",")}` : "";
  return `${low}-${high}${hop}`;
}

export function partBonds(document: SceneDocument): Map<string, string> {
  const owner = new Map<string, string>();
  for (const part of document.parts ?? []) {
    for (const bond of part.bonds ?? []) {
      owner.set(bondKey(bond.start, bond.end, bond.image), part.name);
    }
  }
  return owner;
}

/**
 * Whether a bond is drawn as a stick: not one between a guest and the rest,
 * which are drawn at different strengths, unless a part names it.
 */
export function drawableBond(document: SceneDocument): (start: number, end: number, image: readonly number[]) => boolean {
  const guest = new Set(document.guestIndices);
  const named = partBonds(document);
  return (start, end, image) => guest.has(start) === guest.has(end) || (named.size > 0 && named.has(bondKey(start, end, image)));
}
