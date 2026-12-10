/**
 * The culling test's pixel test as a hierarchical depth (Hi-Z) test (`spec/rendering/md60.md`): a row's pixel box is
 * first read at the one pyramid level whose texels are at least the box's extent a side, so the box covers at most 2 x 2
 * of them (the single-level test of Greene et al.'s hierarchical z-buffer as GPU-driven pipelines use it); only where
 * that coarse read fails, and the box is larger than `small` pixels, does the test descend the pyramid, texel by texel
 * of those that may still show, at most `depth` levels or `reads` texels before it keeps the row. A texel holds the
 * farthest depth under it, so a row passed over at any level has no pixel that shows: culled equals whole whatever the
 * settings, which trade only how many hidden rows are kept against how long a row is tested.
 * The walk (`keptWalk`, `gpu/shader-cull.ts`) stays the default: on the Iris Xe at the governor's floor share the descent
 * cost more than it saved (step 8 of the implementation log, a research note kept outside the repository). `window.__CAVITAS_HIZ_CULL__`, read once at
 * boot: `true` tests by the descent, an object `{ depth, small, reads }` by the descent with those settings.
 */
import { htmlBoot } from "../../state/html-boot";

/** How far the descent goes: levels below the coarse one, the box extent in pixels under which it does not descend, and texels read. */
export interface HizSettings { walk: boolean; depth: number; small: number; reads: number }

/** The defaults: the walk; a descent asked for goes to the pixels (exact verdicts) unless told otherwise. */
export const HIZ_DEFAULTS: HizSettings = { walk: true, depth: 15, small: 0, reads: 1 << 20 };

/**
 * The settings a boot value asks for: `true` the descent with the default depth, small and reads, an object the descent
 * with its numeric fields over those (each made a whole number at least 0, depth at most 15, reads at least 1), anything
 * else the walk.
 */
export function hizSettingsOf(boot: unknown): HizSettings {
  if (boot === true) return { ...HIZ_DEFAULTS, walk: false };
  if (!boot || typeof boot !== "object") return { ...HIZ_DEFAULTS };
  const asked = boot as Record<string, unknown>;
  const whole = (key: "depth" | "small" | "reads"): number =>
    (typeof asked[key] === "number" && Number.isFinite(asked[key]) ? Math.max(0, Math.floor(asked[key] as number)) : HIZ_DEFAULTS[key]);
  return { walk: false, depth: Math.min(whole("depth"), 15), small: whole("small"), reads: Math.max(1, whole("reads")) };
}

/** This page's settings. */
export const HIZ = hizSettingsOf(htmlBoot("__CAVITAS_HIZ_CULL__"));

/** Texels a descent can hold waiting: up to 2 x 2 at the coarse level, then three more for each level it goes down. */
const STACK = 4 + 3 * 15;

/**
 * The WGSL of `keptDescent`, for `CULL_TESTS` (it reads `pyramid`, `levels`, `levelCount` and `segmentDistance`).
 * Texels wait on a stack as one word each: column in bits 0 to 12, row 13 to 25, level from 26, so a frame up to
 * 16,384 pixels a side; a larger one keeps the row.
 */
export const hizShader = (settings: HizSettings): string => /* wgsl */ `
const HIZ_DEPTH = ${settings.depth}u;
const HIZ_SMALL = ${settings.small};
const HIZ_READS = ${settings.reads}u;
// The coarsest level the descent starts at: the first whose texels (2^(at + 1) pixels a side) are at least extent.
fn hizTop(extent: i32) -> u32 {
  var at = 0u;
  while (at + 1u < levelCount() && (2 << at) < extent) { at += 1u; }
  return at;
}
// Whether texel t of level at may hold a pixel that shows: its square reaches within reach of the segment a..b and its
// farthest depth is not nearer than nearest.
fn texelShows(at: u32, t: vec2i, a: vec2f, b: vec2f, reach: f32, nearest: f32) -> bool {
  let side = f32(2 << at);
  if (segmentDistance((vec2f(t) + 0.5) * side, a, b) > reach + side * 0.7072) { return false; }
  let L = levels[at];
  return !(nearest - 1e-6 > pyramid[L.z + u32(t.y) * L.x + u32(t.x)]);
}
// Whether a pixel of the level-0 texel t (two by two pixels) inside the box [lo, hi] has its centre within reach.
fn texelPixelsInReach(t: vec2i, a: vec2f, b: vec2f, reach: f32, lo: vec2i, hi: vec2i) -> bool {
  for (var dy = 0; dy < 2; dy += 1) { for (var dx = 0; dx < 2; dx += 1) {
    let p = t * 2 + vec2i(dx, dy);
    if (any(p < lo) || any(p > hi)) { continue; }
    if (segmentDistance(vec2f(p) + 0.5, a, b) <= reach) { return true; }
  } }
  return false;
}
fn hizWord(t: vec2i, at: u32) -> u32 { return u32(t.x) | (u32(t.y) << 13u) | (at << 26u); }
// Whether any pixel of the box [lo, hi] (on the frame) whose centre is within reach of the segment a..b may show at depth
// nearest: the box's texels of hizTop first, then, depth first, the children (inside the box) of each texel that may
// show, down to pixel centres; kept without going further once HIZ_DEPTH levels or HIZ_READS texels are passed, or at
// once for a box of at most HIZ_SMALL pixels whose coarse read fails.
fn keptDescent(a: vec2f, b: vec2f, reach: f32, nearest: f32, lo: vec2i, hi: vec2i) -> bool {
  if (any(hi > vec2i(16383))) { return true; }
  let extent = max(hi.x - lo.x, hi.y - lo.y) + 1;
  let top = hizTop(extent);
  let bottom = select(top - min(top, HIZ_DEPTH), top, extent <= HIZ_SMALL);
  var stack: array<u32, ${STACK}>;
  var n = 0u;
  let t0 = lo >> vec2u(top + 1u); let t1 = hi >> vec2u(top + 1u);
  if ((t1.x - t0.x + 1) * (t1.y - t0.y + 1) > 4) { return true; }
  for (var ty = t0.y; ty <= t1.y; ty += 1) { for (var tx = t0.x; tx <= t1.x; tx += 1) { stack[n] = hizWord(vec2i(tx, ty), top); n += 1u; } }
  var reads = 0u;
  while (n > 0u) {
    n -= 1u;
    let word = stack[n];
    let at = word >> 26u;
    let t = vec2i(i32(word & 0x1fffu), i32((word >> 13u) & 0x1fffu));
    reads += 1u;
    if (!texelShows(at, t, a, b, reach, nearest)) { continue; }
    if (at == 0u) { if (texelPixelsInReach(t, a, b, reach, lo, hi)) { return true; } continue; }
    if (at <= bottom || reads >= HIZ_READS) { return true; }
    let c0 = max(t * 2, lo >> vec2u(at)); let c1 = min(t * 2 + 1, hi >> vec2u(at));
    for (var cy = c0.y; cy <= c1.y; cy += 1) { for (var cx = c0.x; cx <= c1.x; cx += 1) { stack[n] = hizWord(vec2i(cx, cy), at - 1u); n += 1u; } }
  }
  return false;
}
`;
