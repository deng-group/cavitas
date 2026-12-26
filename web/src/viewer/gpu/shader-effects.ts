/**
 * The shared effects stage's shaders (`gpu/screen-effects.ts`, `spec/rendering/md60.md`): ambient occlusion at half
 * resolution and one full-screen composite of the outline and the occlusion, both read from the frame's opaque depth.
 *
 * The occlusion is ground-truth ambient occlusion (GTAO) as Jimenez et al. (2016) give it: per pixel, a few slices
 * through the view direction, each searched on both sides for its highest horizon within a world radius, and the
 * cosine-weighted visible arc integrated against the normal projected into the slice. It is reduced here to a set number
 * of slices and steps (the device profile's budget), run one invocation a half-resolution pixel, rotated over a 2 x 2
 * pattern and denoised by a depth-aware 3 x 3 mean inside each workgroup, then brought to full resolution by a
 * depth-weighted bilinear upsample in the composite.
 *
 * The outline is drawn where the depth steps: a pixel takes the contour's ink when a neighbour within the contour's
 * width lies nearer by more than 1.5 pixels of depth and its surface ends there, the pixel before it on the way lying
 * farther by that and by more than twice the neighbour's own slope (a sphere's depth steepens towards its rim by less
 * than that), and the pixel past that neighbour lies nearer too (so a feature under two pixels across draws none). Its coverage
 * follows the contour's width in pixels at the neighbour's depth, as the widened copy's ring would; its ink fades with
 * the fog at that depth. Detecting silhouettes from depth discontinuities is the method of Saito and Takahashi (1990).
 */

/** The uniform block and the depth reads both passes share; `multisampled` reads sample 0 of a four-sample depth. */
const effectsCommon = (multisampled: boolean): string => /* wgsl */ `
struct Effects {
  // P00, P11, P20, P21 and P30, P31, near, far of the projection.
  lens: vec4f, lens2: vec4f,
  // The drawn size, one pixel in angstrom at unit distance (or anywhere, orthographic), and 1 under perspective.
  size: vec4f,
  // The drawn rectangle's origin in the picture, and the picture's size.
  picture: vec4f,
  // The contour's ink and width in angstrom (0: no outline).
  ink: vec4f,
  // The fog's colour and level; its near and far distances, the occlusion radius in angstrom (0: none) and the power the
  // visible share is raised to.
  fogColour: vec4f, fogAo: vec4f,
  // Occlusion slices, steps and largest reach in pixels; the outline's search reach in pixels.
  budget: vec4f,
};
@group(0) @binding(0) var<uniform> fx: Effects;
@group(0) @binding(1) var depthMap: ${multisampled ? "texture_depth_multisampled_2d" : "texture_depth_2d"};
const FAR = 1e30;
const PI = 3.14159265;
const HALF_PI = 1.57079633;
fn depthAt(c: vec2i) -> f32 {
  return textureLoad(depthMap, clamp(c, vec2i(0), vec2i(fx.size.xy) - 1), 0);
}
fn perspective() -> bool { return fx.size.w > 0.5; }
// Distance from the camera's plane of a stored depth: the frames' depth is linear in it (\`depthOf\`); FAR for the clear.
fn distanceOf(d: f32) -> f32 { return select(FAR, fx.lens2.z + d * (fx.lens2.w - fx.lens2.z), d < 1.0); }
fn pixelSize(dist: f32) -> f32 { return fx.size.z * select(1.0, dist, perspective()); }
fn viewOf(c: vec2i, d: f32) -> vec3f {
  let at = vec2f(c) + 0.5 + fx.picture.xy;
  let ndc = vec2f(at.x / fx.picture.z * 2.0 - 1.0, 1.0 - at.y / fx.picture.w * 2.0);
  let dist = fx.lens2.z + d * (fx.lens2.w - fx.lens2.z);
  if (perspective()) { return vec3f(dist * (ndc + fx.lens.zw) / fx.lens.xy, -dist); }
  return vec3f((ndc - fx.lens2.xy) / fx.lens.xy, -dist);
}
fn fogAmount(dist: f32) -> f32 {
  if (fx.fogColour.w <= 0.0 || dist >= FAR) { return 0.0; }
  let t = clamp((dist - fx.fogAo.x) / max(fx.fogAo.y - fx.fogAo.x, 1e-6), 0.0, 1.0) * fx.fogColour.w;
  return 1.0 - exp(-t * t);
}
fn halfSize() -> vec2u { return (vec2u(fx.size.xy) + 1u) / 2u; }
`;

