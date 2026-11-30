/**
 * The engine's culling test, block first (`spec/rendering/md60.md`, "Hierarchical culling"): two phases over the rows
 * sorted along a Hilbert curve of 8 A cells. Once a data frame, each quarter (64 rows) of a block of 256 rows has the
 * box of its rows' centres (an atom's site, a bond's two ends, with their lattice offsets) in the mesh's own space at
 * that frame (`slotBoxes`). Each drawn frame, one invocation a quarter sums those boxes under the weights the group
 * blends its frames with (`BLOCK_COMBINE`), and one a block widens them by the group's largest reach and tests their
 * union, then each quarter, against the frustum and the depth pyramid (`blocksTest`); the blocks with a quarter that may
 * show are listed with those quarters' mask, and only the rows of those quarters are tested, one workgroup a listed
 * block by indirect dispatch (`rowsListed`), and scattered (`scatterListed`). A block left out has its verdict words
 * and counts cleared, so the scan and the next frame read it as keeping nothing; a row of a quarter left out is not kept.
 *
 * Bound: the blend of a site is the weighted sum of its frames, and for x_i in [lo_i, hi_i] the sum of w_i x_i lies in
 * the sum of w_i [lo_i, hi_i] whatever the signs of the weights, so every row's blended centre lies in its quarter's
 * box; so does it in the tween box widened by the measured deviation (`BLOCK_COMBINE`), and so in their intersection.
 * The box is widened by a margin of a few float units over the terms' size for the rounding. Every pixel a row
 * can shade lies within its reach of its centre, so a block left out holds no row that shows: culled equals whole.
 */
import { BLOCK } from "./shader-common";

/** Blocks one invocation each of `blocksTest` a workgroup. */
export const BLOCKS_A_GROUP = 64;

/** The bit of a listed entry where its quarters' mask starts: blocks are numbered below 2^28. */
const QUARTER_SHIFT = 28;

/** Quarters of a block, each bounded by a box of its own: a block's rows in four runs of `QUARTER`. */
export const QUARTERS = 4;

/** Rows of a quarter. */
export const QUARTER = BLOCK / QUARTERS;

/** Lanes of a `slotBoxes` workgroup, which bounds one block of rows: one a row of a quarter. */
const SLOT_LANES = QUARTER;

