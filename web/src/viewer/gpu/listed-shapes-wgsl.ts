/**
 * Each listed row's shape, once a frame, for the quads that draw it (`spec/rendering/md60.md`, "Listed rows' shapes";
 * `gpu/listed-shapes.ts`). An engine group's quad drew each row's shape in each of its four vertices, from the row store
 * and the positions; a culled group's draws read their rows from a list, so a compute pass writes each listed row's
 * record at its place in the list, and a quad's vertices read the record at their instance. Records hold what the vertex
 * stage computed from the rows and positions, by the same functions (`SITE_SHAPES`), so every vertex sees the same
 * floats. A row past the records' capacity is computed by its vertices as before. This is this project's own construction:
 * a per-instance stage factored out of the vertex shader into a compute pass over the visible list, as GPU-driven
 * pipelines prepare their visible instances (Haar and Aaltonen, 2015).
 */
import { BASE, positionsAt } from "./shader-common";
import { SITE_SHAPES } from "./shader-shapes";

/** `Group.flags` bit of a group whose listed draws read their rows' records at binding 3. */
export const LISTED_RECORDS_FLAG = 32;
/** vec4s an atom's record takes (its shape; its alpha, veil and style texel), and a stick's (its shape, its style in place of its looks' trims). */
export const ATOM_RECORD = 2;
export const STICK_RECORD = 4;
/** Lanes a workgroup of the record pass runs. */
export const RECORD_LANES = 256;

/** The vertex stages' side: whether instance `instance` has a record, and where its record starts (binding 3, after its header). */
export const LISTED_READS = /* wgsl */ `
fn hasRecord(instance: u32) -> bool {
  return (group.flags & ${LISTED_RECORDS_FLAG}u) != 0u && group.listed == 1u && instance < bitcast<u32>(shapes[0].x);
}
`;

/**
 * The record pass: one lane a listed row (a grid-strided loop over at most the capacity), reading the list from
 * `listing.which` of the counts (1: this list is last frame's kept rows; 2: this frame's fresh rows). Lane 0 writes the
 * header, the rows recorded, which the vertices compare their instance with.
 */
export const LISTED_SHAPES = BASE + positionsAt(3) + SITE_SHAPES + /* wgsl */ `
struct Listing { kind: u32, which: u32, capacity: u32, spare: u32 };
@group(0) @binding(7) var<storage, read> list: array<u32>;
@group(0) @binding(8) var<storage, read> counts: array<u32, 4>;
@group(0) @binding(9) var<storage, read_write> records: array<vec4f>;
@group(0) @binding(10) var<uniform> listing: Listing;
// An atom's record: its shape (atomShapeOf), then its alpha with its site's presence, its veil and its style's texel.
fn recordAtom(at: u32, row: u32) {
  let shade = atomTexel(row, 2u);
  let alpha = shade.x * shownPresenceOf(siteAt(atomTexel(row, 0u).x));
  records[at] = atomShapeOf(row);
  records[at + 1u] = vec4f(alpha, shade.y, bitcast<f32>(engineAtomStyle(row)), 0.0);
}
// A stick's record: its shape (stickShapeOf) with its style's texel in place of its looks' trims, which the style holds.
fn recordStick(at: u32, row: u32) {
  let stick = stickShapeOf(row);
  records[at] = stick[0];
  records[at + 1u] = stick[1];
  records[at + 2u] = vec4f(bitcast<f32>(engineBondStyle(row)), 0.0, stick[2].zw);
  records[at + 3u] = stick[3];
}
@compute @workgroup_size(${RECORD_LANES}) fn record(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let limit = min(counts[listing.which], listing.capacity);
  if (id.x == 0u) { records[0] = vec4f(bitcast<f32>(limit), 0.0, 0.0, 0.0); }
  for (var i = id.x; i < limit; i += groups.x * ${RECORD_LANES}u) {
    if (listing.kind == 0u) { recordAtom(1u + i * ${ATOM_RECORD}u, list[i]); } else { recordStick(1u + i * ${STICK_RECORD}u, list[i]); }
  }
}
`;
