/**
 * The lattice box as a window over the endless crystal.
 *
 * The drawn cell spans `window.origin + window.offset` to that point + 1 on
 * each lattice axis. Nothing in the document moves: each atom is drawn in the
 * one image that puts its own position inside the window (`siteHomes`), as
 * `ase.build.cut` keeps it, and that image is a constant per drawn row, exactly
 * like the lattice offset of a repeated cell.
 */
import type { CellIndex, Floats, Mat3, SceneDocument, Settings, Vec3 } from "../types";
import { drawableBond } from "./bond-rule";
import { cellOffset } from "../lib/math";
import { sitesOf } from "../document/sites";
import { bondsOf } from "../document/bonds";
import { envelopeOf } from "../document/context";

type WindowSettings = Pick<Settings, "window">;
type GuestRule = Settings["window"]["guests"][number];
type GuestSide = GuestRule["side"];

/** `boundary_cavity_tolerance`'s default in `cavitas/studio/document.py`, in Å. */
const BOUNDARY_TOLERANCE = 0.3;

/** Where cell 0 starts, as fractions of each lattice vector. */
export function cellOrigin(settings: WindowSettings): Vec3 {
  const { origin, offset } = settings.window;
  return [0, 1, 2].map((axis) => origin[axis] + offset[axis]) as Vec3;
}

/** Whether the box stands anywhere but the stored cell, so atoms need their own images. */
export function isRecentred(settings: WindowSettings): boolean {
  return cellOrigin(settings).some((value) => value !== 0);
}

/** The window as one string, for the keys a rebuild is decided on. */
export function windowKey(settings: WindowSettings): string {
  return [...cellOrigin(settings), settings.window.tolerance, JSON.stringify(settings.window.guests)].join(",");
}

/** The same origin in angstroms. */
export function originOffset(matrix: Mat3, settings: WindowSettings): Vec3 {
  return cellOffset(matrix, cellOrigin(settings));
}

/** How close to a face a point counts as on it: float noise, not geometry. */
const ON_FACE = 1e-6;
const ON_FACES = [ON_FACE, ON_FACE, ON_FACE];
/** How close to a face a guest's centroid counts as on it, in Å: a guest lying in a face stands in one image. */
const GUEST_ON_FACE_A = 0.01;

/**
 * The whole-cell step that brings a fractional point into `[origin, origin + 1)`.
 *
 * A point on a face, to within `ON_FACE`, belongs to the cell whose low face it
 * is, so symmetric positions stored as 0.4999999 and 0.5000001 are drawn in one
 * image and the answer does not depend on the last bit a file carried.
 */
export function homeImage(fractional: ArrayLike<number>, origin: Vec3, onFace: readonly number[] = ON_FACES, at = 0): CellIndex {
  return image(homeStep(fractional[at] - origin[0], onFace[0]), homeStep(fractional[at + 1] - origin[1], onFace[1]),
    homeStep(fractional[at + 2] - origin[2], onFace[2]));
}

function homeStep(along: number, onFace: number, side: GuestSide = "low"): number {
  const nearest = Math.round(along);
  if (Math.abs(along - nearest) >= onFace) return 0 - Math.floor(along);
  return side === "high" ? 1 - nearest : 0 - nearest;
}

const images = new Map<number, CellIndex>();

/**
 * One shared array per lattice image. A million atoms stand in a handful of
 * images, so each atom pointing at one of a few arrays, never written to,
 * costs nothing where a fresh triple each was a hundred megabytes.
 */
export function image(x: number, y: number, z: number): CellIndex {
  if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) >= 1024) return Object.freeze([x, y, z]) as unknown as CellIndex;
  const name = ((x + 1024) * 2048 + (y + 1024)) * 2048 + (z + 1024);
  let known = images.get(name);
  if (!known) {
    known = Object.freeze([x, y, z]) as unknown as CellIndex;
    images.set(name, known);
  }
  return known;
}

export function fractionalOf(inverse: Mat3, cartesian: readonly number[]): Vec3 {
  return [along(inverse, cartesian, 0), along(inverse, cartesian, 1), along(inverse, cartesian, 2)];
}

function along(inverse: Mat3, cartesian: ArrayLike<number>, axis: number, at = 0): number {
  return cartesian[at] * inverse[0][axis] + cartesian[at + 1] * inverse[1][axis] + cartesian[at + 2] * inverse[2][axis];
}