export const CULL_BLOCKS = /* wgsl */ `
// The block quarters' boxes at this frame's blend, from BLOCK_COMBINE (lowest then highest corner of the rows' centres), and
// the listing: the blocks that may show and their tally (listed now, listed last).
@group(0) @binding(11) var<storage, read> blockBounds: array<vec4f>;
struct Listing { tally: array<atomic<u32>, 4>, blocks: array<u32> };
@group(0) @binding(12) var<storage, read_write> listing: Listing;
// One frame's block quarters' boxes, written by slotBoxes.
@group(0) @binding(14) var<storage, read_write> boxesOut: array<vec4f>;
const NONE = 0xffffffffu;

// The box of a row's centre (an atom) or ends (a bond) in the mesh's own space, at the frame bound as positions.
fn centreBound(row: u32) -> array<vec3f, 2> {
  if (cull.kind == 1u) {
    let ends = engineBondEnds(row);
    return array<vec3f, 2>(min(ends[0], ends[1]), max(ends[0], ends[1]));
  }
  let placed = atomTexel(row, 0u);
  let centre = siteAt(placed.x).xyz + placed.yzw;
  return array<vec3f, 2>(centre, centre);
}
var<workgroup> slotLow: array<vec3f, ${BLOCK}>;
var<workgroup> slotHigh: array<vec3f, ${BLOCK}>;
// One block a workgroup of ${SLOT_LANES} lanes: lane l bounds row l of each quarter (${QUARTER} rows), and the lanes
// are reduced quarter by quarter, so each quarter's box is written beside the others (an empty one low above high).
@compute @workgroup_size(${SLOT_LANES}) fn slotBoxes(@builtin(local_invocation_index) lane: u32,
    @builtin(workgroup_id) at: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let block = blockOf(at, groups);
  for (var k = 0u; k < ${QUARTERS}u; k += 1u) {
    let row = block * ${BLOCK}u + k * ${QUARTER}u + lane;
    var low = vec3f(3.0e38);
    var high = vec3f(-3.0e38);
    if (row < cull.count) {
      let bound = centreBound(row);
      low = bound[0];
      high = bound[1];
    }
    slotLow[k * ${QUARTER}u + lane] = low;
    slotHigh[k * ${QUARTER}u + lane] = high;
  }
  workgroupBarrier();
  for (var step = ${SLOT_LANES / 2}u; step > 0u; step >>= 1u) {
    if (lane < step) {
      for (var k = 0u; k < ${QUARTERS}u; k += 1u) {
        let at = k * ${QUARTER}u + lane;
        slotLow[at] = min(slotLow[at], slotLow[at + step]);
        slotHigh[at] = max(slotHigh[at], slotHigh[at + step]);
      }
    }
    workgroupBarrier();
  }
  if (lane < ${QUARTERS}u && block < cull.blocks) {
    boxesOut[block * ${2 * QUARTERS}u + lane * 2u] = vec4f(slotLow[lane * ${QUARTER}u], 0.0);
    boxesOut[block * ${2 * QUARTERS}u + lane * 2u + 1u] = vec4f(slotHigh[lane * ${QUARTER}u], 0.0);
  }
}
// The group's largest reach past a row's centre: rowBound's widening (radius grown, and for a stick its lane offset).
fn groupReach() -> f32 {
  let reach = engineReach();
  return max(reach.x + group.grow, 0.0) + select(0.0, reach.y, cull.kind == 1u);
}
// Whether no row of a block can be drawn as a quad at this zoom (gpu/shader-shapes.ts atomWholeFrom, splats and
// stickShapeFrom): at the nearest corner of the block's box, where a row's pixels are largest, the group's largest atom
// radius, or its stick radius, is under hideBelow device pixels (the size rule), or an atom group's largest drawn radius
// is at most splatBelow device pixels (the size bin draws them, gpu/splat-engine.ts). The rows' own tests give each of
// them radius 0 or not drawn, so leaving the block out changes no verdict. Under perspective the first spares a far
// view's thin bonds the row test (under an orthographic camera the page has already left such a mesh out); the second
// spares a far view's splatted atoms the row test under either camera.
fn blockWithoutQuads(low: vec3f, high: vec3f) -> bool {
  var nearestZ = -3.0e38;
  for (var corner = 0u; corner < 8u; corner += 1u) {
    let at = vec3f(select(low.x, high.x, (corner & 1u) != 0u), select(low.y, high.y, (corner & 2u) != 0u), select(low.z, high.z, (corner & 4u) != 0u));
    nearestZ = max(nearestZ, viewed(at).z);
  }
  let radius = select(engineReach().x, group.stickRadius, cull.kind == 1u);
  let pixel = pixelAt(nearestZ);
  let splatted = cull.kind == 0u && group.splatBelow > 0.0 && engineReach().x + group.grow <= group.splatBelow * pixel;
  return radius < group.hideBelow * pixel || splatted;
}
// Quarter k of a block's box at this frame's blend, lowest then highest corner, widened by the group's reach.
fn quarterBox(block: u32, k: u32, reach: f32) -> array<vec3f, 2> {
  let at = block * ${2 * QUARTERS}u + k * 2u;
  return array<vec3f, 2>(blockBounds[at].xyz - reach, blockBounds[at + 1u].xyz + reach);
}
// The quarters of a block that may show, a bit each (all four for an atom group whose radii follow a site channel, which
// has no group reach): the block's box (their union) first, then each quarter's own. 0 where none may show.
fn quartersShown(block: u32) -> u32 {
  if (cull.kind == 0u && group.siteRadius > 0.5) { return ${(1 << QUARTERS) - 1}u; }
  let reach = groupReach();
  var low = vec3f(3.0e38);
  var high = vec3f(-3.0e38);
  for (var k = 0u; k < ${QUARTERS}u; k += 1u) {
    let box = quarterBox(block, k, reach);
    if (all(box[0] <= box[1])) { low = min(low, box[0]); high = max(high, box[1]); }
  }
  if (!boxKept(low, high, false) || blockWithoutQuads(low, high)) { return 0u; }
  var shown = 0u;
  for (var k = 0u; k < ${QUARTERS}u; k += 1u) {
    let box = quarterBox(block, k, reach);
    if (boxKept(box[0], box[1], false)) { shown |= 1u << k; }
  }
  return shown;
}
@compute @workgroup_size(${BLOCKS_A_GROUP}) fn blocksTest(@builtin(global_invocation_id) id: vec3u,
    @builtin(num_workgroups) groups: vec3u) {
  let block = id.x + id.y * groups.x * ${BLOCKS_A_GROUP}u;
  if (block >= cull.blocks) { return; }
  let shown = quartersShown(block);
  if (shown != 0u) {
    listing.blocks[atomicAdd(&listing.tally[0], 1u)] = block | (shown << ${QUARTER_SHIFT}u);
    return;
  }
  for (var word = 0u; word < WORDS; word += 1u) { flags[cull.side * cull.blocks * WORDS + block * WORDS + word] = 0u; }
  blocks[block] = 0u;
  blocks[cull.blocks + block] = 0u;
}
var<workgroup> listedAt: u32;
// The listed entry a workgroup of an indirect dispatch takes (at.x + 65535 at.y in the list): its block in the low bits
// and its quarters that may show above ${QUARTER_SHIFT}; NONE past the list.
fn listedEntry(lane: u32, at: vec3u) -> u32 {
  if (lane == 0u) {
    let k = at.x + at.y * 65535u;
    listedAt = select(NONE, listing.blocks[min(k, cull.blocks - 1u)], k < atomicLoad(&listing.tally[1]));
  }
  return workgroupUniformLoad(&listedAt);
}
// The listed block alone, or NONE.
fn listedBlock(lane: u32, at: vec3u) -> u32 {
  let entry = listedEntry(lane, at);
  return select(entry & ${(1 << QUARTER_SHIFT) - 1}u, NONE, entry == NONE);
}
// A row of a quarter left out by its box is not tested: no row in that box can show.
@compute @workgroup_size(${BLOCK}) fn rowsListed(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) at: vec3u) {
  let entry = listedEntry(lane, at);
  if (entry == NONE) { return; }
  let block = entry & ${(1 << QUARTER_SHIFT) - 1}u;
  let row = block * ${BLOCK}u + lane;
  var keep = false;
  var isFresh = false;
  if (row < cull.count && ((entry >> (${QUARTER_SHIFT}u + lane / ${QUARTER}u)) & 1u) == 1u) {
    // One test or the other: select would run both.
    if (cull.kind == 1u) { keep = stickKept(row); } else { keep = atomKept(row); }
    isFresh = keep && flagAt(row, false) == 0u;
  }
  recordVerdicts(lane, block, keep, isFresh, true);
}
@compute @workgroup_size(${BLOCK}) fn scatterListed(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) at: vec3u) {
  let block = listedBlock(lane, at);
  if (block == NONE) { return; }
  scatterBlock(lane, block);
}
`;

