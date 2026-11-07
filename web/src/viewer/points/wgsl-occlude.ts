/**
 * Atoms drawn as quads hide what is behind them, and a quad's fragment writes its own depth, so the GPU shades every
 * quad it covers. Before drawing, each listed atom vouches for the cells of a grid over the drawn target whose pixels it
 * writes on every sample: once it is drawn, each of those samples holds its sphere's front surface, no farther than the
 * farthest front point over the cell. A quad whose nearest point is strictly behind every cell it can write is marked
 * and draws nothing; a stick is tested the same way as it is listed (`wgsl-sticks.ts`).
 *
 * Why the marks are exact: a cell's value is the nearest bound among the atoms vouching for it, and the atom giving it
 * can never be marked itself (its own cells would then hold a value no farther than its nearest point). So each value
 * is kept by an atom that is drawn, and a marked quad would have failed the depth test at every sample it covers.
 *
 * The grid holds levels of square cells, 2 px on level 0 and twice the side on each next level: an atom vouches on the
 * level where its silhouette spans a few cells. `gather` gives each level-0 cell the nearest value of the cells holding
 * it on every level, then keeps the farthest of every 2×2 block, level by level, for the tests: one dispatch, the
 * levels inside a 16×16 block in workgroup memory and those above it by atomic maximum.
 */
import { LEVELS } from "../gpu/shader-common";
import { HEAD, readSlots } from "./wgsl";

/** Side of a level-0 cell, in device pixels of the drawn target. */
export const CELL = 2;
/**
 * What `occlude` leaves for `cullAtoms` of each listed atom it reached, so the test reads 16 coalesced bytes and gathers
 * nothing: the pixel box its quad covers (low and high corners, 16 bits each), its nearest depth, and the level-0 cell
 * under its centre, which the test reads first. A nearest depth below 0 marks an atom not to test. Atoms listed past
 * `RECORDS` are drawn untested.
 */
export const RECORDS = 1 << 21;
/** Level-0 cells across a `gather` workgroup, and the levels it finishes in workgroup memory. */
export const BLOCK_CELLS = 16;
const BLOCK_LEVELS = 4;
/**
 * Words before the first level in the grid's buffers: in `occ`, the first holds one more than the highest level any
 * atom wrote, so `gather` reads no level nothing reached.
 */
export const HEADER = 4;
/** The first level whose cells `gather` keeps by atomic maximum, so the only one cleared beforehand in `near`. */
export const ATOMIC_LEVEL = BLOCK_LEVELS + 1;

/** The grid as the tests read it: each level's cells across and down and where they start, then the farthest bounds. */
export const GRID_READ = (nearAt: number, gridAt: number): string => /* wgsl */ `
@group(0) @binding(${nearAt}) var<storage, read> near: array<f32>;
@group(0) @binding(${gridAt}) var<uniform> grid: array<vec4u, ${LEVELS}>;
// A view point in the drawn target's pixels, y down.
fn targetOf(view: vec3f) -> vec2f {
  let clip = onTile(frame.projection * vec4f(view, 1.0));
  return vec2f((clip.x / clip.w + 1.0) * 0.5 * frame.extent.x, (1.0 - clip.y / clip.w) * 0.5 * frame.extent.y);
}
// Target pixels per unit on the plane of projection, the smaller of the two axes.
fn pixelsPerFlat() -> f32 {
  let P = frame.projection;
  return min(P[0][0] * frame.size.x, P[1][1] * frame.size.y) * 0.5;
}
// The same 5×5-or-smaller coarse rectangle as the maximum query, stopping at its first failed depth test.
fn behindEveryCell(lo: vec2i, hi: vec2i, nearest: f32) -> bool {
  if (!(nearest > 0.0)) { return false; }
  let G0 = grid[0];
  let a0 = max(lo, vec2i(0)) / ${CELL}; let b0 = min(hi / ${CELL}, vec2i(i32(G0.x) - 1, i32(G0.y) - 1));
  let extent = max(b0.x - a0.x, b0.y - a0.y) + 1;
  var k = 0u;
  while (k + 1u < G0.w && (4 << k) < extent) { k += 1u; }
  let G = grid[k];
  let a = a0 >> vec2u(k); let b = b0 >> vec2u(k);
  for (var y = a.y; y <= b.y; y += 1) { for (var x = a.x; x <= b.x; x += 1) {
    if (!(nearest > near[G.z + u32(y) * G.x + u32(x)])) { return false; }
  } }
  return true;
}
`;

