/**
 * The points path's WGSL that every pass shares, and the passes that put a scene's columns on the card
 * (`spec/rendering/webgpu.md`, "The points path").
 *
 * A point is one atom the scene draws: a site at its place in the box, or an atom that completes a bond leaving it.
 * On the card a point lives at its slot: the points sorted by the 8 Å tile they stand in, so a tile's points are one
 * run (`tiles[t]`: first slot and count). `pos` holds three f32 a slot, `el` one element byte a slot, four to a word.
 *
 * The frame's and the mesh's uniforms (`Frame`, `Group`) are the drawer's own, bound at 0 and 1 as every other draw
 * binds them (`gpu/shaders.ts`); the camera's arithmetic (`VIEW`) and the light (`LIGHTING`) are the atoms' own.
 */
import { FRAME_GROUP, LIGHTING, VIEW, viewFor } from "../gpu/shaders";

/** Elements a points scene may hold: four bits of a pixel's word name one. */
export const MOST_ELEMENTS = 16;
/** A tile's edge, in ångström. */
export const TILE = 8;
/** Bytes of the `Points` uniform. */
export const POINTS_BYTES = 512;

/** The points path's own uniforms, written each frame by `points/frame.ts` `writePoints`. */
export const POINTS = /* wgsl */ `
struct Points {
  // Each element's colour and radius in ångström.
  elements: array<vec4f, ${MOST_ELEMENTS}>,
  // The tile grid in the mesh's space: its low corner and the tile's edge; tiles along each axis and in all.
  lower: vec3f, edge: f32,
  across: vec3u, tiles: u32,
  // The six planes of the frustum (or of a tile of the picture) in view space, inside where dot(n, p) + d >= 0.
  planes: array<vec4f, 6>,
  // The cut plane in the mesh's space: its normal and offset, and whether there is one.
  cut: vec4f,
  cutOn: u32, points: u32, coverage: u32, sticks: u32,
  // The largest radius an atom is splatted at, in device pixels; the size rule's atoms and sticks; the largest radius.
  pointPx: f32, hideAtom: f32, hideStick: f32, largest: f32,
  stickRadius: f32, stretched: f32, ortho: f32, scale: f32,
  // A played run (\`points/frames.ts\`): the weights of the four frames the picture reads, before, from, to and after,
  // where each one's integers and tiles start in \`frames\` (u32 words), whether any is read, and where the quads'
  // list starts in \`lists\` (after the tiles').
  weights: vec4f,
  frameAt: vec4u,
  tilesAt: vec4u,
  moving: u32, quadBase: u32, spare0: u32, spare1: u32,
};
`;

/** The words and colours a pixel is made of. */
export const WORDS = /* wgsl */ `
const DEPTH_STEPS = 1048575.0;
// A pixel's word: its nearest point's depth in 20 bits, nearest largest, then four bits of element and a byte of light
// (a point) or of coverage (an atom under the size rule). Zero is a pixel no point reached.
fn depthBits(d: f32) -> u32 { return 0xfffffu - u32(round(clamp(d, 0.0, 1.0) * DEPTH_STEPS)); }
fn wordOf(d: f32, e: u32, byte: f32) -> u32 { return (depthBits(d) << 12u) | (e << 8u) | u32(round(clamp(byte, 0.0, 1.0) * 255.0)); }
fn depthOfWord(w: u32) -> f32 { return f32(0xfffffu - (w >> 12u)) / DEPTH_STEPS; }
fn elementOfWord(w: u32) -> u32 { return (w >> 8u) & 15u; }
fn byteOfWord(w: u32) -> f32 { return f32(w & 255u) / 255.0; }
`;

