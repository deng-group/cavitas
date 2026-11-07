/**
 * The splat pass's WGSL (`gpu/splat.ts`, `spec/rendering/webgpu.md`).
 *
 * An atom the size rule draws, of `Group.splatBelow` device pixels of radius or less, is drawn without a quad: a
 * compute pass visits the pixels its quad would reach, and at each one whose samples the quad covers and whose centre
 * ray meets the sphere, it solves the hit as `atomFragment` does. For each sample of that pixel the quad covers,
 * `nearest` keeps the nearest such depth, and `owner` then the id (`Group.splatBase` + row + 1) of the atom at it: the
 * multisampled depth test of the atoms' quads, sample by sample. The resolve pass draws one triangle over the frame per
 * splatted mesh, shaded per sample, and where a sample's owner is one of its rows, shades it at the pixel's centre as
 * `atomFragment` shades that atom there, with the same depth, so the frame is the one its quads would draw.
 */
import { ATOM_TEXELS } from "../gl/instances";
import { BLOCK, DRAW, STORED, positionsAt } from "./shaders";

/**
 * Where a quad's samples sit in a pixel, y down: WebGPU's standard four-sample pattern
 * (https://www.w3.org/TR/webgpu/#sample-count). A quad's corners are put on the rasterizer's grid of `subpixels` a
 * pixel, as it puts a vertex there before it tests a sample (`subpixelsOf` in `gpu/splat.ts`).
 */
const common = (subpixels: number): string => /* wgsl */ `
const SUBPIXELS = ${subpixels.toFixed(1)};
const SAMPLE_AT = array<vec2f, 4>(vec2f(0.375, 0.125), vec2f(0.875, 0.375), vec2f(0.125, 0.625), vec2f(0.625, 0.875));
fn onScreen(view: vec3f) -> vec2f {
  let clip = frame.projection * vec4f(view, 1.0);
  let ndc = clip.xy / clip.w;
  return vec2f((ndc.x + 1.0) * 0.5 * frame.size.x, (1.0 - ndc.y) * 0.5 * frame.size.y);
}
// The atom's quad as atomVertex lays it, in pixels (lowest corner, highest corner); none where its centre is clipped.
fn quadPixels(shape: AtomShape) -> vec4f {
  let clip = frame.projection * vec4f(shape.centre, 1.0);
  let z = clip.z / clip.w;
  if (clip.w <= 0.0 || z < -1.0 || z > 1.0) { return vec4f(1.0, 1.0, 0.0, 0.0); }
  let half = shape.radius * sphereHalf(shape.centre, shape.radius);
  let a = round(onScreen(shape.centre - vec3f(half, half, 0.0)) * SUBPIXELS) / SUBPIXELS;
  let b = round(onScreen(shape.centre + vec3f(half, half, 0.0)) * SUBPIXELS) / SUBPIXELS;
  return vec4f(min(a, b), max(a, b));
}
fn maskAt(pixel: vec2i, quad: vec4f) -> u32 {
  var mask = 0u;
  for (var s = 0u; s < 4u; s += 1u) {
    let p = vec2f(pixel) + SAMPLE_AT[s];
    if (p.x >= quad.x && p.x < quad.z && p.y >= quad.y && p.y < quad.w) { mask |= 1u << s; }
  }
  return mask;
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
  return Hit(hit, 1.0 * (hit - shape.centre) / shape.radius, clamp(depthOf(hit), 0.0, 1.0));
}
`;

/**
 * `nearest` then `owner` over a splatted mesh's rows, one row a thread, a word a sample: `nearest` keeps the nearest
 * depth there, inverted so that nearer is larger (`DEPTHS` and above; 0 is a sample nothing reached); `owner` swaps
 * it for the id of the atom at that depth, under `DEPTHS`. `splatted` counts the rows splatted, its second word is
 * 1 once any was, the resolve's instance count, and its third counts the rows `nearest` lists in `candidates`: those
 * the size rule draws and the splat does not, the only rows that need a quad, and so the only ones culling tests.
 */
