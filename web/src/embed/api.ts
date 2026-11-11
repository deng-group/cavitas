/**
 * What the embed's core hands its features (`spec/library/embed.md`).
 *
 * The page is one script: `cavitasEmbed = {D: data}`, then the core, then each chosen feature in the manifest's order, then `cavitasEmbed.start()`. Every chunk is built on its own, so this object is the only thing they share; its keys survive minification and are kept short for that reason.
 */
export type Vec3 = [number, number, number];

/** A pointer gesture a feature has taken: moved with every pointer move, and told when a pointer lifts, which may hand on to another gesture. */
export interface Gesture {
  move(event: PointerEvent): void;
  lift?(left: number[]): Gesture | null;
}

export interface Data {
  /** Per element: symbol, colour, drawn radius in angstrom, atom count. */
  e: [string, string, number, number][];
  o: Vec3;
  s: Vec3;
  b: Vec3;
  /** The bit stream: positions, then each feature's section in manifest order. */
  p: string;
  O: Vec3;
  L: number[];
  k: number[];
  x: [number, number][];
  y: [number, number][];
  r: number;
  n?: number;
  w?: number;
  q?: [string, number, number[]][];
  f?: { n: number; o: Vec3[]; s: Vec3[]; b: Vec3[]; r: number; a: boolean; l: string[] | null };
}

export interface Embed {
  D: Data;
  /** The next `bits` bits of the stream. */
  read(bits: number): number;
  /** Drawn positions (changed by playback), element codes, and how many atoms are the scene's own before completion. */
  X: number[][];
  E: number[];
  base: number;
  /** For each completion atom, the atom it copies. */
  copies: number[];
  /** The first frame's positions, which completion atoms keep their offset from. */
  X0: number[][];
  /** A ring per atom: colour and width in angstrom. */
  edge: Record<number, [string, number]>;
  /** Depth fog level; 0 is none. */
  fog: number;
  /** Camera: quaternion, zoom on the fitted scale, pan in pixels; pixels kept at the foot; scale and size of the last paint. */
  q: number[];
  Z: number;
  O: [number, number];
  bottom: number;
  s: number;
  w: number;
  h: number;
  cv: HTMLCanvasElement;
  framed: boolean;
  draw(): void;
  fit(): void;
  look(z: number[], y: number[]): void;
  zoomAt(factor: number, x: number, y: number): void;
  rollAt(radians: number, x: number, y: number): void;
  turn(pointer: number, x: number, y: number): Gesture;
  lattice(axis: number): number[];
  /** Run before each paint (playback poses the atoms), and after it on the same canvas (the axes). */
  before: (() => void)[];
  after: ((g: CanvasRenderingContext2D) => void)[];
  /** Asked in order on a pointer press; the first to return a gesture takes it, and the core turns the view otherwise. */
  press: ((event: PointerEvent, pointers: Map<number, [number, number]>) => Gesture | null)[];
  css(text: string): void;
  /** The SVG of a 24-unit icon drawn as a path, the viewer's stroke icons. */
  icon(path: string, size?: number, filled?: boolean): string;
  toggle?(): void;
  stepBy?(by: number): void;
  playing?: boolean;
  capsule?: HTMLElement;
  start(): void;
}

declare global {
  /** The page's one shared object: the wrapper sets `D` on it, the core fills the rest. */
  var cavitasEmbed: Embed;
}
