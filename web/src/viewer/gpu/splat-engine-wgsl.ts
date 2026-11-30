/**
 * The engine's size bin, its WGSL (`gpu/splat-engine.ts`, `spec/rendering/md60.md`): the small atoms of a moving
 * frame drawn at one sample, without quads, by the two-pass 32-bit compute rasterisation of Schuetz et al. (2021).
 *
 * An atom of an engine group whose drawn radius is at most `Group.splatBelow` device pixels at its depth (`splats` in
 * `gpu/shader-shapes.ts`, which also gives it radius 0 in every quad draw and culling test) is splatted. Its shape is
 * computed from the shared row store and the positions stage, as every engine reader computes it. `nearest` visits the
 * pixels whose centre (the one sample's place) its quad covers, solves the hit at each centre as `atomFragment` does,
 * and keeps the nearest depth, inverted so nearer is larger, by `atomicMax`; `owner` then swaps that depth for the
 * atom's id (`Group.splatBase` + row + 1) where the atom holds it. The resolve shades each owned pixel once, as the
 * atom's own fragment shades it there, with the same depth, so the frame is the one its quads draw at one sample but
 * for atoms whose depths tie exactly.
 */
import { BLOCK } from "./shader-common";
import { computedShapes } from "./shader-shapes";
import { LIGHTING } from "./shader-draw";

/** What the passes and the resolve share: the pixels a quad covers and the hit at a pixel's centre. */
const SPLAT_COMMON = /* wgsl */ `
@group(0) @binding(4) var<storage, read_write> owners: array<atomic<u32>>;
// The atom's quad as atomVertex lays it, in pixels (lowest corner, highest corner), its corners on the rasterizer's grid
// of SUBPIXELS a pixel; none where its centre is clipped.
fn quadPixels(shape: AtomShape) -> vec4f {
  let clip = frame.projection * vec4f(shape.centre, 1.0);
  let z = clip.z / clip.w;
  if (clip.w <= 0.0 || z < -1.0 || z > 1.0) { return vec4f(1.0, 1.0, 0.0, 0.0); }
  let half = shape.radius * sphereHalf(shape.centre, shape.radius);
  let a = round(pixelOf(shape.centre - vec3f(half, half, 0.0)) * SUBPIXELS) / SUBPIXELS;
  let b = round(pixelOf(shape.centre + vec3f(half, half, 0.0)) * SUBPIXELS) / SUBPIXELS;
  return vec4f(min(a, b), max(a, b));
}
fn pixelOf(view: vec3f) -> vec2f {
  let clip = frame.projection * vec4f(view, 1.0);
  return vec2f((clip.x / clip.w + 1.0) * 0.5 * frame.size.x, (1.0 - clip.y / clip.w) * 0.5 * frame.size.y);
}
struct Hit { at: vec3f, normal: vec3f, depth: f32 };
// atomFragment's hit at the pixel's centre; a depth under 0 where the ray misses.
fn hitAt(pixel: vec2i, shape: AtomShape) -> Hit {
  let position = vec4f(vec2f(pixel) + 0.5, 0.0, 1.0);
  let ray = select(vec3f(0.0, 0.0, -1.0), rayOf(position), isPerspective());
  let beside = select(vec3f(centreOf(position), shape.centre.z), ray * dot(shape.centre, ray), isPerspective());
  let aside = beside - shape.centre;
  let root = shape.radius * shape.radius - dot(aside, aside);
  if (root < 0.0) { return Hit(vec3f(0.0), vec3f(0.0), -1.0); }
  let hit = beside + ray * -sqrt(root);
  return Hit(hit, (hit - shape.centre) / shape.radius, depthOf(hit));
}
`;

/**
 * `nearest` and `owner` over an engine group's rows, one row a lane: a pixel's word is 0 where nothing reached it, its
 * nearest inverted depth (0xC0000000 and above, as depths lie in 0 to 1) after `nearest`, an id after `owner`.
 * `splatted` counts the rows splatted (its second word 1 once any was), for a timed frame.
 */
