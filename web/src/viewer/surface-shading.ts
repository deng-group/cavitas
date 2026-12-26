/**
 * Shading every field surface shares, on WebGL and WebGPU alike: how enclosed a point of a surface is, read from the field itself.
 *
 * A surface point is enclosed when the open side of its surface meets the same body again close by, as the wall of a tunnel meets the wall opposite. Five points along the outward normal, out to `OCCLUSION_REACH` scene units, are asked how solid they are; nearer points count more. A point outside the displayed block or past the cut plane counts as open, so a face the block cuts is never shadowed by a cell that is not drawn. The cost is five field reads at a hit, none along the march.
 *
 * A program supplies `surfaceSolid(g)`, how solid the fractional point `g` is from 0 to 1, and `surfaceOpen(g, point)`, whether that point (fractional, and in the block's own space) lies outside what is drawn.
 */

/** How far along the normal the enclosure is read, in scene units (ångström): about the width of a molecule-sized tunnel. */
export const OCCLUSION_REACH = 4;
/** The share of its light an entirely enclosed wall loses. */
export const OCCLUSION_DARKEN = 0.55;
/** The opacity an entirely enclosed wall gains towards opaque, so a translucent tunnel still reads as a shadowed hollow. */
export const OCCLUSION_VEIL = 0.45;
/** The opacity a wall seen edge-on gains towards opaque, and the power its turning away is raised to: a translucent body is denser at its rim, as glass is, so its shape reads while what stands inside it still shows. */
export const RIM_VEIL = 0.6;
export const RIM_POWER = 2;
/** The share of a region's own colour its outline and crease keep when no outline colour is set: dark enough to read as ink against the region's translucent fill, still in its hue. */
export const OUTLINE_SHADE = 0.3;
/** How far towards white the channels' solid is lightened where the block cuts it open. */
export const SECTION_LIGHTEN = 0.12;

/** How far out each point is asked, and what its answer weighs. */
export const OCCLUSION_STEPS: readonly (readonly [number, number])[] = [[0.32, 0.2857], [0.8, 0.2429], [1.6, 0.2], [2.72, 0.1571], [OCCLUSION_REACH, 0.1143]];
const DISTANCES = OCCLUSION_STEPS.map(([distance]) => distance.toFixed(2)).join(", ");
const WEIGHTS = OCCLUSION_STEPS.map(([, weight]) => weight.toFixed(4)).join(", ");
/** How far either side of its level a field goes from solid to open, for the enclosure. */
export const SOLID_SPREAD = 0.12;

export const OCCLUSION_GLSL = /* glsl */ `
float surfaceOcclusion(vec3 f, vec3 point, vec3 normal, mat3 toFractional) {
  const float distances[5] = float[5](${DISTANCES});
  const float weights[5] = float[5](${WEIGHTS});
  float sum = 0.0;
  for (int at = 0; at < 5; at++) {
    vec3 along = normal * distances[at];
    vec3 g = f + toFractional * along;
    if (!surfaceOpen(g, point + along)) sum += weights[at] * surfaceSolid(g);
  }
  return clamp(sum, 0.0, 1.0);
}
`;

/**
 * The same where the page has worked the enclosure out for the endless crystal (`field-walls.ts`), from `room`, how far the outward normal runs before it leaves what is drawn: no read at all.
 *
 * Along the normal the open side comes first and the wall opposite after it, so what the points past the end would have added is the last of the sum. The points' weights from a distance out add up to about one less the root of its share of the reach.
 */
export const HELD_ENCLOSURE_GLSL = /* glsl */ `
float heldEnclosure(float whole, float room) { return max(0.0, whole - max(0.0, 1.0 - sqrt(max(room, 0.0) / ${(1.1 * OCCLUSION_REACH).toFixed(1)}))); }
`;
export const HELD_ENCLOSURE_WGSL = /* wgsl */ `
fn heldEnclosure(whole: f32, room: f32) -> f32 { return max(0.0, whole - max(0.0, 1.0 - sqrt(max(room, 0.0) / ${(1.1 * OCCLUSION_REACH).toFixed(1)}))); }
`;

/** The curvature, in turns of the normal per scene unit (1/ångström), from which a wall counts as creased: a rim tighter than a radius of about 0.7 ångström. */
export const CREASE_CURVATURE = 1.4;
/** The crease stencil's step, in march steps (half grid spacings): one grid spacing, on the smooth read below. */
export const CREASE_REACH = 2;

/** The share of a crease's curvature from which a wall's own, told from cheap reads that are spread over a grid spacing either side, is looked at closer: the spread flattens a rim. */
const CREASE_HINT = 0.7;

