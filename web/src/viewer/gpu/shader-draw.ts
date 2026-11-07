/** Exact analytic surfaces, lighting and material shading. */
import { PARTS_DEPTH_SLACK } from "../gl/edge-depth";
import { BLUR } from "../gl/imposters";
import { ATOM_TEXELS, BOND_TEXELS } from "../gl/instances";
import { positionsAt } from "./shader-common";
import { STORED } from "./shader-shapes";
/** An imposter's light, fog, veil and tint, as `gl/imposters.ts` has them; shared with `viewer/points/`. */
export const LIGHTING = /* wgsl */ `
fn fogged(color: vec3f, viewDepth: f32) -> vec3f {
  if (group.fogLevel <= 0.0) { return color; }
  let span = max(group.fogFar - group.fogNear, 1e-6);
  let t = clamp((viewDepth - group.fogNear) / span, 0.0, 1.0) * group.fogLevel;
  return mix(color, group.fogColor, 1.0 - exp(-t * t));
}
fn veiled(color: vec3f, rowVeil: f32) -> vec3f {
  return mix(color, group.fogColor, 1.0 - (1.0 - rowVeil) * (1.0 - group.veil));
}
fn lambert(normal: vec3f) -> f32 {
  let raw = max(dot(normal, group.lightDirection), 0.0);
  return group.lightFloor + raw * (1.0 - group.lightFloor);
}
fn pigment(own: vec3f) -> vec3f { return mix(own, group.tint, group.tinted); }
`;

export const DRAW = STORED + /* wgsl */ `
@group(0) @binding(4) var<storage, read> list: array<u32>;
fn rowOf(instance: u32) -> u32 { return select(instance, list[instance], group.listed == 1u); }
` + LIGHTING + /* wgsl */ `
// A quad as a four-vertex triangle strip.
const QUAD = array<vec2f, 4>(vec2f(-0.5, -0.5), vec2f(0.5, -0.5), vec2f(-0.5, 0.5), vec2f(0.5, 0.5));
struct Lit { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 };
`;

/**
 * What only some meshes pay for, so the rest do not: a border cut by the parts depth, and a mixed site's sectors.
 * Each shader comes plain and full; a mesh takes the full one only when its material asks (`sectorRows`, `partsDepth`).
 */
const CUT = /* wgsl */ `
// The edged parts' widened silhouettes alone, for an edge_through="parts" border (gl/parts-depth.ts).
@group(0) @binding(6) var partsDepth: texture_depth_2d;
fn cutByParts(position: vec4f, depth: f32) -> bool {
  if (group.partsCut < 0.5) { return false; }
  return depth > textureLoad(partsDepth, vec2i(floor(position.xy)), 0) + ${PARTS_DEPTH_SLACK.toExponential()};
}
`;

/**
 * An atom or a cavity marker: `sphereMaterial`'s orthographic path, its marker profiles included; `full` adds sectors and
 * the parts cut. Its presence is read from its site, after the draw's own bindings.
 */