type Kept = { deref(): CellIndex[] | undefined };
const homesOf = new WeakMap<object, Map<string, Kept>>();
/** Past this many sites a placement is kept only while something else holds it: it is asked for as a scene is built, and four bytes a site is much to keep for that. */
const HELD_SITES = 200_000;
/** How many windows' placements are kept per document. */
const KEPT_WINDOWS = 4;

/**
 * Each site's image in the window, the stored cell (corner 0) included.
 *
 * Every atom is drawn exactly once: none is added and none is hidden. It is
 * placed in the image that puts its own position in `[corner, corner + 1)` on
 * every axis (`homeImage`), as `ase.build.cut` keeps it. An atom within
 * `window.tolerance` angstroms of a face may stand instead just past the
 * opposite face, at most that far outside the box, when more of its bonded
 * partners are drawn there (`withinTolerance`): an O the face parts from its C
 * and Al is drawn with them rather than alone on the other side. A guest
 * molecule is never split: it is drawn whole, in the image its centroid is in,
 * or the one `window.guests` picks (`wholeGuests`), and the tolerance leaves it there. A sequence is
 * placed frame by frame: the viewport hands in the frame on screen as the
 * document's sites. A chain is not cut into the box: a scene with residues is drawn where its file has it.
 */
export function siteHomes(document: SceneDocument, settings: WindowSettings, sparse = false): CellIndex[] {
  const byWindow = homesOf.get(document.sites) ?? new Map<string, Kept>();
  homesOf.set(document.sites, byWindow);
  const known = byWindow.get(windowKey(settings))?.deref();
  if (known) return known;
  const homes = homesOver(document, settings, sitesOf(document).coordinates(), sparse);
  // A drag visits a new window every frame; keep the last few, not all of them.
  if (byWindow.size >= KEPT_WINDOWS) byWindow.delete(byWindow.keys().next().value!);
  byWindow.set(windowKey(settings), homes.length > HELD_SITES ? new WeakRef(homes) : { deref: () => homes });
  return homes;
}

/** Each site's image in the window when the atoms stand at `coordinates`: one frame of a sequence. */
export function homesAt(document: SceneDocument, settings: WindowSettings, coordinates: readonly Vec3[]): CellIndex[] {
  const column = new Float64Array(3 * coordinates.length);
  coordinates.forEach((point, site) => column.set(point, 3 * site));
  return homesOver(document, settings, column);
}

/**
 * Each site's image in the window for the run a frame belongs to, when that run's frames are scenes of their own (a
 * run whose cell changes, `rust/cavitas-scene/src/run_context.rs`): placed where the run's context has it, the first
 * frame's position carried to this frame, so an atom keeps its image at every frame. Placed by the frame's own
 * coordinates, an atom that crossed a face changed image, and the far atom completing each of its bonds came and went
 * with it (user, 2026-11-07: md_N10's Cu #5 in cell 0 1 0 shown at frames 12 to 29 only). Null for any other scene.
 */
export function runHomes(document: SceneDocument, settings: WindowSettings, sparse = false): CellIndex[] | null {
  const context = document.periodicContext;
  if (!context || typeof context.id !== "string" || !context.id.startsWith("run-")) return null;
  const envelope = envelopeOf(context);
  const matrix = document.lattice.matrix;
  const points = new Float64Array(3 * envelope.length);
  for (let site = 0; site < envelope.length; site += 1) {
    const low = envelope.fractionalLow(site), high = envelope.fractionalHigh(site);
    for (let axis = 0; axis < 3; axis += 1) {
      let value = 0;
      for (let row = 0; row < 3; row += 1) value += 0.5 * (low[row] + high[row]) * matrix[row][axis];
      points[3 * site + axis] = value;
    }
  }
  return homesOver(document, settings, points, sparse);
}

/**
 * Each site's image that stands in the lattice box when the atoms are at `coordinates`, three numbers a site: one frame's
 * places as the run gives them, of a run carried in the page or fetched, with `document` the run's scene; or, where each
 * frame has a cell of its own, that frame's scene and its own places. That copy is among those drawn at the frame, and for
 * the whole of the gap after it: hold the image of the frame left until the next one is reached
 * (`spec/rendering/lattice-window.md`, "Bodies that travel"). A guest molecule has one image, its centre's; without a
 * framework each atom is placed by itself, as the box crops it. A scene drawn as points has no copies, and is not asked.
 */
export function imagesInBox(document: SceneDocument, settings: WindowSettings & Pick<Settings, "showPeriodicContext">, coordinates: Floats): CellIndex[] {
  const homes = homesOver(document, settings, coordinates);
  const held = settings.showPeriodicContext ? runHomes(document, settings) : null;
  if (!held) return homes;
  // Frames of a run whose cell changes keep the run's own copies, but for the bodies that travel.
  for (const body of document.periodicContext!.travels ?? []) for (const site of body) held[site] = homes[site];
  return held;
}

