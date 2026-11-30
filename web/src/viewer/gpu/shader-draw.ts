/** Exact analytic surfaces, lighting and material shading. */
import { PARTS_DEPTH_SLACK } from "../gl/edge-depth";
import { BLUR } from "../gl/imposters";
import { positionsAt } from "./shader-common";
import { SITE_SHAPES, STORED } from "./shader-shapes";
import { ATOM_RECORD, LISTED_READS, STICK_RECORD } from "./listed-shapes-wgsl";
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
// A one-layer group's colour draw stands this much nearer than its depth draw wrote, so its nearest surface passes a
// less-equal test against it (gpu/drawer-encode.ts); 0 in every other pipeline.
override layerBias: f32 = 0.0;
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
export const sphereShader = (full: boolean): string => DRAW + positionsAt(7) + SITE_SHAPES + (full ? CUT : LISTED_READS) + /* wgsl */ `
// A far copy's atom the moving frame leaves out (gpu/shader-shapes.ts atomWholeFrom), where its group keeps it as a point
// (Group.flags bit 8): its centre in view space and its drawn radius, or a radius of 0 for any other row.
fn farPointOf(row: u32) -> AtomShape {
  if ((group.flags & 8u) == 0u) { return AtomShape(vec3f(0.0), 0.0); }
  var stored: vec4f;
  if ((group.flags & 2u) != 0u) { stored = atomShapeOf(row); } else { stored = shapes[row * ATOM_SHAPE]; }
  if (stored.w < 0.0 || !farCopy(stored.xyz)) { return AtomShape(vec3f(0.0), 0.0); }
  let centre = viewed(stored.xyz);
  let radius = drawnRadius(stored.w);
  if (radius < group.hideBelow * pixelAt(centre.z) || radius >= 1.5 * pixelAt(centre.z)) { return AtomShape(vec3f(0.0), 0.0); }
  return AtomShape(centre, radius);
}
// A group whose shapes are not stored (Group.flags bit 2) computes each row's from its row and the positions.
fn drawnAtomShape(row: u32) -> AtomShape {
  if ((group.flags & 2u) != 0u) { return atomShapeFrom(atomShapeOf(row)); }
  return atomShape(row);
}
// What a quad's vertex reads of its atom: its shape, looks, alpha (with its site's presence) and veil. A listed row with a
// record (gpu/listed-shapes-wgsl.ts) reads it there, computed once this frame by the same functions; any other row
// computes them from its row and its site.
struct AtomLook { shape: AtomShape, looks: vec4f, alpha: f32, veil: f32 };
fn atomLookOf(instance: u32) -> AtomLook {${full ? "" : `
  if (hasRecord(instance)) {
    let at = 1u + instance * ${ATOM_RECORD}u;
    let own = shapes[at + 1u];
    return AtomLook(atomShapeFrom(shapes[at]), rows[bitcast<u32>(own.z)], own.x, own.y);
  }`}
  let row = rowOf(instance);
  let shade = atomTexel(row, 2u);
  return AtomLook(drawnAtomShape(row), atomTexel(row, 1u), shade.x * shownPresenceOf(siteAt(atomTexel(row, 0u).x)), shade.y);
}
${full ? `// A mixed site's sectors: cumulative share of the turn, then colour (gl/instances.ts sectorTexture).
@group(0) @binding(5) var<storage, read> sectors: array<vec4f>;` : ""}
struct AtomOut {
  @builtin(position) clip: vec4f,
  @location(0) centre: vec3f,
  @location(1) color: vec3f,
  @location(2) radius: f32,
  @location(3) alpha: f32,
  @location(4) veil: f32,
  // A far copy's atom left out of a moving frame drawn smaller, kept as one pixel of its colour (Group.flags bit 8).
  @location(8) @interpolate(flat) point: f32,${full ? `
  @location(5) @interpolate(flat) sectorStart: u32,
  @location(6) @interpolate(flat) sectorCount: u32,
  // The centre in window pixels counted from the bottom, as GL's gl_FragCoord counts them.
  @location(7) sectorCentre: vec2f,` : ""}
};
@vertex fn atomVertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> AtomOut {
  let look = atomLookOf(instance);
  var shape = look.shape;
  var drawn = shape.radius;
  var out: AtomOut;
  out.point = 0.0;
  // Its quad half a drawn pixel each way from its centre.
  var half = drawn * sphereHalf(shape.centre, drawn);
  if (drawn <= 0.0) {
    let point = farPointOf(rowOf(instance));
    if (point.radius > 0.0) {
      shape = point;
      drawn = point.radius;
      half = 0.5 * pixelAt(point.centre.z);
      out.point = 1.0;
    }
  }
  out.centre = shape.centre;
  var view = vec4f(shape.centre.xy + QUAD[vertex] * half * 2.0, shape.centre.z, 1.0);
  if (out.point < 0.5 && tightQuad(shape.centre, drawn)) { view = vec4f(ellipseCorner(QUAD[vertex], shape.centre, drawn), 1.0); }
  // GL clips z to -w..w and WebGPU to 0..w: moved, so the same quads are clipped at the near and far planes.
  let clip = frame.projection * view;
  out.clip = onTile(vec4f(clip.xy, (clip.z + clip.w) * 0.5, clip.w));
  out.color = look.looks.yzw;
  out.radius = drawn;
  out.alpha = look.alpha;
  out.veil = look.veil;${full ? `
  let shade = atomTexel(rowOf(instance), 2u);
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
// Under perspective on a frame of one sample a pixel (a moving frame drawn at a share), a sphere clear of the camera's plane is drawn
// on the rectangle round its silhouette ellipse rather than on the square round its centre: one sample is shaded where a
// pixel's centre lies in the quad, and the rectangle, widened by MARGIN pixels, holds every pixel centre whose ray meets
// the sphere, as the square does, so the same pixels are shaded. A frame of four samples keeps the square, whose samples
// at the rim the rectangle would not cover alike.
fn tightQuad(centre: vec3f, r: f32) -> bool {
  return r > 0.0 && isPerspective() && frame.samples == 1.0 && -centre.z > r * BOUNDED;
}
// A corner (QUAD) of that rectangle, on the plane of the sphere's centre: the ellipse's centre v.xy q / (q^2 - r^2), its
// radial semi-axis r sqrt(q^2 - r^2 + rho^2) / (q^2 - r^2) and its other r / sqrt(q^2 - r^2) on the plane of projection
// (the tangent cone's section, as Mara and McGuire bound a projected sphere), scaled out to depth q.
fn ellipseCorner(corner: vec2f, centre: vec3f, r: f32) -> vec3f {
  let q = -centre.z;
  let depth = q * q - r * r;
  let rho = length(centre.xy);
  let u = select(vec2f(1.0, 0.0), centre.xy / rho, rho > 0.0);
  let widen = quadMargin() * onePixel();
  let major = r * sqrt(depth + rho * rho) / depth + widen;
  let minor = r / sqrt(depth) + widen;
  let flat = centre.xy * (q / depth) + u * (corner.x * 2.0 * major) + vec2f(-u.y, u.x) * (corner.y * 2.0 * minor);
  return vec3f(flat * q, -q);
}
// A marker's see-through shell, at the depth its quad stands at (its centre plane): no depth written by the shader, so the card rejects what is hidden before shading it.
@fragment fn atomFragmentFlat(in: AtomOut) -> @location(0) vec4f { return atomLit(in).color; }
@fragment fn atomFragment(in: AtomOut) -> Lit { return atomLit(in); }
fn atomLit(in: AtomOut) -> Lit {
  if (in.radius <= 0.0) { discard; }
  if (in.point > 0.5) {
    // gpu/coverage.ts: the Lambert sphere's phase law, the share of the pixel it covers, its near surface's depth.
    let toward = select(normalize(-in.centre), vec3f(0.0, 0.0, 1.0), !isPerspective());
    let strength = length(group.lightDirection);
    let facing = clamp(dot(group.lightDirection, toward) / max(strength, 1e-6), -1.0, 1.0);
    let phase = acos(facing);
    let lit = strength * (2.0 / 3.0) * (sin(phase) + (3.14159265359 - phase) * facing) / 3.14159265359;
    let across = in.radius / pixelAt(in.centre.z);
    let front = in.centre + toward * in.radius;
    let shaded = pigment(in.color) * (group.lightFloor + lit * (1.0 - group.lightFloor));
    return Lit(vec4f(veiled(fogged(shaded, -front.z), in.veil), min(3.14159265359 * across * across, 1.0) * in.alpha * group.opacity), depthOf(front) - layerBias);
  }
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
  return Lit(vec4f(veiled(fogged(lit, -hit.z), in.veil), in.alpha * group.opacity * shellAlpha(normal, ray)), depthOf(hit) - layerBias);
}
`;

/** A bond or any other stick: `cylinderMaterial`'s orthographic path, `gl/stick-quad.ts`'s quad and trim included; `full` adds the parts cut. */
export const stickShader = (full: boolean): string => DRAW + positionsAt(7) + SITE_SHAPES + (full ? CUT : LISTED_READS) + /* wgsl */ `
fn drawnStickShape(row: u32) -> StickShape {
  if ((group.flags & 2u) != 0u) {
    let shape = stickShapeOf(row);
    return stickShapeFrom(row, shape[0], shape[1], shape[2], shape[3]);
  }
  return stickShape(row);
}
// What a quad's vertex reads of its stick: its shape, looks, the atoms' covers and its alpha; from a listed row's record
// (its style named there) or from its row, as atomLookOf.
struct StickLook { shape: StickShape, nearLook: vec4f, farLook: vec4f, covers: vec4f, alpha: f32 };
fn stickLookOf(instance: u32) -> StickLook {${full ? "" : `
  if (hasRecord(instance)) {
    let at = 1u + instance * ${STICK_RECORD}u;
    let trims = shapes[at + 2u];
    let style = bitcast<u32>(trims.x);
    let nearLook = rows[style + 1u]; let farLook = rows[style + 2u];
    let covers = vec4f(rows[style + 3u].xyz, rows[style].w);
    let shape = stickShapeWith(covers.xy, shapes[at], shapes[at + 1u], vec4f(nearLook.w, farLook.w, trims.zw), shapes[at + 3u]);
    return StickLook(shape, nearLook, farLook, covers, rows[style].y);
  }`}
  let row = rowOf(instance);
  return StickLook(drawnStickShape(row), bondTexel(row, 3u), bondTexel(row, 4u), bondTexel(row, 6u), bondTexel(row, 0u).w);
}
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
  let width = max(reachOf(a, r), reachOf(b, r)) + quadMargin() * onePixel();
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
  let look = stickLookOf(instance);
  let shape = look.shape;
  var out: StickOut;
  out.startAtom = shape.startAtom;
  out.endAtom = shape.endAtom;
  out.covers = look.covers.xy;
  out.veil = look.covers.z;
  out.start = shape.start;
  out.end = shape.end;
  out.radius = shape.radius;
  out.startColor = look.nearLook.xyz;
  out.endColor = look.farLook.xyz;
  out.alpha = look.alpha * shape.present;
  var ndc: vec2f;
  // A stick wholly behind the camera draws nothing (its quad would be the whole screen).
  if (!shape.drawn || (isPerspective() && max(-shape.start.z, -shape.end.z) + shape.radius <= 0.0)) { ndc = vec2f(2.0); }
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
  return Lit(vec4f(veiled(fogged(lit, -hit.z), in.veil), in.alpha * group.opacity), depth * 0.5 + 0.5 - layerBias);
}
`;

