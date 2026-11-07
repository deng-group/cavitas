/**
 * A points frame's passes (`spec/rendering/webgpu.md`, "The points path"):
 *
 * - `classify`, a lane a tile: the tiles that hold points, stand in the frustum (their sphere, grown by the largest
 *   radius) and are not wholly past the cut plane, listed;
 * - `args`: the splat's dispatch for that many tiles;
 * - `splat`, a workgroup a listed tile, a lane a point: a point the size rule draws at `pointPx` or less is laid into
 *   `words` at every pixel whose centre its sphere covers, the nearest kept by `atomicMax`; a larger one is listed for
 *   a quad; one under the size rule lays one coverage word at its centre's pixel;
 * - in the frame's render pass, `resolve` (a triangle over the frame) shades each pixel's point once, writing its
 *   colour and depth to all of the pixel's samples; `atom` draws the listed quads; `cover` lays the coverage over
 *   whatever stands behind it.
 *
 * Every hit is solved as `atomFragment` solves it: at the centre of its pixel, beside the atom, lit, pigmented, fogged
 * and veiled the same way, its depth on WebGPU's scale (`depthOf`).
 */
import { PERSPECTIVE_HEAD, HEAD, readSlots } from "./wgsl";
import { LOCAL_WORD_WRITE, WORD_WRITE } from "./wgsl-word";
import { TILE_WORK } from "./wgsl-workgroups";
import { SPLAT_MODES, SPLAT_POINT } from "./wgsl-splat";

/**
 * What a frame counts, one buffer: tiles, quads and sticks listed; then the splat's dispatch (from byte 16), the quads'
 * draw (from 32) and the sticks' draw (from 48), written by `args` and `drawArgs`.
 */
export const COUNTERS = /* wgsl */ `
struct Counters {
  tiles: atomic<u32>, quads: atomic<u32>, sticks: atomic<u32>, wordAttempts: atomic<u32>,
  dispatchX: u32, dispatchY: u32, dispatchZ: u32, wordUpdates: atomic<u32>,
  quadVertices: u32, quadInstances: u32, quadFirst: u32, quadFirstInstance: u32,
  stickVertices: u32, stickInstances: u32, stickFirst: u32, stickFirstInstance: u32,
};
`;
/** Bytes of `Counters`, and where its indirect arguments start. */
export const COUNTER_BYTES = 64;
export const DISPATCH_AT = 16;
export const QUADS_AT = 32;
export const STICKS_AT = 48;

const PIXELS = /* wgsl */ `
// Picture pixels to view space at a pixel's centre, as centreOf and rayOf in gpu/shaders.ts.
fn ndcOf(pixel: vec2f) -> vec2f { return vec2f(pixel.x / frame.size.x * 2.0 - 1.0, 1.0 - pixel.y / frame.size.y * 2.0); }
fn besideOrtho(pixel: vec2f) -> vec2f {
  let P = frame.projection; let ndc = ndcOf(pixel);
  return vec2f((ndc.x - P[3][0]) / P[0][0], (ndc.y - P[3][1]) / P[1][1]);
}
fn rayThrough(pixel: vec2f) -> vec3f {
  let P = frame.projection; let ndc = ndcOf(pixel);
  return normalize(vec3f((ndc.x + P[2][0]) / P[0][0], (ndc.y + P[2][1]) / P[1][1], -1.0));
}
// Where a view point lands in the picture's pixels, y down.
fn pictureAt(view: vec3f) -> vec2f {
  let clip = frame.projection * vec4f(view, 1.0);
  let ndc = clip.xy / clip.w;
  return vec2f((ndc.x * 0.5 + 0.5) * frame.size.x, (0.5 - ndc.y * 0.5) * frame.size.y);
}
// The hit of the ray through a pixel's centre on the sphere at view point c of radius r: the view point, or w < 0.
fn hitAt(pixel: vec2f, c: vec3f, r: f32) -> vec4f {
  if (!isPerspective()) {
    let aside = besideOrtho(pixel) - c.xy;
    let root = r * r - dot(aside, aside);
    if (root < 0.0) { return vec4f(0.0, 0.0, 0.0, -1.0); }
    return vec4f(besideOrtho(pixel), c.z + sqrt(root), 1.0);
  }
  let ray = rayThrough(pixel);
  let beside = ray * dot(c, ray);
  let aside = beside - c;
  let root = r * r - dot(aside, aside);
  if (root < 0.0) { return vec4f(0.0, 0.0, 0.0, -1.0); }
  return vec4f(beside - ray * sqrt(root), 1.0);
}
`;