/** GTAO at half resolution: one invocation a half-resolution pixel, denoised within its 8 x 8 workgroup. */
const OCCLUDE = /* wgsl */ `
@group(0) @binding(2) var<storage, read_write> occlusion: array<f32>;
var<workgroup> tileShade: array<f32, 64>;
var<workgroup> tileDistance: array<f32, 64>;
// The normal from the nearer of each pair of neighbours, facing the camera.
fn normalAt(c: vec2i, p: vec3f, v: vec3f) -> vec3f {
  let right = viewOf(c + vec2i(1, 0), depthAt(c + vec2i(1, 0)));
  let left = viewOf(c - vec2i(1, 0), depthAt(c - vec2i(1, 0)));
  let down = viewOf(c + vec2i(0, 1), depthAt(c + vec2i(0, 1)));
  let up = viewOf(c - vec2i(0, 1), depthAt(c - vec2i(0, 1)));
  let dx = select(right - p, p - left, abs(left.z - p.z) < abs(right.z - p.z));
  let dy = select(down - p, p - up, abs(up.z - p.z) < abs(down.z - p.z));
  let n = normalize(cross(dy, dx));
  return select(n, -n, dot(n, v) < 0.0);
}
fn arc(h: f32, n: f32, cosN: f32) -> f32 { return 0.25 * (cosN + 2.0 * h * sin(n) - cos(2.0 * h - n)); }
// One slice's visible arc: both horizons searched out to reach pixels, integrated against the projected normal.
fn sliceVisibility(c: vec2i, p: vec3f, v: vec3f, normal: vec3f, phi: f32, reach: f32, jitter: f32) -> f32 {
  let screen = vec2f(cos(phi), -sin(phi));
  let direction = vec3f(cos(phi), sin(phi), 0.0);
  let ortho = normalize(direction - dot(direction, v) * v);
  let axis = normalize(cross(ortho, v));
  let projected = normal - axis * dot(normal, axis);
  let projectedLength = length(projected);
  let cosN = clamp(dot(projected, v) / max(projectedLength, 1e-4), 0.0, 1.0);
  let n = sign(dot(ortho, projected)) * acos(cosN);
  var horizons = vec2f(-1.0);
  let steps = u32(fx.budget.y);
  let radius = fx.fogAo.z;
  for (var j = 0u; j < steps; j += 1u) {
    // Spaced by the square of the step, as XeGTAO's sample distribution: near occluders, the creases, are sampled densely.
    let t = (f32(j) + jitter) / f32(steps);
    let along = max(t * t * reach, f32(j) + 1.0);
    for (var side = 0u; side < 2u; side += 1u) {
      let q = c + vec2i(round(screen * along * select(-1.0, 1.0, side == 0u)));
      let d = depthAt(q);
      if (d >= 1.0) { continue; }
      let toward = viewOf(q, d) - p;
      let squared = dot(toward, toward);
      let falloff = clamp(1.0 - squared / (radius * radius), 0.0, 1.0);
      horizons[side] = max(horizons[side], mix(-1.0, dot(toward, v) * inverseSqrt(max(squared, 1e-8)), falloff));
    }
  }
  let h0 = n + clamp(-acos(horizons.y) - n, -HALF_PI, HALF_PI);
  let h1 = n + clamp(acos(horizons.x) - n, -HALF_PI, HALF_PI);
  return projectedLength * (arc(h0, n, cosN) + arc(h1, n, cosN));
}
// The visible share of a pixel's hemisphere, 1 where the radius is under a pixel.
fn occlusionAt(c: vec2i, d: f32) -> f32 {
  let p = viewOf(c, d);
  let v = select(vec3f(0.0, 0.0, 1.0), normalize(-p), perspective());
  let normal = normalAt(c, p, v);
  let reach = min(fx.fogAo.z / pixelSize(-p.z), fx.budget.z);
  if (reach < 1.0) { return 1.0; }
  let slices = u32(fx.budget.x);
  let half = vec2u(c) / 2u;
  let turn = f32((half.x & 1u) + 2u * (half.y & 1u)) * 0.25;
  let place = vec2f(c) + fx.picture.xy;
  let jitter = fract(52.9829189 * fract(0.06711056 * place.x + 0.00583715 * place.y));
  var visible = 0.0;
  for (var s = 0u; s < slices; s += 1u) {
    visible += sliceVisibility(c, p, v, normal, (f32(s) + turn) * PI / f32(slices), reach, jitter);
  }
  return clamp(visible / f32(slices), 0.0, 1.0);
}
@compute @workgroup_size(8, 8)
fn occlude(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_id) local: vec3u) {
  let half = halfSize();
  let inside = id.x < half.x && id.y < half.y;
  let c = vec2i(id.xy) * 2;
  var shade = 1.0;
  var dist = FAR;
  if (inside) {
    let d = depthAt(c);
    if (d < 1.0) { dist = distanceOf(d); shade = occlusionAt(c, d); }
  }
  tileShade[local.y * 8u + local.x] = shade;
  tileDistance[local.y * 8u + local.x] = dist;
  workgroupBarrier();
  if (!inside) { return; }
  let tolerance = max(0.5 * fx.fogAo.z, 2.0 * pixelSize(dist));
  var sum = 0.0;
  var weight = 0.0;
  for (var k = 0u; k < 9u; k += 1u) {
    let n = vec2i(local.xy) + vec2i(i32(k % 3u) - 1, i32(k / 3u) - 1);
    if (any(n < vec2i(0)) || any(n > vec2i(7))) { continue; }
    let at = u32(n.y) * 8u + u32(n.x);
    if (abs(tileDistance[at] - dist) > tolerance) { continue; }
    sum += tileShade[at];
    weight += 1.0;
  }
  occlusion[id.y * half.x + id.x] = select(1.0, sum / max(weight, 1.0), dist < FAR);
}
`;