/** Each site's image in the window, its cartesian point at `3 × site` of `coordinates`. */
function homesOver(document: SceneDocument, settings: WindowSettings, coordinates: Floats, sparse = false): CellIndex[] {
  if (document.residues) return new Array<CellIndex>(coordinates.length / 3).fill(image(0, 0, 0));
  const origin = cellOrigin(settings);
  // Site s at `3s` to `3s + 2`: not an array of three for each site, made to be dropped.
  const fractional = new Float64Array(coordinates.length);
  for (let at = 0; at < coordinates.length; at += 3) {
    for (let axis = 0; axis < 3; axis += 1) fractional[at + axis] = along(document.lattice.inverse, coordinates, axis, at);
  }
  const homes = Array.from({ length: coordinates.length / 3 }, (_, site) => homeImage(fractional, origin, ON_FACES, 3 * site));
  return withinTolerance(document, fractional, wholeGuests(document, fractional, homes, origin, settings.window.guests), origin,
    settings.window.tolerance, sparse);
}

type Member = { site: number; parent: number };
const moleculesByGuests = new WeakMap<object, Member[][]>();

/** Each guest molecule: the guest sites joined by guest–guest bonds, each site after the one it is reached from. */
export function guestMolecules(document: SceneDocument): Member[][] {
  if (!document.guestIndices.length) return [];
  const known = moleculesByGuests.get(document.guestIndices);
  if (known) return known;
  const linked = new Map<number, number[]>(document.guestIndices.map((site) => [site, []]));
  const bonds = bondsOf(document);
  for (let bond = 0; bond < bonds.length; bond += 1) {
    const start = bonds.start(bond), end = bonds.end(bond);
    if (start === end || !linked.has(start) || !linked.has(end)) continue;
    linked.get(start)!.push(end);
    linked.get(end)!.push(start);
  }
  const reached = new Set<number>();
  const molecules: Member[][] = [];
  for (const first of linked.keys()) {
    if (reached.has(first)) continue;
    reached.add(first);
    const molecule = [{ site: first, parent: -1 }];
    for (let next = 0; next < molecule.length; next += 1) {
      for (const site of linked.get(molecule[next].site)!) {
        if (reached.has(site)) continue;
        reached.add(site);
        molecule.push({ site, parent: molecule[next].site });
      }
    }
    molecules.push(molecule);
  }
  moleculesByGuests.set(document.guestIndices, molecules);
  return molecules;
}

/**
 * Every guest molecule drawn whole: its atoms joined by minimum image along its
 * bonds, all in the one image that puts its centroid inside the box, a centroid
 * within `GUEST_ON_FACE_A` of a face counting as on it.
 */
function wholeGuests(document: SceneDocument, fractional: Float64Array, homes: CellIndex[], origin: Vec3,
  rules: readonly GuestRule[]): CellIndex[] {
  const molecules = guestMolecules(document);
  if (!molecules.length) return homes;
  const inverse = document.lattice.inverse;
  const onFace = [0, 1, 2].map((axis) => GUEST_ON_FACE_A * Math.hypot(inverse[0][axis], inverse[1][axis], inverse[2][axis]));
  const placed = homes.slice();
  const steps = new Map<number, number[]>();
  for (const molecule of molecules) {
    const centroid = [0, 0, 0];
    for (const { site, parent } of molecule) {
      const step = parent < 0 ? [0, 0, 0] : steps.get(parent)!.map((value, axis) =>
        value - Math.round(fractional[3 * site + axis] - fractional[3 * parent + axis]));
      steps.set(site, step);
      for (const axis of [0, 1, 2]) centroid[axis] += (fractional[3 * site + axis] + step[axis]) / molecule.length;
    }
    const rule = guestRule(rules, molecule);
    const home = [0, 1, 2].map((axis) =>
      homeStep(centroid[axis] - origin[axis], onFace[axis], rule.side) + rule.image[axis]);
    for (const { site } of molecule) {
      const step = steps.get(site)!;
      placed[site] = image(home[0] + step[0], home[1] + step[1], home[2] + step[2]);
    }
  }
  return placed;
}

const LOW_FACE: GuestRule = { sites: null, side: "low", image: [0, 0, 0] };