/** Where a point stands: at rest from \`pos\`, in a played run from the frames the picture weighs. */
const PLACES = (stationary: string) => /* wgsl */ `
fn restOf(slot: u32) -> vec3f { return vec3f(pos[3u * slot], pos[3u * slot + 1u], pos[3u * slot + 2u]); }
// A packed frame's integer \`at\` (u16 index into \`frames\`).
fn packedAt(at: u32) -> f32 { return f32((frames[at >> 1u] >> ((at & 1u) * 16u)) & 0xffffu); }
fn floatAt(at: u32) -> f32 { return bitcast<f32>(frames[at]); }
// gpu/unpack.ts's decode of a packed frame, \`origin + q * (span / 65535)\`, for each frame the picture weighs, weighed
// as the curve weighs four frames (gl/imposters.ts SAMPLE): the site's place in the groups' order and its tile are
// \`motion[slot]\`.
fn placeOf(slot: u32) -> vec3f {
  if (${stationary}) { return restOf(slot); }
  let m = motion[slot];
  var sum = vec3f(0.0);
  for (var k = 0u; k < 4u; k += 1u) {
    let w = points.weights[k];
    if (w == 0.0) { continue; }
    let at = points.frameAt[k] * 2u + m.x * 3u;
    let q = vec3f(packedAt(at), packedAt(at + 1u), packedAt(at + 2u));
    let t = points.tilesAt[k] + m.y * 8u;
    let origin = vec3f(floatAt(t), floatAt(t + 1u), floatAt(t + 2u));
    let span = vec3f(floatAt(t + 4u), floatAt(t + 5u), floatAt(t + 6u));
    sum += w * (origin + q * (span / 65535.0));
  }
  return sum;
}
fn radiusOf(e: u32) -> f32 { return points.elements[e].w; }
fn colourOf(e: u32) -> vec3f { return points.elements[e].xyz; }
fn isCut(p: vec3f) -> bool { return points.cutOn == 1u && dot(p, points.cut.xyz) - points.cut.w > 1e-9; }
fn tileOf(p: vec3f) -> u32 {
  let cell = vec3u(clamp(floor((p - points.lower) / points.edge), vec3f(0.0), vec3f(points.across - 1u)));
  return (cell.z * points.across.y + cell.y) * points.across.x + cell.x;
}
fn insideFrustum(view: vec3f, reach: f32) -> bool {
  for (var plane = 0u; plane < 6u; plane += 1u) {
    if (dot(points.planes[plane].xyz, view) + points.planes[plane].w < -reach) { return false; }
  }
  return true;
}
`;

/** What element a point is, one byte a slot in \`el\`, four to a word. */
const SLOTS = (stationary: string): string => PLACES(stationary) + /* wgsl */ `
fn elementOf(slot: u32) -> u32 { return (el[slot >> 2u] >> ((slot & 3u) * 8u)) & 255u; }
`;

/** Bindings and declarations for a pass that reads the frame, the mesh and the points' uniforms at 0, 1 and 2. */
const headFor = (view: string): string => FRAME_GROUP + /* wgsl */ `
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<uniform> group: Group;
@group(0) @binding(2) var<uniform> points: Points;
` + POINTS + view + LIGHTING + WORDS;

export const HEAD = headFor(VIEW);
/** Perspective helpers can fold without changing the original orthographic module. */
export const PERSPECTIVE_HEAD = headFor(viewFor("true"));

/**
 * The slots' storage, read-only: positions at 3 and elements at 4, and a played run's frames and each slot's motion
 * (its place in the groups' order, its tile) at `framesAt` and `framesAt + 1`.
 */
export const readSlots = (framesAt: number, stationary = "points.moving == 0u"): string => /* wgsl */ `
@group(0) @binding(3) var<storage, read> pos: array<f32>;
@group(0) @binding(4) var<storage, read> el: array<u32>;
@group(0) @binding(${framesAt}) var<storage, read> frames: array<u32>;
@group(0) @binding(${framesAt + 1}) var<storage, read> motion: array<vec2u>;
` + SLOTS(stationary);

