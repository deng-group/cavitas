import type { NearList, NearLists } from "./near-rows";
import type { FarVolume } from "./far-volume";
import type { FarCells } from "../far-cells-mesh";
import type { DensitySurfaces } from "./density";
import type { Regions } from "./regions";
import type { Pieces } from "./pieces";
import type { NumberPass, NumberSeen } from "./number-pass";
import type { TextureEventMap, NormalBufferAttributes, BufferGeometryEventMap } from "three";
import type { Splatter } from "./splat";
import type { EngineSplatter } from "./splat-engine";
import type { Unpacker } from "./unpack";
import type { StagedUploads } from "./stage-upload";
import { htmlBoot } from "../../state/html-boot";
import type { Mat3 } from "../../types";

import { Matrix4, type BufferGeometry, type DataTexture, type ShaderMaterial, type Texture } from "three";

import { type PointMeasurement, type PointsDrawer } from "../points/frame";
import type { PointsShown } from "../points/scene";
import type { PASSES, PassName } from "./pass-timing";
import type { BindCache } from "./bind-cache";
import type { PositionsStage } from "./positions-stage";
import type { RowStore } from "./row-store";
import type { BlockCuller, BlockListing } from "./cull-blocks";
import type { EffectsStage } from "./screen-effects";
import type { HullDraws } from "./hull-cull";
import type { ScreenEffects } from "./screen-effects-view";
import type { AtomLooks } from "./atom-looks";

/**
 * One mesh WebGPU draws: its kind, its material, its rows (or, for a surface or a line set, its geometry), how many
 * rows or vertices, and where it stands to the camera.
 */
export interface Item {
  readonly kind: "atoms" | "bonds" | "badges" | "arrows" | "surfaces" | "lines" | "points" | "regions" | "region-edge" | "density" | "coverage" | "far-volume" | "pieces";
  readonly material: ShaderMaterial;
  readonly rows: DataTexture | null;
  readonly geometry: BufferGeometry | null;
  /** Triangles for a surface, line primitives or triangles (bars) for a line set. */
  readonly topology: "triangle-list" | "line-list" | null;
  readonly count: number;
  readonly modelView: Matrix4;
  /** An opaque group's atoms or bonds, whose rows culling may leave out. */
  readonly culled: boolean;
  /** A marker's see-through fill, border or mask, drawn at its centre plane's depth so hidden pixels are rejected before they are shaded (an atom cuts it along that plane, not along the sphere). */
  readonly flat?: boolean;
  /** A translucent group of periodic copies drawn as one layer: its depth first, then its nearest surface blended at its opacity. */
  readonly layered?: boolean;
  /**
   * Atoms or bonds drawn whole every frame (not culled, not one layer, not a marker): their shapes are not stored but
   * computed by the draw from the rows and positions, which holds no shape on the card for them.
   */
  readonly computedShapes?: boolean;
  /** A group of periodic copies (every group but the central one), whose atom rows may be kept compact on the card. */
  readonly copies?: boolean;
  /** A coverage mesh's first vertex this frame: the start of the tail of its list under the size rule (`gpu/coverage.ts`). */
  readonly firstVertex?: number;
  /** A marker's shell. */
  readonly marker?: boolean;
  /** Periodic copies' bonds, or a large repeat's markers, drawn lighter beyond the home cell's neighbours while a moving frame is drawn smaller (`farCopy`). */
  readonly farLod?: boolean;
  /** A far-volume item's baked cell and block (`viewer/far-cells-mesh.ts`). */
  readonly farCells?: FarCells;
  /** A hull mesh's vertex range for each drawn cell (`shape-hulls.ts`), for a frame that draws only the cells near home. */
  readonly cellRanges?: readonly { index: readonly number[]; start: number; count: number }[];
  /** An edged part's widened silhouette, drawn only into the parts depth (`gl/parts-depth.ts`). */
  readonly partsWriter: boolean;
  /** A points scene's atoms and sticks, drawn from its columns on the card (`viewer/points/`). */
  readonly points?: PointsShown;
}

