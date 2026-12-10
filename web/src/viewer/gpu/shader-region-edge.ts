import { REGION_BASE } from "./shader-region";
import { OUTLINE_SHADE } from "../surface-shading";
/** Same rings, ownership and fold criterion as gl/region-outline; no gradients or volume reads. */
export const REGION_EDGE = REGION_BASE + /* wgsl */ `
@group(0) @binding(3) var surfaces: texture_2d<f32>;
@group(0) @binding(4) var tones: texture_2d<f32>;
fn surfaceAt(p: vec2i) -> vec4f {
  return textureLoad(surfaces, clamp(p, vec2i(0), vec2i(region.window.zw) - 1), 0);
}
fn edgeBetween(c: vec4f, q: vec4f, o: vec4f) -> f32 {
  let here = c.a > 0.5;
  let there = q.a > 0.5;
  if (here != there) { return 1.0; }
  if (!here) { return 0.0; }
  let across = smoothstep(0.0, 1.0, region.across);
  let apart = mix(select(0.0, 1.0, abs(c.r - q.r) > 0.5), select(0.0, 1.0, abs(c.g - q.g) > 0.5), across);
  if(region.invert>0.5 && abs(c.a-q.a)>0.5){return 1.0;}
  if (region.line.y < 0.5) { return apart; }
  if (abs(c.a - q.a) > 0.5) { return 1.0; }
  let jump = abs(q.b - c.b);
  let bend = select(jump, abs(q.b + o.b - 2.0 * c.b), o.a > 0.5);
  return max(apart, select(0.0, 1.0, min(jump, bend) > region.line.z + 0.02 * min(c.b, q.b)));
}
struct Line { @location(0) colour: vec4f, @builtin(frag_depth) depth: f32 };
@fragment fn edge(pixel: Pixel) -> Line {
  let p = vec2i(pixel.position.xy - region.window.xy);
  let c = surfaceAt(p);
  var inner = 0.0;
  var outer = 0.0;
  var nearest = 1e30;
  var owner = p;
  let ways = array<vec2f, 4>(vec2f(1.0, 0.0), vec2f(0.70710678, 0.70710678), vec2f(0.0, 1.0), vec2f(-0.70710678, 0.70710678));
  let rings = clamp(i32(ceil(region.line.x)), 1, 3);
  for (var ring = 1; ring <= rings; ring++) {
    let reach = max(region.line.x * f32(ring) / f32(rings), select(0.5, 1.0, ring == rings));
    for (var k = 0; k < 4; k++) {
      let d = vec2i(round(ways[k] * reach));
      if (all(d == vec2i(0))) { continue; }
      let q = surfaceAt(p + d);
      let o = surfaceAt(p - d);
      let ahead = edgeBetween(c, q, o);
      let behind = edgeBetween(c, o, q);
      if (ring < rings) { inner = max(inner, max(ahead, behind)); } else { outer += ahead + behind; }
      if (ahead > 0.0) {
        if (c.a > 0.5 && c.b < nearest) { nearest = c.b; owner = p; }
        if (q.a > 0.5 && q.b < nearest) { nearest = q.b; owner = p + d; }
      }
      if (behind > 0.0) {
        if (c.a > 0.5 && c.b < nearest) { nearest = c.b; owner = p; }
        if (o.a > 0.5 && o.b < nearest) { nearest = o.b; owner = p - d; }
      }
    }
  }
  let strength = max(inner, clamp(0.5 * outer, 0.0, 1.0));
  if (strength <= 0.004 || nearest > 1e29) { discard; }
  let tone = textureLoad(tones, clamp(owner, vec2i(0), vec2i(region.window.zw) - 1), 0);
  let rgb = select(tone.rgb, fogged(region.lineColour, nearest), region.ownColour > 0.5);
  let alpha = strength * region.line.w * tone.a;
  if (alpha <= 0.004) { discard; }
  return Line(vec4f(rgb, alpha), clamp(depthOf(vec3f(0.0, 0.0, -nearest)), 0.0, 1.0));
}
`;

