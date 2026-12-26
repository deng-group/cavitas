/**
 * The shared screen resolve of a marched surface (regions, channels, density surfaces): the program marches and shades a hit layer at half the picture's resolution along each axis; these passes list every 2 x 2 block of the picture whose four nearest layer pixels disagree (met or not, cut face or wall, surface keys, a depth jump, a line inked on the wall), march only those blocks at full resolution, packed side by side, and blend the rest.
 *
 * A program supplies, besides the producer contract of shader-surface.ts (traceSurfaceFrom, surfaceSample), resolveView(): its window on the picture (x, y, width, height), the layer's scale and extent (x: device pixels a layer pixel spans, y: the layer's row stride, zw: its extent), its march step in scene units, and the view depths its volume spans. A layer pixel's distance carries a line in its last bit; a marched pixel is two words, its colour and its packed distance with its two surface keys.
 */
export const RESOLVE_COMMON = /* wgsl */ `
struct ResolveView { window: vec4f, lowres: vec4f, step: f32, depthNear: f32, depthFar: f32 };
fn packedDistance(d: f32) -> u32 {
  let span = max(resolveView().depthFar - resolveView().depthNear, 1e-6);
  return max(1u, u32(round(clamp((abs(d) - resolveView().depthNear) / span, 0.0, 1.0) * 32767.0))) | select(0u, 32768u, d < 0.0);
}
fn unpackedDistance(word: u32) -> f32 {
  if ((word & 65535u) == 0u) { return 0.0; }
  let d = resolveView().depthNear + f32(word & 32767u) / 32767.0 * (resolveView().depthFar - resolveView().depthNear);
  return select(d, -d, (word & 32768u) != 0u);
}
`;

export const RESOLVE_COMPUTE = /* wgsl */ `
@group(1) @binding(1) var lowDistance: texture_2d<f32>;
@group(1) @binding(2) var lowLabels: texture_2d<u32>;
// Per hit-layer pixel j, the block of full pixels 2j+1 and 2j+2 along each axis: 0 where its pixels are the layer's blend, else 1 + its place in the blocks marched.
@group(1) @binding(3) var<storage, read_write> blockIndex: array<u32>;
@group(1) @binding(4) var<storage, read_write> blocks: array<u32>;
// Two words a marched pixel: its colour; its distance in the low sixteen bits (packedDistance) and its two surface keys in the high.
@group(1) @binding(5) var<storage, read_write> refined: array<u32>;
@group(1) @binding(6) var<storage, read_write> control: array<atomic<u32>, 4>;
// One word per 4 x 4 layer pixels: whether any block among them is marched, so the outline skips the tiles far from every edge.
@group(1) @binding(7) var<storage, read_write> tileFlags: array<atomic<u32>>;
@group(2) @binding(0) var<storage, read_write> marchArgs: array<u32, 3>;
const CORNERS = array<vec2i, 4>(vec2i(0, 0), vec2i(1, 0), vec2i(0, 1), vec2i(1, 1));
// How far the wall may fall away between two layer pixels, in the picture's own, and still be blended: past that it stands so nearly edge on that a break in it cannot be told from its slope.
const STEEP = 16.0;
fn blockAt(j: vec2i) -> u32 { return blockIndex[u32(j.y) * u32(resolveView().lowres.y) + u32(j.x)]; }
// Whether the layer's pixels j to j+1 along each axis hit one wall of one surface smoothly, so the pixels between them may be blended.
@compute @workgroup_size(8, 8) fn classify(@builtin(global_invocation_id) id: vec3u) {
  let extent = vec2i(resolveView().lowres.zw);
  let j = vec2i(id.xy);
  if (any(j >= extent)) { return; }
  var met = 0;
  var agree = true;
  var sign = 0.0;
  var labels = vec2u(0u);
  var nearest = 1e30;
  var farthest = 0.0;
  for (var k = 0; k < 4; k++) {
    let q = min(j + CORNERS[k], extent - 1);
    let d = textureLoad(lowDistance, q, 0).r;
    if (d == 0.0) { agree = false; continue; }
    if ((bitcast<u32>(d) & 1u) != 0u) { agree = false; }
    let l = textureLoad(lowLabels, q, 0).rg;
    if (met == 0) { sign = d; labels = l; }
    else if ((d < 0.0) != (sign < 0.0) || any(l != labels)) { agree = false; }
    met++;
    nearest = min(nearest, abs(d)); farthest = max(farthest, abs(d));
  }
  let flat = frame.projection[3][3] > 0.5;
  let pixelWorld = select(nearest, 1.0, flat) * (2.0 / frame.size.y) / frame.projection[1][1];
  var index = 0u;
  if (met > 0 && !(agree && farthest - nearest <= STEEP * pixelWorld)) {
    let at = atomicAdd(&control[0], 1u);
    if (at < arrayLength(&blocks)) { blocks[at] = u32(j.x) | (u32(j.y) << 16u); index = at + 1u; }
    atomicStore(&tileFlags[u32(j.y / 4) * ((u32(resolveView().lowres.y) + 3u) / 4u) + u32(j.x / 4)], 1u);
  }
  blockIndex[u32(j.y) * u32(resolveView().lowres.y) + u32(j.x)] = index;
}
@compute @workgroup_size(1) fn marchSize() {
  let n = min(atomicLoad(&control[0]), arrayLength(&blocks));
  // Two dimensions, so more than 65,535 workgroups of listed pixels still dispatch.
  let groups = (n * 4u + 63u) / 64u;
  marchArgs[0] = min(groups, 65535u); marchArgs[1] = (groups + 65534u) / 65535u; marchArgs[2] = 1u;
}
// The listed blocks' pixels marched and shaded, packed side by side so no thread waits on a neighbour's march.
@compute @workgroup_size(64) fn march(@builtin(global_invocation_id) grid: vec3u) {
  let id = vec3u(grid.x + grid.y * 65535u * 64u, 0u, 0u);
  let n = min(atomicLoad(&control[0]), arrayLength(&blocks));
  if (id.x >= n * 4u) { return; }
  let packed = blocks[id.x / 4u];
  let j = vec2i(i32(packed & 65535u), i32(packed >> 16u));
  let local = 2 * j + 1 + CORNERS[id.x % 4u];
  let at = id.x * 2u;
  refined[at] = 0u; refined[at + 1u] = 0u;
  if (any(local >= vec2i(resolveView().window.zw))) { return; }
  // The ray starts four march steps (the step is in scene units) before the nearest wall the layer saw in the 3 x 3 pixels around the block, unless one of them sees a cut face or nothing.
  var start = 1e30;
  for (var y = -1; y <= 2; y++) { for (var x = -1; x <= 2; x++) {
    let d = textureLoad(lowDistance, clamp(j + vec2i(x, y), vec2i(0), vec2i(resolveView().lowres.zw) - 1), 0).r;
    if (d <= 0.0) { start = 0.0; }
    else { start = min(start, d); }
  } }
  start = select(0.0, max(0.0, start - 4.0 * resolveView().step), start < 1e29);
  let ray = traceSurfaceFrom(vec4f(vec2f(local) + resolveView().window.xy + 0.5, 0.0, 1.0), start);
  if (!ray.met) { return; }
  let hit = surfaceSample(ray);
  if (hit.distance == 0.0) { return; }
  refined[at] = pack4x8unorm(hit.colour);
  refined[at + 1u] = packedDistance(hit.distance) | (hit.labels.x << 16u) | (hit.labels.y << 24u);
}
`;