/** As \`readSlots\` without the elements: positions at 3 and a played run's frames and motion at \`framesAt\` and after. */
export const readPlaces = (framesAt: number, stationary = "points.moving == 0u"): string => /* wgsl */ `
@group(0) @binding(3) var<storage, read> pos: array<f32>;
@group(0) @binding(${framesAt}) var<storage, read> frames: array<u32>;
@group(0) @binding(${framesAt + 1}) var<storage, read> motion: array<vec2u>;
` + PLACES(stationary);

/**
 * Putting the points on the card in tile order: `relocate` places the sites whose box image is not the stored cell's;
 * `count` counts each tile's points; `scatter` writes each point to its slot, `firsts[t]` on, and where it went.
 * `input` holds three f32 a point in point order, `inputEl` its element byte.
 */
export const BUILD = POINTS + /* wgsl */ `
@group(0) @binding(0) var<uniform> points: Points;
@group(0) @binding(1) var<storage, read_write> input: array<f32>;
@group(0) @binding(2) var<storage, read> inputEl: array<u32>;
@group(0) @binding(3) var<storage, read_write> counts: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read> firsts: array<u32>;
@group(0) @binding(5) var<storage, read_write> pos: array<f32>;
@group(0) @binding(6) var<storage, read_write> el: array<atomic<u32>>;
@group(0) @binding(7) var<storage, read_write> slotOf: array<u32>;
@group(0) @binding(8) var<storage, read> moved: array<vec4f>;
` + /* wgsl */ `
fn tileOf(p: vec3f) -> u32 {
  let cell = vec3u(clamp(floor((p - points.lower) / points.edge), vec3f(0.0), vec3f(points.across - 1u)));
  return (cell.z * points.across.y + cell.y) * points.across.x + cell.x;
}
fn pointAt(id: vec3u, groups: vec3u) -> u32 { return id.x + id.y * groups.x * 64u; }
fn inputAt(i: u32) -> vec3f { return vec3f(input[3u * i], input[3u * i + 1u], input[3u * i + 2u]); }
@compute @workgroup_size(64) fn relocate(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let i = pointAt(id, groups);
  if (i >= arrayLength(&moved)) { return; }
  let place = moved[i];
  let site = bitcast<u32>(place.w);
  input[3u * site] = place.x; input[3u * site + 1u] = place.y; input[3u * site + 2u] = place.z;
}
@compute @workgroup_size(64) fn count(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let i = pointAt(id, groups);
  if (i >= points.points) { return; }
  atomicAdd(&counts[tileOf(inputAt(i))], 1u);
}
@compute @workgroup_size(64) fn scatter(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let i = pointAt(id, groups);
  if (i >= points.points) { return; }
  let p = inputAt(i);
  let tile = tileOf(p);
  let slot = firsts[tile] + atomicAdd(&counts[tile], 1u);
  pos[3u * slot] = p.x; pos[3u * slot + 1u] = p.y; pos[3u * slot + 2u] = p.z;
  let e = (inputEl[i >> 2u] >> ((i & 3u) * 8u)) & 255u;
  atomicOr(&el[slot >> 2u], e << ((slot & 3u) * 8u));
  slotOf[i] = slot;
}
`;

/**
 * The motion map of a played run (`points/build.ts`): `input`, its positions done with, holds two u32 a point, the
 * point's place in the groups' order and its tile, written to the point's slot (`slotOf`).
 */
export const MOVE_MOTION = POINTS + /* wgsl */ `
@group(0) @binding(0) var<uniform> points: Points;
@group(0) @binding(1) var<storage, read> input: array<u32>;
@group(0) @binding(2) var<storage, read> slotOf: array<u32>;
@group(0) @binding(3) var<storage, read_write> slotMotion: array<vec2u>;
@compute @workgroup_size(64) fn moveMotion(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let i = id.x + id.y * groups.x * 64u;
  if (i >= points.points) { return; }
  slotMotion[slotOf[i]] = vec2u(input[2u * i], input[2u * i + 1u]);
}
`;
