import { REGION_BASE } from "./shader-region";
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
fn surfaceAt(p: vec2i) -> vec4f {
  let at = clamp(p, vec2i(0), vec2i(region.window.zw) - 1);
  let d = textureLoad(distances, at, 0).r;
  let ids = textureLoad(labels, at, 0).rg;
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
  let depth = abs(textureLoad(distances, clamp(p, vec2i(0), vec2i(region.window.zw) - 1), 0).r);
  return round(clamp(vec4f(fogged(rgb * 0.45, depth), region.fade * clamp(group.opacity * cellOpacity(fractionalAt(p,depth)), 0.0, 1.0)), vec4f(0.0), vec4f(1.0)) * 255.0) / 255.0;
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
var<workgroup> tile: array<vec4f, 1024>;
fn tileAt(p: vec2i, origin: vec2i, stride: i32) -> vec4f {
  let q = p - origin;
  return tile[q.y * stride + q.x];
}
@compute @workgroup_size(16, 16)
fn computeEdge(@builtin(workgroup_id) block: vec3u, @builtin(local_invocation_index) lane: u32,
               @builtin(global_invocation_id) global: vec3u) {
  let halo = i32(ceil(region.line.x));
  let wide = 16 + 2 * halo;
  let origin = vec2i(block.xy) * 16 - halo;
  for (var i = i32(lane); i < wide * wide; i += 256) {
    let at = origin + vec2i(i % wide, i / wide);
    tile[i] = loadedSurface(at);
  }
  workgroupBarrier();
  if (any(global.xy >= vec2u(region.window.zw))) { return; }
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
  var word = 0u;
  if (strength > 0.004 && nearest < 1e29) {
    let delta = vec2u(owner - p + 128);
    word = (pack2x16float(vec2f(strength, 0.0)) & 65535u) | (delta.x << 16u) | (delta.y << 24u);
  }
  textureStore(edgesOut, p, vec4u(word, 0u, 0u, 0u));
}
`;

export const REGION_COMPUTED_COMPOSITE = REGION_COMPOSITE + REGION_GATHER + /* wgsl */ `
@group(0) @binding(8) var edges: texture_2d<u32>;
@fragment fn computedEdge(pixel: Pixel) -> Line {
  let p = vec2i(pixel.position.xy - region.window.xy);
  let word = textureLoad(edges, p, 0).r;
  if (word == 0u) { discard; }
  let strength = unpack2x16float(word & 65535u).x;
  let owner = p + vec2i(i32((word >> 16u) & 255u) - 128, i32(word >> 24u) - 128);
  let nearest = surfaceAt(owner).b;
  let tone = toneAt(owner);
  let rgb = select(tone.rgb, fogged(region.lineColour, nearest), region.ownColour > 0.5);
  let alpha = strength * region.line.w * tone.a;
  if (alpha <= 0.004) { discard; }
  return Line(vec4f(rgb, alpha), clamp(depthOf(vec3f(0.0, 0.0, -nearest)), 0.0, 1.0));
}
`;
