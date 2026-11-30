/**
 * The engine's culling test (`spec/rendering/md60.md`, "Shared positions stage"): no shape is stored. Each lane first
 * bounds its row cheaply in the mesh's own space, from its sites, its offsets and the group's largest radius and lane
 * offset (the store's header); the block's box is reduced from those and tested against the depth pyramid; only the
 * rows of a block that may show compute their shape, from the row store and the shared positions stage's blend, and are
 * tested with it. The rows are sorted by 8 A cells, so a block's box is a few cells. The verdicts, lists and scatter are
 * `gpu/shader-cull.ts`'s. Every pixel a row can shade lies within its bound, so a block left out holds no row that shows.
 */
import { BLOCK } from "./shader-common";
import { CULL_STATE, CULL_TESTS } from "./shader-cull";
import { computedShapes } from "./shader-shapes";
import { BOND_PLACE_TEXELS } from "./row-store-encode";

export const CULL_ENGINE = computedShapes(3) + CULL_TESTS + CULL_STATE + /* wgsl */ `
// Where an engine bond's two ends stand in the mesh's own space, before any lane: its sites and its placement's offsets.
fn engineBondEnds(row: u32) -> array<vec3f, 2> {
  let head = engineHeader();
  let own = bitcast<vec4u>(rows[head.x + row]);
  let p = head.z + own.w * ${BOND_PLACE_TEXELS}u;
  return array<vec3f, 2>(siteAt(bitcast<f32>(own.x)).xyz + rows[p].xyz, siteAt(bitcast<f32>(own.y)).xyz + rows[p + 1u].xyz);
}
// A row's cheap bound in the mesh's own space, lowest corner then highest: its ends or centre widened by the group's
// largest reach (radius grown, and for a stick its largest lane offset). A group whose radii follow a site channel
// bounds each atom by its own shape.
fn rowBound(row: u32) -> array<vec3f, 2> {
  let reach = engineReach();
  if (cull.kind == 1u) {
    let ends = engineBondEnds(row);
    let r = max(reach.x + group.grow, 0.0) + reach.y;
    return array<vec3f, 2>(min(ends[0], ends[1]) - r, max(ends[0], ends[1]) + r);
  }
  if (group.siteRadius > 0.5) {
    let own = atomShapeOf(row);
    let r = drawnRadius(own.w);
    return array<vec3f, 2>(own.xyz - r, own.xyz + r);
  }
  let placed = atomTexel(row, 0u);
  let centre = siteAt(placed.x).xyz + placed.yzw;
  let r = max(reach.x + group.grow, 0.0);
  return array<vec3f, 2>(centre - r, centre + r);
}
var<workgroup> boxLow: array<vec3f, ${BLOCK}>;
var<workgroup> boxHigh: array<vec3f, ${BLOCK}>;
// The block's box: the lowest and highest corner over its lanes' boxes.
fn reduceBox(lane: u32, low: vec3f, high: vec3f) {
  boxLow[lane] = low;
  boxHigh[lane] = high;
  workgroupBarrier();
  for (var step = ${BLOCK / 2}u; step > 0u; step >>= 1u) {
    if (lane < step) {
      boxLow[lane] = min(boxLow[lane], boxLow[lane + step]);
      boxHigh[lane] = max(boxHigh[lane], boxHigh[lane + step]);
    }
    workgroupBarrier();
  }
}
@compute @workgroup_size(${BLOCK}) fn test(@builtin(local_invocation_index) lane: u32,
    @builtin(workgroup_id) at: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let block = blockOf(at, groups);
  let row = block * ${BLOCK}u + lane;
  var low = vec3f(3.0e38);
  var high = vec3f(-3.0e38);
  if (row < cull.count) {
    let bound = rowBound(row);
    low = bound[0];
    high = bound[1];
  }
  reduceBox(lane, low, high);
  if (lane == 0u) { blockShows = select(0u, 1u, block < cull.blocks && boxKept(boxLow[0], boxHigh[0], false)); }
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