/** Single-cell outline reads full depth and two byte labels; tone is reconstructed once for the owning texel. */
export const REGION_COMPOSITE = REGION_EDGE.replace(
  `@group(0) @binding(3) var surfaces: texture_2d<f32>;
@group(0) @binding(4) var tones: texture_2d<f32>;
fn surfaceAt(p: vec2i) -> vec4f {
  return textureLoad(surfaces, clamp(p, vec2i(0), vec2i(region.window.zw) - 1), 0);
}`,
  /* wgsl */ `@group(0) @binding(3) var distances: texture_2d<f32>;
@group(0) @binding(4) var labels: texture_2d<u32>;
@group(0) @binding(5) var fills: texture_2d<f32>;
@group(0) @binding(6) var palette: texture_2d<f32>;
@group(0) @binding(9) var<storage, read> blockIndex: array<u32>;
@group(0) @binding(10) var<storage, read> refined: array<u32>;
// The hit at a full picture pixel: its own march where its block was marched, else the halved layer's nearest pixel, which agrees with its neighbours there.
struct LayerHit { distance: f32, ids: vec2u };
fn hitAt(p: vec2i) -> LayerHit {
  if (region.lowres.x < 1.5) { return LayerHit(textureLoad(distances, p, 0).r, textureLoad(labels, p, 0).rg); }
  let extent = vec2i(region.lowres.zw);
  let block = vec2i(floor((vec2f(p) - 1.0) * 0.5));
  if (all(block >= vec2i(0)) && all(block < extent)) {
    let index = blockIndex[u32(block.y) * u32(region.lowres.y) + u32(block.x)];
    if (index > 0u) {
      let sub = p - (2 * block + 1);
      let at = ((index - 1u) * 4u + u32(sub.x + 2 * sub.y)) * 2u;
      let word = refined[at + 1u];
      return LayerHit(unpackedDistance(word), vec2u((word >> 16u) & 255u, word >> 24u));
    }
  }
  let q = clamp(p / 2, vec2i(0), extent - 1);
  return LayerHit(textureLoad(distances, q, 0).r, textureLoad(labels, q, 0).rg);
}
fn surfaceAt(p: vec2i) -> vec4f {
  let at = clamp(p, vec2i(0), vec2i(region.window.zw) - 1);
  let found = hitAt(at);
  let d = found.distance;
  let ids = found.ids;
  // Match WebGL's half-float outline depth exactly; the fill keeps its full precision.
  let depth = unpack2x16float(pack2x16float(vec2f(abs(d), 0.0))).x;
  return vec4f(vec2f(ids), depth, select(select(1.0, 2.0, d < 0.0), 0.0, d == 0.0));
}
fn toneAt(p: vec2i) -> vec4f {
  let s = surfaceAt(p);
  let first = textureLoad(palette, vec2i(i32(s.r), 0), 0);
  let second = textureLoad(palette, vec2i(i32(s.g), 1), 0);
  let across = smoothstep(0.0, 1.0, region.across);
  var rgb = mix(first.rgb, second.rgb, across);
  if (first.a < 0.004) { rgb = second.rgb; }
  else if (second.a < 0.004) { rgb = first.rgb; }
  if (region.invert > 0.5) { rgb = region.solid.rgb; }
  // Byte tone in the reference is fogged at full depth, then quantised.
  let depth = abs(hitAt(clamp(p, vec2i(0), vec2i(region.window.zw) - 1)).distance);
  return round(clamp(vec4f(fogged(rgb * ${OUTLINE_SHADE.toFixed(2)}, depth), region.fade * clamp(group.opacity * cellOpacity(fractionalAt(p,depth)), 0.0, 1.0)), vec4f(0.0), vec4f(1.0)) * 255.0) / 255.0;
}`,
).replace(`textureLoad(tones, clamp(owner, vec2i(0), vec2i(region.window.zw) - 1), 0)`, `toneAt(owner)`) + /* wgsl */ `
@fragment fn composite(pixel: Pixel) -> Line {
  let p = vec2i(pixel.position.xy - region.window.xy);
  let distance = textureLoad(distances, p, 0).r;
  if (distance == 0.0) { discard; }
  return Line(textureLoad(fills, p, 0), clamp(depthOf(vec3f(0.0, 0.0, -abs(distance))), 0.0, 1.0));
}
`;

