import type { Object3DEventMap } from "three";
import type { Burial } from "./buried";
import type { Worth } from "./buried";
import { htmlBoot } from "../../state/html-boot";
import { Frustum, Matrix4, Sphere, type Camera, type Object3D } from "three";
import type { AtomRow, BondRow, Rows } from "../rows";

import { type Pulled, type RowList } from "./instances";
import { type RowBits } from "./row-bits";
import type { Positions } from "./positions";

/**
 * Which of the scene a frame draws, chosen per brick from what the camera sees.
 *
 * **Every atom a pixel could show is drawn, exactly as it is at rest.** A frame
 * leaves out only what nobody could see: a brick outside the frustum, and a
 * brick buried behind `BURIED` layers of opaque atoms wherever it reaches on
 * the screen (`gl/buried.ts`). Nothing on show is ever coarsened, thinned or
 * cut for time: an atom that is drawn is drawn whole, with its bonds.
 *
 * **The sites are grouped into bricks** `BRICK` angstroms on a side, by where
 * they stand in the frame the scene was built from; a periodic image of a
 * brick is a brick of its own, the same sites under a lattice offset. Each
 * brick's box is measured again from the positions whenever those are written,
 * so a brick is placed where its atoms are now, in whatever frame is drawn.
 *
 * **Bricks are taken front to back**, and the opaque atoms of each brick drawn
 * are counted onto the screen as they go, so the brick behind learns what is in
 * front of it from the atoms themselves: the work follows the atoms on show,
 * not the scene.
 *
 * **A scene the machine can draw whole is drawn whole**, and none of this runs:
 * under the budget or under its floor (`gl/budget.ts`) every mesh draws all its
 * rows in their own order. Over it, a frame that left a buried brick out is
 * followed at rest by the whole picture (`gl/refine.ts`), and an export draws
 * it all at once.
 */

/** The side of a brick, in angstroms. */
export const BRICK = 8;

export const LEVEL = { NONE: 0, FULL: 1 } as const;

/** How finely bricks are ordered by depth, front to back. */
export const BUCKETS = 1024;

/** What writing the lists costs a row, in milliseconds, until they have been timed. */
export const PER_ROW = 4e-6;

/**
 * What the frustum test grows every brick's reach by, in angstroms, so that a plan that culled by the frustum holds
 * under a still camera while no brick's box has moved by more than a quarter of it on any side: a box whose sides
 * each move by `m` moves its centre and grows its half-diagonal by at most `√3 m` each.
 */
export const MOTION = 4;

/** With `window.__CAVITAS_CHECK_PLAN__` (read once at boot): plan every frame anyway, and count a brick a kept plan would have missed. */
export const CHECK_PLAN = htmlBoot("__CAVITAS_CHECK_PLAN__") === true;

/** What a plan is asked with: the camera about to draw, and what it may spend. */
export interface DetailView {
  camera: Camera;
  /** The drawing buffer's height in device pixels. */
  height: number;
  /** Quads this frame may spend on this scene. */
  budget: number;
  /** Quads this scene may always spend: under this it is drawn whole. `FLOOR` if not given. */
  floor?: number;
  /** What a quad costs the machine, in milliseconds. Given, the atoms are counted only where burying repays it (`worthFor`). */
  price?: number;
}

export interface DetailPlan {
  /** Whether every row is drawn as it is at rest. */
  full: boolean;
  /** Quads the frame will cost. */
  cost: number;
  /** Quads the whole scene costs, drawn as it is. */
  whole: number;
}

export interface DetailGroup {
  /** One group's atom rows and the meshes drawing them. */
  atoms(rows: Rows<AtomRow>, meshes: readonly Pulled[]): void;
  /** One set of bond rows and the meshes drawing them. */
  bonds(rows: Rows<BondRow>, meshes: readonly Pulled[]): void;
  /** The group's opacity now: only a group at full strength hides what is behind it. */
  opacity(alpha: number): void;
}

export interface Detail {
  /** Every mesh whose rows the plan chooses between, in no order. */
  readonly meshes: readonly Pulled[];
  /** Register one draw group, at the opacity it rests at; `hides` if it writes depth. */
  group(opacity: number, hides?: boolean): DetailGroup;
  /** Choose each brick's level for the frame about to be drawn. */
  plan(view: DetailView): DetailPlan;
  /** Build the first plan in cancellable slices; ordinary drawing remains synchronous. */
  prepare(view: DetailView, signal: AbortSignal): Promise<void>;
  /** Every row drawn as it is, for a picture that must be exact. */
  full(): void;
  /** Tell `onPlan` what the camera sees, for a frame on screen drawn without a plan (`gl/detail-seen.ts`). */
  seen?(view: DetailView): void;
  /** The largest and smallest `direction · centre` over every drawn atom. */
  depthRange(dx: number, dy: number, dz: number): { front: number; back: number } | null;
  /** The same from the brick boxes alone: contains `depthRange`, wider by at most a brick, reading no position. */
  boxRange(dx: number, dy: number, dz: number): { front: number; back: number } | null;
  /** A layer's values draw atoms up to `largest` times their own radius, and may leave some see-through, hidden or smaller, which then hide nothing; null for none. */
  values(reach: { smallest: number; largest: number; fades: boolean } | null): void;
  /** Draw every row `mesh` draws with `second` too, a mesh of the same rows, or stop. */
  second(mesh: Pulled, second: Pulled, on: boolean): void;
  /** How many atom rows the scene draws, which decides who measures the fog. */
  readonly atoms: number;
  /**
   * Told after every plan which site bricks it drew (`LEVEL.FULL` where any
   * of their periodic images was drawn), or null when it drew everything;
   * and after `seen`, which it sees.
   */
  onPlan: ((levels: Uint8Array | null) => void) | null;
  dispose(): void;
}