export const splatShader = (subpixels: number): string => STORED + common(subpixels) + /* wgsl */ `
struct Rows { kind: u32, count: u32 };
@group(0) @binding(4) var<storage, read_write> samples: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> candidates: array<u32>;
@group(0) @binding(6) var<storage, read_write> splatted: array<atomic<u32>, 4>;
@group(0) @binding(7) var<uniform> batch: Rows;
// The listed cull's test and scatter dispatches (gpu/splat-cull.ts), sized here from the count of candidates.
@group(0) @binding(8) var<storage, read_write> dispatch: array<u32, 4>;
var<workgroup> here: atomic<u32>;
var<workgroup> waiting: atomic<u32>;
var<workgroup> waitingFrom: u32;
fn splatRow(row: u32, shape: AtomShape, owning: bool) {
  let quad = quadPixels(shape);
  let lo = vec2i(max(floor(quad.xy), vec2f(0.0)));
  let hi = vec2i(min(floor(quad.zw), frame.size - 1.0));
  let id = group.splatBase + row + 1u;
  for (var y = lo.y; y <= hi.y; y += 1) { for (var x = lo.x; x <= hi.x; x += 1) {
    let pixel = vec2i(x, y);
    let mask = maskAt(pixel, quad);
    if (mask == 0u) { continue; }
    let hit = hitAt(pixel, shape);
    if (hit.depth < 0.0) { continue; }
    let near = ~bitcast<u32>(hit.depth);
    let first = (u32(y) * u32(frame.size.x) + u32(x)) * 4u;
    for (var s = 0u; s < 4u; s += 1u) {
      if ((mask & (1u << s)) == 0u) { continue; }
      let at = first + s;
      if (!owning) {
        if (near > atomicLoad(&samples[at])) { atomicMax(&samples[at], near); }
        continue;
      }
      // One atom of several at exactly one depth takes the sample: whichever swaps first.
      loop {
        let swapped = atomicCompareExchangeWeak(&samples[at], near, id);
        if (swapped.exchanged || swapped.old_value != near) { break; }
      }
    }
  } }
}
fn splatRowAt(lane: u32, at: vec3u, groups: vec3u) -> u32 { return (at.x + at.y * groups.x) * ${BLOCK}u + lane; }
@compute @workgroup_size(${BLOCK}) fn nearest(@builtin(local_invocation_index) lane: u32,
    @builtin(workgroup_id) at: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let row = splatRowAt(lane, at, groups);
  var candidate = false;
  if (row < batch.count) {
    let shape = atomWhole(row);
    if (splats(shape)) {
      splatRow(row, shape, false);
      atomicAdd(&here, 1u);
    } else { candidate = shape.radius > 0.0; }
  }
  var slot = 0u;
  if (candidate) { slot = atomicAdd(&waiting, 1u); }
  workgroupBarrier();
  if (lane == 0u) {
    let rows = atomicLoad(&here);
    if (rows > 0u) {
      atomicAdd(&splatted[0], rows);
      atomicMax(&splatted[1], 1u);
    }
    waitingFrom = atomicAdd(&splatted[2], atomicLoad(&waiting));
  }
  let listFrom = workgroupUniformLoad(&waitingFrom);
  if (candidate) { candidates[listFrom + slot] = row; }
}
@compute @workgroup_size(1) fn sizes() {
  dispatch[0] = (atomicLoad(&splatted[2]) + ${BLOCK - 1}u) / ${BLOCK}u;
  dispatch[1] = 1u;
  dispatch[2] = 1u;
}
@compute @workgroup_size(${BLOCK}) fn owner(@builtin(local_invocation_index) lane: u32,
    @builtin(workgroup_id) at: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let row = splatRowAt(lane, at, groups);
  if (row >= batch.count) { return; }
  let shape = atomWhole(row);
  if (splats(shape)) { splatRow(row, shape, true); }
}
`;

/**
 * Which pixels hold more than one atom among their samples: listed in `mixed` after its count, one thread a pixel.
 * The resolve shades every other pixel once, and these sample by sample.
 */
