/**
 * The points path's sticks (`spec/rendering/webgpu.md`, "The points path"): a bond the size rule draws, between two
 * points, as `stickFragment` draws a single bond (gpu/shaders.ts): one cylinder from centre to centre, each half in
 * its own atom's colour (grey past the stretched threshold), what is inside either atom left out.
 *
 * `pairs[i]` holds the two points a stick joins, the stretched flag in the first's top bit; `slotOf[point]` is where a
 * point stands on the card (`points/build.ts`).
 */
import { COUNTERS } from "./wgsl-frame";
import { STICK_BOUND } from "./wgsl-stick-bound";
import { LEVELS } from "../gpu/shader-common";
import { HEAD, readPlaces, readSlots } from "./wgsl";
import { CELL, GRID_READ } from "./wgsl-occlude";

/** The top bit of a pair's first point: the bond is stretched past `stretchedBondThreshold`. */
export const STRETCHED_BIT = 0x80000000;

const ENDS = /* wgsl */ `
const STRETCHED = 0x80000000u;
const STRETCHED_COLOUR = vec3f(${(0x9a / 255).toFixed(6)}, ${(0xa0 / 255).toFixed(6)}, ${(0xa8 / 255).toFixed(6)});
fn endSlots(pair: vec2u) -> vec2u { return vec2u(slotOf[pair.x & ~STRETCHED], slotOf[pair.y]); }
`;

/**
 * Each stick in view whose radius the size rule draws, listed; with \`OCCLUDED\`, only those not hidden behind the atoms'
 * grid (`wgsl-occlude.ts`): a stick writes only the pixels whose centre lies within the cylinder's reach of its projected
 * axis (its fragment shades at the pixel's centre), bounded without the atoms' radii, and is left out when its nearest
 * point is strictly behind every cell holding such a pixel. A stick reaching the camera covers the screen and is kept.
 */
export const STICK_LIST = HEAD + readPlaces(9) + COUNTERS + ENDS + GRID_READ(4, 11) + /* wgsl */ `
override OCCLUDED: bool = false;
// Level-0 cells past which a stick whose box the coarse test keeps is drawn untested.
const FINE_CELLS = 256;
@group(0) @binding(5) var<storage, read> pairs: array<vec2u>;
@group(0) @binding(6) var<storage, read> slotOf: array<u32>;
@group(0) @binding(7) var<storage, read_write> counters: Counters;
@group(0) @binding(8) var<storage, read_write> sticks: array<u32>;
// How far from its axis, on the plane of projection, a cylinder of radius r along start..end can show. Orthographic: r.
// Perspective: reachOf(v, r) is r (|z| S + |xy| r) / (|z| (z² − r²)) with S = sqrt(|v|² − r²) ≤ |v| and |xy| ≤ |v|, so
// at most r |v| / (|z| (|z| − r)); along a segment |v| is at most its larger end's and |z| at least its nearer end's.
fn reachBound(start: vec3f, end: vec3f, r: f32) -> f32 {
  if (!isPerspective()) { return r; }
  let far = sqrt(max(dot(start, start), dot(end, end)));
  let near = min(-start.z, -end.z);
  return r * far / (near * (near - r));
}
// A flat point (stickCorner's plane of projection) in the drawn target's pixels, y down.
fn targetPixel(flat: vec2f) -> vec2f {
  let P = frame.projection;
  var ndc = vec2f(P[0][0] * flat.x + P[3][0], P[1][1] * flat.y + P[3][1]);
  if (isPerspective()) { ndc = vec2f(P[0][0] * flat.x - P[2][0], P[1][1] * flat.y - P[2][1]); }
  let clip = onTile(vec4f(ndc, 0.0, 1.0));
  return vec2f((clip.x + 1.0) * 0.5 * frame.extent.x, (1.0 - clip.y) * 0.5 * frame.extent.y);
}
fn segmentDistance(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let ab = b - a; let t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
  return length(p - (a + ab * t));
}
fn hidden(start: vec3f, end: vec3f) -> bool {
  let r = points.stickRadius;
  if (isPerspective() && min(-start.z, -end.z) < 3.0 * r) { return false; }
  let fa = flatOf(start); let fb = flatOf(end);
  let nearest = depthOf(vec3f(0.0, 0.0, max(start.z, end.z) + r));
  let pa = targetPixel(fa); let pb = targetPixel(fb);
  // Reject before projecting the bounding rectangle or evaluating its reach. A failed centre test
  // can only keep a stick; a successful one still needs the complete coverage test below.
  if (any(pa != pa) || any(pb != pb) || any(abs(pa) > vec2f(1e8)) || any(abs(pb) > vec2f(1e8))) { return false; }
  let G0 = grid[0];
  let centre = clamp(vec2i(floor((pa + pb) * 0.5)), vec2i(0), vec2i(frame.extent) - 1) / ${CELL};
  if (!(nearest - 1e-6 > near[G0.z + u32(centre.y) * G0.x + u32(centre.x)])) { return false; }
  let reach = reachBound(start, end, r) * 1.001;
  let p0 = targetPixel(min(fa, fb) - vec2f(reach)); let p1 = targetPixel(max(fa, fb) + vec2f(reach));
  let lo = min(p0, p1); let hi = max(p0, p1);
  if (any(lo != lo) || any(hi != hi) || any(abs(lo) > vec2f(1e8)) || any(abs(hi) > vec2f(1e8))) { return false; }
  let a = vec2i(floor(lo)) - 1; let b = vec2i(floor(hi)) + 1;
  if (b.x < 0 || b.y < 0 || f32(a.x) >= frame.extent.x || f32(a.y) >= frame.extent.y) { return true; }
  if (behindEveryCell(a, b, nearest - 1e-6)) { return true; }
  // A small box beside an opening holds some far cells; look only at the cells holding a pixel within reach of the axis.
  let c0 = max(a, vec2i(0)) / ${CELL}; let c1 = min(b / ${CELL}, vec2i(i32(G0.x) - 1, i32(G0.y) - 1));
  let span = c1 - c0 + 1;
  if (span.x * span.y > FINE_CELLS) { return false; }
  let P = frame.projection;
  let reachPx = reach * max(P[0][0] * frame.size.x, P[1][1] * frame.size.y) * 0.5 + 0.01;
  // A cell's pixel centres lie within this of its middle.
  let spread = ${(Math.SQRT1_2 * (CELL - 1)).toFixed(8)};
  for (var y = c0.y; y <= c1.y; y += 1) { for (var x = c0.x; x <= c1.x; x += 1) {
    let middle = (vec2f(f32(x), f32(y)) + 0.5) * ${CELL}.0;
    if (segmentDistance(middle, pa, pb) - spread > reachPx) { continue; }
    if (!(nearest - 1e-6 > near[G0.z + u32(y) * G0.x + u32(x)])) { return false; }
  } }
  return true;
}
@compute @workgroup_size(64) fn listSticks(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let i = id.x + id.y * groups.x * 64u;
  if (i >= arrayLength(&pairs)) { return; }
  let slots = endSlots(pairs[i]);
  let a = placeOf(slots.x); let b = placeOf(slots.y);
  if (isCut(a) || isCut(b)) { return; }
  let va = (group.modelView * vec4f(a, 1.0)).xyz; let vb = (group.modelView * vec4f(b, 1.0)).xyz;
  if (points.stickRadius < points.hideStick * pixelAt(max(va.z, vb.z))) { return; }
  if (!insideFrustum((va + vb) * 0.5, (length(vb - va) * 0.5 + points.stickRadius) * points.scale)) { return; }
  if (OCCLUDED && hidden(va, vb)) { return; }
  sticks[atomicAdd(&counters.sticks, 1u)] = i;
}
`;