/**
 * A crease line: how strongly a line is drawn at a wall point, 0 to 1, where the wall turns sharply, as at the rim of an opening.
 *
 * The field's second derivative along a direction in the wall's tangent plane is that direction's curvature times the field's slope. A few cheap reads give the plane's whole tensor (`creaseTensor`, the program's), whose larger principal curvature and its direction follow in closed form, and most walls are seen there to be too flat for a line and stop. Only then is the smooth field read, at five points across the crease a stencil step apart, whose second differences here and either side place the crest by a parabola. The line is drawn within `halfWidth` device pixels of the crest, with a soft last pixel, wherever the crest's curvature passes `CREASE_CURVATURE`. Only the nearest wall is lined: lines on a wall seen through another crowd the picture.
 *
 * A program supplies `surfaceField(g)`, the smooth field at the fractional point `g`, and `creaseTensor(g, e1, e2, reach)`, its second derivatives there along the scene directions e1 and e2 and across the two, each a scene unit. `reach` is the stencil's step and `slope` the field's gradient length, both in scene units; `pixelWorld` is the scene length one device pixel spans at the hit.
 */
export const CREASE_GLSL = /* glsl */ `
// One direction in the wall's tangent plane, the way it leans from the ray.
vec3 creaseTangent(vec3 normal, vec3 dir) {
  vec3 e = cross(normal, dir);
  float turned = dot(e, e);
  return turned < 1e-6 ? normalize(cross(normal, abs(normal.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0))) : e * inversesqrt(turned);
}
float surfaceCrease(vec3 f, vec3 normal, float slope, vec3 dir, mat3 toFractional, float reach, float pixelWorld, float halfWidth) {
  vec3 e1 = creaseTangent(normal, dir);
  vec3 e2 = cross(normal, e1);
  // The larger principal bend of the tangent plane's tensor and, in the plane's two directions, the way it runs.
  vec3 h = creaseTensor(f, e1, e2, reach);
  float mean = 0.5 * (h.x + h.y);
  float most = mean + (mean < 0.0 ? -1.0 : 1.0) * sqrt(0.25 * (h.x - h.y) * (h.x - h.y) + h.z * h.z);
  if (abs(most) < ${(CREASE_HINT * CREASE_CURVATURE).toFixed(3)} * slope) return 0.0;
  vec2 along = abs(most - h.y) > abs(most - h.x) ? vec2(most - h.y, h.z) : vec2(h.z, most - h.x);
  along = dot(along, along) < 1e-12 ? vec2(1.0, 0.0) : normalize(along);
  vec3 across = along.x * e1 + along.y * e2;
  vec3 c = toFractional * (across * reach);
  // The second differences here, a step before and a step after.
  vec3 bends = vec3(0.0);
  for (int at = -2; at <= 2; at++) {
    vec3 away = abs(vec3(float(at)) - vec3(0.0, -1.0, 1.0));
    bends += surfaceField(f + float(at) * c) * (vec3(equal(away, vec3(1.0))) - 2.0 * vec3(equal(away, vec3(0.0))));
  }
  bends *= most < 0.0 ? -1.0 : 1.0;
  float bend = bends.y - 2.0 * bends.x + bends.z;
  if (bends.x <= 0.0 || bend > -0.15 * bends.x) return 0.0;
  float offset = 0.5 * (bends.y - bends.z) / bend;
  if (abs(offset) > 1.0) return 0.0;
  float curvature = (bends.x - 0.25 * (bends.y - bends.z) * offset) / max(reach * reach * slope, 1e-9);
  float seen = sqrt(max(1.0 - dot(across, dir) * dot(across, dir), 0.16));
  float pixels = abs(offset) * reach * seen / max(pixelWorld, 1e-9);
  return smoothstep(${CREASE_CURVATURE.toFixed(2)}, ${(1.4 * CREASE_CURVATURE).toFixed(2)}, curvature) * (1.0 - smoothstep(halfWidth - 0.5, halfWidth + 0.5, pixels));
}
`;