export const sphereShader = (full: boolean): string => DRAW + positionsAt(7) + (full ? CUT : "") + /* wgsl */ `
${full ? `// A mixed site's sectors: cumulative share of the turn, then colour (gl/instances.ts sectorTexture).
@group(0) @binding(5) var<storage, read> sectors: array<vec4f>;` : ""}
struct AtomOut {
  @builtin(position) clip: vec4f,
  @location(0) centre: vec3f,
  @location(1) color: vec3f,
  @location(2) radius: f32,
  @location(3) alpha: f32,
  @location(4) veil: f32,${full ? `
  @location(5) @interpolate(flat) sectorStart: u32,
  @location(6) @interpolate(flat) sectorCount: u32,
  // The centre in window pixels counted from the bottom, as GL's gl_FragCoord counts them.
  @location(7) sectorCentre: vec2f,` : ""}
};
@vertex fn atomVertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> AtomOut {
  let row = rowOf(instance);
  let slot = row * ${ATOM_TEXELS}u;
  let looks = rows[slot + 1u]; let shade = rows[slot + 2u];
  let shape = atomShape(row);
  let drawn = shape.radius;
  var out: AtomOut;
  out.centre = shape.centre;
  let view = vec4f(shape.centre.xy + QUAD[vertex] * drawn * sphereHalf(shape.centre, drawn) * 2.0, shape.centre.z, 1.0);
  // GL clips z to -w..w and WebGPU to 0..w: moved, so the same quads are clipped at the near and far planes.
  let clip = frame.projection * view;
  out.clip = onTile(vec4f(clip.xy, (clip.z + clip.w) * 0.5, clip.w));
  out.color = looks.yzw;
  out.radius = drawn;
  out.alpha = shade.x * shownPresenceOf(siteAt(rows[slot].x));
  out.veil = shade.y;${full ? `
  out.sectorStart = u32(shade.z + 0.5);
  out.sectorCount = u32(shade.w + 0.5);
  let centreClip = frame.projection * vec4f(shape.centre, 1.0);
  out.sectorCentre = (centreClip.xy / centreClip.w + 1.0) * 0.5 * frame.size;` : ""}
  return out;
}
${full ? `// gl/imposters.ts sectorColor: a mixed site's colour by the angle of the pixel round its centre on the screen.
fn sectorColor(in: AtomOut) -> vec3f {
  if (in.sectorCount == 0u) { return in.color; }
  let pixel = pictureOf(in.clip);
  let fragCoord = vec2f(pixel.x, frame.size.y - pixel.y);
  let angle = atan2(fragCoord.y - in.sectorCentre.y, fragCoord.x - in.sectorCentre.x);
  let share = fract(angle / 6.28318530718 + 1.0);
  for (var part = 0u; part < in.sectorCount; part += 1u) {
    let sector = sectors[in.sectorStart + part];
    if (share < sector.x || part == in.sectorCount - 1u) { return sector.yzw; }
  }
  return in.color;
}` : ""}
// gl/imposters.ts LIGHT: a blurred marker's share of its opacity by how far across the disc the fragment is, and a
// border's hairline at the silhouette; 1 for anything else.
fn shellAlpha(normal: vec3f, ray: vec3f) -> f32 {
  if (group.profile < 0.5 || group.profile > 2.5) { return 1.0; }
  let facing = abs(dot(normal, ray));
  let radius2 = 1.0 - facing * facing;
  if (group.profile > 1.5) {
    let off = sqrt(radius2) - ${BLUR.ring.toFixed(4)};
    return exp(-off * off / (2.0 * ${BLUR.ringSigma.toFixed(4)} * ${BLUR.ringSigma.toFixed(4)}));
  }
  return min(${BLUR.gain.toFixed(3)} * exp(-radius2 / (2.0 * ${BLUR.sigma.toFixed(3)} * ${BLUR.sigma.toFixed(3)})), 1.0 / max(group.opacity, 1e-3));
}
// An acrylic marker's grain, hashed from the pixel as GL counts it (rows from the bottom).
fn grain(color: vec3f, position: vec4f) -> vec3f {
  if (abs(group.profile - 3.0) > 0.5) { return color; }
  let fragCoord = vec2f(position.x + frame.origin.x, frame.size.y - position.y - frame.origin.y);
  let speck = fract(sin(dot(fragCoord, vec2f(12.9898, 78.233))) * 43758.545);
  return clamp(color + (speck - 0.5) * ${BLUR.noise.toFixed(3)}, vec3f(0.0), vec3f(1.0));
}
@fragment fn atomFragment(in: AtomOut) -> Lit {
  if (in.radius <= 0.0) { discard; }
  // Solved beside the atom, not from the camera plane: from hundreds of ångströms away the quadratic loses enough in
  // f32 to light pixels past a small atom's edge, which the culling test would not expect.
  // Under perspective, from the point on the ray nearest the centre: the same hit.
  let ray = select(vec3f(0.0, 0.0, -1.0), rayOf(in.clip), isPerspective());
  let beside = select(vec3f(centreOf(in.clip), in.centre.z), ray * dot(in.centre, ray), isPerspective());
  let aside = beside - in.centre;
  let root = in.radius * in.radius - dot(aside, aside);
  if (root < 0.0) { discard; }
  // A rim is the far wall of a wider sphere, seen from inside.
  let back = group.backFace > 0.5;
  let hit = beside + ray * select(-sqrt(root), sqrt(root), back);
  let normal = select(1.0, -1.0, back) * (hit - in.centre) / in.radius;
  ${full ? "if (cutByParts(in.clip, depthOf(hit))) { discard; }" : ""}
  let lit = grain(pigment(${full ? "sectorColor(in)" : "in.color"}) * lambert(normal), in.clip);
  return Lit(vec4f(veiled(fogged(lit, -hit.z), in.veil), in.alpha * group.opacity * shellAlpha(normal, ray)), depthOf(hit));
}
`;