/** A listed stick drawn: `stickVertex` and `stickFragment` of gpu/shaders.ts for a single bond, untrimmed by lanes. */
export const STICK_DRAW = HEAD + readSlots(8) + ENDS + STICK_BOUND + /* wgsl */ `
// With PROBE, the frame's atom grid (\`wgsl-occlude.ts\`) is read at each fragment: where the stick's nearest point is
// strictly behind the cell's bound, every sample there already holds something nearer, so the fragment is left before
// its ray is solved, as the depth test would leave its output.
override PROBE: bool = false;
@group(0) @binding(5) var<storage, read> pairs: array<vec2u>;
@group(0) @binding(6) var<storage, read> slotOf: array<u32>;
@group(0) @binding(7) var<storage, read> sticks: array<u32>;
@group(0) @binding(10) var<storage, read> near: array<f32>;
@group(0) @binding(11) var<uniform> grid: array<vec4u, ${LEVELS}>;
struct Lit { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 };
const QUAD = array<vec2f, 4>(vec2f(-0.5, -0.5), vec2f(0.5, -0.5), vec2f(-0.5, 0.5), vec2f(0.5, 0.5));
struct StickOut {
  @builtin(position) clip: vec4f,
  @location(0) start: vec3f,
  @location(1) end: vec3f,
  @location(2) startColor: vec3f,
  @location(3) endColor: vec3f,
  @location(4) covers: vec2f,
  // The depth of the nearest point the stick can show, or below 0 where none is bounded.
  @location(5) @interpolate(flat) nearest: f32,
};
fn stickCorner(corner: u32, a: vec3f, b: vec3f, r: f32) -> vec2f {
  let P = frame.projection;
  let start = flatOf(a); let end = flatOf(b);
  let width = max(reachOf(a, r), reachOf(b, r)) + MARGIN * onePixel();
  let axis = end - start;
  let span = length(axis);
  let along = select(vec2f(1.0, 0.0), axis / span, span > 1e-9);
  let aside = vec2f(-along.y, along.x);
  let base = start - along * width;
  let quad = QUAD[corner];
  let point = select(base, end + along * width, quad.x >= 0.0) + aside * (quad.y * 2.0 * width);
  if (isPerspective()) { return vec2f(P[0][0] * point.x - P[2][0], P[1][1] * point.y - P[2][1]); }
  return vec2f(P[0][0] * point.x + P[3][0], P[1][1] * point.y + P[3][1]);
}
@vertex fn stickVertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> StickOut {
  var out: StickOut;
  let pair = pairs[sticks[instance]];
  let slots = endSlots(pair);
  let ea = elementOf(slots.x); let eb = elementOf(slots.y);
  let stretched = (pair.x & STRETCHED) != 0u;
  out.start = (group.modelView * vec4f(placeOf(slots.x), 1.0)).xyz;
  out.end = (group.modelView * vec4f(placeOf(slots.y), 1.0)).xyz;
  out.startColor = select(colourOf(ea), STRETCHED_COLOUR, stretched);
  out.endColor = select(colourOf(eb), STRETCHED_COLOUR, stretched);
  out.covers = vec2f(radiusOf(ea), radiusOf(eb));
  let r = points.stickRadius;
  var ndc: vec2f;
  out.nearest = -1.0;
  if (isPerspective() && min(-out.start.z, -out.end.z) < 3.0 * r) { ndc = QUAD[vertex] * 2.0; }
  else {
    var start = out.start; var end = out.end;
    // The fragment clamps tiny spans to 1e-6; keep its original quad for that degenerate solver.
    if (length(end - start) > 1e-6) {
      let bound = stickBound(start, end, out.covers, r);
      if (bound.x + bound.y >= length(end - start)) {
        out.clip = vec4f(0.0, 0.0, 0.0, 1.0);
        return out;
      }
      let along = normalize(end - start);
      start += along * bound.x; end -= along * bound.y;
    }
    // Past the trimmed ends a hit lies inside an atom, and the fragment leaves it.
    out.nearest = depthOf(vec3f(0.0, 0.0, max(start.z, end.z) + r));
    ndc = stickCorner(vertex, start, end, r);
  }
  out.clip = onTile(vec4f(ndc, 0.0, 1.0));
  return out;
}
fn besideOrtho(pixel: vec2f) -> vec2f {
  let P = frame.projection;
  let ndc = vec2f(pixel.x / frame.size.x * 2.0 - 1.0, 1.0 - pixel.y / frame.size.y * 2.0);
  return vec2f((ndc.x - P[3][0]) / P[0][0], (ndc.y - P[3][1]) / P[1][1]);
}
fn rayThrough(pixel: vec2f) -> vec3f {
  let P = frame.projection;
  let ndc = vec2f(pixel.x / frame.size.x * 2.0 - 1.0, 1.0 - pixel.y / frame.size.y * 2.0);
  return normalize(vec3f((ndc.x + P[2][0]) / P[0][0], (ndc.y + P[2][1]) / P[1][1], -1.0));
}
@fragment fn stickFragment(in: StickOut) -> Lit {
  if (PROBE) {
    let G0 = grid[0];
    let cell = vec2u(in.clip.xy) / ${CELL}u;
    if (cell.x < G0.x && cell.y < G0.y && in.nearest - 1e-6 > near[G0.z + cell.y * G0.x + cell.x]) { discard; }
  }
  let r = points.stickRadius;
  let pixel = pictureOf(in.clip);
  let ray = select(vec3f(0.0, 0.0, -1.0), rayThrough(pixel), isPerspective());
  let camera = select(vec3f(besideOrtho(pixel), 0.0), vec3f(0.0), isPerspective());
  let origin = camera + ray * dot((in.start + in.end) * 0.5 - camera, ray);
  let axis = in.end - in.start;
  let span = max(length(axis), 1e-6);
  let along = axis / span;
  let offset = origin - in.start;
  let rayFlat = ray - along * dot(ray, along);
  let offsetFlat = offset - along * dot(offset, along);
  let a = dot(rayFlat, rayFlat);
  let b = 2.0 * dot(rayFlat, offsetFlat);
  let c = dot(offsetFlat, offsetFlat) - r * r;
  let root = b * b - 4.0 * a * c;
  if (root < 0.0 || a < 1e-12) { discard; }
  let hit = origin + ray * ((-b - sqrt(root)) / (2.0 * a));
  let down = dot(hit - in.start, along);
  if (down < 0.0 || down > span) { discard; }
  if (distance(hit, in.start) < in.covers.x || distance(hit, in.end) < in.covers.y) { discard; }
  let normal = normalize(hit - (in.start + along * down));
  let depth = depthOf(hit) * 2.0 - 1.0;
  if (abs(depth) > 1.0) { discard; }
  let own = select(in.endColor, in.startColor, down < span * 0.5);
  let lit = pigment(own) * lambert(normal);
  return Lit(vec4f(veiled(fogged(lit, -hit.z), 0.0), group.opacity), depth * 0.5 + 0.5);
}
`;
