/**
 * Atoms entering and leaving the picture fade rather than cut.
 *
 * A rebuild of the same structure -- the lattice box moved, its tolerance
 * changed, periodic context or a repeat switched -- draws a new set of atoms,
 * most of them the ones already on screen. Those stay exactly as they are. An
 * atom the old scene did not draw is put in a group of its own, tagged with the
 * rebuild it arrived in, whose opacity ramps from nothing to its own over
 * `FADE_MS`; an atom the new scene no longer draws is kept for as long in a
 * small layer of its own that ramps out. A bond fades with an atom at either end
 * that fades. An atom is known by its site and image: the same atom at the same
 * place.
 *
 * Fading is fog, not transparency: an atom coming or going is drawn opaque and
 * veiled towards the background colour the scene has now (`gl/imposters.ts`
 * VEIL), clear at its own colour and gone at the background's.
 *
 * Every atom inside the lattice box is drawn clear. While the box is being
 * moved, the atoms around it are shown too (`aroundEntries`), always in fog:
 * `AROUND_VEIL` at a face, the background colour `AROUND_A` out. An
 * atom the box slides over comes in by degrees and one it leaves goes the same
 * way. The shell eases in over `AROUND_FADE_MS` as a move starts and out again
 * when it rests, and only the box's own atoms are left.
 */
import { cellOffset } from "../lib/math";
import type { Cell, Mat3, SceneDocument, Vec3 } from "../types";
import type { DrawnGroup, Entry, Stick } from "./drawn";
import { fractionalOf, image } from "./origin";

/** How long an atom takes to come in or go out. */
export const FADE_MS = 250;
/** Past this many atoms on either side of a rebuild it cuts: telling the two sets apart would cost more than the fade is worth. */
export const FADE_MOST_ATOMS = 200_000;

/** How far out from the moving box its surroundings are shown, in angstroms: an atom this far is gone. */
export const AROUND_A = 3;
/** How far into the fog an atom around the moving box stands at a face: never near the box's own, so none reads as selected. */
export const AROUND_VEIL = 0.6;
/** How long the surroundings take to come in when a move starts, and to go when it rests. */
export const AROUND_FADE_MS = 250;

export function entryKey(entry: Entry): string {
  const image = entry.image ?? [0, 0, 0];
  return `${entry.site}:${image[0]},${image[1]},${image[2]}`;
}

export function drawnKeys(groups: readonly DrawnGroup[]): Set<string> {
  const keys = new Set<string>();
  for (const group of groups) for (const entry of group.entries) keys.add(entryKey(entry));
  return keys;
}

export function atomCount(groups: readonly DrawnGroup[]): number {
  return groups.reduce((sum, group) => sum + group.entries.length, 0);
}

interface Place { group: DrawnGroup; index: number; entry: Entry; tag: string | undefined }

/**
 * The groups regrouped by `tagOf`: an atom with a tag moves into a copy of its
 * group keyed `<group> <tag>` and carrying `fade: tag`, and a stick moves with
 * an end that carries a tag, the end it moves with becoming its first. An atom
 * is found by its place or its key, never by its object: a scene the app opened
 * makes a new one at every read (`packed-groups.ts`). A stick to an atom none
 * of `groups` holds stays with its first.
 */
export function splitFading(
  groups: readonly DrawnGroup[],
  tagOf: (entry: Entry) => string | undefined,
  marked: (tag: string) => Partial<DrawnGroup> = (tag) => ({ fade: tag }),
): DrawnGroup[] {
  const tags = groups.map((group) => Array.from(group.entries, tagOf));
  if (!tags.some((tagged) => tagged.some((tag) => tag !== undefined))) return [...groups];
  const out: DrawnGroup[] = [];
  const placed = groups.map((): Place[] => []);
  const byKey = new Map<string, Place>();
  for (const [from, group] of groups.entries()) {
    const parts = new Map<string, DrawnGroup>();
    for (const entry of group.entries) {
      const tag = tags[from][placed[from].length];
      const name = tag ?? "";
      let part = parts.get(name);
      if (!part) {
        part = { ...group, key: tag ? `${group.key} ${tag}` : group.key, entries: [], sticks: [], ...(tag ? marked(tag) : {}) };
        parts.set(name, part);
        out.push(part);
      }
      const place = { group: part, index: part.entries.length, entry, tag };
      placed[from].push(place);
      byKey.set(entryKey(entry), place);
      part.entries.push(entry);
    }
  }
  for (const [from, group] of groups.entries()) {
    for (const stick of group.sticks) {
      const first = placed[from][stick.first];
      const second = stick.endEntry ? byKey.get(entryKey(stick.endEntry)) : placed[from][stick.second];
      const { strain, order } = stick;
      if (!second) {
        first.group.sticks.push({ first: first.index, second: -1, strain, order, endEntry: stick.endEntry });
        continue;
      }
      const [own, far] = first.tag === undefined && second.tag !== undefined ? [second, first] : [first, second];
      const moved: Stick = { first: own.index, second: far.index, strain, order };
      if (far.group !== own.group) moved.endEntry = far.entry;
      own.group.sticks.push(moved);
    }
  }
  return out;
}

