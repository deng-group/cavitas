/** A scene's bonds as a feature reads them: beside each atom, those it is bonded to. */
import { bondsOf } from "../document/bonds";
import { sitesOf } from "../document/sites";
import type { Neighbours } from "../lib/neighbours";
import type { SceneDocument } from "../types";
import { drawableBond } from "../viewer/bond-rule";

/** The bonds of each atom, as `Neighbours` lists them. */
export interface Bonds extends Neighbours {
  /** 1, 2 or 3; 4 for one of an aromatic ring. */
  orders: Uint8Array;
}

type Joined = Omit<Bonds, "distances">;
const known = new WeakMap<object, { parts: unknown; joined: Joined }>();

/** The bonds the picture draws, each from both its atoms. */
function joinedOf(document: SceneDocument): Joined {
  const held = document.bonds && known.get(document.bonds);
  if (held && held.parts === document.parts) return held.joined;
  const all = bondsOf(document), drawn = drawableBond(document), count = sitesOf(document).length;
  const starts = new Uint32Array(count + 1), kept: number[] = [];
  for (let bond = 0; bond < all.length; bond += 1) {
    const start = all.start(bond), end = all.end(bond);
    if (!drawn(start, end, all.image(bond))) continue;
    kept.push(bond);
    starts[start + 1] += 1;
    starts[end + 1] += 1;
  }
  for (let site = 0; site < count; site += 1) starts[site + 1] += starts[site];
  const free = starts.slice(0, count), sites = new Uint32Array(starts[count]), images = new Int32Array(3 * starts[count]), orders = new Uint8Array(starts[count]);
  const add = (from: number, to: number, image: readonly number[], sign: number, order: number) => {
    const at = free[from]++;
    sites[at] = to;
    orders[at] = order;
    for (let axis = 0; axis < 3; axis += 1) images[3 * at + axis] = sign * image[axis] || 0;
  };
  for (const bond of kept) {
    const start = all.start(bond), end = all.end(bond), image = all.image(bond), order = all.order(bond);
    add(start, end, image, 1, order);
    add(end, start, image, -1, order);
  }
  const joined = { starts, sites, images, orders };
  if (document.bonds) known.set(document.bonds, { parts: document.parts, joined });
  return joined;
}

/** Those bonds with the lengths they have where the atoms stand at `positions` in `cell`; NaN where an atom is missing. */
export function bondsAt(document: SceneDocument, positions: Float32Array, cell: readonly (readonly number[])[]): Bonds {
  const { starts, sites, images, orders } = joinedOf(document), distances = new Float32Array(sites.length), step = [0, 0, 0];
  for (let site = 0; site + 1 < starts.length; site += 1) for (let at = starts[site]; at < starts[site + 1]; at += 1) {
    for (let axis = 0; axis < 3; axis += 1) {
      step[axis] = positions[3 * sites[at] + axis] - positions[3 * site + axis] + images[3 * at] * cell[0][axis] + images[3 * at + 1] * cell[1][axis] + images[3 * at + 2] * cell[2][axis];
    }
    distances[at] = Math.sqrt(step[0] ** 2 + step[1] ** 2 + step[2] ** 2);
  }
  return { starts: starts.slice(), sites: sites.slice(), images: images.slice(), orders: orders.slice(), distances };
}
