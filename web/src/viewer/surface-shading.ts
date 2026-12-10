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

const DISTANCES = "0.32, 0.8, 1.6, 2.72, 4.0";
const WEIGHTS = "0.2857, 0.2429, 0.2, 0.1571, 0.1143";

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

export const OCCLUSION_WGSL = /* wgsl */ `
fn surfaceOcclusion(f: vec3f, point: vec3f, normal: vec3f, toFractional: mat3x3f) -> f32 {
  var distances = array<f32, 5>(${DISTANCES});
  var weights = array<f32, 5>(${WEIGHTS});
  var sum = 0.0;
  for (var at = 0; at < 5; at++) {
    let along = normal * distances[at];
    let g = f + toFractional * along;
    if (!surfaceOpen(g, point + along)) { sum += weights[at] * surfaceSolid(g); }
  }
  return clamp(sum, 0.0, 1.0);
}
`;

/** The curvature, in turns of the normal per scene unit (1/ångström), from which a wall counts as creased: a rim tighter than a radius of about 0.7 ångström. */
export const CREASE_CURVATURE = 1.4;
/** The crease stencil's step, in march steps (half grid spacings): one grid spacing, on the smooth read below. */
export const CREASE_REACH = 2;

/**
 * A crease line: how strongly a line is drawn at a wall point, 0 to 1, where the wall turns sharply, as at the rim of an opening.
 *
 * The field's second difference along a direction in the wall's tangent plane is that direction's curvature times the field's slope. Four directions give the tangent plane's curvature tensor (nine reads), whose larger principal curvature and its direction follow in closed form; two second differences either side along that direction (four reads) place the crest by a parabola. The line is drawn within `halfWidth` device pixels of the crest, with a soft last pixel, wherever the crest's curvature passes `CREASE_CURVATURE`. Thirteen field reads at a hit, made in two loops, none along the march, and no buffer of its own. Only the nearest wall is lined: lines on a wall seen through another crowd the picture.
 *
 * A program supplies `surfaceField(g)`, the field at the fractional point `g`. `reach` is the stencil's step and `slope` the field's gradient length, both in scene units; `pixelWorld` is the scene length one device pixel spans at the hit.
 */
export const CREASE_GLSL = /* glsl */ `
float surfaceCrease(vec3 f, vec3 normal, vec3 dir, mat3 toFractional, float reach, float slope, float pixelWorld, float halfWidth) {
  vec3 e1 = cross(normal, dir);
  float turned = dot(e1, e1);
  e1 = turned < 1e-6 ? normalize(cross(normal, abs(normal.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0))) : e1 * inversesqrt(turned);
  vec3 e2 = cross(normal, e1);
  vec3 a = toFractional * (e1 * reach);
  vec3 b = toFractional * (e2 * reach);
  vec3 p = 0.70710678 * (a + b);
  vec3 q = 0.70710678 * (a - b);
  // The centre and the four directions' two ends, read in one loop: a compiler that expands every read in place keeps one copy of the field.
  vec3 ends[9] = vec3[9](vec3(0.0), a, -a, b, -b, p, -p, q, -q);
  float read[9];
  for (int at = 0; at < 9; at++) read[at] = surfaceField(f + ends[at]);
  float centre = read[0];
  float h11 = read[1] + read[2] - 2.0 * centre;
  float h22 = read[3] + read[4] - 2.0 * centre;
  float h12 = 0.5 * (read[5] + read[6] - read[7] - read[8]);
  float mean = 0.5 * (h11 + h22);
  float principal = mean + (mean < 0.0 ? -1.0 : 1.0) * sqrt(0.25 * (h11 - h22) * (h11 - h22) + h12 * h12);
  vec2 along = abs(principal - h22) > abs(principal - h11) ? vec2(principal - h22, h12) : vec2(h12, principal - h11);
  along = dot(along, along) < 1e-12 ? vec2(1.0, 0.0) : normalize(along);
  vec3 across = along.x * e1 + along.y * e2;
  vec3 c = toFractional * (across * reach);
  float steps[4] = float[4](-2.0, -1.0, 1.0, 2.0);
  float line[4];
  for (int at = 0; at < 4; at++) line[at] = surfaceField(f + steps[at] * c);
  float way = principal < 0.0 ? -1.0 : 1.0;
  float here = way * (line[1] + line[2] - 2.0 * centre);
  float before = way * (line[0] + centre - 2.0 * line[1]);
  float after = way * (centre + line[3] - 2.0 * line[2]);
  float bend = before - 2.0 * here + after;
  if (here <= 0.0 || bend > -0.15 * here) return 0.0;
  float offset = 0.5 * (before - after) / bend;
  if (abs(offset) > 1.0) return 0.0;
  float curvature = (here - 0.25 * (before - after) * offset) / max(reach * reach * slope, 1e-9);
  float seen = sqrt(max(1.0 - dot(across, dir) * dot(across, dir), 0.16));
  float pixels = abs(offset) * reach * seen / max(pixelWorld, 1e-9);
  return smoothstep(${CREASE_CURVATURE.toFixed(2)}, ${(1.4 * CREASE_CURVATURE).toFixed(2)}, curvature) * (1.0 - smoothstep(halfWidth - 0.5, halfWidth + 0.5, pixels));
}
`;