export const classifyShader = /* wgsl */ `
struct Frame { projection: mat4x4f, pixel: vec2f, size: vec2f, origin: vec2f, extent: vec2f };
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> samples: array<u32>;
@group(0) @binding(2) var<storage, read_write> mixed: array<atomic<u32>>;
@compute @workgroup_size(16, 16) fn classify(@builtin(global_invocation_id) at: vec3u) {
  if (f32(at.x) >= frame.size.x || f32(at.y) >= frame.size.y) { return; }
  let pixel = at.y * u32(frame.size.x) + at.x;
  var owner = 0u;
  for (var s = 0u; s < 4u; s += 1u) {
    let id = samples[pixel * 4u + s];
    if (id == 0u) { continue; }
    if (owner == 0u) { owner = id; } else if (id != owner) {
      atomicStore(&mixed[1u + atomicAdd(&mixed[0], 1u)], pixel);
      return;
    }
  }
}
`;

/**
 * The resolve, per splatted mesh, its samples' owners bound as the draw's list. One triangle over the frame shades a
 * pixel all of whose owned samples are one of its rows once, at the pixel's centre as that atom's fragment is, with the
 * same depth, into those samples; a point at each pixel `classifyShader` listed shades it sample by sample.
 */
export const resolveShader = (subpixels: number): string => DRAW + positionsAt(7) + common(subpixels) + /* wgsl */ `
@group(0) @binding(5) var<storage, read> mixed: array<u32>;
@vertex fn wholeVertex(@builtin(vertex_index) vertex: u32) -> @builtin(position) vec4f {
  return vec4f(f32((vertex << 1u) & 2u) * 2.0 - 1.0, f32(vertex & 2u) * 2.0 - 1.0, 0.0, 1.0);
}
@vertex fn mixedVertex(@builtin(vertex_index) vertex: u32) -> @builtin(position) vec4f {
  let pixel = mixed[1u + vertex];
  let width = u32(frame.size.x);
  let centre = vec2f(f32(pixel % width), f32(pixel / width)) + 0.5;
  return vec4f(centre.x / frame.size.x * 2.0 - 1.0, 1.0 - centre.y / frame.size.y * 2.0, 0.0, 1.0);
}
struct Resolved { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 };
struct Covered { @location(0) color: vec4f, @builtin(frag_depth) depth: f32, @builtin(sample_mask) mask: u32 };
fn shaded(pixel: vec2i, row: u32) -> Resolved {
  let hit = hitAt(pixel, atomWhole(row));
  let slot = row * ${ATOM_TEXELS}u;
  let looks = rows[slot + 1u]; let shade = rows[slot + 2u];
  let alpha = shade.x * shownPresenceOf(siteAt(rows[slot].x));
  let lit = pigment(looks.yzw) * lambert(hit.normal);
  return Resolved(vec4f(veiled(fogged(lit, -hit.at.z), shade.y), alpha * group.opacity), hit.depth);
}
fn ours(id: u32) -> bool { return id > group.splatBase && id <= group.splatEnd; }
@fragment fn wholeFragment(@builtin(position) position: vec4f) -> Covered {
  let pixel = vec2i(floor(position.xy));
  let first = (u32(pixel.y) * u32(frame.size.x) + u32(pixel.x)) * 4u;
  var owner = 0u;
  var mask = 0u;
  for (var s = 0u; s < 4u; s += 1u) {
    let id = list[first + s];
    if (id == 0u) { continue; }
    if (owner == 0u) { owner = id; }
    if (id != owner) { discard; }
    mask |= 1u << s;
  }
  if (!ours(owner)) { discard; }
  let lit = shaded(pixel, owner - group.splatBase - 1u);
  return Covered(lit.color, lit.depth, mask);
}
@fragment fn sampleFragment(@builtin(position) position: vec4f, @builtin(sample_index) sample: u32) -> Resolved {
  let pixel = vec2i(floor(position.xy));
  let id = list[(u32(pixel.y) * u32(frame.size.x) + u32(pixel.x)) * 4u + sample];
  if (!ours(id)) { discard; }
  return shaded(pixel, id - group.splatBase - 1u);
}
`;
