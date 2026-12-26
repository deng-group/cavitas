/**
 * Where each site of a points scene stands in the box: `siteHomes` (`viewer/origin.ts`), worked out without a list a
 * site. Most sites stand in the stored cell; only the others are kept, with their image. A site within the window's
 * face tolerance takes the side more of its bonded partners are on, by the same moves, in the same order, as
 * `withinTolerance`; only those sites and their partners are read for it. A scene with guests is refused before this
 * (`points/eligible.ts`), so no guest is kept whole here. At ten million sites `siteHomes` held a fractional point and
 * an image a site, and every site's partners: about a gigabyte while it ran, for a few thousand sites moved.
 */
import type { SceneDocument, Settings } from "../../types";
import { sitesOf } from "../../document/sites";
import { bondsOf } from "../../document/bonds";
import { drawableBond } from "../bond-rule";
import { cellOrigin } from "../origin";

/** How close to a face a point counts as on it: `origin.ts` `ON_FACE`. */
const ON_FACE = 1e-6;
/** `origin.ts` `MOST_ROUNDS`. */
const MOST_ROUNDS = 64;

type Image = readonly [number, number, number];
const same = (left: Image, right: Image): boolean => left[0] === right[0] && left[1] === right[1] && left[2] === right[2];
const ZERO: Image = [0, 0, 0];

function homeStep(along: number): number {
  const nearest = Math.round(along);
  return 0 - Math.floor(Math.abs(along - nearest) < ON_FACE ? nearest : along);
}

interface Option { to: Image; beyond: number; at: number[] }
interface Move { site: number; to: Image; gain: number; beyond: number; at: number[] }
const sooner = (left: Move, right: Move): number => right.gain - left.gain || left.beyond - right.beyond ||
  left.at[0] - right.at[0] || left.at[1] - right.at[1] || left.at[2] - right.at[2];

/** The sites standing anywhere but the stored cell, and their images, three a site. */
export function movedHomes(document: SceneDocument, settings: Pick<Settings, "window">): { sites: Uint32Array; images: Int32Array } {
  if (document.guestIndices.length) throw new Error("cavitas: the points path places no guest (it refuses a scene with guests)");
  if (document.residues) return { sites: new Uint32Array(), images: new Int32Array() };
  const origin = cellOrigin(settings);
  const { inverse } = document.lattice;
  const coordinates = sitesOf(document).coordinates();
  const count = coordinates.length / 3;
  const fractional = (site: number, axis: number): number => coordinates[3 * site] * inverse[0][axis] +
    coordinates[3 * site + 1] * inverse[1][axis] + coordinates[3 * site + 2] * inverse[2][axis];
  const homes = new Map<number, Image>();
  for (let site = 0; site < count; site += 1) {
    const x = homeStep(fractional(site, 0) - origin[0]);
    const y = homeStep(fractional(site, 1) - origin[1]);
    const z = homeStep(fractional(site, 2) - origin[2]);
    if (x || y || z) homes.set(site, [x, y, z]);
  }
  const homeOf = (site: number): Image => homes.get(site) ?? ZERO;
  const tolerance = settings.window.tolerance;
  if (tolerance > 0) {
    const spacing = [0, 1, 2].map((axis) => 1 / Math.hypot(inverse[0][axis], inverse[1][axis], inverse[2][axis]));
    const choices = new Map<number, Option[]>();
    for (let site = 0; site < count; site += 1) {
      const home = homeOf(site);
      let faces = 0;
      const inside = [0, 0, 0];
      for (let axis = 0; axis < 3; axis += 1) {
        inside[axis] = fractional(site, axis) + home[axis] - origin[axis];
        if (inside[axis] * spacing[axis] < tolerance) faces |= 1 << axis;
        if ((1 - inside[axis]) * spacing[axis] < tolerance) faces |= 1 << (3 + axis);
      }
      if (!faces) continue;
      const steps = [0, 1, 2].map((axis) => {
        const options = [0];
        if (faces & (1 << axis)) options.push(1);
        if (faces & (1 << (3 + axis))) options.push(-1);
        return options;
      });
      const options: Option[] = [];
      for (const x of steps[0]) for (const y of steps[1]) for (const z of steps[2]) {
        const to: Image = [home[0] + x, home[1] + y, home[2] + z];
        const at = [0, 1, 2].map((axis) => fractional(site, axis) + to[axis]);
        const beyond = Math.max(...at.map((value, axis) => Math.max(origin[axis] - value, value - origin[axis] - 1, 0) * spacing[axis]));
        options.push({ to, beyond, at });
      }
      choices.set(site, options);
    }
    if (choices.size) moveAcrossFaces(document, choices, homes);
  }
  const sites = Uint32Array.from([...homes.keys()].sort((a, b) => a - b));
  const images = new Int32Array(3 * sites.length);
  sites.forEach((site, at) => images.set(homes.get(site)!, 3 * at));
  return { sites, images };
}

/** `withinTolerance`'s rounds over the sites near a face, their partners read from the bonds touching them. */
function moveAcrossFaces(document: SceneDocument, choices: Map<number, Option[]>, homes: Map<number, Image>): void {
  const drawable = drawableBond(document);
  const bonds = bondsOf(document);
  const partners = new Map<number, { site: number; image: Image }[]>();
  const add = (site: number, partner: number, image: Image) => {
    const list = partners.get(site);
    if (list) list.push({ site: partner, image });
    else partners.set(site, [{ site: partner, image }]);
  };
  for (let bond = 0; bond < bonds.length; bond += 1) {
    const start = bonds.start(bond), end = bonds.end(bond);
    if (start === end || !(choices.has(start) || choices.has(end))) continue;
    const image = bonds.image(bond);
    if (!drawable(start, end, image)) continue;
    if (choices.has(start)) add(start, end, image);
    if (choices.has(end)) add(end, start, [-image[0], -image[1], -image[2]]);
  }
  const placedOf = (site: number): Image => homes.get(site) ?? ZERO;
  const held = (site: number, at: Image): number => {
    let count = 0;
    for (const { site: partner, image } of partners.get(site) ?? []) {
      const there = placedOf(partner);
      if (there[0] === at[0] + image[0] && there[1] === at[1] + image[1] && there[2] === at[2] + image[2]) count += 1;
    }
    return count;
  };
  for (let round = 0; round < MOST_ROUNDS; round += 1) {
    const moves: Move[] = [];
    for (const [site, options] of choices) {
      const placed = placedOf(site);
      const now = held(site, placed);
      let best: Move | null = null;
      for (const option of options) {
        if (same(option.to, placed)) continue;
        const move = { site, to: option.to, gain: held(site, option.to) - now, beyond: option.beyond, at: option.at };
        if (move.gain > 0 && (!best || sooner(move, best) < 0)) best = move;
      }
      if (best) moves.push(best);
    }
    let taken = 0;
    for (const move of moves.sort(sooner)) {
      if (held(move.site, move.to) - held(move.site, placedOf(move.site)) <= 0) continue;
      if (same(move.to, ZERO)) homes.delete(move.site);
      else homes.set(move.site, move.to);
      taken += 1;
    }
    if (!taken) break;
  }
}
