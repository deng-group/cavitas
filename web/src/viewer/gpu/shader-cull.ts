/** Depth pyramid and conservative row visibility tests. */
import { BLOCK, LEVELS } from "./shader-common";
import { STORED } from "./shader-shapes";
/** The farthest depth over a pixel's four samples, then over 2×2 blocks of the level below, up to one texel. */
export const PYRAMID = /* wgsl */ `
@group(0) @binding(0) var<uniform> levels: array<vec4u, ${LEVELS}>;
@group(0) @binding(1) var<storage, read_write> pyramid: array<f32>;
@group(0) @binding(2) var<uniform> level: vec4u;
@group(0) @binding(3) var depth: texture_depth_multisampled_2d;
// A sample nothing covered keeps the clear depth, 1.
@compute @workgroup_size(16, 16) fn first(@builtin(global_invocation_id) id: vec3u) {
  let L = levels[0]; if (id.x >= L.x || id.y >= L.y) { return; }
  var most = 0.0;
  for (var s = 0; s < 4; s += 1) { most = max(most, textureLoad(depth, vec2i(id.xy), s)); }
  pyramid[L.z + id.y * L.x + id.x] = most;
}
@compute @workgroup_size(16, 16) fn next(@builtin(global_invocation_id) id: vec3u) {
  let L = levels[level.x]; let below = levels[level.x - 1u];
  if (id.x >= L.x || id.y >= L.y) { return; }
  var most = 0.0;
  for (var dy = 0u; dy < 2u; dy += 1u) { for (var dx = 0u; dx < 2u; dx += 1u) {
    let x = min(id.x * 2u + dx, below.x - 1u); let y = min(id.y * 2u + dy, below.y - 1u);
    most = max(most, pyramid[below.z + y * below.x + x]);
  } }
  pyramid[L.z + id.y * L.x + id.x] = most;
}
`;

