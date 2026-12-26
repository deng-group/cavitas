import { createStore } from "zustand/vanilla";
import type { CellIndex, SceneDocument, Vec3 } from "../types";
import { paneStore, type Runtime } from "./runtime";
import { useScene } from "./store";
import { sceneFrames, usePlayback } from "./playback";
import { positionOf } from "./pose-records";
import { sitesOf } from "../document/sites";

/**
 * The atoms picked in the Selection tab, in the order they were picked.
 *
 * One list is the whole of it: a click adds to it, the Find box replaces it,
 * and the tab measures it when it holds two, three or four atoms. Each pane of
 * a split has its own, and none of it is a setting or remembered: it is what
 * is being looked at now, not how the figure is drawn.
 *
 * (Named "picked" because `state/selection.ts` is the set of structures a
 * scene steps through.)
 */

/** One picked atom. */
export interface PickedAtom {
  site: number;
  /** Which drawn copy: the cell it is in, in whole lattice vectors. */
  image: CellIndex;
  /** Where that copy is drawn from the site's own position, in Å. */
  offset: Vec3;
}

/** The most atoms a selection holds; a measurement needs four. */
export const MAX_PICKED = 5000;

interface PickedState {
  atoms: PickedAtom[];
  /** Every tap adds, for a hand with no shift key. */
  adding: boolean;
  /** A click on an atom, or on nothing; `additive` adds it or takes it back. */
  click(atom: PickedAtom | null, additive: boolean): void;
  set(atoms: PickedAtom[]): void;
  remove(index: number): void;
  clear(): void;
  setAdding(adding: boolean): void;
}

const sameAtom = (a: PickedAtom, b: PickedAtom) =>
  a.site === b.site && a.image[0] === b.image[0] && a.image[1] === b.image[1] && a.image[2] === b.image[2];

/** Whether two documents name the same atoms, so a selection made in one still means something in the other. */
function sameSites(a: SceneDocument, b: SceneDocument): boolean {
  const first = sitesOf(a), second = sitesOf(b);
  if (first.length !== second.length) return false;
  for (let site = 0; site < first.length; site += 1) if (first.symbol(site) !== second.symbol(site)) return false;
  return true;
}

/** The atoms a frame card asked to be picked, each at its cell's copy. */
function openedWith(document: SceneDocument): PickedAtom[] {
  const { matrix } = document.lattice;
  return (document.picked ?? [])
    .filter(({ site }) => site < sitesOf(document).length)
    .slice(0, MAX_PICKED)
    .map(({ site, image }) => ({
      site,
      image,
      offset: [0, 1, 2].map((axis) => image[0] * matrix[0][axis] + image[1] * matrix[1][axis] + image[2] * matrix[2][axis]) as Vec3,
    }));
}

export const usePicked = paneStore((runtime) => {
  const store = createStore<PickedState>((set) => ({
    atoms: openedWith(useScene.of(runtime).getState().document),
    adding: false,
    click: (atom, additive) =>
      set((state) => {
        if (!atom) return additive ? state : { atoms: [] };
        if (!additive) return { atoms: [atom] };
        const at = state.atoms.findIndex((each) => sameAtom(each, atom));
        if (at >= 0) return { atoms: state.atoms.filter((_, index) => index !== at) };
        return state.atoms.length >= MAX_PICKED ? state : { atoms: [...state.atoms, atom] };
      }),
    set: (atoms) => set({ atoms: atoms.slice(0, MAX_PICKED) }),
    remove: (index) => set((state) => ({ atoms: state.atoms.filter((_, at) => at !== index) })),
    clear: () => set({ atoms: [] }),
    setAdding: (adding) => set({ adding }),
  }));
  // A new structure with other atoms makes the old indices name nothing; a
  // regrouping or a cavity search keeps the atoms, and the selection with them.
  useScene.of(runtime).subscribe((scene, before) => {
    if (scene.document !== before.document && !sameSites(scene.document, before.document)) {
      store.getState().clear();
    }
  });
  return store;
});

/**
 * Where each picked atom is drawn, with the playhead at `position` frames.
 *
 * Read from the frames either side for the picked sites alone, so following a
 * selection through a run costs what the selection holds and nothing per atom
 * of the scene. Without frames, the guests' poses are applied to the sites
 * picked and to no other.
 */
export function pickedPoints(atoms: readonly PickedAtom[], runtime: Runtime, position?: number): Vec3[] {
  const frames = sceneFrames(runtime);
  const points: Vec3[] = atoms.map(() => [0, 0, 0]);
  if (frames && frames.count > 0) {
    const at = Math.max(0, Math.min(frames.count - 1, position ?? usePlayback.of(runtime).getState().index));
    const low = Math.floor(at);
    const high = Math.min(frames.count - 1, low + 1);
    const phase = at - low;
    // One frame is read through before the other is asked for: a fetched
    // run may hand both out of one buffer.
    for (const [weight, frame] of [[1 - phase, low], [phase, high]] as const) {
      if (weight === 0) continue;
      const coordinates = frames.frame(frame);
      atoms.forEach((atom, index) => {
        for (let axis = 0; axis < 3; axis += 1) points[index][axis] += weight * coordinates[atom.site * 3 + axis];
      });
    }
  } else {
    const { document, poses } = useScene.of(runtime).getState();
    atoms.forEach((atom, index) => {
      points[index] = positionOf(document, poses, atom.site);
    });
  }
  atoms.forEach((atom, index) => {
    for (let axis = 0; axis < 3; axis += 1) points[index][axis] += atom.offset[axis];
  });
  return points;
}