/** The frame a draw is made for: the camera's projection and the canvas it lands on. */
export interface FrameView {
  /** Captures and movies retain the exact prepared field regardless of projected voxel size. */
  readonly finestFields?: boolean;
  readonly projection: Matrix4;
  readonly width: number;
  readonly height: number;
  readonly cssHeight?: number;
  /** The clear colour, 0 to 1 a channel, and its alpha. */
  readonly background: readonly [number, number, number, number];
  /**
   * One tile of the picture, in its pixels (y down), drawn alone at its own size: every pixel shaded and measured as
   * in the whole picture. The whole picture when absent.
   */
  readonly tile?: { readonly left: number; readonly top: number; readonly width: number; readonly height: number };
  /**
   * The share of the canvas's width and height a moving frame is drawn at (`gl/governor.ts`); 1 or absent for the
   * whole. The size rule is judged in the canvas's own pixels whatever the share.
   */
  readonly share?: number;
  /**
   * The size of the canvas the frame lands on (the WebGL canvas's), which a frame drawn at a `share` under 1 is
   * stretched over (`gpu/drawer-present.ts`); the drawn size when absent.
   */
  readonly surface?: { readonly width: number; readonly height: number };
  /** The lattice vectors, rows, that place the home cell for the far copies drawn lighter while `share` is under 1. */
  readonly farLattice?: readonly (readonly number[])[];
  /**
   * A frame on screen that may be built over several (`gpu/density.ts`, the density's march in bands of rows) and
   * march a cavity surface at half its resolution (`gpu/regions.ts`); a picture, an export or a check is built whole.
   */
  readonly progressive?: boolean;
  /** A frame drawn only so its pipelines are made (`gpu/backend.ts`), its density left out: a density is kept as it stands. */
  readonly warming?: boolean;
  /** The outline and ambient occlusion the shared effects stage draws over the opaque picture (`gpu/screen-effects.ts`). */
  readonly effects?: ScreenEffects;
}

/** The size a frame is drawn at: its tile's, or the picture's. */
export const drawnSize = (view: FrameView): [number, number] => (view.tile ? [view.tile.width, view.tile.height] : [view.width, view.height]);

export const SLOTS = ["positionsBefore", "positionsFrom", "positionsTo", "positionsAfter"] as const;

/** three's stencil functions (`NeverStencilFunc` 512 … `AlwaysStencilFunc` 519) and operations. */
export const STENCIL_FUNCTIONS: readonly GPUCompareFunction[] = ["never", "less", "equal", "less-equal", "greater", "not-equal", "greater-equal", "always"];

export const STENCIL_OPERATIONS: Record<number, GPUStencilOperation> = {
  0: "zero", 7680: "keep", 7681: "replace", 7682: "increment-clamp", 7683: "decrement-clamp",
  34055: "increment-wrap", 34056: "decrement-wrap", 5386: "invert",
};

/**
 * Samples a pixel of an antialiased viewer at rest. `window.__CAVITAS_SAMPLES__ = 1`, read once at boot, draws one:
 * the reference the points path, which draws small atoms at one sample, is compared with like for like
 * (`scripts/points-pictures.mjs`). For checks only.
 */
export const ANTIALIASED_SAMPLES = htmlBoot("__CAVITAS_SAMPLES__") === 1 ? 1 : 4;
/**
 * A frame the governor draws smaller (`gl/governor.ts`) is drawn at one sample a pixel, and culled as a whole frame is
 * (a one-sample depth pyramid); `window.__CAVITAS_MOVING_SAMPLES__ = 4`, read once at boot, keeps four. A frame with a points scene or splats keeps its samples: their
 * pipelines are made once for them.
 */
const MOVING_ONE_SAMPLE = htmlBoot("__CAVITAS_MOVING_SAMPLES__") !== 4;

