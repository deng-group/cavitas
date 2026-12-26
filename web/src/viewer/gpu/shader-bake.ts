import { OCCLUSION_STEPS, SOLID_SPREAD } from "../surface-shading";

/** The farthest a clear block is measured, in cubes either way from its middle: one less than a power of two, for the search that halves it. */
const FARTHEST = 31;
/** What one stands for in the walls' slopes: about the steepest a field smoothed as the region fields are rises from one sample to the next. */
export const BAKED_STEEPEST = 0.4;

/**
 * The passes that make one field of whatever a picture draws, and what the march reads of it (`region-bake.ts`).
 *
 * `classify`, `sweep` and `reachOut` find how far from every cube the surface can come over a whole step of a run; `blend` writes the field as it stands now, `cubes` the march's texel a cube (`../field-cubes.ts` says what it holds) and `walls` what a wall is shaded by at each sample (`../field-walls.ts`).
 */
export const BAKE = /* wgsl */ `
struct Bake {
  // The field's samples along its texture's axes, and how many cubes the walls may stand off from where the fields put them.
  size: vec3i, margin: i32,
  // The step's four frames, and how far past the two it lies between their curve may overshoot, over the difference.
  weights: vec4f,
  moveScale: vec3f, overshoot: f32,
  toFrac: mat3x3f,
  // kind: one field, a step's four frames, or two fields mixed.
  kind: u32, mixing: f32, channels: u32, spare: u32,
};
// The axis a sweep runs along.
override AXIS: u32 = 0u;
@group(0) @binding(0) var<uniform> bake: Bake;
@group(0) @binding(1) var first: texture_3d<f32>;
@group(0) @binding(2) var second: texture_3d<f32>;
@group(0) @binding(3) var warp: texture_3d<f32>;
@group(0) @binding(4) var linear: sampler;
@group(0) @binding(5) var<storage, read> near: array<u32>;
@group(0) @binding(6) var<storage, read_write> nearer: array<u32>;
@group(0) @binding(7) var<storage, read_write> reach: array<vec2u>;
@group(0) @binding(8) var fieldOut: texture_storage_3d<rgba8unorm, write>;
@group(0) @binding(9) var field: texture_3d<f32>;
@group(0) @binding(10) var cubesOut: texture_storage_3d<rg32uint, write>;
@group(0) @binding(11) var wallsOut: texture_storage_3d<rgba8snorm, write>;
const LEVEL = 0.5;
const STEP = 1u;
const MIXED = 2u;
const INSIDE = 256u;
const FAR = ${FARTHEST + 1}u;
fn wrapped(at: vec3i) -> vec3i { return ((at % bake.size) + bake.size) % bake.size; }
fn indexOf(at: vec3i) -> u32 { return u32((at.z * bake.size.y + at.y) * bake.size.x + at.x); }
// A cube's corner: bits 0, 1 and 2 are a step along texture z, y and x, the fractional axes' order.
fn corner(bits: u32) -> vec3i { return vec3i(i32((bits >> 2u) & 1u), i32((bits >> 1u) & 1u), i32(bits & 1u)); }

// The least and the most the field is at a sample over the whole step.
fn spanAt(at: vec3i) -> vec2f {
  let one = textureLoad(first, at, 0);
  if (bake.kind == STEP) {
    // A curve through four frames passes the higher of the two it lies between by no more than its overshoot of what the outer two fall short of it.
    let low = min(one.y, one.z);
    let high = max(one.y, one.z);
    return vec2f(low - bake.overshoot * (max(0.0, one.x - low) + max(0.0, one.w - low)), high + bake.overshoot * (max(0.0, high - one.x) + max(0.0, high - one.w)));
  }
  if (bake.kind == MIXED) {
    let other = textureSampleLevel(second, linear, (vec3f(at) + 0.5) / vec3f(bake.size), 0.0).r;
    return vec2f(min(one.r, other), max(one.r, other));
  }
  return vec2f(one.r);
}
@compute @workgroup_size(4, 4, 4) fn classify(@builtin(global_invocation_id) id: vec3u) {
  let at = vec3i(id);
  if (any(at >= bake.size)) { return; }
  var low = 1e9;
  var high = -1e9;
  for (var bits = 0u; bits < 8u; bits++) {
    let span = spanAt(wrapped(at + corner(bits)));
    low = min(low, span.x);
    high = max(high, span.y);
  }
  // Half a byte short of the level: what is written below is rounded to one.
  let outside = high < LEVEL - 0.002;
  let inside = low > LEVEL + 0.002;
  nearer[indexOf(at)] = select(0u, FAR, outside || inside) | select(0u, INSIDE, inside);
}

// The distance to the nearest cube the surface may pass through, the longest of its three axes, an axis a pass.
@compute @workgroup_size(4, 4, 4) fn sweep(@builtin(global_invocation_id) id: vec3u) {
  let at = vec3i(id);
  if (any(at >= bake.size)) { return; }
  let own = near[indexOf(at)];
  var best = own & 255u;
  let along = select(vec3i(0), vec3i(1), vec3u(AXIS) == vec3u(0u, 1u, 2u));
  let half = u32(dot(bake.size, along)) / 2u;
  for (var k = 1u; k < best && k <= half; k++) {
    let ahead = near[indexOf(wrapped(at + along * i32(k)))] & 255u;
    let behind = near[indexOf(wrapped(at - along * i32(k)))] & 255u;
    best = min(best, max(k, min(ahead, behind)));
  }
  nearer[indexOf(at)] = best | (own & INSIDE);
}

// How many cubes about this one, every way, the surface cannot come to; less than nothing where it may pass through it.
fn clearAbout(at: vec3i) -> i32 { return i32(near[indexOf(at)] & 255u) - 1 - bake.margin; }
@compute @workgroup_size(4, 4, 4) fn reachOut(@builtin(global_invocation_id) id: vec3u) {
  let at = vec3i(id);
  if (any(at >= bake.size)) { return; }
  let index = indexOf(at);
  let about = clearAbout(at);
  if (about < 0) { reach[index] = vec2u(0u); return; }
  let side = select(0u, 128u, (near[index] & INSIDE) != 0u);
  var words = vec2u(0u);
  for (var bits = 0u; bits < 8u; bits++) {
    // The longest block one way is the largest clear one about a cube further along its diagonal that still holds this one. What is clear about a cube grows by one a cube at most, so once a cube along falls short every one after it does, and halving finds the last that does not.
    let way = corner(bits) * 2 - 1;
    var k = 0;
    for (var more = ${(FARTHEST + 1) / 2}; more > 0; more /= 2) {
      if (clearAbout(wrapped(at + way * (k + more))) >= k + more) { k += more; }
    }
    words[bits >> 2u] |= (u32(max(about, 2 * k) + 1) | side) << (8u * (bits & 3u));
  }
  reach[index] = words;
}

fn moveAt(f: vec3f) -> vec3f { return (textureSampleLevel(warp, linear, f, 0.0).rgb * 255.0 - 128.0) * bake.moveScale; }
@compute @workgroup_size(4, 4, 4) fn blend(@builtin(global_invocation_id) id: vec3u) {
  let at = vec3i(id);
  if (any(at >= bake.size)) { return; }
  var f = (vec3f(at) + 0.5) / vec3f(bake.size);
  // Where the framework carries the walls, what stands here now is what stood where this point was; the warp's axes are the texture's, its moves the cell's.
  if (dot(bake.moveScale, vec3f(1.0)) > 0.0) { f -= moveAt(f - moveAt(f).zyx).zyx; }
  let one = textureSampleLevel(first, linear, f, 0.0);
  var value = one.r;
  if (bake.kind == STEP) { value = clamp(dot(one, bake.weights), 0.0, 1.0); }
  if (bake.kind == MIXED) { value = mix(one.r, textureSampleLevel(second, linear, f, 0.0).r, bake.mixing); }
  textureStore(fieldOut, at, vec4f(value, 0.0, 0.0, 1.0));
}

const TOPS = 0x80808080u;
@compute @workgroup_size(4, 4, 4) fn cubes(@builtin(global_invocation_id) id: vec3u) {
  let at = vec3i(id);
  if (any(at >= bake.size)) { return; }
  var words = reach[indexOf(at)];
  if (all(words == vec2u(0u))) {
    for (var bits = 0u; bits < 8u; bits++) {
      words[bits >> 2u] |= u32(round(textureLoad(field, wrapped(at + corner(bits)), 0).r * 255.0)) << (8u * (bits & 3u));
    }
    // A cube the surface might have passed through and does not now: its own block, on the side it is.
    if (((words.x | words.y) & TOPS) == 0u) { words = vec2u(0x01010101u); }
    else if ((words.x & words.y & TOPS) == TOPS) { words = vec2u(0x81818181u); }
  }
  textureStore(cubesOut, at, vec4u(words, 0u, 0u));
}

// Whether every cube within two of this one is clear: no wall is shaded from its samples.
fn wellClear(words: vec2u) -> bool {
  let far = words & vec2u(0x7c7c7c7cu);
  return all(((far - vec2u(0x01010101u)) & ~far & vec2u(TOPS)) == vec2u(0u));
}
fn solidAt(f: vec3f) -> f32 {
  let solid = smoothstep(LEVEL - ${SOLID_SPREAD}, LEVEL + ${SOLID_SPREAD}, textureSampleLevel(field, linear, f.zyx, 0.0).r);
  return select(solid, 1.0 - solid, bake.channels != 0u);
}
@compute @workgroup_size(4, 4, 4) fn walls(@builtin(global_invocation_id) id: vec3u) {
  let at = vec3i(id);
  if (any(at >= bake.size)) { return; }
  let size = vec3f(bake.size);
  if (wellClear(reach[indexOf(at)])) { textureStore(wallsOut, at, vec4f(0.0)); return; }
  // The difference of the neighbours either side, smoothed across the other two axes: eight filtered reads, each the mean of a cube's corners about this sample.
  var slope = vec3f(0.0);
  for (var bits = 0u; bits < 8u; bits++) {
    let to = corner(bits);
    slope += (vec3f(to) * 2.0 - 1.0) * textureSampleLevel(field, linear, vec3f(at + to) / size, 0.0).r;
  }
  slope *= 0.25;
  let across = (slope * size).zyx;
  let rise = transpose(bake.toFrac) * across;
  let steep = length(rise);
  var enclosed = 0.0;
  if (steep > 1e-6) {
    // One step along the slope to where the field is at the level, which is where a ray meets the wall, then out along its normal.
    let spacings = steep / max(length(slope), 1e-9);
    let off = clamp((LEVEL - textureLoad(field, at, 0).r) / steep * spacings, -1.75, 1.75) / spacings;
    let way = bake.toFrac * (rise / steep);
    let side = select(-1.0, 1.0, bake.channels != 0u);
    let here = ((vec3f(at) + 0.5) / size).zyx;
${OCCLUSION_STEPS.map(([distance, weight]) => `    enclosed += ${weight.toFixed(4)} * solidAt(here + way * (off + side * ${distance.toFixed(2)}));`).join("\n")}
  }
  textureStore(wallsOut, at, vec4f(slope / ${BAKED_STEEPEST}, enclosed));
}
`;