/** One row's culling test against the pyramid of the frame's farthest depths, read by both culling passes. */
export const CULL_TESTS = /* wgsl */ `
@group(0) @binding(4) var<storage, read> pyramid: array<f32>;
@group(0) @binding(9) var<uniform> levels: array<vec4u, ${LEVELS}>;

// Framebuffer pixels, y down, of a view-space point.
fn pixelOf(view: vec3f) -> vec2f {
  let clip = frame.projection * vec4f(view, 1.0);
  return vec2f((clip.x / clip.w + 1.0) * 0.5 * frame.size.x, (1.0 - clip.y / clip.w) * 0.5 * frame.size.y);
}
// Device pixels to one unit on the plane of projection (x and y alike, for a camera that does not stretch).
fn pixelsPerFlat() -> f32 { return max(frame.projection[0][0] * frame.size.x, frame.projection[1][1] * frame.size.y) * 0.5; }
fn pixelsOf(length: f32) -> f32 { return length / onePixel(); }
fn levelCount() -> u32 { return levels[0].w; }
// The farthest depth over the pixel box [lo, hi], read from the finest level that holds it in at most 5x5 texels.
fn farthest(lo: vec2i, hi: vec2i) -> f32 {
  let extent = max(hi.x - lo.x, hi.y - lo.y) + 1;
  var at = 0u;
  while (at + 1u < levelCount() && (4 << at) < extent) { at += 1u; }
  let L = levels[at];
  let a = lo >> vec2u(at); let b = hi >> vec2u(at);
  var most = 0.0;
  for (var y = a.y; y <= b.y; y += 1) { for (var x = a.x; x <= b.x; x += 1) {
    most = max(most, pyramid[L.z + u32(y) * L.x + u32(x)]);
  } }
  return most;
}
// The farthest sample of one pixel, or -1 off the frame.
fn atPixel(x: i32, y: i32) -> f32 {
  if (x < 0 || y < 0 || f32(x) >= frame.size.x || f32(y) >= frame.size.y) { return -1.0; }
  let L = levels[0];
  return pyramid[L.z + u32(y) * L.x + u32(x)];
}
fn segmentDistance(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let ab = b - a; let t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
  return length(p - (a + ab * t));
}
fn showsAt(x: i32, y: i32, nearest: f32) -> bool {
  let far = atPixel(x, y);
  return far >= 0.0 && !(nearest - 1e-6 > far);
}
// Over the pixel box, two by two pixels at a time: a block whose farthest sample is already nearer is passed whole.
fn keptByCentres(a: vec2f, b: vec2f, reach: f32, nearest: f32) -> bool {
  let lo = vec2i(ceil(min(a, b) - vec2f(reach) - 0.5)); let hi = vec2i(floor(max(a, b) + vec2f(reach) - 0.5));
  let L1 = levels[1];
  for (var ty = lo.y >> 1u; ty <= hi.y >> 1u; ty += 1) { for (var tx = lo.x >> 1u; tx <= hi.x >> 1u; tx += 1) {
    if (tx >= 0 && ty >= 0 && u32(tx) < L1.x && u32(ty) < L1.y && nearest - 1e-6 > pyramid[L1.z + u32(ty) * L1.x + u32(tx)]) { continue; }
    for (var dy = 0; dy < 2; dy += 1) { for (var dx = 0; dx < 2; dx += 1) {
      let x = tx * 2 + dx; let y = ty * 2 + dy;
      if (x < lo.x || x > hi.x || y < lo.y || y > hi.y) { continue; }
      if (segmentDistance(vec2f(f32(x) + 0.5, f32(y) + 0.5), a, b) > reach) { continue; }
      if (showsAt(x, y, nearest)) { return true; }
    } }
  } }
  return false;
}
// A long thin row, pixel row by pixel row across its band: only the columns within reach of the segment are read.
fn keptAlong(a: vec2f, b: vec2f, reach: f32, nearest: f32) -> bool {
  let ab = b - a;
  let y0 = i32(ceil(min(a.y, b.y) - reach - 0.5)); let y1 = i32(floor(max(a.y, b.y) + reach - 0.5));
  for (var y = y0; y <= y1; y += 1) {
    let cy = f32(y) + 0.5;
    var t0 = 0.0; var t1 = 1.0;
    if (abs(ab.y) > 1e-6) {
      let u = (cy - reach - a.y) / ab.y; let v = (cy + reach - a.y) / ab.y;
      t0 = clamp(min(u, v), 0.0, 1.0); t1 = clamp(max(u, v), 0.0, 1.0);
    }
    let xa = a.x + ab.x * t0; let xb = a.x + ab.x * t1;
    let x0 = i32(ceil(min(xa, xb) - reach - 0.5)); let x1 = i32(floor(max(xa, xb) + reach - 0.5));
    for (var x = x0; x <= x1; x += 1) {
      if (segmentDistance(vec2f(f32(x) + 0.5, cy), a, b) > reach) { continue; }
      if (showsAt(x, y, nearest)) { return true; }
    }
  }
  return false;
}
// The pixels a row can shade lie within reach of the segment a..b (a point for an atom); its nearest depth is nearest.
fn keptOver(a: vec2f, b: vec2f, reach: f32, nearest: f32, thin: bool) -> bool {
  let lo = ceil(min(a, b) - vec2f(reach) - 0.5); let hi = floor(max(a, b) + vec2f(reach) - 0.5);
  if (hi.x < lo.x || hi.y < lo.y || hi.x < 0.0 || hi.y < 0.0 || lo.x >= frame.size.x || lo.y >= frame.size.y) { return false; }
  let box0 = vec2i(max(lo, vec2f(0.0)));
  let box1 = vec2i(min(hi, frame.size - 1.0));
  if (nearest - 1e-6 > farthest(box0, box1)) { return false; }
  if (thin && length(b - a) + 2.0 * reach <= 256.0) { return keptAlong(a, b, reach, nearest); }
  if ((hi.x - lo.x + 1.0) * (hi.y - lo.y + 1.0) <= 1024.0) { return keptByCentres(a, b, reach, nearest); }
  return true;
}
fn atomKept(row: u32) -> bool {
  let shape = atomShape(row);
  if (shape.radius <= 0.0) { return false; }
  let centre = pixelOf(shape.centre);
  let nearest = depthOf(shape.centre + vec3f(0.0, 0.0, shape.radius));
  if (!isPerspective()) { return keptOver(centre, centre, pixelsOf(shape.radius) + 0.01, nearest, false); }
  // Under perspective the silhouette is an ellipse inside the atom's quad, a square laid at its depth; the disc around
  // that square's corners holds it. An atom reaching the camera's plane has no such bound and is kept.
  let q = -shape.centre.z;
  if (q <= shape.radius * BOUNDED) { return true; }
  let half = shape.radius * sphereHalf(shape.centre, shape.radius) / q * pixelsPerFlat();
  return keptOver(centre, centre, half * 1.4143 + 0.01, nearest, false);
}
// A stick shades only within its radius of its axis, between its two ends, and in pixels its quad touches: the shown
// stretch lengthened by the quad's own allowance, and by half a pixel's diagonal more, since a pixel whose centre is
// past the quad's end is still shaded when the quad covers one of its samples. Its nearest point is no nearer than
// its nearer end by more than its radius.
fn stickKept(row: u32) -> bool {
  let shape = stickShape(row);
  if (!shape.drawn || shape.radius <= 0.0) { return false; }
  let nearest = depthOf(vec3f(0.0, 0.0, max(shape.start.z, shape.end.z) + shape.radius) + vec3f(shape.start.xy, 0.0));
  if (isPerspective()) {
    // The quad of gl/stick-quad.ts on the plane of projection, its corners within reach of its long axis: a stick
    // reaching the camera is given the whole screen, and kept.
    if (min(-shape.start.z, -shape.end.z) < 3.0 * shape.radius) { return true; }
    let first = flatOf(shape.shownStart); let last = flatOf(shape.shownEnd);
    let width = max(reachOf(shape.shownStart, shape.radius), reachOf(shape.shownEnd, shape.radius)) + MARGIN * onePixel();
    let span = length(last - first);
    let along = select(vec2f(1.0, 0.0), (last - first) / span, span > 1e-9);
    let scale = pixelsPerFlat();
    let a = pixelOf(vec3f(first - along * width, -1.0));
    let b = pixelOf(vec3f(last + along * width, -1.0));
    return keptOver(a, b, width * scale * 1.4143 + 0.72, nearest, true);
  }
  let a = pixelOf(shape.shownStart); let b = pixelOf(shape.shownEnd);
  let width = pixelsOf(shape.radius) + MARGIN + 0.71;
  let span = length(b - a);
  let along = select(vec2f(1.0, 0.0), (b - a) / span, span > 1e-6);
  return keptOver(a - along * width, b + along * width, pixelsOf(shape.radius) + 0.01, nearest, true);
}
`;