export const CREASE_WGSL = /* wgsl */ `
fn surfaceCrease(f: vec3f, normal: vec3f, dir: vec3f, toFractional: mat3x3f, reach: f32, slope: f32, pixelWorld: f32, halfWidth: f32) -> f32 {
  var e1 = cross(normal, dir);
  let turned = dot(e1, e1);
  if (turned < 1e-6) { e1 = normalize(cross(normal, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(normal.x) < 0.9))); }
  else { e1 = e1 * inverseSqrt(turned); }
  let e2 = cross(normal, e1);
  let a = toFractional * (e1 * reach);
  let b = toFractional * (e2 * reach);
  let p = 0.70710678 * (a + b);
  let q = 0.70710678 * (a - b);
  // The centre and the four directions' two ends, read in one loop: a compiler that expands every read in place keeps one copy of the field.
  var ends = array<vec3f, 9>(vec3f(0.0), a, -a, b, -b, p, -p, q, -q);
  var read: array<f32, 9>;
  // Seven reads: the centre, both tangent axes, and one diagonal, whose second difference is the mean of the axes' plus the mixed term; so the whole tangent tensor is known, and a wall whose larger curvature is under four fifths of a crease's carries no line, saddles included.
  for (var at = 0; at < 7; at++) { read[at] = surfaceField(f + ends[at]); }
  let centre = read[0];
  let h11 = read[1] + read[2] - 2.0 * centre;
  let h22 = read[3] + read[4] - 2.0 * centre;
  let h12 = (read[5] + read[6] - 2.0 * centre) - 0.5 * (h11 + h22);
  if (0.5 * abs(h11 + h22) + sqrt(0.25 * (h11 - h22) * (h11 - h22) + h12 * h12) < ${(0.8 * CREASE_CURVATURE).toFixed(3)} * reach * reach * slope) { return 0.0; }
  let mean = 0.5 * (h11 + h22);
  let principal = mean + select(1.0, -1.0, mean < 0.0) * sqrt(0.25 * (h11 - h22) * (h11 - h22) + h12 * h12);
  var along = select(vec2f(h12, principal - h11), vec2f(principal - h22, h12), abs(principal - h22) > abs(principal - h11));
  if (dot(along, along) < 1e-12) { along = vec2f(1.0, 0.0); } else { along = normalize(along); }
  let across = along.x * e1 + along.y * e2;
  let c = toFractional * (across * reach);
  var steps = array<f32, 4>(-2.0, -1.0, 1.0, 2.0);
  var line: array<f32, 4>;
  for (var at = 0; at < 4; at++) { line[at] = surfaceField(f + steps[at] * c); }
  let way = select(1.0, -1.0, principal < 0.0);
  let here = way * (line[1] + line[2] - 2.0 * centre);
  let before = way * (line[0] + centre - 2.0 * line[1]);
  let after = way * (centre + line[3] - 2.0 * line[2]);
  let bend = before - 2.0 * here + after;
  if (here <= 0.0 || bend > -0.15 * here) { return 0.0; }
  let offset = 0.5 * (before - after) / bend;
  if (abs(offset) > 1.0) { return 0.0; }
  let curvature = (here - 0.25 * (before - after) * offset) / max(reach * reach * slope, 1e-9);
  let seen = sqrt(max(1.0 - dot(across, dir) * dot(across, dir), 0.16));
  let pixels = abs(offset) * reach * seen / max(pixelWorld, 1e-9);
  return smoothstep(${CREASE_CURVATURE.toFixed(2)}, ${(1.4 * CREASE_CURVATURE).toFixed(2)}, curvature) * (1.0 - smoothstep(halfWidth - 0.5, halfWidth + 0.5, pixels));
}
`;

/**
 * A smooth read of a periodic field texture for shading: the cubic B-spline through its samples, whose value, slope and curvature are all continuous, where the march's own interpolant is flat pieces with a kink at every grid cell.
 *
 * Eight filtered reads weigh the sixty-four samples around the point (Sigg and Hadwiger, "Fast third-order texture filtering", GPU Gems 2, 2005, chapter 20). The texture repeats, so a read across a cell face is the neighbouring cell's. `at` is the point in the texture's own axis order, from 0 to 1 across the cell, and `size` its samples along each axis. Shading only: the march and the surface it finds are unchanged. The crease line reads it; the normal reads its slope (`cubicSlope`, below).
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

/**
 * The slope of the same cubic B-spline, exactly, for the shading normal: per texture axis, the change per sample along it of the texture's channels weighed by `channels` (the played step's four frames by their weights; one frame's inside-ness alone). The smooth read takes `channels` the same way.
 *
 * The spline's derivative weighs the four samples along an axis by two negative weights, then two positive ones, of equal sums; so the pairing that reads the value in two filtered reads an axis reads the derivative in two as well, and the slope along one axis is eight reads, twenty-four for the three (Sigg and Hadwiger, as above, section 20.3 on derivative filters). Central differences of the smooth read took forty-eight and were the slope of a field blurred a second time. The reads sit in one loop, so a compiler that expands each in place keeps one copy, and each is weighed down to one number as it is read: a read kept as four channels held twelve sums through the loop, and on one card the whole program then ran slower than with the forty-eight reads.
 */