export interface RowSet {
  kind: "atoms" | "bonds";
  count: number;
  /** Which brick each row is in. This and the three below are made from the rows when first read (`RowColumns`). */
  brickOf: Uint32Array;
  /** How many of this set's rows each brick holds. */
  perBrick: Uint32Array;
  /** Where each brick's rows stand in brick order, each brick's in their own order: brick b's are `start[b]..start[b + 1]`. */
  start: Uint32Array;
  /** Which site each row is, its radius and its own alpha, for an atom set, in brick order. */
  site?: Uint32Array;
  radius?: Float32Array;
  alpha?: Float32Array;
  /** The opacity of the group the set is drawn in, as it is now, and whether it writes depth. */
  group: { opacity: number; hides: boolean };
  meshes: readonly Pulled[];
  list: RowList;
  /** The rows the list on the card holds, kept between plans. */
  bits: RowBits | null;
  /** How many of `meshes` draw this frame, which is what a row costs. */
  drawn: number;
}

/**
 * What WebGL's plan and an exact depth read of a set's rows, made when one is first read: WebGPU chooses its rows on the
 * card, and a scene it draws never makes them (20 bytes an atom, 4 a bond).
 */
export interface RowColumns {
  brickOf(): Uint32Array;
  /** The atoms' columns in brick order; absent for bonds. */
  ordered?(): { site: Uint32Array; radius: Float32Array; alpha: Float32Array };
}

/** Where each of `bricks` bricks' rows begin in brick order, `brickOf` naming each row's brick, and where the last ends. */
export function startsOf(brickOf: Uint32Array, bricks: number): Uint32Array {
  const start = new Uint32Array(bricks + 1);
  for (let row = 0; row < brickOf.length; row += 1) start[brickOf[row] + 1] += 1;
  for (let brick = 0; brick < bricks; brick += 1) start[brick + 1] += start[brick];
  return start;
}

export interface DetailContext {
  prepared?: import("./prepared-geometry").PreparedGeometry;
  releaseGeometry(): void;
  /** What a brick's reach is multiplied by, and whether its atoms may stand for what is behind them (`Detail.values`). */
  widened: number;
  buries: boolean;
  reference: ArrayLike<number>;
  positions: Positions;
  space: Object3D<Object3DEventMap>;
  tiles: Int32Array<ArrayBufferLike> | undefined;
  sites: number;
  siteBrickOf: Int32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>;
  siteBricks: number;
  slotBounds: Float32Array<ArrayBuffer>[];
  measured: number[];
  siteBounds: Float32Array<ArrayBuffer>;
  combined: string;
  offsets: [number, number, number][];
  offsetIds: Map<readonly number[], number>;
  offsetKeys: Map<string, number>;
  offsetOf: (offset: readonly number[]) => number;
  brickKey: Map<number, number>;
  brickSite: number[];
  brickOffset: number[];
  brickAtoms: number[];
  brickReach: number[];
  brickOf: (site: number, offset: readonly number[]) => number;
  sets: RowSet[];
  meshes: Pulled[];
  setOf: (kind: RowSet["kind"], count: number, columns: RowColumns, perBrick: ArrayLike<number>, drawnBy: readonly Pulled[], group: RowSet["group"]) => RowSet;
  sealed: boolean;
  seal: () => void;
  measureSlot: (slot: number) => void;
  measure: () => boolean;
  depthRange: (dx: number, dy: number, dz: number) => { front: number; back: number; } | null;
  boxRange: (dx: number, dy: number, dz: number) => { front: number; back: number; } | null;
  brickAtomCount: (brick: number) => number;
  listedLevels: Uint8Array<ArrayBufferLike> | null;
  full: () => void;
  frustum: Frustum;
  modelView: Matrix4;
  clip: Matrix4;
  probe: Sphere;
  burial: Burial;
  worth: Worth;
  perRow: number;
  place: Float64Array<ArrayBuffer>;
  levels: Uint8Array<ArrayBuffer>;
  near: Float64Array<ArrayBuffer>;
  order: Uint32Array<ArrayBuffer>;
  screen: Float64Array<ArrayBuffer>;
  lastKey: string;
  lastPlan: DetailPlan;
  sorted: Uint32Array<ArrayBuffer>;
  tally: Uint32Array<ArrayBuffer>;
  byBucket: (bricks: Uint32Array, count: number, bucket: (brick: number) => number) => Uint32Array;
  keptFor: string;
  keptBounds: Float32Array<ArrayBuffer>;
  keptBuried: boolean;
  keptLevels: Uint8Array<ArrayBuffer>;
  keptFull: boolean;
  keptGrow: number;
  plannedFor: string;
  growing: number;
  keptMade: DetailPlan;
  holds: (cameraKey: string) => boolean;
  plan: (view: DetailView) => DetailPlan;
  cameraOf: ({ camera, height }: DetailView) => string | null;
  planNow: ({ camera, height, budget, floor, price }: DetailView, grow: number) => DetailPlan;
  prepare: (view: DetailView, signal: AbortSignal) => Promise<void>;
  siteLevels: Uint8Array<ArrayBuffer>;
  keep: (cameraKey: string | null) => void;
  handle: Detail;
}
