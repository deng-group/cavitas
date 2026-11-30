/** Depth pyramid and conservative row visibility tests. */
import { BLOCK, LEVELS } from "./shader-common";
import { STORED } from "./shader-shapes";
import { HIZ, hizShader } from "./shader-cull-hiz";
/**
 * The farthest depth over every sample of a 2×2 block of pixels, then over 2×2 blocks of the level below, up to one
 * texel. `samples` 4 reads a multisampled depth, 1 a single-sample one (a frame the governor draws smaller); the levels
 * above the first are the same. A pixel past the drawn rectangle of a larger target holds the clear depth, 1, so a block
 * that straddles its edge is never nearer than its drawn pixels: the test stays conservative.
 */
export const pyramidShader = (samples: 1 | 4): string => /* wgsl */ `
@group(0) @binding(0) var<uniform> levels: array<vec4u, ${LEVELS}>;
@group(0) @binding(1) var<storage, read_write> pyramid: array<f32>;
@group(0) @binding(2) var<uniform> level: vec4u;
@group(0) @binding(3) var depth: ${samples === 1 ? "texture_depth_2d" : "texture_depth_multisampled_2d"};
// A sample nothing covered keeps the clear depth, 1.
@compute @workgroup_size(16, 16) fn first(@builtin(global_invocation_id) id: vec3u) {
  let L = levels[0]; if (id.x >= L.x || id.y >= L.y) { return; }
  let size = vec2i(textureDimensions(depth));
  var most = 0.0;
  for (var dy = 0; dy < 2; dy += 1) { for (var dx = 0; dx < 2; dx += 1) {
    let at = min(vec2i(id.xy) * 2 + vec2i(dx, dy), size - 1);
    ${samples === 1 ? "most = max(most, textureLoad(depth, at, 0));" : "for (var s = 0; s < 4; s += 1) { most = max(most, textureLoad(depth, at, s)); }"}
  } }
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

/** The pyramid over a four-sample depth. */
export const PYRAMID = pyramidShader(4);

/** The pyramid over a one-sample depth. */
export const PYRAMID_SINGLE = pyramidShader(1);

/** keptOver's tail with the walk kept at boot (`gpu/shader-cull-hiz.ts` HIZ). */
const WALKED = `if (max(box1.x - box0.x, box1.y - box0.y) >= 8 && nearest - 1e-6 > farthest(box0, box1)) { return false; }
  if ((hi.x - lo.x + 1.0) * (hi.y - lo.y + 1.0) <= 65536.0) { return keptWalk(a, b, reach, nearest, box0, box1); }
  return true;`;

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
// The farthest depth over the pixel box [lo, hi], read from the finest level that holds it in at most 5x5 texels; level
// at is 2^(at + 1) pixels a side.
fn farthest(lo: vec2i, hi: vec2i) -> f32 {
  let extent = max(hi.x - lo.x, hi.y - lo.y) + 1;
  var at = 0u;
  while (at + 1u < levelCount() && (8 << at) < extent) { at += 1u; }
  let L = levels[at];
  let a = lo >> vec2u(at + 1u); let b = hi >> vec2u(at + 1u);
  var most = 0.0;
  for (var y = a.y; y <= b.y; y += 1) { for (var x = a.x; x <= b.x; x += 1) {
    most = max(most, pyramid[L.z + u32(y) * L.x + u32(x)]);
  } }
  return most;
}
// The farthest sample of the 2x2 block holding one pixel, or -1 off the frame.
fn atPixel(x: i32, y: i32) -> f32 {
  if (x < 0 || y < 0 || f32(x) >= frame.size.x || f32(y) >= frame.size.y) { return -1.0; }
  let L = levels[0];
  return pyramid[L.z + u32(y >> 1u) * L.x + u32(x >> 1u)];
}
fn segmentDistance(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let ab = b - a; let t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
  return length(p - (a + ab * t));
}
fn showsAt(x: i32, y: i32, nearest: f32) -> bool {
  let far = atPixel(x, y);
  return far >= 0.0 && !(nearest - 1e-6 > far);
}
// The pyramid level whose texels hold a pixel box of this extent in at most 16 a side.
fn walkLevel(extent: i32) -> u32 {
  var at = 0u;
  while (at + 1u < levelCount() && (extent >> (at + 1u)) > 15) { at += 1u; }
  return at;
}
// Whether a pixel of the level-0 block (two by two pixels) at bx, by, inside the box [lo, hi] and with its centre within
// reach of the segment a..b, shows at depth nearest: none where the block is out of reach or its farthest sample is
// already nearer.
fn pixelBlockShows(bx: i32, by: i32, a: vec2f, b: vec2f, reach: f32, nearest: f32, lo: vec2i, hi: vec2i) -> bool {
  if (segmentDistance(vec2f(f32(bx * 2) + 1.0, f32(by * 2) + 1.0), a, b) > reach + 0.7072) { return false; }
  let L = levels[0];
  if (nearest - 1e-6 > pyramid[L.z + u32(by) * L.x + u32(bx)]) { return false; }
  for (var dy = 0; dy < 2; dy += 1) { for (var dx = 0; dx < 2; dx += 1) {
    let x = bx * 2 + dx; let y = by * 2 + dy;
    if (x < lo.x || x > hi.x || y < lo.y || y > hi.y) { continue; }
    // The block's farthest sample is that pixel's (showsAt), and it is not nearer.
    if (segmentDistance(vec2f(f32(x) + 0.5, f32(y) + 0.5), a, b) <= reach) { return true; }
  } }
  return false;
}
// Whether any pixel of the box [lo, hi] (on the frame) whose centre is within reach of the segment a..b shows at depth
// nearest. The box's texels of walkLevel come first: one whose pixels are all out of reach, or whose farthest sample is
// already nearer, is passed whole; in the rest each level-0 block is tested so (pixelBlockShows), then its pixels. A texel
// holds the farthest of the blocks under it, so the verdict is the one a test of every pixel of the box gives.
fn keptWalk(a: vec2f, b: vec2f, reach: f32, nearest: f32, lo: vec2i, hi: vec2i) -> bool {
  let at = walkLevel(max(hi.x - lo.x, hi.y - lo.y) + 1);
  if (at == 0u) {
    for (var by = lo.y >> 1u; by <= hi.y >> 1u; by += 1) { for (var bx = lo.x >> 1u; bx <= hi.x >> 1u; bx += 1) {
      if (pixelBlockShows(bx, by, a, b, reach, nearest, lo, hi)) { return true; }
    } }
    return false;
  }
  let L = levels[at];
  let side = 1 << (at + 1u);
  for (var ty = lo.y >> (at + 1u); ty <= hi.y >> (at + 1u); ty += 1) { for (var tx = lo.x >> (at + 1u); tx <= hi.x >> (at + 1u); tx += 1) {
    let corner = vec2i(tx, ty) * side;
    if (segmentDistance(vec2f(corner) + f32(side) * 0.5, a, b) > reach + f32(side) * 0.7072) { continue; }
    if (nearest - 1e-6 > pyramid[L.z + u32(ty) * L.x + u32(tx)]) { continue; }
    let b0 = max(lo, corner) >> vec2u(1u);
    let b1 = min(hi, corner + vec2i(side - 1)) >> vec2u(1u);
    for (var by = b0.y; by <= b1.y; by += 1) { for (var bx = b0.x; bx <= b1.x; bx += 1) {
      if (pixelBlockShows(bx, by, a, b, reach, nearest, lo, hi)) { return true; }
    } }
  } }
  return false;
}
// The pixels a row can shade lie within reach of the segment a..b (a point for an atom); its nearest depth is nearest.
// Its pixel box is tested by the Hi-Z descent (keptDescent, gpu/shader-cull-hiz.ts), or with the walk kept at boot: a
// box of up to 256 x 256 pixels is walked (keptWalk), a larger one kept once its coarse test passes, and a box of at most
// 8 pixels a side not first read coarse (farthest), which would read the level-0 texels the walk reads.
fn keptOver(a: vec2f, b: vec2f, reach: f32, nearest: f32) -> bool {
  let lo = ceil(min(a, b) - vec2f(reach) - 0.5); let hi = floor(max(a, b) + vec2f(reach) - 0.5);
  if (hi.x < lo.x || hi.y < lo.y || hi.x < 0.0 || hi.y < 0.0 || lo.x >= frame.size.x || lo.y >= frame.size.y) { return false; }
  let box0 = vec2i(max(lo, vec2f(0.0)));
  let box1 = vec2i(min(hi, frame.size - 1.0));
  ${HIZ.walk ? WALKED : "return keptDescent(a, b, reach, nearest, box0, box1);"}
}
${hizShader(HIZ)}
fn atomKept(row: u32) -> bool { return atomKeptShape(atomShape(row)); }
fn atomKeptShape(shape: AtomShape) -> bool {
  if (shape.radius <= 0.0) { return false; }
  let centre = pixelOf(shape.centre);
  let nearest = depthOf(shape.centre + vec3f(0.0, 0.0, shape.radius));
  if (!isPerspective()) { return keptOver(centre, centre, pixelsOf(shape.radius) + 0.01, nearest); }
  // Under perspective the pixels whose rays meet the sphere form its silhouette ellipse; the capsule along the ellipse's
  // major axis, as wide as its minor semi-axis, holds it. An atom wholly behind the camera is clipped, so not kept; one
  // reaching the camera's plane has no such bound and is kept.
  let q = -shape.centre.z;
  if (q <= -shape.radius) { return false; }
  if (q <= shape.radius * BOUNDED) { return true; }
  let hull = silhouetteCapsule(shape.centre, shape.radius);
  return keptOver(pixelOf(vec3f(hull.a, -1.0)), pixelOf(vec3f(hull.b, -1.0)), hull.reach * pixelsPerFlat() + 0.02, nearest);
}
// The capsule holding the perspective silhouette of a sphere of radius r at view point v (q = -v.z > r), on the plane of
// projection: the ellipse's centre is v.xy q / (q^2 - r^2), its radial semi-axis A = r sqrt(q^2 - r^2 + rho^2) / (q^2 - r^2)
// and its other B = r / sqrt(q^2 - r^2) (the tangent cone's section, as Mara and McGuire bound it); the segment runs A - B
// either way along the radial direction and the reach is B, so every point of the ellipse lies within B of the segment.
struct Capsule { a: vec2f, b: vec2f, reach: f32 };
fn silhouetteCapsule(v: vec3f, r: f32) -> Capsule {
  let q = -v.z;
  let depth = q * q - r * r;
  let rho = length(v.xy);
  let u = select(vec2f(1.0, 0.0), v.xy / rho, rho > 0.0);
  let middle = v.xy * (q / depth);
  let minor = r / sqrt(depth);
  let along = u * max(r * sqrt(depth + rho * rho) / depth - minor, 0.0);
  return Capsule(middle - along, middle + along, minor * 1.0001);
}
// A stick shades a pixel only where the ray through the pixel's centre meets its cylinder between its shown ends (the
// fragment discards a hit off the axis's stretch or inside an atom it joins), so within the capsule of its radius round
// the shown stretch. A projection keeps convex hulls, so the pixels lie in the 2D capsule round the projected stretch:
// as wide as the radius in pixels under an orthographic camera, and under perspective as the larger of the two ends'
// silhouette discs (reachOf), the projected capsule being the hull of the two end spheres' silhouettes. Its nearest
// point is no nearer than its nearer end by more than its radius. Wholly behind the camera it draws nothing; reaching
// the camera's plane it is given the whole screen, and kept. A group drawing back faces keeps the quad's bound.
fn stickKept(row: u32) -> bool { return stickKeptShape(stickShape(row)); }
fn stickKeptShape(shape: StickShape) -> bool {
  if (!shape.drawn || shape.radius <= 0.0) { return false; }
  let nearest = depthOf(vec3f(0.0, 0.0, max(shape.start.z, shape.end.z) + shape.radius) + vec3f(shape.start.xy, 0.0));
  if (isPerspective() && max(-shape.start.z, -shape.end.z) + shape.radius <= 0.0) { return false; }
  if (group.backFace > 0.5) { return stickQuadKept(shape, nearest); }
  if (isPerspective()) {
    if (min(-shape.start.z, -shape.end.z) < 3.0 * shape.radius) { return true; }
    let reach = max(reachOf(shape.shownStart, shape.radius), reachOf(shape.shownEnd, shape.radius));
    return keptOver(pixelOf(shape.shownStart), pixelOf(shape.shownEnd), reach * pixelsPerFlat() + 0.02, nearest);
  }
  return keptOver(pixelOf(shape.shownStart), pixelOf(shape.shownEnd), pixelsOf(shape.radius) + 0.01, nearest);
}
// A stick's back faces are not trimmed by the atoms it joins, so its pixels are bounded by its quad (gl/stick-quad.ts):
// the shown stretch lengthened by the quad's own allowance and half a pixel's diagonal, its corners within reach of its
// long axis.
fn stickQuadKept(shape: StickShape, nearest: f32) -> bool {
  if (isPerspective()) {
    if (min(-shape.start.z, -shape.end.z) < 3.0 * shape.radius) { return true; }
    let first = flatOf(shape.shownStart); let last = flatOf(shape.shownEnd);
    let width = max(reachOf(shape.shownStart, shape.radius), reachOf(shape.shownEnd, shape.radius)) + MARGIN * onePixel();
    let span = length(last - first);
    let along = select(vec2f(1.0, 0.0), (last - first) / span, span > 1e-9);
    let a = pixelOf(vec3f(first - along * width, -1.0));
    let b = pixelOf(vec3f(last + along * width, -1.0));
    return keptOver(a, b, width * pixelsPerFlat() * 1.4143 + 0.72, nearest);
  }
  let a = pixelOf(shape.shownStart); let b = pixelOf(shape.shownEnd);
  let width = pixelsOf(shape.radius) + MARGIN + 0.71;
  let span = length(b - a);
  let along = select(vec2f(1.0, 0.0), (b - a) / span, span > 1e-6);
  return keptOver(a - along * width, b + along * width, pixelsOf(shape.radius) + 0.01, nearest);
}
`;