/** Nearest-cell outline record from stored hits, preserving the reference half-float depth/tone. */
export const REGION_GATHER = /* wgsl */ `
struct Nearest { @location(0) surface: vec4f, @location(1) tone: vec4f, @builtin(frag_depth) depth: f32 };
@fragment fn gather(pixel: Pixel) -> Nearest {
  let p = vec2i(pixel.position.xy + region.gather.xy - region.window.xy);
  if (any(p < vec2i(0)) || any(p >= vec2i(region.window.zw))) { discard; }
  let distance = textureLoad(distances, p, 0).r;
  if (distance == 0.0) { discard; }
  let ids = textureLoad(labels, p, 0).rg;
  return Nearest(vec4f(vec2f(ids), abs(distance), select(1.0, 2.0, distance < 0.0)), toneAt(p),
    clamp(depthOf(vec3f(0.0, 0.0, -abs(distance))), 0.0, 1.0));
}
`;

/** One cooperative load per texel in a 16x16 tile plus its halo, then all ring taps read workgroup memory. */
export const REGION_EDGE_COMPUTE = REGION_COMPOSITE.replace(
  'fn surfaceAt(p: vec2i) -> vec4f {', 'fn loadedSurface(p: vec2i) -> vec4f {',
).replaceAll('surfaceAt(p)', 'loadedSurface(p)').split('struct Line')[0] + /* wgsl */ `
@group(0) @binding(7) var edgesOut: texture_storage_2d<r32uint, write>;
@group(0) @binding(11) var<storage, read> tileFlags: array<u32>;
var<workgroup> tile: array<vec4f, 1024>;
// Whether a marched block lies within reach of this 16 x 16 tile of the full picture: elsewhere the halved layer's pixels all agree and no line can fall.
fn tileBusy(block: vec2i, halo: i32) -> u32 {
  if (region.lowres.x < 1.5) { return 1u; }
  let tiles = vec2i((vec2i(region.lowres.zw) + 7) / 8);
  let low = max(vec2i(floor((vec2f(block * 16 - halo) - 1.0) * 0.5)) / 8, vec2i(0));
  let high = min(vec2i(floor((vec2f(block * 16 + 15 + halo) - 1.0) * 0.5)) / 8, tiles - 1);
  let stride = (i32(region.lowres.y) + 7) / 8;
  for (var y = low.y; y <= high.y; y++) { for (var x = low.x; x <= high.x; x++) { if (tileFlags[y * stride + x] != 0u) { return 1u; } } }
  return 0u;
}
fn tileAt(p: vec2i, origin: vec2i, stride: i32) -> vec4f {
  let q = p - origin;
  return tile[q.y * stride + q.x];
}
@compute @workgroup_size(16, 16)
fn computeEdge(@builtin(workgroup_id) block: vec3u, @builtin(local_invocation_index) lane: u32,
               @builtin(global_invocation_id) global: vec3u) {
  let halo = i32(ceil(region.line.x));
  // The tile's first entry carries the answer to every lane before the tile is loaded.
  if (lane == 0u) { tile[0] = vec4f(f32(tileBusy(vec2i(block.xy), halo))); }
  if (workgroupUniformLoad(&tile[0]).x == 0.0) {
    if ((global.x & 1u) == 0u && all(global.xy < vec2u(region.window.zw))) { textureStore(edgesOut, vec2u(global.x / 2u, global.y), vec4u(0u)); }
    return;
  }
  let wide = 16 + 2 * halo;
  let origin = vec2i(block.xy) * 16 - halo;
  for (var i = i32(lane); i < wide * wide; i += 256) {
    let at = origin + vec2i(i % wide, i / wide);
    tile[i] = loadedSurface(at);
  }
  workgroupBarrier();
  let p = vec2i(global.xy);
  let c = tileAt(p, origin, wide);
  var inner = 0.0; var outer = 0.0; var nearest = 1e30; var owner = p;
  let ways = array<vec2f, 4>(vec2f(1.0, 0.0), vec2f(0.70710678, 0.70710678), vec2f(0.0, 1.0), vec2f(-0.70710678, 0.70710678));
  let rings = clamp(i32(ceil(region.line.x)), 1, 3);
  for (var ring = 1; ring <= rings; ring++) {
    let reach = max(region.line.x * f32(ring) / f32(rings), select(0.5, 1.0, ring == rings));
    for (var k = 0; k < 4; k++) {
      let d = vec2i(round(ways[k] * reach));
      if (all(d == vec2i(0))) { continue; }
      let q = tileAt(p + d, origin, wide); let o = tileAt(p - d, origin, wide);
      let ahead = edgeBetween(c, q, o); let behind = edgeBetween(c, o, q);
      if (ring < rings) { inner = max(inner, max(ahead, behind)); } else { outer += ahead + behind; }
      if (ahead > 0.0) {
        if (c.a > 0.5 && c.b < nearest) { nearest = c.b; owner = p; }
        if (q.a > 0.5 && q.b < nearest) { nearest = q.b; owner = p + d; }
      }
      if (behind > 0.0) {
        if (c.a > 0.5 && c.b < nearest) { nearest = c.b; owner = p; }
        if (o.a > 0.5 && o.b < nearest) { nearest = o.b; owner = p - d; }
      }
    }
  }
  let strength = max(inner, clamp(0.5 * outer, 0.0, 1.0));
  // Sixteen bits a pixel, two pixels a word: the strength in sixty-fourths, then the owner's offset, within eight pixels, on each axis.
  var word = 0u;
  if (strength > 0.004 && nearest < 1e29 && all(global.xy < vec2u(region.window.zw))) {
    let delta = vec2u(clamp(owner - p, vec2i(-8), vec2i(8)) + 8);
    word = max(1u, u32(round(clamp(strength, 0.0, 1.0) * 63.0))) | (delta.x << 6u) | (delta.y << 11u);
  }
  // Neighbours pair their words through the tile, once every lane has finished reading it.
  workgroupBarrier();
  tile[lane].x = f32(word);
  workgroupBarrier();
  if ((global.x & 1u) == 0u && all(global.xy < vec2u(region.window.zw))) { textureStore(edgesOut, vec2u(global.x / 2u, global.y), vec4u(word | (u32(tile[lane + 1u].x) << 16u), 0u, 0u, 0u)); }
}
`;

export const REGION_COMPUTED_COMPOSITE = REGION_COMPOSITE + REGION_GATHER + /* wgsl */ `
@group(0) @binding(8) var edges: texture_2d<u32>;
@fragment fn computedEdge(pixel: Pixel) -> Line {
  let p = vec2i(pixel.position.xy - region.window.xy);
  let word = (textureLoad(edges, vec2i(p.x / 2, p.y), 0).r >> (16u * u32(p.x & 1))) & 65535u;
  if (word == 0u) { discard; }
  let strength = f32(word & 63u) / 63.0;
  let owner = p + vec2i(i32((word >> 6u) & 31u) - 8, i32((word >> 11u) & 31u) - 8);
  let nearest = surfaceAt(owner).b;
  let tone = toneAt(owner);
  let rgb = select(tone.rgb, fogged(region.lineColour, nearest), region.ownColour > 0.5);
  let alpha = strength * region.line.w * tone.a;
  if (alpha <= 0.004) { discard; }
  return Line(vec4f(rgb, alpha), clamp(depthOf(vec3f(0.0, 0.0, -nearest)), 0.0, 1.0));
}
`;