/** The samples a pixel a frame of `ctx` is encoded at: one while it is drawn smaller, where its pipelines allow; the viewer's own otherwise. */
export const samplesFor = (ctx: DrawerContext, items: readonly Item[], view: FrameView): number =>
  MOVING_ONE_SAMPLE && (view.share ?? 1) < 1 && !ctx.splatter && !items.some((item) => item.points) ? 1 : ctx.restingSamples;

/** three's depth functions, by their constant (`NeverDepth` 0 … `NotEqualDepth` 7). */
export const DEPTH_FUNCTIONS: readonly GPUCompareFunction[] = ["never", "always", "less", "less-equal", "equal", "greater-equal", "greater", "not-equal"];

/**
 * What a culled item kept: one list buffer holding two lists of kept rows used in turn, the last drawn while the next
 * is written (from 0 and from `stride`), and from `2 * stride` the rows kept this frame and not the one before; their
 * draw counts; and the verdicts of the last two frames, a bit a row.
 */
export interface Kept {
  count: number;
  /** Rows a list region holds, a multiple of 64 so each region starts on a 256-byte binding offset. */
  stride: number;
  side: number;
  /** The side the last culled frame drew from, so a capture can draw that frame again from the same seeds. */
  drewFrom: number;
  flags: GPUBuffer;
  blocks: GPUBuffer;
  counts: GPUBuffer;
  list: GPUBuffer;
  args: [GPUBuffer, GPUBuffer];
  freshArgs: GPUBuffer;
  cull: [GPUBuffer, GPUBuffer];
  /** The block-first test's listing (`gpu/cull-blocks.ts`), made the first time the group is culled block first. */
  listing?: BlockListing;
}

/** A timed frame: its GPU milliseconds in all, and per pass where the adapter stamps passes. */
export interface Timing {
  ms: number;
  passes: Record<string, number>;
  /** Diagnostic-only complete pixel-word attempts and global atomic updates. */
  pointWrites?: { attempts: number; updates: number };
  pointWriter?: PointMeasurement;
  /** Bytes of rows and positions sent to the card for the frame. */
  uploaded: number;
  /** Per kind of culled row: how many there are, how many the frame kept, and how many of those last frame had not. */
  rows: Record<string, { total: number; kept: number; fresh: number; listed?: number }>;
  /** Rows the splat pass drew (`gpu/splat.ts`), drawn by no quad. */
  splatted: number;
  /** Pixels whose samples the splat gave to more than one atom, resolved sample by sample. */
  mixed: number;
  /** The rasterizer's vertex grid the splat pass measured, steps a pixel; 0 with the splat path off. */
  subpixels: number;
}

