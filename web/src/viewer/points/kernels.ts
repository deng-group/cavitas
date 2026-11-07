import type { PixelRegime } from "./pixel-regime";
import { htmlBoot } from "../../state/html-boot";

export type WordWriter = "auto" | "direct" | "guarded" | "local";
export const profilePoints = htmlBoot("__CAVITAS_POINTS_PROFILE__") === true;
export const profileWordStats = htmlBoot("__CAVITAS_POINTS_WORD_STATS__") === true;
/** A perspective sphere's pixels looked for within its silhouette's bounds (off: the old square, for a comparison). */
export const tightBounds = htmlBoot("__CAVITAS_POINTS_TIGHT__") !== false;
/** Counts, in the word counters, every hit the tight bounds would have missed; the old square is drawn. */
export const boundAudit = htmlBoot("__CAVITAS_POINTS_BOUND_AUDIT__") === true;
export const requestedTileBatch = htmlBoot("__CAVITAS_POINTS_TILE_BATCH__") ?? "auto";
/** Slots a workgroup splats in order on a frame proved wholly in view; 0 keeps a workgroup a batch of tiles. */
export const linearChunk: number = (() => {
  const asked = htmlBoot("__CAVITAS_POINTS_LINEAR__");
  return typeof asked === "number" && Number.isInteger(asked) && asked >= 0 ? asked : 512;
})();
const requestedWriter = htmlBoot<string>("__CAVITAS_POINTS_WORD_WRITER__") ?? "auto";
export const wordWriter: WordWriter = ["auto", "direct", "guarded", "local"].includes(requestedWriter)
  ? requestedWriter as WordWriter : "auto";
export const writerCode = (writer: WordWriter): number => writer === "direct" ? 0 : writer === "local" ? 2 : 1;

export interface KernelMode {
  readonly key: string;
  readonly constants: Record<string, number>;
}

/** Each projection/representation gets a cached pipeline; no device or shader state is global. */
export function kernelMode(projection: ArrayLike<number>, packed: boolean, regime: PixelRegime = "mixed", writer = wordWriter, tiles = 1, chunk = 0): KernelMode {
  const orthographic = projection[15] > 0.5;
  const quads = orthographic && regime === "quads";
  const splats = regime === "points" && (orthographic || !packed);
  chunk = splats && !packed ? chunk : 0;
  tiles = splats && !chunk ? tiles : 1;
  return {
    key: `${orthographic ? "ortho" : "perspective"}:${packed ? "packed" : "static"}${quads ? ":quads" : splats ? ":points" : ""}:${writerCode(writer)}:${tiles}tiles:${chunk}linear`,
    constants: { ORTHOGRAPHIC: Number(orthographic), PACKED_FRAMES: Number(packed), QUADS_ONLY: Number(quads), SPLATS_ONLY: Number(splats),
      WORD_WRITER: writerCode(writer), WORD_STATS: Number(profileWordStats), TILES_PER_GROUP: tiles, LINEAR_CHUNK: chunk,
      TIGHT_BOUNDS: Number(tightBounds), BOUND_AUDIT: Number(boundAudit) },
  };
}