/**
 * Each block quarter's box at this frame's blend, one invocation a quarter, 64 a workgroup: its frames' boxes summed
 * under the weights the group blends them with, by interval arithmetic (w [lo, hi] is [w hi, w lo] for a negative w),
 * and, where the positions stage measured the curve's deviation from the tween of its two heaviest frames
 * (`gpu/positions-stage.ts`), that tween's box (both weights positive, so no corner swaps) widened by the deviation;
 * the quarter's box is the intersection of the two, widened by a few float units over the terms' size for the
 * rounding of the blend and of the deviation. A curve's negative weights grow the interval sum by up to a quarter of
 * the box's width at mid-step; the tween's box grows only by how far the sites leave the tween (about 0.14 A on M2).
 */
export const BLOCK_COMBINE = /* wgsl */ `
struct Combine { weights: vec4f, quarters: u32, near: u32, far: u32, share: f32 };
@group(0) @binding(0) var<uniform> combine: Combine;
@group(0) @binding(1) var<storage, read> boxesBefore: array<vec4f>;
@group(0) @binding(2) var<storage, read> boxesFrom: array<vec4f>;
@group(0) @binding(3) var<storage, read> boxesTo: array<vec4f>;
@group(0) @binding(4) var<storage, read> boxesAfter: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> combined: array<vec4f>;
// The blend's largest distance on any axis from the tween of slots near and far, as float bits (near 4: none measured).
@group(0) @binding(6) var<storage, read> deviation: array<u32, 4>;
// A running interval sum: its lowest and highest corner, the size of its terms, and whether a box was empty.
struct Interval { low: vec3f, high: vec3f, size: vec3f, empty: bool };
// w times the box [lo, hi] added to the sum, its corners swapped where w is negative.
fn weigh(sum: ptr<function, Interval>, w: f32, lo: vec4f, hi: vec4f) {
  let a = w * lo.xyz;
  let b = w * hi.xyz;
  (*sum).low += min(a, b);
  (*sum).high += max(a, b);
  (*sum).size += abs(w) * max(abs(lo.xyz), abs(hi.xyz));
  (*sum).empty = (*sum).empty || lo.x > hi.x;
}
// Frame \`slot\`'s box of the quarter at \`at\`, lowest corner then highest.
fn slotBox(slot: u32, at: u32) -> array<vec4f, 2> {
  switch (slot) {
    case 0u: { return array<vec4f, 2>(boxesBefore[at], boxesBefore[at + 1u]); }
    case 1u: { return array<vec4f, 2>(boxesFrom[at], boxesFrom[at + 1u]); }
    case 2u: { return array<vec4f, 2>(boxesTo[at], boxesTo[at + 1u]); }
    default: { return array<vec4f, 2>(boxesAfter[at], boxesAfter[at + 1u]); }
  }
}
@compute @workgroup_size(${BLOCKS_A_GROUP}) fn combineBoxes(@builtin(global_invocation_id) id: vec3u,
    @builtin(num_workgroups) groups: vec3u) {
  let quarter = id.x + id.y * groups.x * ${BLOCKS_A_GROUP}u;
  if (quarter >= combine.quarters) { return; }
  var sum = Interval(vec3f(0.0), vec3f(0.0), vec3f(0.0), false);
  let w = combine.weights;
  let at = quarter * 2u;
  // A frame of weight 0 is not read.
  if (w.x != 0.0) { weigh(&sum, w.x, boxesBefore[at], boxesBefore[at + 1u]); }
  if (w.y != 0.0) { weigh(&sum, w.y, boxesFrom[at], boxesFrom[at + 1u]); }
  if (w.z != 0.0) { weigh(&sum, w.z, boxesTo[at], boxesTo[at + 1u]); }
  if (w.w != 0.0) { weigh(&sum, w.w, boxesAfter[at], boxesAfter[at + 1u]); }
  if (sum.empty) {
    combined[at] = vec4f(vec3f(3.0e38), 0.0);
    combined[at + 1u] = vec4f(vec3f(-3.0e38), 0.0);
    return;
  }
  var margin = sum.size * 4e-6 + vec3f(1e-6);
  var low = sum.low - margin;
  var high = sum.high + margin;
  if (combine.near < 4u) {
    let a = slotBox(combine.near, at);
    let b = slotBox(combine.far, at);
    let s = combine.share;
    let off = vec3f(bitcast<f32>(deviation[0]));
    margin = max(max(abs(a[0].xyz), abs(a[1].xyz)), max(abs(b[0].xyz), abs(b[1].xyz))) * 4e-6 + vec3f(1e-6) + off * 1.0001;
    low = max(low, (1.0 - s) * a[0].xyz + s * b[0].xyz - margin);
    high = min(high, (1.0 - s) * a[1].xyz + s * b[1].xyz + margin);
  }
  combined[at] = vec4f(low, 0.0);
  combined[at + 1u] = vec4f(high, 0.0);
}
`;

/**
 * The listed blocks' dispatch: the tally of this frame moved to the second word (read by the listed passes) and cleared
 * for the next frame, and the indirect arguments written, at most 65535 workgroups along x.
 */
export const BLOCK_ARGS = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> tally: array<u32, 4>;
@group(0) @binding(1) var<storage, read_write> args: array<u32, 4>;
@compute @workgroup_size(1) fn listArgs() {
  let listed = tally[0];
  tally[1] = listed;
  tally[0] = 0u;
  args[0] = min(listed, 65535u);
  args[1] = (listed + 65534u) / 65535u;
  args[2] = 1u;
}
`;