/** The last rule naming any site of `molecule` (a rule with no sites names every guest); the low face, unmoved, if none. */
function guestRule(rules: readonly GuestRule[], molecule: readonly { site: number }[]): GuestRule {
  for (let at = rules.length - 1; at >= 0; at -= 1) {
    const sites = rules[at].sites;
    if (sites === null || molecule.some(({ site }) => sites.includes(site))) return rules[at];
  }
  return LOW_FACE;
}

/** Each site's partners, packed: site `s` holds entries `starts[s]` to `starts[s + 1]` of `sites` and, three a time, `images`. */
interface Partners {
  starts: Int32Array;
  sites: Int32Array;
  images: Int16Array;
}
const partnersByBonds = new WeakMap<object, { parts: unknown; partners: Partners }>();

/**
 * Each site's bonded partners at the bond's image, as the picture draws them
 * (`drawableBond`): a guest's bond to the framework only when a part names it.
 * A bond to the atom's own image is left out: one atom is drawn once, so it can
 * never be drawn at both ends. Packed in typed arrays: as an object a partner,
 * they held about 200 bytes a site at a million sites.
 */
function partnersOf(document: SceneDocument, wanted?: Uint8Array): Partners {
  const known = partnersByBonds.get(document.crossBonds);
  if (known && known.parts === document.parts) return known.partners;
  const drawable = drawableBond(document);
  const all = bondsOf(document);
  const counted = (bond: number) => (!wanted || wanted[all.start(bond)] || wanted[all.end(bond)]) && all.start(bond) !== all.end(bond) && drawable(all.start(bond), all.end(bond), all.image(bond));
  const count = sitesOf(document).length;
  const starts = new Int32Array(count + 1);
  for (let bond = 0; bond < all.length; bond += 1) {
    if (!counted(bond)) continue;
    if (!wanted || wanted[all.start(bond)]) starts[all.start(bond) + 1] += 1;
    if (!wanted || wanted[all.end(bond)]) starts[all.end(bond) + 1] += 1;
  }
  for (let site = 0; site < count; site += 1) starts[site + 1] += starts[site];
  const fill = starts.slice(0, -1);
  const sites = new Int32Array(starts[count]);
  const images = new Int16Array(3 * starts[count]);
  const add = (site: number, partner: number, image: readonly number[], sign: number) => {
    const at = fill[site]++;
    sites[at] = partner;
    for (let axis = 0; axis < 3; axis += 1) images[3 * at + axis] = sign * image[axis];
  };
  for (let bond = 0; bond < all.length; bond += 1) {
    if (!counted(bond)) continue;
    const image = all.image(bond);
    if (!wanted || wanted[all.start(bond)]) add(all.start(bond), all.end(bond), image, 1);
    if (!wanted || wanted[all.end(bond)]) add(all.end(bond), all.start(bond), image, -1);
  }
  const partners = { starts, sites, images };
  if (!wanted) partnersByBonds.set(document.crossBonds, { parts: document.parts, partners });
  return partners;
}

/** A guard on the search below, which ends on its own: each move draws at least one more bond. */
const MOST_ROUNDS = 64;

interface Move { site: number; to: CellIndex; gain: number; beyond: number; at: number[] }

/** Best first: more bonds joined, then less far past a face, then by where the atom stands, never by its index. */
function sooner(left: Move, right: Move): number {
  return right.gain - left.gain || left.beyond - right.beyond ||
    left.at[0] - right.at[0] || left.at[1] - right.at[1] || left.at[2] - right.at[2];
}

/**
 * The images after each atom near a face has taken the side its bonds are on.
 *
 * An atom inside the box within `tolerance` angstroms of a face (measured
 * square to it) may stand instead one cell across, just past the opposite
 * face. A move is taken only when it joins the atom to strictly more of its
 * drawn partners, so the bonds drawn grow with every move and the search ends;
 * where none does the atom stays where `ase.build.cut` puts it. Moves are taken
 * best first (`sooner`), each checked again as it is taken, so the result is
 * the same whatever order the sites are listed in.
 */
