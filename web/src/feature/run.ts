/** A run's data as a feature reads it: every frame as it is drawn, whichever way the frames reach the page. */
import { decodeDocument } from "../document/codec";
import { residuesOf, type Residues } from "../document/residues";
import { changesOf, type RunChanges } from "./changes";
import { sitesOf } from "../document/sites";
import { cellDamping } from "../lib/cell-damping";
import { frameCount } from "../state/frame-list";
import { framePresence, sceneFrames } from "../state/playback";
import { pointsFor } from "../state/pose-records";
import { readProperties } from "../state/properties";
import { onDispose, paneSlot, type Runtime } from "../state/runtime";
import { sceneIdentity } from "../state/scene-key";
import { fetchDocument, hasSelection } from "../state/selection";
import { useScene } from "../state/store";
import type { SceneDocument } from "../types";
import type { Neighbours } from "../lib/neighbours";
import { findNeighbours } from "../state/neighbours";
import { columnOf } from "../viewer/box-images";
import { currentViewerHandle } from "../viewer/handle";
import { imagesInBox } from "../viewer/origin";
import { bondsAt, type Bonds } from "./bonds";

/** The cell's three vectors a, b and c as rows, in Å. */
export type Cell = [[number, number, number], [number, number, number], [number, number, number]];

export interface Run {
  /** The same for the same run, however often it is opened. */
  readonly id: string;
  /** How many frames there are; a structure on its own is one. */
  readonly frames: number;
  /** Whether more than the molecules move from frame to frame; true of frames that each have a cell or atoms of their own. */
  readonly moving: boolean;
  /** Every site's element, in the file's order. */
  readonly symbols: readonly string[];
  /** The chains and residues the file names, with what each site is called in its own; null where it is neither a protein nor a nucleic acid. */
  readonly residues: Residues | null;
  /**
   * One frame's positions, `x y z` in Å for every site, the caller's own; a site the frame does not hold is NaN.
   * An atom is drawn there, or a whole number of cells away where the box shows another copy of it: `images` says which.
   * In a run of one cell an atom that crosses a face goes on, a step a frame from where it stood in frame 0, whatever cell the file writes it into, until a frame moves one more than 1.5 Å and starts anew from the file. Frames with a cell or atoms of their own are as the file has them.
   */
  positions(frame: number, signal?: AbortSignal): Promise<Float32Array>;
  /** One frame's cell. */
  cell(frame: number, signal?: AbortSignal): Promise<Cell>;
  /**
   * Which copy of each site stands in the lattice box on a frame, or of those asked for: three whole numbers of cells a site, from where
   * `positions(frame)` has it. That copy is always drawn. An atom that crosses a face has another from the next frame on; a
   * molecule in a framework has one for all its atoms.
   */
  images(frame: number, sites?: ArrayLike<number>, signal?: AbortSignal): Promise<Int32Array>;
  /** The bonds the viewer draws, beside each site, with the lengths they have in one frame. A run in one cell keeps the bonds of its first frame. */
  bonds(frame: number, signal?: AbortSignal): Promise<Bonds>;
  /** Every site at most `distance` Å from each site, or from each of `sites`, in one frame, copies in other cells included. Looked for beside the page, which goes on drawing. */
  neighbours(frame: number, distance: number, options?: { sites?: ArrayLike<number>; signal?: AbortSignal }): Promise<Neighbours>;
  /** One value a frame (`energy`, `fmax`, `frms`, `pressure`; `stress` has six), or null when the run carries none of that name. */
  property(name: "stress", signal?: AbortSignal): Promise<(number[] | null)[] | null>;
  property(name: string, signal?: AbortSignal): Promise<(number | null)[] | null>;
  /** The run as it stands now, for commands to be asked about later; with `asRead`, each frame in the cell its file gives it. */
  hold(options?: { asRead?: boolean }): Promise<HeldRun>;
}

/** The run as it stood at one moment: what the page had done to its coordinates, for commands that all ask about that picture of it. */
export interface HeldRun {
  snapshot: number;
  changes: RunChanges;
  asRead: boolean;
}

const never = new AbortController().signal;