/**
 * The kept rows' offsets: every block's two counts (kept, then fresh from `cull.blocks`) replaced by the sum of the
 * blocks before it, and the totals written to `counts`. One workgroup: each lane sums a run of blocks, the lanes'
 * sums are scanned, and each lane writes its run's offsets from its own start. It reads the `local` and `fresh`
 * workgroup arrays of the module it is put in.
 */
export const blockScan = (blockCount: string): string => /* wgsl */ `
@compute @workgroup_size(${BLOCK}) fn scan(@builtin(local_invocation_index) lane: u32) {
  let blockTotal = ${blockCount};
  let run = (blockTotal + ${BLOCK - 1}u) / ${BLOCK}u;
  let first = min(lane * run, blockTotal);
  let end = min(first + run, blockTotal);
  var kept = 0u;
  var fresher = 0u;
  for (var block = first; block < end; block += 1u) { kept += blocks[block]; fresher += blocks[cull.blocks + block]; }
  local[lane] = kept;
  fresh[lane] = fresher;
  workgroupBarrier();
  for (var step = 1u; step < ${BLOCK}u; step <<= 1u) {
    let add = select(0u, local[lane - step], lane >= step);
    let addFresh = select(0u, fresh[lane - step], lane >= step);
    workgroupBarrier();
    local[lane] += add;
    fresh[lane] += addFresh;
    workgroupBarrier();
  }
  var total = local[lane] - kept;
  var freshTotal = fresh[lane] - fresher;
  for (var block = first; block < end; block += 1u) {
    let count = blocks[block]; blocks[block] = total; total += count;
    let freshCount = blocks[cull.blocks + block]; blocks[cull.blocks + block] = freshTotal; freshTotal += freshCount;
  }
  if (lane == ${BLOCK - 1}u) {
    counts[1] = local[lane];
    counts[2] = fresh[lane];
  }
}
`;