/** A bond or any other stick: `cylinderMaterial`'s orthographic path, `gl/stick-quad.ts`'s quad and trim included; `full` adds the parts cut. */
export const stickShader = (full: boolean): string => DRAW + (full ? CUT : "") + /* wgsl */ `
struct StickOut {
  @builtin(position) clip: vec4f,
  @location(0) start: vec3f,
  @location(1) end: vec3f,
  @location(2) startColor: vec3f,
  @location(3) endColor: vec3f,
  @location(4) startAtom: vec3f,
  @location(5) endAtom: vec3f,
  @location(6) covers: vec2f,
  @location(7) radius: f32,
  @location(8) alpha: f32,
  @location(9) veil: f32,
};
fn stickCorner(corner: u32, a: vec3f, b: vec3f, r: f32) -> vec2f {
  let P = frame.projection;
  let start = flatOf(a); let end = flatOf(b);
  let width = max(reachOf(a, r), reachOf(b, r)) + MARGIN * onePixel();
  let axis = end - start;
  let span = length(axis);
  let along = select(vec2f(1.0, 0.0), axis / span, span > 1e-9);
  let aside = vec2f(-along.y, along.x);
  let base = start - along * width;
  let quad = QUAD[corner];
  let point = select(base, end + along * width, quad.x >= 0.0) + aside * (quad.y * 2.0 * width);
  if (isPerspective()) { return vec2f(P[0][0] * point.x - P[2][0], P[1][1] * point.y - P[2][1]); }
  return vec2f(P[0][0] * point.x + P[3][0], P[1][1] * point.y + P[3][1]);
}
@vertex fn stickVertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> StickOut {
  let row = rowOf(instance);
  let slot = row * ${BOND_TEXELS}u;
  let joins = rows[slot]; let nearLook = rows[slot + 3u]; let farLook = rows[slot + 4u]; let covers = rows[slot + 6u];
  let shape = stickShape(row);
  var out: StickOut;
  out.startAtom = shape.startAtom;
  out.endAtom = shape.endAtom;
  out.covers = covers.xy;
  out.veil = covers.z;
  out.start = shape.start;
  out.end = shape.end;
  out.radius = shape.radius;
  out.startColor = nearLook.xyz;
  out.endColor = farLook.xyz;
  out.alpha = joins.w * shape.present;
  var ndc: vec2f;
  if (!shape.drawn) { ndc = vec2f(2.0); }
  // A stick reaching the camera has no quad that holds it on the screen: it is given the whole screen.
  else if (isPerspective() && min(-shape.start.z, -shape.end.z) < 3.0 * shape.radius) { ndc = QUAD[vertex] * 2.0; }
  else { ndc = stickCorner(vertex, shape.shownStart, shape.shownEnd, shape.radius); }
  out.clip = onTile(vec4f(ndc, 0.0, 1.0));
  return out;
}
@fragment fn stickFragment(in: StickOut) -> Lit {
  if (in.radius <= 0.0) { discard; }
  let ray = select(vec3f(0.0, 0.0, -1.0), rayOf(in.clip), isPerspective());
  // Beside the stick's middle, as cylinderMaterial does: the same ray, solved without cancellation.
  let camera = select(vec3f(centreOf(in.clip), 0.0), vec3f(0.0), isPerspective());
  let origin = camera + ray * dot((in.start + in.end) * 0.5 - camera, ray);
  let axis = in.end - in.start;
  let span = max(length(axis), 1e-6);
  let along = axis / span;
  let offset = origin - in.start;
  let rayFlat = ray - along * dot(ray, along);
  let offsetFlat = offset - along * dot(offset, along);
  let a = dot(rayFlat, rayFlat);
  let b = 2.0 * dot(rayFlat, offsetFlat);
  let c = dot(offsetFlat, offsetFlat) - in.radius * in.radius;
  let root = b * b - 4.0 * a * c;
  if (root < 0.0 || a < 1e-12) { discard; }
  let back = group.backFace > 0.5;
  let hit = origin + ray * ((-b + select(-sqrt(root), sqrt(root), back)) / (2.0 * a));
  let down = dot(hit - in.start, along);
  if (down < 0.0 || down > span) { discard; }
  if (!back && (distance(hit, in.startAtom) < in.covers.x || distance(hit, in.endAtom) < in.covers.y)) { discard; }
  let normal = select(1.0, -1.0, back) * normalize(hit - (in.start + along * down));
  let depth = depthOf(hit) * 2.0 - 1.0;
  if (abs(depth) > 1.0) { discard; }
  ${full ? "if (cutByParts(in.clip, depth * 0.5 + 0.5)) { discard; }" : ""}
  let own = select(in.endColor, in.startColor, down < span * 0.5);
  let lit = pigment(own) * lambert(normal);
  return Lit(vec4f(veiled(fogged(lit, -hit.z), in.veil), in.alpha * group.opacity), depth * 0.5 + 0.5);
}
`;