/**
 * What the old scene drew that the new one does not, as groups of their own
 * (`fade: "out"`): those atoms, and every bond with an end among them.
 */
export function leavingGroups(groups: readonly DrawnGroup[], staying: ReadonlySet<string>): DrawnGroup[] {
  const split = splitFading(groups, (entry) => (staying.has(entryKey(entry)) ? undefined : "out"));
  return split.filter((group) => group.fade === "out");
}

/**
 * The atoms standing within `AROUND_A` outside the box `lower`..`upper`
 * (fractional), each image of each site that the box does not draw, with
 * `around` its veil: `AROUND_VEIL` at a face, rising to 1 at `AROUND_A`. An image inside
 * the box is never one of them, so the box's atoms are its own and clear. With
 * `toward`, the direction to the camera, an image outside a face turned towards
 * it is left out: it would stand between the eye and the box.
 */
export function aroundEntries(
  document: SceneDocument,
  coordinates: readonly Vec3[],
  lower: readonly number[],
  upper: readonly number[],
  drawn: ReadonlySet<string>,
  toward?: Vec3,
): Entry[] {
  const { matrix, inverse } = document.lattice as { matrix: Mat3; inverse: Mat3 };
  const spacing = [0, 1, 2].map((axis) => 1 / Math.hypot(inverse[0][axis], inverse[1][axis], inverse[2][axis]));
  const reach = spacing.map((value) => AROUND_A / value);
  // Whether the face past the high end of each axis is turned to the camera, and the low end's.
  const facing = [0, 1, 2].map((axis) => {
    const outward = toward ? inverse[0][axis] * toward[0] + inverse[1][axis] * toward[1] + inverse[2][axis] * toward[2] : 0;
    return { high: outward > 0, low: outward < 0 };
  });
  const around: Entry[] = [];
  coordinates.forEach((point, site) => {
    const at = fractionalOf(inverse, point);
    const from = [0, 1, 2].map((axis) => Math.ceil(lower[axis] - reach[axis] - at[axis]));
    const to = [0, 1, 2].map((axis) => Math.floor(upper[axis] + reach[axis] - at[axis]));
    for (let x = from[0]; x <= to[0]; x++) for (let y = from[1]; y <= to[1]; y++) for (let z = from[2]; z <= to[2]; z++) {
      const step = [x, y, z];
      const out = [0, 1, 2].map((axis) =>
        Math.max(lower[axis] - at[axis] - step[axis], at[axis] + step[axis] - upper[axis], 0) * spacing[axis]);
      const distance = Math.hypot(out[0], out[1], out[2]);
      if (distance <= 0 || distance >= AROUND_A || drawn.has(`${site}:${x},${y},${z}`)) continue;
      const placed = [0, 1, 2].map((axis) => at[axis] + step[axis]);
      if ([0, 1, 2].some((axis) => (facing[axis].high && placed[axis] > upper[axis]) || (facing[axis].low && placed[axis] < lower[axis]))) continue;
      const shared = image(x, y, z);
      around.push({ site, offset: cellOffset(matrix, shared as unknown as Vec3), image: shared, central: true, around: AROUND_VEIL + (1 - AROUND_VEIL) * (distance / AROUND_A) });
    }
  });
  return around;
}

/** The fractional box the drawn cells fill, from the window's corner. */
export function drawnBox(cells: readonly Cell[], corner: readonly number[]): { lower: number[]; upper: number[] } {
  return {
    lower: [0, 1, 2].map((axis) => Math.min(...cells.map((cell) => cell.index[axis])) + corner[axis]),
    upper: [0, 1, 2].map((axis) => Math.max(...cells.map((cell) => cell.index[axis])) + 1 + corner[axis]),
  };
}
