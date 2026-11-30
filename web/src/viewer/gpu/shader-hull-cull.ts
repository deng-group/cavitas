/**
 * The culling of a compact followed hull's triangles (`gpu/hull-cull.ts`, `spec/rendering/md60.md`): each triangle is
 * tested against the frustum and against the frame's depth pyramid as the opaque rows are (two-phase occlusion culling
 * over a hierarchical depth buffer), and the kept triangles' corner indices are written in their own order by the
 * stream compaction the row culling uses (a verdict bit a triangle, a count a block, one scan, a scatter), so the
 * blended draw meets them in the same order as the whole draw.
 */
import { BASE, BLOCK, LEVELS, positionsAt } from "./shader-common";

/** The words of a culled list before its blocks' counts: the indexed indirect draw's five, padded. */
export const HULL_ARGS = 8;

/** Verdict words a block of triangles. */
export const HULL_WORDS = BLOCK / 32;

export const HULL_CULL = BASE + positionsAt(3) + /* wgsl */ `
@group(0) @binding(7) var<storage, read> vertices: array<f32>;
@group(0) @binding(8) var<storage, read> indices: array<u32>;
@group(0) @binding(9) var<storage, read> pyramid: array<f32>;
@group(0) @binding(10) var<uniform> levels: array<vec4u, ${LEVELS}>;
// The draw's arguments, each block's kept count (then its offset), each block's verdict words, then the kept indices.
@group(0) @binding(11) var<storage, read_write> culled: array<u32>;
const WORDS = ${HULL_WORDS}u;
fn triple(at: u32) -> vec3f { return vec3f(vertices[at], vertices[at + 1u], vertices[at + 2u]); }
fn triangleCount() -> u32 { return u32(vertices[0]); }
fn blockTotal() -> u32 { return (triangleCount() + ${BLOCK - 1}u) / ${BLOCK}u; }
fn wordsAt() -> u32 { return ${HULL_ARGS}u + blockTotal(); }
fn keptAt() -> u32 { return wordsAt() + WORDS * blockTotal(); }
// A corner in view space, as the surface's vertex stage places it (gpu/shader-shapes.ts compactCorner).
fn viewedCorner(corner: u32) -> vec4f {
  let at = 4u + 4u * u32(vertices[1]) + 2u * corner;
  return group.modelView * vec4f(siteAt(vertices[at]).xyz + triple(4u + 4u * u32(vertices[at + 1u])), 1.0);
}
// The clip-space half-spaces a point lies outside, a bit each, past a margin for rounding.
fn outside(view: vec4f) -> u32 {
  let c = frame.projection * view;
  let clip = onTile(vec4f(c.xy, (c.z + c.w) * 0.5, c.w));
  let t = 1e-5 * abs(clip.w) + 1e-7;
  return select(0u, 1u, clip.x < -clip.w - t) | select(0u, 2u, clip.x > clip.w + t) | select(0u, 4u, clip.y < -clip.w - t)
    | select(0u, 8u, clip.y > clip.w + t) | select(0u, 16u, clip.z < -t) | select(0u, 32u, clip.z > clip.w + t);
}
// Framebuffer pixels, y down, of a view-space point in front of the camera.
fn pixelOf(view: vec4f) -> vec2f {
  let c = frame.projection * view;
  let clip = onTile(vec4f(c.xy, c.z, c.w));
  return vec2f((clip.x / clip.w + 1.0) * 0.5 * frame.size.x, (1.0 - clip.y / clip.w) * 0.5 * frame.size.y);
}
// The farthest depth over the pixel box [lo, hi], from the finest level that holds it in at most 5 x 5 texels.
fn farthestOver(lo: vec2i, hi: vec2i) -> f32 {
  let extent = max(hi.x - lo.x, hi.y - lo.y) + 1;
  var at = 0u;
  while (at + 1u < levels[0].w && (8 << at) < extent) { at += 1u; }
  let L = levels[at];
  let a = lo >> vec2u(at + 1u); let b = hi >> vec2u(at + 1u);
  var most = 0.0;
  for (var y = a.y; y <= b.y; y += 1) { for (var x = a.x; x <= b.x; x += 1) { most = max(most, pyramid[L.z + u32(y) * L.x + u32(x)]); } }
  return most;
}
// Whether triangle t may cover a pixel: not wholly outside one side of the frustum, and not wholly behind the farthest
// depth already drawn over its pixel box (widened a pixel for rounding). One reaching the camera's plane is kept.
fn triangleShows(t: u32) -> bool {
  let a = viewedCorner(indices[3u * t]); let b = viewedCorner(indices[3u * t + 1u]); let c = viewedCorner(indices[3u * t + 2u]);
  if ((outside(a) & outside(b) & outside(c)) != 0u) { return false; }
  if (isPerspective() && max(a.z, max(b.z, c.z)) > -1e-4) { return true; }
  let pa = pixelOf(a); let pb = pixelOf(b); let pc = pixelOf(c);
  let lo = vec2i(clamp(floor(min(pa, min(pb, pc))) - 1.0, vec2f(0.0), frame.size - 1.0));
  let hi = vec2i(clamp(floor(max(pa, max(pb, pc))) + 1.0, vec2f(0.0), frame.size - 1.0));
  let nearest = min(depthOf(a.xyz), min(depthOf(b.xyz), depthOf(c.xyz)));
  return !(nearest - 1e-5 > farthestOver(lo, hi));
}
var<workgroup> verdicts: array<atomic<u32>, WORDS>;
@compute @workgroup_size(${BLOCK}) fn hullTest(@builtin(local_invocation_index) lane: u32,
    @builtin(workgroup_id) at: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let block = at.x + at.y * groups.x;
  let t = block * ${BLOCK}u + lane;
  if (lane < WORDS) { atomicStore(&verdicts[lane], 0u); }
  workgroupBarrier();
  if (t < triangleCount() && triangleShows(t)) { atomicOr(&verdicts[lane >> 5u], 1u << (lane & 31u)); }
  workgroupBarrier();
  if (block >= blockTotal()) { return; }
  if (lane < WORDS) { culled[wordsAt() + block * WORDS + lane] = atomicLoad(&verdicts[lane]); }
  if (lane == 0u) {
    var kept = 0u;
    for (var k = 0u; k < WORDS; k += 1u) { kept += countOneBits(atomicLoad(&verdicts[k])); }
    culled[${HULL_ARGS}u + block] = kept;
  }
}
var<workgroup> sums: array<u32, ${BLOCK}>;
// One workgroup: each block's kept count replaced by the kept triangles before it, and the draw's arguments written.
@compute @workgroup_size(${BLOCK}) fn hullScan(@builtin(local_invocation_index) lane: u32) {
  let total = blockTotal();
  let run = (total + ${BLOCK - 1}u) / ${BLOCK}u;
  let first = min(lane * run, total);
  let end = min(first + run, total);
  var own = 0u;
  for (var block = first; block < end; block += 1u) { own += culled[${HULL_ARGS}u + block]; }
  sums[lane] = own;
  workgroupBarrier();
  for (var step = 1u; step < ${BLOCK}u; step <<= 1u) {
    let add = select(0u, sums[lane - step], lane >= step);
    workgroupBarrier();
    sums[lane] += add;
    workgroupBarrier();
  }
  var before = sums[lane] - own;
  for (var block = first; block < end; block += 1u) {
    let count = culled[${HULL_ARGS}u + block];
    culled[${HULL_ARGS}u + block] = before;
    before += count;
  }
  if (lane == ${BLOCK - 1}u) {
    culled[0] = 3u * sums[lane]; culled[1] = 1u; culled[2] = keptAt(); culled[3] = 0u; culled[4] = 0u;
  }
}
var<workgroup> words: array<u32, WORDS>;
// A block's kept triangles' corner indices at the offset the scan gave it, in triangle order.
@compute @workgroup_size(${BLOCK}) fn hullScatter(@builtin(local_invocation_index) lane: u32,
    @builtin(workgroup_id) at: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let block = at.x + at.y * groups.x;
  if (lane < WORDS) { words[lane] = select(0u, culled[wordsAt() + block * WORDS + lane], block < blockTotal()); }
  workgroupBarrier();
  let t = block * ${BLOCK}u + lane;
  let word = words[lane >> 5u];
  let bit = lane & 31u;
  if (t >= triangleCount() || ((word >> bit) & 1u) == 0u) { return; }
  var before = countOneBits(word & ((1u << bit) - 1u));
  for (var k = 0u; k < (lane >> 5u); k += 1u) { before += countOneBits(words[k]); }
  let to = keptAt() + 3u * (culled[${HULL_ARGS}u + block] + before);
  culled[to] = indices[3u * t]; culled[to + 1u] = indices[3u * t + 1u]; culled[to + 2u] = indices[3u * t + 2u];
}
`;