/**
 * What both culling tests share: the uniforms, the verdict bits, the lists and the counts, the test of a box of rows,
 * and the scatter (`gpu/shader-cull-engine.ts` is the other test). flags holds this frame's verdicts in one half and last
 * frame's in the other (cull.side picks this frame's), a bit a row, ${BLOCK / 32} words a block; list holds this frame's
 * kept rows from cull.keptAt and, from cull.freshAt, those kept now and not last frame; blocks the same two counts per
 * block, the second set from cull.blocks.
 */
export const CULL_STATE = /* wgsl */ `
struct Cull { kind: u32, count: u32, blocks: u32, side: u32, keptAt: u32, freshAt: u32 };
@group(0) @binding(5) var<storage, read_write> flags: array<u32>;
@group(0) @binding(6) var<storage, read_write> list: array<u32>;
@group(0) @binding(7) var<storage, read_write> blocks: array<u32>;
@group(0) @binding(8) var<storage, read_write> counts: array<u32, 4>;
@group(0) @binding(10) var<uniform> cull: Cull;
var<workgroup> local: array<u32, ${BLOCK}>;
var<workgroup> fresh: array<u32, ${BLOCK}>;
var<workgroup> blockShows: u32;
// A box of rows at once (in the mesh's own space, or in view space with inView): false only when the box is off the
// frame or every pixel it could reach already holds something strictly nearer than its nearest corner, so no row in it
// can show. An empty box (low above high) holds nothing to show.
fn boxKept(low: vec3f, high: vec3f, inView: bool) -> bool {
  if (any(low > high)) { return false; }
  var first = vec2f(3.0e38);
  var last = vec2f(-3.0e38);
  var nearestZ = -3.0e38;
  for (var corner = 0u; corner < 8u; corner += 1u) {
    let at = vec3f(select(low.x, high.x, (corner & 1u) != 0u), select(low.y, high.y, (corner & 2u) != 0u), select(low.z, high.z, (corner & 4u) != 0u));
    let view = select(viewed(at), at, inView);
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
const WORDS = ${BLOCK / 32}u;
fn flagAt(row: u32, now: bool) -> u32 {
  let half = select(1u - cull.side, cull.side, now);
  return (flags[half * cull.blocks * WORDS + (row >> 5u)] >> (row & 31u)) & 1u;
}
// The verdicts of a block's rows, one a lane, written as bits and counted: kept, and kept now but not last frame. Each
// lane sets its bit in the block's words in workgroup memory, and the counts are the words' set bits. A block that
// cannot show (shows false, the same in every lane) has nothing to count: its words and counts are zero.
var<workgroup> keptWords: array<atomic<u32>, WORDS>;
var<workgroup> freshWords: array<atomic<u32>, WORDS>;
fn recordVerdicts(lane: u32, block: u32, keep: bool, isFresh: bool, shows: bool) {
  if (!shows) {
    if (lane < WORDS && block < cull.blocks) { flags[cull.side * cull.blocks * WORDS + block * WORDS + lane] = 0u; }
    if (lane == 0u && block < cull.blocks) { blocks[block] = 0u; blocks[cull.blocks + block] = 0u; }
    return;
  }
  if (lane < WORDS) { atomicStore(&keptWords[lane], 0u); atomicStore(&freshWords[lane], 0u); }
  workgroupBarrier();
  if (keep) { atomicOr(&keptWords[lane >> 5u], 1u << (lane & 31u)); }
  if (isFresh) { atomicOr(&freshWords[lane >> 5u], 1u << (lane & 31u)); }
  workgroupBarrier();
  if (lane < WORDS && block < cull.blocks) { flags[cull.side * cull.blocks * WORDS + block * WORDS + lane] = atomicLoad(&keptWords[lane]); }
  if (lane == 0u && block < cull.blocks) {
    var kept = 0u;
    var fresher = 0u;
    for (var k = 0u; k < WORDS; k += 1u) { kept += countOneBits(atomicLoad(&keptWords[k])); fresher += countOneBits(atomicLoad(&freshWords[k])); }
    blocks[block] = kept;
    blocks[cull.blocks + block] = fresher;
  }
}
${blockScan("cull.blocks")}
// One block's kept rows written to the lists at the offsets the scan gave it, in row order: a kept row's place in its
// block is the number of kept rows before it, the set bits of this frame's words below its own (and of last frame's
// complement for the fresh list). A block that kept no row lists none (its words of this frame's verdicts are all zero).
// Call in uniform control flow, block the same in every lane.
var<workgroup> nowWords: array<u32, WORDS>;
var<workgroup> lastWords: array<u32, WORDS>;
fn scatterBlock(lane: u32, block: u32) {
  if (lane < WORDS) {
    nowWords[lane] = 0u;
    lastWords[lane] = 0u;
    if (block < cull.blocks) {
      nowWords[lane] = flags[cull.side * cull.blocks * WORDS + block * WORDS + lane];
      lastWords[lane] = flags[(1u - cull.side) * cull.blocks * WORDS + block * WORDS + lane];
    }
  }
  workgroupBarrier();
  let row = block * ${BLOCK}u + lane;
  let at = lane >> 5u;
  let bit = lane & 31u;
  let word = nowWords[at];
  if (row >= cull.count || ((word >> bit) & 1u) == 0u) { return; }
  let below = (1u << bit) - 1u;
  var before = countOneBits(word & below);
  var freshBefore = countOneBits(word & ~lastWords[at] & below);
  for (var k = 0u; k < at; k += 1u) { before += countOneBits(nowWords[k]); freshBefore += countOneBits(nowWords[k] & ~lastWords[k]); }
  list[cull.keptAt + blocks[block] + before] = row;
  if (((lastWords[at] >> bit) & 1u) == 0u) { list[cull.freshAt + blocks[cull.blocks + block] + freshBefore] = row; }
}
@compute @workgroup_size(${BLOCK}) fn scatter(@builtin(local_invocation_index) lane: u32,
    @builtin(workgroup_id) at: vec3u, @builtin(num_workgroups) groups: vec3u) {
  scatterBlock(lane, blockOf(at, groups));
}
`;