export const CUBIC_SLOPE_GLSL = /* glsl */ `
vec3 cubicSlope(sampler3D volume, vec3 at, vec3 size, vec4 channels) {
  vec3 x = at * size - 0.5;
  vec3 base = floor(x);
  vec3 t = x - base;
  vec3 t2 = t * t;
  vec3 t3 = t2 * t;
  vec3 w0 = (1.0 - 3.0 * t + 3.0 * t2 - t3) / 6.0;
  vec3 w1 = (4.0 - 6.0 * t2 + 3.0 * t3) / 6.0;
  vec3 w3 = t3 / 6.0;
  vec3 high = 1.0 - w0 - w1;
  vec3 low = w0 + w1;
  vec3 near = (base - 0.5 + w1 / low) / size;
  vec3 far = (base + 1.5 + w3 / high) / size;
  // The derivative's weights: the first two sum to -rise and the last two to rise, never zero.
  vec3 rise = 0.5 + t - t2;
  vec3 lowSpot = (base - 0.5 + (2.0 * t - 1.5 * t2) / rise) / size;
  vec3 highSpot = (base + 1.5 + 0.5 * t2 / rise) / size;
  // One loop over the eight corners, three reads each: along its own axis a read takes the derivative's pair in place of the value's. Each read is weighed down to one number at once, so the loop carries three sums.
  vec3 slope = vec3(0.0);
  for (int corner = 0; corner < 8; corner++) {
    vec3 upper = vec3(float(corner & 1), float((corner >> 1) & 1), float((corner >> 2) & 1));
    vec3 weight = mix(low, high, upper);
    vec3 spot = mix(near, far, upper);
    vec3 steep = (2.0 * upper - 1.0) * rise;
    vec3 steepSpot = mix(lowSpot, highSpot, upper);
    slope += vec3(
      steep.x * weight.y * weight.z * dot(textureLod(volume, vec3(steepSpot.x, spot.y, spot.z), 0.0), channels),
      weight.x * steep.y * weight.z * dot(textureLod(volume, vec3(spot.x, steepSpot.y, spot.z), 0.0), channels),
      weight.x * weight.y * steep.z * dot(textureLod(volume, vec3(spot.x, spot.y, steepSpot.z), 0.0), channels));
  }
  return slope;
}
`;

export const CUBIC_SLOPE_WGSL = /* wgsl */ `
fn cubicSlope(volume: texture_3d<f32>, filtering: sampler, at: vec3f, size: vec3f, channels: vec4f) -> vec3f {
  let x = at * size - 0.5;
  let base = floor(x);
  let t = x - base;
  let t2 = t * t;
  let t3 = t2 * t;
  let w0 = (1.0 - 3.0 * t + 3.0 * t2 - t3) / 6.0;
  let w1 = (4.0 - 6.0 * t2 + 3.0 * t3) / 6.0;
  let w3 = t3 / 6.0;
  let high = 1.0 - w0 - w1;
  let low = w0 + w1;
  let near = (base - 0.5 + w1 / low) / size;
  let far = (base + 1.5 + w3 / high) / size;
  // The derivative's weights: the first two sum to -rise and the last two to rise, never zero.
  let rise = 0.5 + t - t2;
  let lowSpot = (base - 0.5 + (2.0 * t - 1.5 * t2) / rise) / size;
  let highSpot = (base + 1.5 + 0.5 * t2 / rise) / size;
  // One loop over the eight corners, three reads each: along its own axis a read takes the derivative's pair in place of the value's. Each read is weighed down to one number at once, so the loop carries three sums.
  var slope = vec3f(0.0);
  for (var corner = 0; corner < 8; corner++) {
    let upper = vec3<bool>((corner & 1) != 0, (corner & 2) != 0, (corner & 4) != 0);
    let weight = select(low, high, upper);
    let spot = select(near, far, upper);
    let steep = select(-rise, rise, upper);
    let steepSpot = select(lowSpot, highSpot, upper);
    slope += vec3f(
      steep.x * weight.y * weight.z * dot(textureSampleLevel(volume, filtering, vec3f(steepSpot.x, spot.y, spot.z), 0.0), channels),
      weight.x * steep.y * weight.z * dot(textureSampleLevel(volume, filtering, vec3f(spot.x, steepSpot.y, spot.z), 0.0), channels),
      weight.x * weight.y * steep.z * dot(textureSampleLevel(volume, filtering, vec3f(spot.x, spot.y, steepSpot.z), 0.0), channels));
  }
  return slope;
}
`;