export const engineSplatShader = (subpixels: number): string => computedShapes(3) + SPLAT_COMMON + /* wgsl */ `
const SUBPIXELS = ${subpixels.toFixed(1)};
@group(0) @binding(5) var<storage, read_write> splatted: array<atomic<u32>, 4>;
struct Batch { count: u32, unused0: u32, unused1: u32, unused2: u32 };
@group(0) @binding(6) var<uniform> batch: Batch;
var<workgroup> here: atomic<u32>;
fn splatRow(row: u32, shape: AtomShape, owning: bool) {
  let quad = quadPixels(shape);
  let lo = vec2i(max(ceil(quad.xy - 0.5), vec2f(0.0)));
  let hi = vec2i(min(ceil(quad.zw - 0.5) - 1.0, frame.size - 1.0));
  let id = group.splatBase + row + 1u;
  for (var y = lo.y; y <= hi.y; y += 1) { for (var x = lo.x; x <= hi.x; x += 1) {
    let hit = hitAt(vec2i(x, y), shape);
    if (hit.depth < 0.0) { continue; }
    let near = ~bitcast<u32>(clamp(hit.depth, 0.0, 1.0));
    let at = u32(y) * u32(frame.size.x) + u32(x);
    if (!owning) {
      if (near > atomicLoad(&owners[at])) { atomicMax(&owners[at], near); }
      continue;
    }
    // One atom of several at exactly one depth takes the pixel: whichever swaps first.
    loop {
      let swapped = atomicCompareExchangeWeak(&owners[at], near, id);
      if (swapped.exchanged || swapped.old_value != near) { break; }
    }
  } }
}
fn rowAt(lane: u32, at: vec3u, groups: vec3u) -> u32 { return (at.x + at.y * groups.x) * ${BLOCK}u + lane; }
// The row's whole shape, and whether it is splatted.
fn splatShape(row: u32) -> AtomShape { return atomWholeFrom(atomShapeOf(row)); }
@compute @workgroup_size(${BLOCK}) fn nearest(@builtin(local_invocation_index) lane: u32,
    @builtin(workgroup_id) at: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let row = rowAt(lane, at, groups);
  if (row < batch.count) {
    let shape = splatShape(row);
    if (splats(shape)) {
      splatRow(row, shape, false);
      atomicAdd(&here, 1u);
    }
  }
  workgroupBarrier();
  if (lane == 0u) {
    let rows = atomicLoad(&here);
    if (rows > 0u) { atomicAdd(&splatted[0], rows); atomicMax(&splatted[1], 1u); }
  }
}
@compute @workgroup_size(${BLOCK}) fn owner(@builtin(local_invocation_index) lane: u32,
    @builtin(workgroup_id) at: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let row = rowAt(lane, at, groups);
  if (row >= batch.count) { return; }
  let shape = splatShape(row);
  if (splats(shape)) { splatRow(row, shape, true); }
}
`;

/**
 * The resolve of one splatted group: a triangle over the frame, one sample, shading each pixel its rows own as
 * `atomLit` shades the atom there (pigment, light, fog, veil, presence, opacity) and writing the hit's depth.
 */
export const engineResolveShader = (subpixels: number): string => computedShapes(3) + LIGHTING + SPLAT_COMMON + /* wgsl */ `
const SUBPIXELS = ${subpixels.toFixed(1)};
@vertex fn wholeVertex(@builtin(vertex_index) vertex: u32) -> @builtin(position) vec4f {
  return vec4f(f32((vertex << 1u) & 2u) * 2.0 - 1.0, f32(vertex & 2u) * 2.0 - 1.0, 0.0, 1.0);
}
struct Resolved { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 };
@fragment fn wholeFragment(@builtin(position) position: vec4f) -> Resolved {
  let pixel = vec2i(floor(position.xy));
  let id = atomicLoad(&owners[u32(pixel.y) * u32(frame.size.x) + u32(pixel.x)]);
  if (id <= group.splatBase || id > group.splatEnd) { discard; }
  let row = id - group.splatBase - 1u;
  let hit = hitAt(pixel, atomWholeFrom(atomShapeOf(row)));
  if (hit.depth < 0.0) { discard; }
  let looks = atomTexel(row, 1u); let shade = atomTexel(row, 2u);
  let alpha = shade.x * shownPresenceOf(siteAt(atomTexel(row, 0u).x));
  let lit = pigment(looks.yzw) * lambert(hit.normal);
  return Resolved(vec4f(veiled(fogged(lit, -hit.at.z), shade.y), alpha * group.opacity), hit.depth);
}
`;