/**
 * Each row kept or not, and the kept rows listed in row order (a block count,
 * a scan, a scatter). A row is left out only when it is not drawn at all, or
 * when every pixel whose centre it could shade already holds, on every sample,
 * something strictly nearer than its nearest point: a fragment is shaded once
 * at its pixel's centre and written to the samples its quad covers.
 */
export const CULL = STORED + CULL_TESTS + /* wgsl */ `
struct Cull { kind: u32, count: u32, blocks: u32, side: u32, keptAt: u32, freshAt: u32 };
@group(0) @binding(5) var<storage, read_write> flags: array<u32>;
@group(0) @binding(6) var<storage, read_write> list: array<u32>;
@group(0) @binding(7) var<storage, read_write> blocks: array<u32>;
@group(0) @binding(8) var<storage, read_write> counts: array<u32, 4>;
@group(0) @binding(10) var<uniform> cull: Cull;
@group(0) @binding(11) var<storage, read> bounds: array<vec4f>;
var<workgroup> local: array<u32, ${BLOCK}>;
var<workgroup> blockShows: u32;
// A whole block of rows at once, by the box that holds them all: false only when the box is off the frame or every
// pixel it could reach already holds something strictly nearer than its nearest corner, so no row in it can show.
fn blockKept(block: u32) -> bool {
  let low = bounds[block * 2u].xyz; let high = bounds[block * 2u + 1u].xyz;
  var first = vec2f(3.0e38);
  var last = vec2f(-3.0e38);
  var nearestZ = -3.0e38;
  for (var corner = 0u; corner < 8u; corner += 1u) {
    let at = vec3f(select(low.x, high.x, (corner & 1u) != 0u), select(low.y, high.y, (corner & 2u) != 0u), select(low.z, high.z, (corner & 4u) != 0u));
    let view = viewed(at);
    // Reaching the camera's plane, its projection has no bound.
    if (isPerspective() && -view.z <= 1e-3) { return true; }
    let pixel = pixelOf(view);
    first = min(first, pixel);
    last = max(last, pixel);
    nearestZ = max(nearestZ, view.z);
  }
  // Two pixels more than the box: a quad's margin and a pixel whose centre is past it.
  let lo = ceil(first - 2.0 - 0.5); let hi = floor(last + 2.0 - 0.5);
  if (hi.x < 0.0 || hi.y < 0.0 || lo.x >= frame.size.x || lo.y >= frame.size.y) { return false; }
  let box0 = vec2i(max(lo, vec2f(0.0)));
  let box1 = vec2i(min(hi, frame.size - 1.0));
  return !(depthOf(vec3f(0.0, 0.0, nearestZ)) - 1e-6 > farthest(box0, box1));
}
fn blockOf(group: vec3u, groups: vec3u) -> u32 { return group.x + group.y * groups.x; }
// flags holds this frame's verdicts in one half and last frame's in the other (cull.side picks this frame's), a bit a
// row, ${BLOCK / 32} words a block; list holds this frame's kept rows from cull.keptAt and, from cull.freshAt, those kept
// now and not last frame; blocks the same two counts per block, the second set from cull.blocks.
const WORDS = ${BLOCK / 32}u;
fn flagAt(row: u32, now: bool) -> u32 {
  let half = select(1u - cull.side, cull.side, now);
  return (flags[half * cull.blocks * WORDS + (row >> 5u)] >> (row & 31u)) & 1u;
}
var<workgroup> fresh: array<u32, ${BLOCK}>;
@compute @workgroup_size(${BLOCK}) fn test(@builtin(local_invocation_index) lane: u32,
    @builtin(workgroup_id) at: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let row = blockOf(at, groups) * ${BLOCK}u + lane;
  if (lane == 0u) { blockShows = select(0u, 1u, blockOf(at, groups) < cull.blocks && blockKept(blockOf(at, groups))); }
  let shows = workgroupUniformLoad(&blockShows) == 1u;
  var keep = false;
  var isFresh = false;
  if (row < cull.count) {
    // One test or the other: select would run both.
    if (shows) { if (cull.kind == 1u) { keep = stickKept(row); } else { keep = atomKept(row); } }
    isFresh = keep && flagAt(row, false) == 0u;
  }
  local[lane] = select(0u, 1u, keep);
  fresh[lane] = select(0u, 1u, isFresh);
  workgroupBarrier();
  let block = blockOf(at, groups);
  if (lane < WORDS && block < cull.blocks) {
    var word = 0u;
    for (var bit = 0u; bit < 32u; bit += 1u) { word |= local[lane * 32u + bit] << bit; }
    flags[cull.side * cull.blocks * WORDS + block * WORDS + lane] = word;
  }
  workgroupBarrier();
  for (var step = ${BLOCK / 2}u; step > 0u; step >>= 1u) {
    if (lane < step) { local[lane] += local[lane + step]; fresh[lane] += fresh[lane + step]; }
    workgroupBarrier();
  }
  if (lane == 0u && block < cull.blocks) { blocks[block] = local[0]; blocks[cull.blocks + block] = fresh[0]; }
}
@compute @workgroup_size(1) fn scan() {
  var total = 0u;
  var freshTotal = 0u;
  for (var block = 0u; block < cull.blocks; block += 1u) {
    let count = blocks[block]; blocks[block] = total; total += count;
    let freshCount = blocks[cull.blocks + block]; blocks[cull.blocks + block] = freshTotal; freshTotal += freshCount;
  }
  counts[1] = total;
  counts[2] = freshTotal;
}
@compute @workgroup_size(${BLOCK}) fn scatter(@builtin(local_invocation_index) lane: u32,
    @builtin(workgroup_id) at: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let row = blockOf(at, groups) * ${BLOCK}u + lane;
  let safe = min(row, cull.count - 1u);
  let mine = select(0u, flagAt(safe, true), row < cull.count);
  let mineFresh = select(0u, select(0u, 1u, flagAt(safe, false) == 0u), mine == 1u);
  local[lane] = mine;
  fresh[lane] = mineFresh;
  workgroupBarrier();
  for (var step = 1u; step < ${BLOCK}u; step <<= 1u) {
    let add = select(0u, local[lane - step], lane >= step);
    let addFresh = select(0u, fresh[lane - step], lane >= step);
    workgroupBarrier();
    local[lane] += add;
    fresh[lane] += addFresh;
    workgroupBarrier();
  }
  let block = blockOf(at, groups);
  if (mine == 1u) { list[cull.keptAt + blocks[block] + local[lane] - 1u] = row; }
  if (mineFresh == 1u) { list[cull.freshAt + blocks[cull.blocks + block] + fresh[lane] - 1u] = row; }
}
`;