/** Each listed quad atom's cells written, nearest bound kept (as \`1 - depth\` bits, so the larger is the nearer). */
export const OCCLUDE = HEAD + readSlots(8) + /* wgsl */ `
const CULLED = 0x80000000u;
const ONE = 0x3f800000u;
@group(0) @binding(5) var<storage, read> lists: array<u32>;
@group(0) @binding(6) var<storage, read> counts: array<u32>;
@group(0) @binding(7) var<storage, read_write> occ: array<atomic<u32>>;
@group(0) @binding(10) var<storage, read_write> records: array<vec4u>;
@group(0) @binding(11) var<uniform> grid: array<vec4u, ${LEVELS}>;
fn targetOf(view: vec3f) -> vec2f {
  let clip = onTile(frame.projection * vec4f(view, 1.0));
  return vec2f((clip.x / clip.w + 1.0) * 0.5 * frame.extent.x, (1.0 - clip.y / clip.w) * 0.5 * frame.extent.y);
}
fn pixelsPerFlat() -> f32 {
  let P = frame.projection;
  return min(P[0][0] * frame.size.x, P[1][1] * frame.size.y) * 0.5;
}
// The view z no point of the sphere (centre c, radius r) hit through a pixel centre at most d target pixels from its
// centre's image is behind. Orthographic: the front surface at flat distance d / S. Perspective: the ray is at most
// theta = d / S from c's direction (the plane of projection only stretches angles) and alpha = theta plus c's own angle
// off the axis; the hit is c - sqrt(r² - h²) u + h n with h = |c| sin theta and n across the ray, so its z is at least
// c.z + sqrt(r² - h²) cos alpha - h sin alpha. Never behind the sphere's back.
fn frontBound(c: vec3f, r: f32, d: f32, S: f32) -> f32 {
  if (!isPerspective()) {
    let flat = d / S;
    return c.z + sqrt(max(r * r - flat * flat, 0.0));
  }
  let away = length(c);
  let theta = d / S;
  let h = away * sin(theta);
  let alpha = min(acos(clamp(-c.z / away, -1.0, 1.0)) + theta, 1.5707963);
  return max(c.z + sqrt(max(r * r - h * h, 0.0)) * cos(alpha) - h * sin(alpha), c.z - r);
}
// The pixel box atomVertex's quad covers (a square of side 2 r sphereHalf at the centre's depth), a pixel wider on each
// side; none where it is off the target or not finite.
fn quadBox(c: vec3f, r: f32) -> vec4i {
  let s = r * sphereHalf(c, r);
  var lo = vec2f(1e30); var hi = vec2f(-1e30);
  for (var k = 0u; k < 4u; k += 1u) {
    let corner = targetOf(vec3f(c.xy + vec2f(f32(k & 1u) * 2.0 - 1.0, f32(k >> 1u) * 2.0 - 1.0) * s, c.z));
    lo = min(lo, corner); hi = max(hi, corner);
  }
  if (any(lo != lo) || any(hi != hi) || any(abs(lo) > vec2f(1e8)) || any(abs(hi) > vec2f(1e8))) { return vec4i(1, 1, 0, 0); }
  let a = vec2i(floor(lo)) - 1; let b = vec2i(floor(hi)) + 1;
  if (b.x < 0 || b.y < 0 || f32(a.x) >= frame.extent.x || f32(a.y) >= frame.extent.y) { return vec4i(1, 1, 0, 0); }
  return vec4i(max(a, vec2i(0)), min(b, vec2i(frame.extent) - 1));
}
@compute @workgroup_size(64) fn occlude(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  for (var i = id.x; i < counts[1]; i += groups.x * 64u) {
    let slot = lists[points.quadBase + i] & ~CULLED;
    let r = radiusOf(elementOf(slot));
    let c = (group.modelView * vec4f(placeOf(slot), 1.0)).xyz;
    let near = isPerspective() && -c.z <= r * 1.01;
    if (i < ${RECORDS}u) {
      let box = quadBox(c, r);
      let q = clamp(vec2i(floor(targetOf(c))), box.xy, max(box.xy, box.zw));
      let centre = u32(q.y / ${CELL}) * grid[0].x + u32(q.x / ${CELL});
      let tested = !near && all(box.xy <= box.zw);
      records[i] = vec4u(u32(box.x) | (u32(box.y) << 16u), u32(box.z) | (u32(box.w) << 16u),
        bitcast<u32>(select(-1.0, depthOf(vec3f(0.0, 0.0, c.z + r)), tested)), centre);
    }
    if (near) { continue; }
    // The pixel centres the atom's fragment hits: orthographic, those within r of its centre's image; under perspective,
    // within asin(r / |c|) on the plane of projection. Kept a half-diagonal inside, every sample of such a pixel is
    // inside the silhouette, so inside the quad, and written with that hit's depth.
    let S = pixelsPerFlat();
    var rho = r * S;
    if (isPerspective()) { rho = asin(min(r / length(c), 1.0)) * S; }
    let reach = rho * 0.999 - 0.01 - 0.70710678;
    if (reach < f32(${CELL})) { continue; }
    let q = targetOf(c);
    var k = 0u;
    while (k + 1u < grid[0].w && f32(${CELL * 2}u << k) * 1.5 <= reach) { k += 1u; }
    if (atomicLoad(&occ[0]) <= k) { atomicMax(&occ[0], k + 1u); }
    let G = grid[k];
    let side = f32(${CELL}u << k);
    let a = max(vec2i(floor((q - vec2f(reach)) / side)), vec2i(0));
    let b = min(vec2i(floor((q + vec2f(reach)) / side)), vec2i(i32(G.x) - 1, i32(G.y) - 1));
    for (var y = a.y; y <= b.y; y += 1) { for (var x = a.x; x <= b.x; x += 1) {
      let first = vec2f(f32(x), f32(y)) * side + 0.5;
      let far = max(abs(first - q), abs(first + vec2f(side - 1.0) - q));
      let d = length(far);
      if (d > reach) { continue; }
      let bound = ONE - bitcast<u32>(clamp(depthOf(vec3f(0.0, 0.0, frontBound(c, r, d, S))), 0.0, 1.0));
      let at = G.z + u32(y) * G.x + u32(x);
      // Most cells already hold a nearer bound than a later atom's: read before the atomic, which then rarely runs.
      if (atomicLoad(&occ[at]) < bound) { atomicMax(&occ[at], bound); }
    } }
  }
}
`;