export interface Drawer {
  /**
   * Draw `items` as the frame stands, in the order given, culled unless `whole`: opaque ones first, then translucent.
   * With `timed`, the frame's GPU time is handed to it once the frame is done: from the timestamp query where the
   * adapter has one, else by the wall clock from submission to completion (no passes then).
   */
  draw(items: readonly Item[], view: FrameView, whole?: boolean, timed?: (timing: Timing) => void): void;
  /** Whether the last frame's density is still being marched, band by band (`gpu/density.ts`). */
  readonly filling: boolean;
  /** Milliseconds from the last finished frame's submission to the card finishing it, work queued before it included; null before one finishes. */
  readonly finishedIn: number | null;
  /**
   * The last frame drawn again into a texture of its own and read back, RGBA rows top first: culled from the same
   * seeds it was drawn from, so the very frame the canvas shows, or every row with `whole`; a density or a cavity
   * surface is marched whole, as in a picture.
   */
  /** The atom or piece the last frame shows at pixel `x`, `y` of its picture, `matrix` the lattice vectors; null over neither. */
  numberAt(x: number, y: number, matrix: Mat3): Promise<NumberSeen | null>;
  capture(whole?: boolean): Promise<{ width: number; height: number; pixels: Uint8Array } | null>;
  /**
   * The page's own copies of `rows` let go once the card holds them as they stand, so a row lives once: each texture's
   * data is emptied, and its buffer kept while it is among `alive`, drawn or not.
   */
  letGo(rows: Iterable<Texture>, alive: ReadonlySet<Texture>): void;
  /** Starts any mirrored rows these items need and returns whether every one is on the card yet. */
  mirrorsReady(items: readonly Item[]): boolean;
  /** `mirrorsReady`, with what is on its way a step at a time sent now: for a picture that cannot wait. */
  mirrorsNow(items: readonly Item[]): boolean;
  /** Resolves once every row these items are drawn from is on the card, for a picture that has to hold them. */
  rowsSent(items: readonly Item[]): Promise<void>;
  /**
   * Send rows `first` to `first + count` of a staged position frame to the card ahead of its swap (`gpu/stage-upload.ts`);
   * false where it is sent whole when drawn instead.
   */
  stageSlice(texture: DataTexture, first: number, count: number): boolean;
  /** Whether any of `textures` has its rows held only on the card. */
  holding(textures: ReadonlySet<Texture>): boolean;
  /** Every texture let go given its data back, read off the card; then none is held only there. */
  restore(): Promise<void>;
  /** The bytes of every buffer and texture the drawer holds, by what it holds (the canvas's own textures aside). */
  held(): Record<string, number>;
  readonly canvas: HTMLCanvasElement;
  /** The device destroyed as a lost one is, for a check of what follows a loss (`window.cavitas.loseWebGpu`). */
  lose(): void;
  /** The card's name, as its adapter gives it. */
  readonly card: Partial<GPUAdapterInfo> | undefined;
  /** The first error the device reported, or null: a frame with an error draws nothing, so it is never ignored. */
  readonly error: string | null;
  /** Whether the last frame held a points scene whose columns are not on the card yet, and drew none of its atoms. */
  readonly pointsPending: boolean;
  /** Of a played points scene, the last frame: drawn from its frames or not, why not, and frames sent to the card. */
  readonly pointsPlayed: { moving: boolean; waiting: string | null; sent: number } | null;
  dispose(): void;
}

  /**
   * Per item, by its material: each row's shape, the item's kind and size for the shape pass, and what culling kept.
   * By material and not by rows, as a contour or a mark draws its solids' rows widened.
   */
  /** `stored`: whether the shape pass writes its shapes and block boxes, or they are computed where read. */
  export interface Held { count: number; shapes: GPUBuffer; bounds: GPUBuffer; batch: GPUBuffer; kept: Kept | null; shapedFor: string; stored: boolean }

  export interface Targets {
    /** The targets' size: the canvas's where the frame may be drawn into a rectangle of them, else the drawn size. */
    width: number;
    height: number;
    /** The rectangle drawn into them this frame, from the top left, which the pyramid's levels cover. */
    drawnWidth: number;
    drawnHeight: number;
    /** When a frame last drew with them, in the page's milliseconds. */
    usedAt: number;
    colour: GPUTexture;
    depth: GPUTexture;
    depthFormat: GPUTextureFormat;
    culling: boolean;
    transient: boolean;
    samples: number;
    /** The edged parts' depth for `edge_through="parts"`, one sample a pixel; made only for a frame with such parts. */
    parts: GPUTexture | null;
    pyramid: GPUBuffer;
    levels: GPUBuffer;
    sizes: [number, number][];
    steps: GPUBindGroup[];
    owned: GPUBuffer[];
  }

  export type Uniforms = Record<string, { value: unknown }>;