/**
 * The nearest depth of every 8 x 8 block of the drawn rectangle, read as the composite reads it (`depthAt`): the
 * nearest-depth counterpart of a level of Greene et al.'s hierarchical depth buffer, for the outline's early exit.
 */
const NEAREST = /* wgsl */ `
@group(0) @binding(2) var<storage, read_write> nearest: array<f32>;
@compute @workgroup_size(8, 8) fn nearestBlocks(@builtin(global_invocation_id) id: vec3u) {
  let blocks = (vec2u(fx.size.xy) + 7u) / 8u;
  if (any(id.xy >= blocks)) { return; }
  var least = 1.0;
  for (var y = 0; y < 8; y += 1) { for (var x = 0; x < 8; x += 1) { least = min(least, depthAt(vec2i(id.xy * 8u) + vec2i(x, y))); } }
  nearest[id.y * blocks.x + id.x] = least;
}
`;

/** The full-screen composite: the outline's ink over the opaque picture, darkened by the occlusion upsampled. */
const COMPOSITE = /* wgsl */ `
@group(0) @binding(2) var<storage, read> occlusion: array<f32>;
@group(0) @binding(3) var<storage, read> nearestBlocks: array<f32>;
// Whether no neighbour within reach of pixel c can stand nearer than dist by the contour's least tolerance: the nearest
// depth L over the blocks the reach meets bounds every neighbour's distance from below, and a neighbour at near >= L
// needs near < dist - 1.5 pixelSize(near) <= dist - 1.5 pixelSize(L), so where L >= dist - 1.5 pixelSize(L) the ring
// finds nothing and is left at once. The result is the same.
fn ringless(c: vec2i, dist: f32, reach: i32) -> bool {
  let last = vec2i(fx.size.xy) - 1;
  let lo = clamp(c - vec2i(reach), vec2i(0), last) / 8;
  let hi = clamp(c + vec2i(reach), vec2i(0), last) / 8;
  let across = (u32(fx.size.x) + 7u) / 8u;
  var least = 1.0;
  for (var y = lo.y; y <= hi.y; y += 1) { for (var x = lo.x; x <= hi.x; x += 1) { least = min(least, nearestBlocks[u32(y) * across + u32(x)]); } }
  let bound = distanceOf(least);
  return bound >= FAR || bound >= dist - 1.5 * pixelSize(bound);
}
// The contour's coverage of pixel c and the distance of the surface it outlines.
fn ring(c: vec2i, dist: f32) -> vec2f {
  let reach = i32(fx.budget.w);
  if (ringless(c, dist, reach)) { return vec2f(0.0); }
  var best = 0.0;
  var at = 0.0;
  for (var y = -reach; y <= reach; y += 1) {
    for (var x = -reach; x <= reach; x += 1) {
      let squared = x * x + y * y;
      if (squared == 0 || squared > reach * reach) { continue; }
      let q = c + vec2i(x, y);
      let near = distanceOf(depthAt(q));
      if (near >= FAR) { continue; }
      let size = pixelSize(near);
      let cover = clamp(fx.ink.w / size - (sqrt(f32(squared)) - 1.0), 0.0, 1.0);
      if (cover <= best) { continue; }
      let tolerance = 1.5 * size;
      if (!(near < dist - tolerance)) { continue; }
      let along = abs(vec2i(x, y));
      let step = select(vec2i(0), sign(vec2i(x, y)), 2 * along > vec2i(max(along.x, along.y)));
      // The surface has to end at the neighbour, on the side of c: the pixel before it, the neighbour and the pixel past
      // it stand on one line, and the last is read only where the first says so. A step no more than twice the
      // neighbour's own slope is the curve of one surface towards its rim (a sphere's depth steepens by less than that),
      // not an edge.
      let outer = distanceOf(depthAt(q - step));
      if (!(outer - near > tolerance)) { continue; }
      let inner = distanceOf(depthAt(q + step));
      let slope = max(near - inner, 0.0);
      if (inner < dist - tolerance && outer - near > tolerance + 2.0 * slope) {
        best = cover;
        at = near;
      }
    }
  }
  return vec2f(best, at);
}
// The half-resolution occlusion at pixel c: its bilinear neighbours weighted by how near their depth is to c's.
fn upsampled(c: vec2i, dist: f32) -> f32 {
  let half = vec2i(halfSize());
  let base = min(c / 2, half - 1);
  let odd = vec2f(c % 2) * 0.5;
  let tolerance = max(0.5 * fx.fogAo.z, 2.0 * pixelSize(dist));
  var sum = 0.0;
  var weight = 0.0;
  for (var k = 0; k < 4; k += 1) {
    let step = vec2i(k & 1, k >> 1);
    let bilinear = select(1.0 - odd.x, odd.x, step.x == 1) * select(1.0 - odd.y, odd.y, step.y == 1);
    if (bilinear <= 0.0) { continue; }
    let texel = min(base + step, half - 1);
    let w = bilinear * max(0.0, 1.0 - abs(distanceOf(depthAt(texel * 2)) - dist) / tolerance);
    sum += w * occlusion[u32(texel.y) * u32(half.x) + u32(texel.x)];
    weight += w;
  }
  return select(occlusion[u32(base.y) * u32(half.x) + u32(base.x)], sum / weight, weight > 0.0);
}
struct Screen { @builtin(position) at: vec4f };
@vertex fn cover(@builtin(vertex_index) index: u32) -> Screen {
  let p = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return Screen(vec4f(p * 2.0 - 1.0, 0.0, 1.0));
}
// Premultiplied, blended one / one minus source alpha: the ink at its coverage over the picture darkened by the shade.
@fragment fn composite(in: Screen) -> @location(0) vec4f {
  let c = vec2i(in.at.xy);
  let dist = distanceOf(depthAt(c));
  var shade = 1.0;
  if (fx.fogAo.z > 0.0 && dist < FAR) {
    shade = mix(pow(upsampled(c, dist), fx.fogAo.w), 1.0, fogAmount(dist));
  }
  var found = vec2f(0.0);
  if (fx.ink.w > 0.0) { found = ring(c, dist); }
  let ink = mix(fx.ink.rgb, fx.fogColour.rgb, fogAmount(found.y));
  return vec4f(ink * found.x, 1.0 - shade * (1.0 - found.x));
}
`;

/** The occlusion pass's module source, over a four-sample depth or a one-sample one. */
export const occludeShader = (multisampled: boolean): string => effectsCommon(multisampled) + OCCLUDE;

/** The nearest-depth blocks' module source, over a four-sample depth or a one-sample one. */
export const nearestShader = (multisampled: boolean): string => effectsCommon(multisampled) + NEAREST;

/** The composite's module source, over a four-sample depth or a one-sample one. */
export const compositeShader = (multisampled: boolean): string => effectsCommon(multisampled) + COMPOSITE;