/** classify, args and splat. */
const framePasses = (head: string, words = WORD_WRITE): string => head + SPLAT_MODES + TILE_WORK + readSlots(9, "!movingFrames()") + COUNTERS + PIXELS + words + /* wgsl */ `
@group(0) @binding(5) var<storage, read> tiles: array<vec2u>;
@group(0) @binding(6) var<storage, read_write> counters: Counters;
// The tiles listed this frame, then from \`points.quadBase\` the atoms listed for quads: one buffer, so a pass stays
// within eight storage buffers.
@group(0) @binding(7) var<storage, read_write> lists: array<u32>;
// Two words a pixel of the tile drawn: the nearest point's, then the nearest coverage's.
@group(0) @binding(8) var<storage, read_write> pixels: array<atomic<u32>>;

// How far a sphere of radius r in the mesh's space reaches in view space: the mesh's own scale, at most.
fn viewReach(r: f32) -> f32 { return r * points.scale; }

@compute @workgroup_size(64) fn classify(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let t = id.x + id.y * groups.x * 64u;
  if (t >= points.tiles || tiles[t].y == 0u) { return; }
  // In a played run a tile's atoms have moved from where its box was laid: every tile is listed, and each atom is
  // tested against the frustum and the cut where the frame puts it.
  if (movingFrames()) {
    lists[atomicAdd(&counters.tiles, 1u)] = t;
    return;
  }
  let across = points.across;
  let cell = vec3f(f32(t % across.x), f32((t / across.x) % across.y), f32(t / (across.x * across.y)));
  let centre = points.lower + (cell + 0.5) * points.edge;
  let reach = points.edge * 0.8660254 + points.largest;
  if (points.cutOn == 1u && dot(centre, points.cut.xyz) - points.cut.w > reach) { return; }
  let view = (group.modelView * vec4f(centre, 1.0)).xyz;
  let bound = viewReach(reach);
  var whollyInside = true;
  for (var plane = 0u; plane < 6u; plane += 1u) {
    let distance = dot(points.planes[plane].xyz, view) + points.planes[plane].w;
    if (distance < -bound) { return; }
    if (distance < bound) { whollyInside = false; }
  }
  lists[atomicAdd(&counters.tiles, 1u)] = t | select(0u, TILE_INSIDE, whollyInside);
}

@compute @workgroup_size(1) fn args() {
  let shape = tileDispatch(atomicLoad(&counters.tiles));
  counters.dispatchX = shape.x; counters.dispatchY = shape.y; counters.dispatchZ = shape.z;
}
@compute @workgroup_size(1) fn drawArgs() {
  counters.quadVertices = 4u; counters.quadInstances = atomicLoad(&counters.quads);
  counters.stickVertices = 4u; counters.stickInstances = atomicLoad(&counters.sticks);
}
// The splat has finished using these words. Both hiding kernels bind counters read-only, so the same
// buffer can supply their indirect dispatch without a copy or CPU readback. Zero quads launches no lanes.
@compute @workgroup_size(1) fn occlusionArgs() {
  counters.dispatchX = min((atomicLoad(&counters.quads) + 63u) / 64u, 4096u);
  counters.dispatchY = 1u; counters.dispatchZ = 1u;
}

// The tile's extent in the picture, the words' own pixels.
fn wordAt(pixel: vec2i) -> u32 {
  let local = vec2u(pixel - vec2i(frame.origin));
  return local.y * u32(frame.extent.x) + local.x;
}

` + SPLAT_POINT + /* wgsl */ `

// Slots a workgroup visits in order on a frame proved wholly inside the frustum (frame.ts), or 0 for a workgroup a
// batch of listed tiles. The same slots meet the same arithmetic either way.
override LINEAR_CHUNK: u32 = 0u;
fn splatTile(i: u32, lane: u32, stride: u32) {
  if (i >= atomicLoad(&counters.tiles)) { return; }
  let listed = lists[i];
  let tile = tiles[listed & ~TILE_INSIDE];
  let whollyInside = !movingFrames() && (listed & TILE_INSIDE) != 0u;
  for (var k = lane; k < tile.y; k += stride) { splatSlot(tile.x + k, whollyInside); }
}
fn splatSlot(slot: u32, whollyInside: bool) {
  let p = placeOf(slot);
  if (isCut(p)) { return; }
  let e = elementOf(slot);
  let r = radiusOf(e);
  let c = (group.modelView * vec4f(p, 1.0)).xyz;
  let pixel = pixelAt(c.z);
  if (perspectiveCamera() && -c.z - r < 0.0) { return; }
  if (!whollyInside && !insideFrustum(c, viewReach(r))) { return; }
  let px = r / pixel;
  if (!QUADS_ONLY && px < points.hideAtom) {
    if (points.coverage == 0u) { return; }
    var front = vec3f(0.0, 0.0, 1.0);
    if (perspectiveCamera()) { front = normalize(-c); }
    let d = depthOf(c + front * r);
    let centre = pictureAt(c);
    let at = vec2i(floor(centre));
    if (d < 0.0 || d > 1.0 || any(at < vec2i(frame.origin)) || any(at >= vec2i(frame.origin + frame.extent))) { return; }
    storeWord(2u * wordAt(at) + 1u, wordOf(d, e, 3.14159265 * px * px * group.opacity));
    return;
  }
  if (QUADS_ONLY || (!SPLATS_ONLY && px > points.pointPx)) {
    lists[points.quadBase + atomicAdd(&counters.quads, 1u)] = slot;
    return;
  }
  var reach = px;
  if (perspectiveCamera()) { reach = px * sphereHalf(c, r) + 1.0; }
  splatPoint(c, r, e, reach);
}
@compute @workgroup_size(64) fn splat(@builtin(workgroup_id) wg: vec3u, @builtin(num_workgroups) groups: vec3u,
    @builtin(local_invocation_index) lane: u32) {
  // Entry-point barriers are uniform even when a tile is empty, partial or outside dispatch bounds.
  if (LINEAR_CHUNK > 0u) {
    let first = (wg.x + wg.y * groups.x) * LINEAR_CHUNK;
    let end = min(first + LINEAR_CHUNK, points.points);
    for (var slot = first + lane; slot < end; slot += 64u) { splatSlot(slot, true); }
  } else {
    let work = tileWork(wg, groups, lane);
    splatTile(work.x, work.y, work.z);
  }
  flushWords(lane);
  if (BOUND_AUDIT && boundMisses > 0u) { atomicAdd(&counters.wordAttempts, boundMisses); }
  if (WORD_STATS) {
    if (wordAttempts > 0u) { atomicAdd(&counters.wordAttempts, wordAttempts); }
    if (wordUpdates > 0u) { atomicAdd(&counters.wordUpdates, wordUpdates); }
  }
}
`;