const readings = paneSlot((runtime: Runtime) => {
  const store = useScene.of(runtime);
  /** The frames are documents of their own: a run whose cell changes, or a set of structures. */
  const apart = () => hasSelection(runtime) && !((sceneFrames(runtime)?.count ?? 0) > 1);
  const damping = () => cellDamping(store.getState().settings);
  let id: { of: unknown; is: string } | null = null;
  let symbols: { of: unknown; are: string[] } | null = null;
  let member: { frame: number; damping: number; document: Promise<SceneDocument> } | null = null;
  let snapshot = 0;
  const watching = new Set<() => void>();
  const coordinates = () => {
    const { document, poses, framePoses } = store.getState();
    return apart() ? [damping()] : [document.sites, document.frames?.positions, document.frames ? framePoses : poses];
  };
  let stood = coordinates();
  onDispose(runtime, store.subscribe(() => {
    const now = coordinates();
    if (now.length === stood.length && now.every((part, at) => part === stood[at])) return;
    stood = now;
    member = null;
    snapshot += 1;
    for (const told of [...watching]) told();
  }));

  const documentOf = (frame: number): Promise<SceneDocument> => {
    if (member?.frame === frame && member.damping === damping()) return member.document;
    const asked = { frame, damping: damping(), document: fetchDocument(frame, runtime, { cellDamping: damping() }).then(decodeDocument) };
    asked.document.catch(() => { if (member === asked) member = null; });
    member = asked;
    return asked.document;
  };
  const checked = (frame: number): number => {
    const count = Math.max(1, frameCount(runtime));
    if (!Number.isInteger(frame) || frame < 0 || frame >= count) throw new RangeError(`cavitas: frame ${frame} is not one of this run's ${count} frames (0 to ${count - 1})`);
    return frame;
  };

  const run: Run = {
    get id() {
      const { document } = store.getState();
      const of = apart() ? run : document.frames?.stream ?? document.sites;
      if (id?.of !== of) id = { of, is: document.frames?.stream?.run?.identity ?? sceneIdentity(document) };
      return id.is;
    },
    get frames() { return Math.max(1, frameCount(runtime)); },
    get moving() { return apart() ? frameCount(runtime) > 1 : Boolean(sceneFrames(runtime)?.movingFramework); },
    get symbols() {
      const { document } = store.getState();
      if (symbols?.of !== document.sites) symbols = { of: document.sites, are: sitesOf(document).symbols() };
      return symbols.are;
    },
    get residues() { return residuesOf(store.getState().document); },
    async positions(frame, signal = never) {
      checked(frame);
      signal.throwIfAborted();
      if (apart()) {
        const { document } = store.getState();
        const drawn = document.selectionIndex === frame;
        return columnOf(pointsFor(drawn ? document : await documentOf(frame), drawn ? store.getState().poses : {}));
      }
      const frames = sceneFrames(runtime);
      if (!frames) return columnOf(pointsFor(store.getState().document, store.getState().poses));
      if (frames.stream) return frames.stream.read(frame, signal);
      const positions = frames.frame(frame).slice();
      framePresence(frame, runtime)?.forEach((present, site) => { if (!present) positions.fill(NaN, site * 3, site * 3 + 3); });
      return positions;
    },
    async cell(frame, signal = never) {
      checked(frame);
      signal.throwIfAborted();
      const document = apart() ? await documentOf(frame) : store.getState().document;
      return structuredClone(document.lattice.matrix) as Cell;
    },
    async images(frame, sites, signal = never) {
      const positions = await run.positions(frame, signal), { document, settings } = store.getState(), count = positions.length / 3;
      const images = new Int32Array(3 * (sites?.length ?? count));
      const homes = currentViewerHandle(runtime)?.drawnOnce() ? null : imagesInBox(apart() && document.selectionIndex !== frame ? await documentOf(frame) : document, settings, positions);
      for (let index = 0; 3 * index < images.length; index += 1) {
        const site = sites ? sites[index] : index;
        if (!(site >= 0 && site < count)) throw new RangeError(`cavitas: site ${site} is not one of this run's ${count} (0 to ${count - 1})`);
        if (homes) images.set(homes[site], 3 * index);
      }
      return images;
    },
    async bonds(frame, signal = never) {
      const [positions, cell] = [await run.positions(frame, signal), await run.cell(frame, signal)];
      return bondsAt(apart() ? await documentOf(frame) : store.getState().document, positions, cell);
    },
    async neighbours(frame, distance, { sites, signal = never } = {}) {
      if (!(distance > 0 && Number.isFinite(distance))) throw new RangeError(`cavitas: neighbours are looked for within a distance in Å above zero, not ${distance}`);
      const [positions, cell] = [await run.positions(frame, signal), await run.cell(frame, signal)];
      return findNeighbours(positions, cell, distance, sites, signal);
    },
    async property(name: string, signal = never): Promise<any> {
      const { document } = store.getState();
      const series = (from: SceneDocument) => (readProperties(from)?.series as Record<string, (number | number[] | null)[] | undefined> | undefined)?.[name];
      const own = series(document);
      if (!apart() || own?.length === run.frames) return own ? [...own] : null;
      const values: (number | number[] | null)[] = [];
      for (let frame = 0; frame < run.frames; frame += 1) {
        signal.throwIfAborted();
        values.push(series(await documentOf(frame))?.[0] ?? null);
      }
      return values.some((value) => value !== null) ? values : null;
    },
    hold: async ({ asRead = false } = {}) => ({ snapshot, asRead, changes: await changesOf(runtime, 0, run.frames - 1) }),
  };
  return { run, snapshot: () => snapshot, watching };
});

export const runOf = (runtime: Runtime): Run => readings(runtime).run;

/** A number that changes whenever the coordinates `runOf` answers with do. */
export const runSnapshot = (runtime: Runtime): number => readings(runtime).snapshot();

/** Hear that the coordinates changed. Returns the way to stop. */
export function onRunChanged(runtime: Runtime, told: () => void): () => void {
  const { watching } = readings(runtime);
  watching.add(told);
  return () => { watching.delete(told); };
}