/**
 * Each row kept or not, and the kept rows listed in row order (a block count,
 * a scan, a scatter). A row is left out only when it is not drawn at all, or
 * when every pixel whose centre it could shade already holds, on every sample,
 * something strictly nearer than its nearest point: a fragment is shaded once
 * at its pixel's centre and written to the samples its quad covers. A block of
 * rows is first tested by the box the shape pass reduced for it.
 */
export const CULL = STORED + CULL_TESTS + CULL_STATE + /* wgsl */ `
@group(0) @binding(11) var<storage, read> bounds: array<vec4f>;
@compute @workgroup_size(${BLOCK}) fn test(@builtin(local_invocation_index) lane: u32,
    @builtin(workgroup_id) at: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let block = blockOf(at, groups);
  let row = block * ${BLOCK}u + lane;
  if (lane == 0u) { blockShows = select(0u, 1u, block < cull.blocks && boxKept(bounds[block * 2u].xyz, bounds[block * 2u + 1u].xyz, false)); }
  let shows = workgroupUniformLoad(&blockShows) == 1u;
  var keep = false;
  var isFresh = false;
  if (row < cull.count) {
    // One test or the other: select would run both.
    if (shows) { if (cull.kind == 1u) { keep = stickKept(row); } else { keep = atomKept(row); } }
    isFresh = keep && flagAt(row, false) == 0u;
  }
  recordVerdicts(lane, block, keep, isFresh, shows);
}
`;