export const RESOLVE_FILL = /* wgsl */ `
@group(1) @binding(0) var lowColour: texture_2d<f32>;
@group(1) @binding(1) var lowDistance: texture_2d<f32>;
@group(1) @binding(3) var<storage, read> blockIndex: array<u32>;
@group(1) @binding(5) var<storage, read> refined: array<u32>;
const CORNERS = array<vec2i, 4>(vec2i(0, 0), vec2i(1, 0), vec2i(0, 1), vec2i(1, 1));
fn blockAt(j: vec2i) -> u32 { return blockIndex[u32(j.y) * u32(resolveView().lowres.y) + u32(j.x)]; }
struct Resolved { @location(0) colour: vec4f, @builtin(frag_depth) depth: f32 };
// The full picture from a hit layer of half its resolution: a listed block's pixel is its own march; any other pixel is the blend of the layer's nearest four, which hit one wall of one surface smoothly.
@fragment fn resolve(pixel: Pixel) -> Resolved {
  let local = vec2i(floor(pixel.position.xy - resolveView().window.xy));
  let extent = vec2i(resolveView().lowres.zw);
  let block = vec2i(floor((vec2f(local) - 1.0) * 0.5));
  if (all(block >= vec2i(0)) && all(block < extent)) {
    let index = blockAt(block);
    if (index > 0u) {
      let sub = local - (2 * block + 1);
      let at = ((index - 1u) * 4u + u32(sub.x + 2 * sub.y)) * 2u;
      let distance = unpackedDistance(refined[at + 1u]);
      if (distance == 0.0) { discard; return Resolved(vec4f(0.0), 1.0); }
      return Resolved(unpack4x8unorm(refined[at]), clamp(depthOf(vec3f(0.0, 0.0, -abs(distance))), 0.0, 1.0));
    }
  }
  let u = (vec2f(local) + 0.5 - 1.5) * 0.5;
  let base = vec2i(floor(u));
  let w = u - floor(u);
  var colour = vec4f(0.0);
  var distance = 0.0;
  var total = 0.0;
  for (var k = 0; k < 4; k++) {
    let corner = CORNERS[k];
    let weight = mix(1.0 - w.x, w.x, f32(corner.x)) * mix(1.0 - w.y, w.y, f32(corner.y));
    if (weight <= 0.0) { continue; }
    let q = clamp(base + corner, vec2i(0), extent - 1);
    let d = textureLoad(lowDistance, q, 0).r;
    if (d == 0.0) { continue; }
    colour += weight * textureLoad(lowColour, q, 0);
    distance += weight * abs(d);
    total += weight;
  }
  if (total <= 0.0) { discard; return Resolved(vec4f(0.0), 1.0); }
  return Resolved(colour / total, clamp(depthOf(vec3f(0.0, 0.0, -distance / total)), 0.0, 1.0));
}
`;