export interface DrawerContext {
  regions: Regions;
  /** The shared effects stage: outline and ambient occlusion from the opaque depth (`gpu/screen-effects.ts`). */
  effects: EffectsStage;
  /** Compact hulls' indices, their culling and their draws (`gpu/hull-cull.ts`). */
  hulls: HullDraws;
  density: DensitySurfaces | null;
  farVolume: FarVolume | null;
  /** The pieces of layers' shapes (`gpu/pieces.ts`), made with the first. */
  pieces: Pieces | null;
  /** What finds the atom or piece in one pixel (`gpu/number-pass.ts`), made with the first ask. */
  numbers: NumberPass | null;
  /** The copies' rows near home, drawn alone while the far volume stands in (`gpu/near-rows.ts`). */
  nearLists?: NearLists;
  canvas: HTMLCanvasElement;
  /** Samples a pixel of this viewer's frames at rest: one where it is drawn without antialiasing. */
  readonly restingSamples: number;
  /** Whether a frame may wait for what it reads to reach the card, the picture before standing meanwhile: no WebGL frame is drawn in its place. */
  readonly patient: boolean;
  /** Samples a pixel of the frame being encoded (`samplesFor`). */
  samples: number;
  redraw: () => void;
  /** Set while a frame is asked for only to draw the next band of a resting density over the scene it kept (`gpu/density.ts`). */
  bandOnly?: boolean;
  adapter: any;
  stamped: any;
  /** The largest viewport side that may hang over its target (`gpu/tile-viewport.ts`); 0 where none may. */
  readonly overhang: number;
  exactStencil: any;
  STENCILLED: GPUTextureFormat;
  depthFormatOf: (items: readonly Item[]) => GPUTextureFormat;
  device: any;
  /** Give the device back: a shared one is destroyed with its last user. */
  release: () => void;
  error: string | null;
  context: GPUCanvasContext;
  format: any;
  U: any;
  VF: number;
  V: any;
  C: any;
  uniform: { buffer: { type: "uniform"; }; };
  grouped: { buffer: { type: "uniform"; hasDynamicOffset: boolean; }; };
  read: { buffer: { type: "read-only-storage"; }; };
  write: { buffer: { type: "storage"; }; };
  layoutOf: (entries: [number, object][]) => any;
  F: any;
  drawLayout: any;
  shapeLayout: any;
  cullLayout: any;
  surfaceLayout: any;
  badgeLayout: any;
  arrowLayout: any;
  pyramidLayout: any;
  pyramidLayoutSingle: GPUBindGroupLayout;
  firstLevelSingle: GPUComputePipeline;
  nextLevelSingle: GPUComputePipeline;
  pairLayout: GPUBindGroupLayout;
  coverLayout: GPUBindGroupLayout;
  coverPipelineFor: (depthFormat: GPUTextureFormat, valued?: boolean) => GPURenderPipeline;
  /** A layer's values on the atoms (`gpu/atom-looks.ts`). */
  looks: AtomLooks;
  pairPipelineFor: (depthFormat: GPUTextureFormat) => GPURenderPipeline;
  /** Whether a marker pair can be drawn from a list of rows (binding 11). */
  pairListed: boolean;
  moduleOf: (code: string) => Promise<GPUShaderModule>;
  /** A shader module made the first time it is asked for (`gpu/drawer-setup.ts`). */
  moduleLater: (code: () => string) => () => GPUShaderModule;
  sphere: any;
  sphereFull: any;
  stick: any;
  stickFull: any;
  badge: any;
  surface: any;
  shapeModule: any;
  pyramidModule: any;
  cullModule: any;
  fullFor: (item: Item) => boolean;
  drawPipelineLayout: any;
  badgePipelineLayout: any;
  surfacePipelineLayout: any;
  pipelines: Map<string, GPURenderPipeline>;
  /** `planar`: a surface or line set drawn without fragment depth (`planarDepthOf` in `gpu/drawer-encode-steps.ts`). */
  pipelineFor: (item: Item, depthFormat: GPUTextureFormat, layer?: "depth" | "colour", planar?: boolean) => GPURenderPipeline;
  writers: Map<string, GPURenderPipeline>;
  writerFor: (item: Item) => GPURenderPipeline;
  compute: (layout: GPUBindGroupLayout, module: () => GPUShaderModule, entryPoint: string) => () => GPUComputePipeline;
  shapeAll: any;
  firstLevel: any;
  nextLevel: any;
  test: any;
  scan: any;
  scatter: any;
  splatter: Splatter | null;
  pointer: PointsDrawer | null;
  pointerStarted: boolean;
  pointerFor: () => PointsDrawer | null;
  blank: (bytes: number, usage: number) => any;
  filled: (data: Uint32Array, usage: number) => any;
  frameBuffer: any;
  groupBuffer: any;
  noList: any;
  noPositions: any;
  noParts: any;
  mirrored: Map<Texture<unknown, TextureEventMap>, { buffer: GPUBuffer; version: number; written: number; copies?: number; }>;
  /** Copies a base row has in a texture's compact buffer (`gpu/copy-rows.ts`), or 0 where it went as it is. */
  copiesIn: (texture: Texture | null | undefined) => number;
  unpack: Unpacker;
  /** Staged position frames sent a slice a present ahead of their swap (`gpu/stage-upload.ts`). */
  stagedUpload: StagedUploads;
  spare: GPUBuffer[];
  writtenOf: (texture: Texture) => number;
  released: Map<Texture<unknown, TextureEventMap>, number>;
  uploaded: number;
  /** Said once a frame's work is submitted: the next one carries its own share of the rows still to send. */
  departed: () => void;
  mirror: (texture: Texture | null | undefined) => GPUBuffer;
  /** Starts any mirrored rows these items need and returns whether every one is on the card yet. */
  mirrorsReady: (items: readonly Item[]) => boolean;
  rowsSent: (items: readonly Item[]) => Promise<void>;
  atlases: Map<Texture<unknown, TextureEventMap>, { texture: GPUTexture; version: number; }>;
  atlasSampler: any;
  atlasOf: (source: Texture) => GPUTexture;
  packed: Map<BufferGeometry<NormalBufferAttributes, BufferGeometryEventMap>, { buffer: GPUBuffer; versions: string; }>;
  /** A surface's or a line set's `Group.packing` (`gpu/hull-corners.ts`); 4 only for a followed hull read from `useSites`. */
  packingOf: (geometry: BufferGeometry, kind: Item["kind"], useSites?: boolean) => number;
  vertexNames: string[][];
  vertexBuffer: (item: Item) => GPUBuffer;
  slotsRead: (item: Item) => boolean[];
  positionsOf: (item: Item) => any[];
  heldOf: Map<ShaderMaterial, Held>;
  keptBuffers: (kept: Kept) => any[];
  drop: (held: Held) => void;
  keepOnly: (items: readonly Item[]) => void;
  heldFor: (item: Item) => Held;
  keptFor: (item: Item, held: Held) => Kept;
  targets: Targets | null;
  /** Every target set held, one a sample count (`gpu/drawer-targets.ts`). */
  allTargets: Targets[];
  dropTargets: () => void;
  trimCanvas: (draw: () => void) => void;
  restStage: () => void;
  targetsFor: (capacity: readonly [number, number], drawn: readonly [number, number], depthFormat: GPUTextureFormat, culling: boolean, transient?: boolean, brief?: boolean) => Targets;
  /** The size of the targets the last presented frame was drawn into (`gpu/drawer-present.ts`), or null before one. */
  frameCapacity: [number, number] | null;
  stageBytes: number;
  presentFrame: (items: readonly Item[], view: FrameView, whole: boolean, encoder: GPUCommandEncoder) => void;
  encodeTo: (items: readonly Item[], view: FrameView, target: GPUTexture, whole: boolean, encoder: GPUCommandEncoder) => void;
  dropStage: () => void;
  bindCache: BindCache;
  value: (uniforms: Record<string, { value: unknown; }>, name: string, otherwise?: number) => number;
  vector: (uniforms: Record<string, { value: unknown; }>, name: string, length: number) => number[];
  shapedFrom: (item: Item) => string;
  /** The shared positions stage (`gpu/positions-stage.ts`) and row store (`gpu/row-store.ts`). */
  positionsStage: PositionsStage;
  rowStore: RowStore;
  /** The engine's block-first culling (`gpu/cull-blocks.ts`). */
  blockCuller: BlockCuller;
  /** The positions stage's blends, in one compute pass; whether it ran. */
  encodeEngine: (encoder: GPUCommandEncoder, timestampWrites?: GPUComputePassTimestampWrites) => boolean;
  /** Find the frame's engine groups and blends; once an encoding, before its uniforms are written. */
  prepareEngine: (items: readonly Item[]) => void;
  /** Whether an item draws from the row store this frame; whether its draws compute its shapes rather than read stored ones. */
  isEngine: (item: Item) => boolean;
  computes: (item: Item) => boolean;
  /** The buffer of an item's rows: the store's, or its texture mirrored. */
  rowsOf: (item: Item) => GPUBuffer;
  /** Each culled engine group's listed rows' records (`gpu/listed-shapes.ts`). */
  listedShapes: import("./listed-shapes").ListedShapes;
  /** The engine's size bin (`gpu/splat-engine.ts`), null where it is off or the boot splat path is on. */
  engineSplatter: EngineSplatter | null;
  /** The radius, in device pixels, a splatted group's uniforms carry as `splatBelow`. */
  splatPixels: number;
  /** The items a frame splats: the boot splat path's plan, else the engine's size bin's. */
  splatPlanFor: (items: readonly Item[], view: FrameView) => Item[];
  /** One culled group's test, scan and scatter (`gpu/drawer-engine.ts`). */
  cullItem: (pass: GPUComputePassEncoder, item: Item, offset: number, held: Held, kept: Kept, side: number, pyramid: GPUBuffer, levels: GPUBuffer) => void;
  /** Whether a texture is still being sent to its mirror in pages. */
  sending: (texture: Texture) => boolean;
  /** `bytes` bytes for the card, written by `write(from, to)`: at once, or a step at a time while `wanted` where the frame may wait (`patient`); `sending` says so of `key` until they are there. */
  send: (key: object, bytes: number, write: (from: number, to: number) => void, wanted: () => boolean) => void;
  /** `words` for `buffer`, sent as `send` does; `sending` is asked with the buffer. */
  sendWords: (buffer: GPUBuffer, words: Uint32Array, wanted: () => boolean) => void;
  /** Everything on its way a step at a time sent now, for a picture that cannot wait. */
  sendNow: () => void;
  /** The positions a view at rest can send again, given back (`gpu/drawer-rest.ts`). */
  restPositions: () => void;
  writeUniforms: (items: readonly Item[], view: FrameView, whole: boolean, splatted: ReadonlyMap<Item, number>, nearOnly?: ReadonlyMap<Item, NearList>, owners?: ReadonlyMap<Item, number>) => void;
  bindings: (layout: GPUBindGroupLayout, buffers: GPUBuffer[]) => any;
  workgroups: (count: number) => [number, number];
  last: { items: readonly Item[]; view: FrameView; } | null;
  pointsPending: boolean;
  lastRan: string[];
  lastCulled: { kind: string; total: number; counts: GPUBuffer; listing?: GPUBuffer }[];
  lastSplatted: GPUBuffer[];
  PASSES: typeof PASSES;
  lastPointWrites: GPUBuffer | null;
  lastPointMeasurement: PointMeasurement | null;
  stamps: any;
  stampsResolved: any;
  stamping: boolean;
  stampsFor: (name: PassName) => { querySet: any; beginningOfPassWriteIndex: number; endOfPassWriteIndex: number; } | undefined;
  encode: (items: readonly Item[], view: FrameView, resolve: GPUTextureView, whole: boolean, encoder: GPUCommandEncoder, again?: boolean) => void;
}
