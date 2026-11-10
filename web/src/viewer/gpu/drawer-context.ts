import type { DensitySurfaces } from "./density";
import type { Regions } from "./regions";
import type { TextureEventMap, NormalBufferAttributes, BufferGeometryEventMap } from "three";
import type { Splatter } from "./splat";
import type { Unpacker } from "./unpack";
import { htmlBoot } from "../../state/html-boot";

import { Matrix4, type BufferGeometry, type DataTexture, type ShaderMaterial, type Texture } from "three";

import { type PointMeasurement, type PointsDrawer } from "../points/frame";
import type { PointsShown } from "../points/scene";
import type { PASSES, PassName } from "./pass-timing";

/**
 * One mesh WebGPU draws: its kind, its material, its rows (or, for a surface or a line set, its geometry), how many
 * rows or vertices, and where it stands to the camera.
 */
export interface Item {
  readonly kind: "atoms" | "bonds" | "badges" | "surfaces" | "lines" | "points" | "regions" | "region-edge" | "density";
  readonly material: ShaderMaterial;
  readonly rows: DataTexture | null;
  readonly geometry: BufferGeometry | null;
  /** Triangles for a surface, line primitives or triangles (bars) for a line set. */
  readonly topology: "triangle-list" | "line-list" | null;
  readonly count: number;
  readonly modelView: Matrix4;
  /** An opaque group's atoms or bonds, whose rows culling may leave out. */
  readonly culled: boolean;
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
 * Samples a pixel. `window.__CAVITAS_SAMPLES__ = 1`, read once at boot, draws one sample a pixel and culls nothing:
 * the reference the points path, which draws small atoms at one sample, is compared with like for like
 * (`scripts/points-pictures.mjs`). For checks only.
 */
export const SAMPLES = htmlBoot("__CAVITAS_SAMPLES__") === 1 ? 1 : 4;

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
  rows: Record<string, { total: number; kept: number; fresh: number }>;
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
  /**
   * The last frame drawn again into a texture of its own and read back, RGBA rows top first: culled from the same
   * seeds it was drawn from, so the very frame the canvas shows, or every row with `whole`.
   */
  capture(whole?: boolean): Promise<{ width: number; height: number; pixels: Uint8Array } | null>;
  /**
   * The page's own copies of `rows` let go once the card holds them as they stand, so a row lives once: each texture's
   * data is emptied, and its buffer kept while it is among `alive`, drawn or not.
   */
  letGo(rows: Iterable<Texture>, alive: ReadonlySet<Texture>): void;
  /** Starts any mirrored rows these items need and returns whether every one is on the card yet. */
  mirrorsReady(items: readonly Item[]): boolean;
  /** Whether any of `textures` has its rows held only on the card. */
  holding(textures: ReadonlySet<Texture>): boolean;
  /** Every texture let go given its data back, read off the card; then none is held only there. */
  restore(): Promise<void>;
  /** The bytes of every buffer and texture the drawer holds, by what it holds (the canvas's own textures aside). */
  held(): Record<string, number>;
  readonly canvas: HTMLCanvasElement;
  /** The device destroyed as a lost one is, for a check of what follows a loss (`window.cavitas.loseWebGpu`). */
  lose(): void;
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
  export interface Held { count: number; shapes: GPUBuffer; bounds: GPUBuffer; batch: GPUBuffer; kept: Kept | null; shapedFor: string }

  export interface Targets {
    width: number;
    height: number;
    colour: GPUTexture;
    depth: GPUTexture;
    depthFormat: GPUTextureFormat;
    culling: boolean;
    transient: boolean;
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
  density: DensitySurfaces | null;
  canvas: HTMLCanvasElement;
  redraw: () => void;
  adapter: any;
  stamped: any;
  exactStencil: any;
  STENCILLED: GPUTextureFormat;
  depthFormatOf: (items: readonly Item[]) => GPUTextureFormat;
  device: any;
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
  pyramidLayout: any;
  moduleOf: (code: string) => Promise<GPUShaderModule>;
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
  pipelineFor: (item: Item, depthFormat: GPUTextureFormat) => GPURenderPipeline;
  writers: Map<string, GPURenderPipeline>;
  writerFor: (item: Item) => GPURenderPipeline;
  compute: (layout: GPUBindGroupLayout, module: GPUShaderModule, entryPoint: string) => any;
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
  mirrored: Map<Texture<unknown, TextureEventMap>, { buffer: GPUBuffer; version: number; written: number; }>;
  unpack: Unpacker;
  spare: GPUBuffer[];
  writtenOf: (texture: Texture) => number;
  released: Map<Texture<unknown, TextureEventMap>, number>;
  EMPTY: Float32Array<ArrayBuffer>;
  uploaded: number;
  mirror: (texture: Texture | null | undefined) => GPUBuffer;
  /** Starts any mirrored rows these items need and returns whether every one is on the card yet. */
  mirrorsReady: (items: readonly Item[]) => boolean;
  atlases: Map<Texture<unknown, TextureEventMap>, { texture: GPUTexture; version: number; }>;
  atlasSampler: any;
  atlasOf: (source: Texture) => GPUTexture;
  packed: Map<BufferGeometry<NormalBufferAttributes, BufferGeometryEventMap>, { buffer: GPUBuffer; versions: string; }>;
  packingOf: (geometry: BufferGeometry, kind: Item["kind"]) => number;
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
  dropTargets: () => void;
  targetsFor: (width: number, height: number, depthFormat: GPUTextureFormat, culling: boolean, transient?: boolean) => Targets;
  eye: Matrix4;
  value: (uniforms: Record<string, { value: unknown; }>, name: string, otherwise?: number) => number;
  vector: (uniforms: Record<string, { value: unknown; }>, name: string, length: number) => number[];
  shapedFrom: (item: Item) => string;
  writeUniforms: (items: readonly Item[], view: FrameView, whole: boolean, splatted: ReadonlyMap<Item, number>) => void;
  bindings: (layout: GPUBindGroupLayout, buffers: GPUBuffer[]) => any;
  workgroups: (count: number) => [number, number];
  last: { items: readonly Item[]; view: FrameView; } | null;
  pointsPending: boolean;
  lastRan: string[];
  lastCulled: { kind: string; total: number; counts: GPUBuffer; }[];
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