export const CREASE_WGSL = /* wgsl */ `
fn creaseTangent(normal: vec3f, dir: vec3f) -> vec3f {
  let e = cross(normal, dir);
  let turned = dot(e, e);
  if (turned < 1e-6) { return normalize(cross(normal, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(normal.x) < 0.9))); }
  return e * inverseSqrt(turned);
}
fn surfaceCrease(f: vec3f, normal: vec3f, slope: f32, dir: vec3f, toFractional: mat3x3f, reach: f32, pixelWorld: f32, halfWidth: f32) -> f32 {
  let e1 = creaseTangent(normal, dir);
  let e2 = cross(normal, e1);
  // The larger principal bend of the tangent plane's tensor and, in the plane's two directions, the way it runs.
  let h = creaseTensor(f, e1, e2, reach);
  let mean = 0.5 * (h.x + h.y);
  let most = mean + select(1.0, -1.0, mean < 0.0) * sqrt(0.25 * (h.x - h.y) * (h.x - h.y) + h.z * h.z);
  if (abs(most) < ${(CREASE_HINT * CREASE_CURVATURE).toFixed(3)} * slope) { return 0.0; }
  var along = select(vec2f(h.z, most - h.x), vec2f(most - h.y, h.z), abs(most - h.y) > abs(most - h.x));
  if (dot(along, along) < 1e-12) { along = vec2f(1.0, 0.0); } else { along = normalize(along); }
  let across = along.x * e1 + along.y * e2;
  let c = toFractional * (across * reach);
  // The second differences here, a step before and a step after.
  var bends = vec3f(0.0);
  for (var at = -2; at <= 2; at++) {
    let away = abs(vec3f(f32(at)) - vec3f(0.0, -1.0, 1.0));
    bends += surfaceField(f + f32(at) * c) * (select(vec3f(0.0), vec3f(1.0), away == vec3f(1.0)) - select(vec3f(0.0), vec3f(2.0), away == vec3f(0.0)));
  }
  bends *= select(1.0, -1.0, most < 0.0);
  let bend = bends.y - 2.0 * bends.x + bends.z;
  if (bends.x <= 0.0 || bend > -0.15 * bends.x) { return 0.0; }
  let offset = 0.5 * (bends.y - bends.z) / bend;
  if (abs(offset) > 1.0) { return 0.0; }
  let curvature = (bends.x - 0.25 * (bends.y - bends.z) * offset) / max(reach * reach * slope, 1e-9);
  let seen = sqrt(max(1.0 - dot(across, dir) * dot(across, dir), 0.16));
  let pixels = abs(offset) * reach * seen / max(pixelWorld, 1e-9);
  return smoothstep(${CREASE_CURVATURE.toFixed(2)}, ${(1.4 * CREASE_CURVATURE).toFixed(2)}, curvature) * (1.0 - smoothstep(halfWidth - 0.5, halfWidth + 0.5, pixels));
}
`;

/**
 * A smooth read of a periodic field texture for shading: the cubic B-spline through its samples, whose value, slope and curvature are all continuous, where the march's own interpolant is flat pieces with a kink at every grid cell.
 *
 * Eight filtered reads weigh the sixty-four samples around the point (Sigg and Hadwiger, "Fast third-order texture filtering", GPU Gems 2, 2005, chapter 20). The texture repeats, so a read across a cell face is the neighbouring cell's. `at` is the point in the texture's own axis order, from 0 to 1 across the cell, and `size` its samples along each axis. Shading only: the crease line reads it, and the march and the surface it finds do not.
 */
export const CUBIC_GLSL = /* glsl */ `
float cubicRead(sampler3D volume, vec3 at, vec3 size, vec4 channels) {
  vec3 x = at * size - 0.5;
  vec3 base = floor(x);
  vec3 t = x - base;
  vec3 t2 = t * t;
  vec3 t3 = t2 * t;
  vec3 w0 = (1.0 - 3.0 * t + 3.0 * t2 - t3) / 6.0;
  vec3 w1 = (4.0 - 6.0 * t2 + 3.0 * t3) / 6.0;
  vec3 w3 = t3 / 6.0;
  vec3 w2 = 1.0 - w0 - w1 - w3;
  vec3 low = w0 + w1;
  vec3 high = w2 + w3;
  vec3 near = (base - 0.5 + w1 / low) / size;
  vec3 far = (base + 1.5 + w3 / high) / size;
  float sum = 0.0;
  for (int corner = 0; corner < 8; corner++) {
    vec3 upper = vec3(float(corner & 1), float((corner >> 1) & 1), float((corner >> 2) & 1));
    vec3 weight = mix(low, high, upper);
    sum += weight.x * weight.y * weight.z * dot(textureLod(volume, mix(near, far, upper), 0.0), channels);
  }
  return sum;
}
`;

export const CUBIC_WGSL = /* wgsl */ `
fn cubicRead(volume: texture_3d<f32>, filtering: sampler, at: vec3f, size: vec3f, channels: vec4f) -> f32 {
  let x = at * size - 0.5;
  let base = floor(x);
  let t = x - base;
  let t2 = t * t;
  let t3 = t2 * t;
  let w0 = (1.0 - 3.0 * t + 3.0 * t2 - t3) / 6.0;
  let w1 = (4.0 - 6.0 * t2 + 3.0 * t3) / 6.0;
  let w3 = t3 / 6.0;
  let w2 = 1.0 - w0 - w1 - w3;
  let low = w0 + w1;
  let high = w2 + w3;
  let near = (base - 0.5 + w1 / low) / size;
  let far = (base + 1.5 + w3 / high) / size;
  var sum = 0.0;
  for (var corner = 0; corner < 8; corner++) {
    let upper = vec3<bool>((corner & 1) != 0, (corner & 2) != 0, (corner & 4) != 0);
    let weight = select(low, high, upper);
    sum += weight.x * weight.y * weight.z * dot(textureSampleLevel(volume, filtering, select(near, far, upper), 0.0), channels);
  }
  return sum;
}
`;