function withinTolerance(document: SceneDocument, fractional: Float64Array, homes: CellIndex[], origin: Vec3, tolerance: number, sparse: boolean): CellIndex[] {
  if (tolerance <= 0) return homes;
  const inverse = document.lattice.inverse;
  const spacing = [0, 1, 2].map((axis) => 1 / Math.hypot(inverse[0][axis], inverse[1][axis], inverse[2][axis]));
  // Only the atoms near a face have a choice; at a million sites they are the
  // few, so nothing is allocated for the rest.
  const choices = new Map<number, { to: CellIndex; beyond: number; at: number[] }[]>();
  const guests = new Set(document.guestIndices);
  // Bit `axis` for within the tolerance of the low face on that axis, bit `3 + axis` of the high one.
  const facesNear = (site: number): number => {
    let faces = 0;
    for (let axis = 0; axis < 3; axis += 1) {
      const inside = fractional[3 * site + axis] + homes[site][axis] - origin[axis];
      if (inside * spacing[axis] < tolerance) faces |= 1 << axis;
      if ((1 - inside) * spacing[axis] < tolerance) faces |= 1 << (3 + axis);
    }
    return faces;
  };
  for (let site = 0; site < homes.length; site += 1) {
    const faces = guests.has(site) ? 0 : facesNear(site);
    if (!faces) continue;
    const steps = [0, 1, 2].map((axis) => {
      const options = [0];
      if (faces & (1 << axis)) options.push(1);
      if (faces & (1 << (3 + axis))) options.push(-1);
      return options;
    });
    const options: { to: CellIndex; beyond: number; at: number[] }[] = [];
    for (const x of steps[0]) for (const y of steps[1]) for (const z of steps[2]) {
      const to = image(homes[site][0] + x, homes[site][1] + y, homes[site][2] + z);
      const at = [0, 1, 2].map((axis) => fractional[3 * site + axis] + to[axis]);
      const beyond = Math.max(...at.map((value, axis) => Math.max(origin[axis] - value, value - origin[axis] - 1, 0) * spacing[axis]));
      options.push({ to, beyond, at });
    }
    choices.set(site, options);
  }
  if (!choices.size) return homes;
  // An opening only asks about sites near a face. The interactive path retains all partners for later windows.
  const wanted = sparse ? new Uint8Array(homes.length) : undefined;
  if (wanted) for (const site of choices.keys()) wanted[site] = 1;
  const partners = partnersOf(document, wanted);
  const placed = homes.slice();
  const held = (site: number, at: readonly number[]) => {
    let count = 0;
    for (let entry = partners.starts[site]; entry < partners.starts[site + 1]; entry += 1) {
      const there = placed[partners.sites[entry]];
      if (there[0] === at[0] + partners.images[3 * entry] && there[1] === at[1] + partners.images[3 * entry + 1] &&
        there[2] === at[2] + partners.images[3 * entry + 2]) count += 1;
    }
    return count;
  };
  for (let round = 0; round < MOST_ROUNDS; round += 1) {
    const moves: Move[] = [];
    for (const [site, options] of choices) {
      const now = held(site, placed[site]);
      let best: Move | null = null;
      for (const option of options) {
        if (option.to === placed[site]) continue;
        const move = { site, to: option.to, gain: held(site, option.to) - now, beyond: option.beyond, at: option.at };
        if (move.gain > 0 && (!best || sooner(move, best) < 0)) best = move;
      }
      if (best) moves.push(best);
    }
    let taken = 0;
    for (const move of moves.sort(sooner)) {
      if (held(move.site, move.to) - held(move.site, placed[move.site]) <= 0) continue;
      placed[move.site] = move.to;
      taken += 1;
    }
    if (!taken) break;
  }
  return placed;
}

/**
 * Where a cavity marker stands in the moved cell, and the images that repeat it
 * across the moved cell's faces.
 *
 * The faces rule is `boundary_images` in `cavitas/studio/cavity_layer.py`,
 * measured against the moved faces instead of the ones Python measured.
 */
export function recentredMarker(
  base: Vec3,
  radius: number,
  document: SceneDocument,
  settings: WindowSettings,
): { shift: Vec3; boundaryImages: CellIndex[] } {
  const { matrix, inverse } = document.lattice;
  const origin = cellOrigin(settings);
  const fractional = fractionalOf(inverse, base);
  const home = homeImage(fractional, origin);
  const reach = radius + BOUNDARY_TOLERANCE;
  const choices = [0, 1, 2].map((axis) => {
    const spacing = 1 / Math.hypot(inverse[0][axis], inverse[1][axis], inverse[2][axis]);
    const inside = fractional[axis] + home[axis] - origin[axis];
    const shifts = [0];
    if (inside * spacing <= reach) shifts.push(1);
    if ((1 - inside) * spacing <= reach) shifts.push(-1);
    return shifts;
  });
  const boundaryImages: CellIndex[] = [];
  for (const a of choices[0]) for (const b of choices[1]) for (const c of choices[2]) {
    if (a || b || c) boundaryImages.push([a, b, c]);
  }
  return { shift: cellOffset(matrix, home as unknown as Vec3), boundaryImages };
}