/**
 * The grid cleared inside the frame's compute pass, so the hiding work needs no pass and no clear of its own: every
 * word of `occ`, and `near` from the first level `gather` keeps by atomic maximum.
 */
export const ZERO = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> occ: array<u32>;
@group(0) @binding(1) var<storage, read_write> near: array<u32>;
@group(0) @binding(2) var<uniform> grid: array<vec4u, ${LEVELS}>;
@compute @workgroup_size(256) fn zero(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let i = id.x + id.y * groups.x * 256u;
  if (i < arrayLength(&occ)) { occ[i] = 0u; }
  if (grid[0].w > ${ATOMIC_LEVEL}u && i >= grid[${ATOMIC_LEVEL}].z && i < arrayLength(&near)) { near[i] = 0u; }
}
`;

/** The cells' nearest bounds over every level, then the farthest of each 2×2 block, level by level. */
export const GATHER = /* wgsl */ `
const ONE = 0x3f800000u;
@group(0) @binding(0) var<storage, read> occ: array<u32>;
@group(0) @binding(1) var<storage, read_write> near: array<atomic<u32>>;
@group(0) @binding(2) var<uniform> grid: array<vec4u, ${LEVELS}>;
var<workgroup> block: array<u32, ${BLOCK_CELLS * BLOCK_CELLS}>;
@compute @workgroup_size(${BLOCK_CELLS}, ${BLOCK_CELLS}) fn gather(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) local: vec3u) {
  let G0 = grid[0];
  let cell = wg.xy * ${BLOCK_CELLS}u + local.xy;
  let inside = cell.x < G0.x && cell.y < G0.y;
  var nearest = 0u;
  if (inside) {
    for (var k = 0u; k < occ[0]; k += 1u) {
      let G = grid[k];
      nearest = max(nearest, occ[G.z + (cell.y >> k) * G.x + (cell.x >> k)]);
    }
    atomicStore(&near[G0.z + cell.y * G0.x + cell.x], ONE - nearest);
  }
  // Depths are non-negative, so their bits order as they do; 0 stands for no cell and never wins a maximum.
  block[local.y * ${BLOCK_CELLS}u + local.x] = select(0u, ONE - nearest, inside);
  workgroupBarrier();
  for (var k = 1u; k <= ${BLOCK_LEVELS}u; k += 1u) {
    let span = ${BLOCK_CELLS}u >> k;
    let mine = local.x < span && local.y < span;
    var most = 0u;
    if (mine) {
      let at = 2u * local.y * ${BLOCK_CELLS}u + 2u * local.x;
      most = max(max(block[at], block[at + 1u]), max(block[at + ${BLOCK_CELLS}u], block[at + ${BLOCK_CELLS + 1}u]));
    }
    workgroupBarrier();
    if (mine) {
      block[local.y * ${BLOCK_CELLS}u + local.x] = most;
      let G = grid[k];
      let here = wg.xy * span + local.xy;
      if (k < G0.w && here.x < G.x && here.y < G.y) { atomicStore(&near[G.z + here.y * G.x + here.x], most); }
    }
    workgroupBarrier();
  }
  if (local.x == 0u && local.y == 0u) {
    for (var k = ${ATOMIC_LEVEL}u; k < G0.w; k += 1u) {
      let G = grid[k];
      let here = wg.xy >> vec2u(k - ${BLOCK_LEVELS}u);
      atomicMax(&near[G.z + here.y * G.x + here.x], block[0]);
    }
  }
}
`;

/** Each listed quad atom marked when its nearest point is strictly behind every cell holding a pixel it can write. */
export const CULL_ATOMS = HEAD + GRID_READ(10, 11) + /* wgsl */ `
const CULLED = 0x80000000u;
@group(0) @binding(5) var<storage, read_write> lists: array<u32>;
@group(0) @binding(6) var<storage, read> counts: array<u32>;
@group(0) @binding(12) var<storage, read> records: array<vec4u>;
@compute @workgroup_size(64) fn cullAtoms(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  for (var i = id.x; i < min(counts[1], ${RECORDS}u); i += groups.x * 64u) {
    let record = records[i];
    let nearest = bitcast<f32>(record.z);
    if (nearest < 0.0 || !(nearest - 1e-6 > near[grid[0].z + record.w])) { continue; }
    let lo = vec2i(vec2u(record.x & 0xffffu, record.x >> 16u)); let hi = vec2i(vec2u(record.y & 0xffffu, record.y >> 16u));
    if (behindEveryCell(lo, hi, nearest - 1e-6)) { lists[points.quadBase + i] |= CULLED; }
  }
}
`;