export const FRAME_PASSES = framePasses(HEAD);
export const PERSPECTIVE_PASSES = framePasses(PERSPECTIVE_HEAD);
export const LOCAL_PASSES = framePasses(HEAD, LOCAL_WORD_WRITE);
export const PERSPECTIVE_LOCAL_PASSES = framePasses(PERSPECTIVE_HEAD, LOCAL_WORD_WRITE);

/** The render pass's points: the resolve, the quads, the coverage. Read-only bindings past 4. */
export const FRAME_DRAWS = HEAD + readSlots(7) + PIXELS + /* wgsl */ `
@group(0) @binding(5) var<storage, read> pixels: array<u32>;
@group(0) @binding(6) var<storage, read> lists: array<u32>;

struct Lit { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 };
struct Whole { @builtin(position) clip: vec4f };
@vertex fn frameVertex(@builtin(vertex_index) vertex: u32) -> Whole {
  let corner = vec2f(f32((vertex << 1u) & 2u), f32(vertex & 2u));
  return Whole(vec4f(corner * 2.0 - 1.0, 0.0, 1.0));
}
fn localWord(clip: vec4f) -> u32 {
  let local = vec2u(floor(clip.xy));
  return local.y * u32(frame.extent.x) + local.x;
}
// The view depth (distance in front of the camera) at a depth on WebGPU's scale: depthOf undone.
fn viewDepthAt(d: f32) -> f32 {
  let P = frame.projection;
  if (P[3][3] < 0.5) {
    let near = P[3][2] / (P[2][2] - 1.0);
    let far = P[3][2] / (P[2][2] + 1.0);
    return near + d * (far - near);
  }
  return -(((d - 0.5) * 2.0) - P[3][2]) / P[2][2];
}
@fragment fn resolveFragment(in: Whole) -> Lit {
  let word = pixels[2u * localWord(in.clip)];
  if (word == 0u) { discard; }
  let d = depthOfWord(word);
  let lit = pigment(colourOf(elementOfWord(word))) * (group.lightFloor + byteOfWord(word) * (1.0 - group.lightFloor));
  return Lit(vec4f(veiled(fogged(lit, viewDepthAt(d)), 0.0), group.opacity), d);
}
// gl/coverage.ts: the mean of the Lambert term over the disc a sphere presents, seen along toward.
fn discLight(toward: vec3f) -> f32 {
  let strength = length(group.lightDirection);
  let facing = clamp(dot(group.lightDirection, toward) / max(strength, 1e-6), -1.0, 1.0);
  let phase = acos(facing);
  return strength * (2.0 / 3.0) * (sin(phase) + (3.14159265 - phase) * facing) / 3.14159265;
}
@fragment fn coverFragment(in: Whole) -> Lit {
  let word = pixels[2u * localWord(in.clip) + 1u];
  if (word == 0u) { discard; }
  let d = depthOfWord(word);
  let toward = select(-rayThrough(pictureOf(in.clip)), vec3f(0.0, 0.0, 1.0), !isPerspective());
  let lit = colourOf(elementOfWord(word)) * (group.lightFloor + discLight(toward) * (1.0 - group.lightFloor));
  return Lit(vec4f(veiled(fogged(lit, viewDepthAt(d)), 0.0), byteOfWord(word)), d);
}

// A point drawn as a quad: atomVertex and atomFragment (gpu/shaders.ts) on a slot rather than a row.
const QUAD = array<vec2f, 4>(vec2f(-0.5, -0.5), vec2f(0.5, -0.5), vec2f(-0.5, 0.5), vec2f(0.5, 0.5));
struct AtomOut {
  @builtin(position) clip: vec4f,
  @location(0) centre: vec3f,
  @location(1) @interpolate(flat) element: u32,
};
@vertex fn atomVertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> AtomOut {
  let listed = lists[points.quadBase + instance];
  // Marked by cullAtoms (wgsl-occlude.ts): hidden behind the atoms in front of it, so its quad collapses.
  if ((listed & 0x80000000u) != 0u) { return AtomOut(vec4f(0.0, 0.0, 0.0, 1.0), vec3f(0.0), 0u); }
  let slot = listed;
  let e = elementOf(slot);
  let r = radiusOf(e);
  let centre = (group.modelView * vec4f(placeOf(slot), 1.0)).xyz;
  let view = vec4f(centre.xy + QUAD[vertex] * r * sphereHalf(centre, r) * 2.0, centre.z, 1.0);
  let clip = frame.projection * view;
  return AtomOut(onTile(vec4f(clip.xy, (clip.z + clip.w) * 0.5, clip.w)), centre, e);
}
@fragment fn atomFragment(in: AtomOut) -> Lit {
  let r = radiusOf(in.element);
  let pixel = pictureOf(in.clip);
  let ray = select(vec3f(0.0, 0.0, -1.0), rayThrough(pixel), isPerspective());
  let beside = select(vec3f(besideOrtho(pixel), in.centre.z), ray * dot(in.centre, ray), isPerspective());
  let aside = beside - in.centre;
  let root = r * r - dot(aside, aside);
  if (root < 0.0) { discard; }
  let hit = beside - ray * sqrt(root);
  let normal = (hit - in.centre) / r;
  let lit = pigment(colourOf(in.element)) * lambert(normal);
  return Lit(vec4f(veiled(fogged(lit, -hit.z), 0.0), group.opacity), depthOf(hit));
}
`;
