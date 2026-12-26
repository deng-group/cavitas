import { ATOM_TEXEL } from "./copy-rows";
import { ENGINE_ROWS } from "./row-store-wgsl";
/** Camera arithmetic, uniform layout and packed position reads shared by WebGPU passes. */
/** The frame, shared by every draw: the camera and the canvas. */
export const FRAME_BYTES = 256;
/** One drawn mesh's own: everything its material holds, and whether its rows come from a list. */
export const GROUP_BYTES = 256;
/** The part of `GROUP_BYTES` a draw binds. */
export const GROUP_SIZE = 256;
/** The pyramid's levels: width, height and offset of each, at most this many. */
export const LEVELS = 16;
/** Rows a culling workgroup takes. */
export const BLOCK = 256;

/** The frame's and a drawn mesh's uniforms, as `writeUniforms` in `gpu/drawer.ts` lays them out; shared with `viewer/points/`. */
export const FRAME_GROUP = /* wgsl */ `
// The picture's size and one pixel in NDC; a tile of a larger picture is drawn at its origin and extent in the
// picture's pixels (the whole picture: 0 and its size).
struct Frame {
  projection: mat4x4f,
  pixel: vec2f, size: vec2f,
  origin: vec2f, extent: vec2f,
  // A point of the home cell's mesh space to its fractional coordinates, and the share of the canvas a moving frame
  // is drawn at (1 for the whole): farCopy. Then the samples a pixel the frame is drawn at, and 1 where the pass's
  // viewport is the whole picture's, hung over the tile (gpu/tile-viewport.ts), so a vertex stays where it is.
  farInverse: mat3x3f, share: f32, samples: f32, overhang: f32,
};
struct Group {
  modelView: mat4x4f,
  opacity: f32, veil: f32, fogLevel: f32, lightFloor: f32,
  stickRadius: f32, hideBelow: f32, listed: u32, trim: f32,
  tint: vec3f, tinted: f32,
  profile: f32, backFace: f32, grow: f32, siteRadius: f32,
  easedPresence: f32, useSites: f32, fogNear: f32, fogFar: f32,
  weights: vec4f,
  lightDirection: vec3f, phase: f32,
  fogColor: vec3f, curved: f32,
  eye: vec3f, alphaTest: f32,
  texel: vec2f, screen: vec2f,
  inFront: f32, packing: u32, partsCut: f32,
  // gpu/splat.ts: the largest radius in device pixels an atom is splatted at (0: none), and its rows' ids there.
  splatBelow: f32, splatBase: u32, splatEnd: u32,
  // Bit 1: rows drawn lighter where they are far copies (farCopy). Bit 2: shapes not stored, computed by the draw.
  // Bit 4: markers.
  flags: u32,
  // Copies a base atom row has where the group's rows are kept compact (gpu/copy-rows.ts), else 0.
  copies: u32,
};
`;

/** The camera's arithmetic every draw shares: depth, pixels, quads; reads `frame` and `group`. Shared with `viewer/points/`. */
export const viewFor = (perspective?: string): string => /* wgsl */ `
// The depth WebGPU orders surfaces by, 0 at the near plane and 1 at the far one. Orthographic it is the value GL's depth
// buffer holds; under perspective it stays linear in distance rather than crowding towards 1 as clip z / w does, so
// two rows at nearly one distance do not tie, and culling's order of drawing cannot decide which shows.
fn depthOf(view: vec3f) -> f32 {
  let P = frame.projection;
  if (${perspective ?? "P[3][3] < 0.5"}) {
    let near = P[3][2] / (P[2][2] - 1.0);
    let far = P[3][2] / (P[2][2] + 1.0);
    return (-view.z - near) / (far - near);
  }
  let clip = P * vec4f(view, 1.0);
  return clip.z / clip.w * 0.5 + 0.5;
}
// A stick's quad reaches this far past its radius, in pixels: the least that covers every sample of a pixel whose
// centre the stick can shade, wherever in the pixel the samples sit.
const MARGIN = 0.71;
// At one sample a pixel is covered where its centre lies in the quad, and the quad without a margin already holds every
// centre the stick or sphere can shade: what is left is rounding (vertices snap to 1/256 pixel or finer), so a twentieth
// of a pixel (item 7 of the second rendering advice, 2026-11-29). Four samples keep MARGIN.
const MARGIN_ONE_SAMPLE = 0.05;
fn quadMargin() -> f32 { return select(MARGIN, MARGIN_ONE_SAMPLE, frame.samples == 1.0); }
// The centre of a fragment's pixel in the picture's pixels, y down.
fn pictureOf(position: vec4f) -> vec2f { return floor(position.xy) + frame.origin + 0.5; }
// A clip position in the picture moved onto the tile drawn: the same position for the whole picture.
fn onTile(clip: vec4f) -> vec4f {
  if (frame.overhang > 0.5) { return clip; }
  let scale = frame.size / frame.extent;
  let shift = vec2f((frame.size.x - 2.0 * frame.origin.x) / frame.extent.x - 1.0, 1.0 - (frame.size.y - 2.0 * frame.origin.y) / frame.extent.y);
  return vec4f(clip.xy * scale + clip.w * shift, clip.zw);
}
fn onePixel() -> f32 { return max(frame.pixel.x / frame.projection[0][0], frame.pixel.y / frame.projection[1][1]); }
fn isPerspective() -> bool { return ${perspective ?? "frame.projection[3][3] < 0.5"}; }
// One device pixel at a view depth: the same everywhere under an orthographic camera.
fn pixelAt(viewZ: f32) -> f32 { return onePixel() * select(1.0, max(-viewZ, 0.0), isPerspective()); }
// gl/sphere-quad.ts: how far from the camera's plane, in its own radii, a sphere must stand for a quad to bound it.
const BOUNDED = 1.001;
// gl/sphere-quad.ts silhouetteHalf: how far along either screen axis a sphere's perspective silhouette reaches, in
// radii at its depth; 0 where it reaches the camera's plane.
fn silhouetteHalf(v: vec3f, r: f32) -> f32 {
  let q = -v.z;
  if (q <= r * BOUNDED) { return 0.0; }
  let rho = length(v.xy);
  let u = select(vec2f(1.0, 0.0), v.xy / rho, rho > 0.0);
  let depth = q * q - r * r;
  let shift = rho * r / depth;
  let radial = q * sqrt(depth + rho * rho) / depth;
  let across = q / sqrt(depth);
  let reach = abs(u) * shift + sqrt(radial * radial * u * u + across * across * u.yx * u.yx);
  return max(reach.x, reach.y);
}
// gl/stick-quad.ts: where a view point lands on the plane of projection, and how far a sphere of radius r there
// reaches on it.
fn flatOf(view: vec3f) -> vec2f { return select(view.xy, view.xy / -view.z, isPerspective()); }
fn reachOf(view: vec3f, r: f32) -> f32 {
  if (!isPerspective()) { return r; }
  return r * dot(view, view) / (view.z * (view.z * sqrt(dot(view, view) - r * r) + length(view.xy) * r));
}
// A sphere's quad, as a half-side in its radii at its depth: the half-angle it subtends and its lean off the axis,
// or under perspective the exact silhouette where that is larger.
fn sphereHalf(centre: vec3f, r: f32) -> f32 {
  let awayBy = length(centre);
  let spread = select(2.0, awayBy / sqrt(awayBy * awayBy - r * r), awayBy > r);
  if (!isPerspective()) { return min(spread, 8.0); }
  let axial = awayBy / max(-centre.z, 1e-4);
  return max(min(spread * axial * axial, 8.0), silhouetteHalf(centre, r));
}
struct AtomShape { centre: vec3f, radius: f32 };
struct StickShape {
  start: vec3f, end: vec3f,
  shownStart: vec3f, shownEnd: vec3f,
  startAtom: vec3f, endAtom: vec3f,
  radius: f32, present: f32, drawn: bool,
};
// Each row's shape in the mesh's own space, written by the shape pass whenever the positions or the uniforms it
// reads change, not when the camera moves: an atom one vec4 (its centre, and the radius the size rule judges, never
// negative, or ABSENT where its site is not in the frame), a stick four (its two ends, a lane fixed by a third atom
// applied, and its radius; presence; the fractions along it where it starts, ends and is shown; that lane's shift and
// the lateral offset of any lane).
const ATOM_SHAPE = 1u;
const STICK_SHAPE = 4u;
const ABSENT = -1.0;
// While a moving frame is drawn at a share of the canvas, a far copy (beyond the home cell's neighbours) of a mesh
// that allows it is drawn lighter: its bonds and markers not at all, its atoms only from 1.5 drawn pixels of radius.
fn farCopy(p: vec3f) -> bool {
  if (frame.share >= 1.0 || (group.flags & 1u) == 0u) { return false; }
  let f = frame.farInverse * p;
  return any(f < vec3f(-1.0)) || any(f >= vec3f(2.0));
}
// An atom's stored radius as drawn: widened by grow, or 0 for an absent atom.
fn drawnRadius(stored: f32) -> f32 { return select(0.0, stored + group.grow, stored >= 0.0); }
`;

export const VIEW = viewFor();

export const BASE = FRAME_GROUP + /* wgsl */ `
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<uniform> group: Group;
@group(0) @binding(2) var<storage, read> rows: array<vec4f>;
` + VIEW + ENGINE_ROWS + ATOM_TEXEL;

/** A site's place and presence, from `siteSample`. */
const SITE_READS = /* wgsl */ `
// Nothing moved and wholly present for a mesh whose rows name no site (a marker placed by its own row).
fn siteAt(index: f32) -> vec4f {
  if (group.useSites < 0.5) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  return siteSample(index);
}
fn presenceOf(site: vec4f) -> f32 { return clamp(site.w, 0.0, 1.0); }
// An atom's or a badge's presence as it fades: eased where the material eases it.
fn shownPresenceOf(site: vec4f) -> f32 {
  let present = presenceOf(site);
  if (group.easedPresence > 0.5) { return present * present * (3.0 - 2.0 * present); }
  return present;
}
`;

/** The four position frames from binding `first` on, and a site's place and presence read from them. */
export const positionsAt = (first: number): string => /* wgsl */ `
@group(0) @binding(${first}) var<storage, read> positionsBefore: array<vec4f>;
@group(0) @binding(${first + 1}) var<storage, read> positionsFrom: array<vec4f>;
@group(0) @binding(${first + 2}) var<storage, read> positionsTo: array<vec4f>;
@group(0) @binding(${first + 3}) var<storage, read> positionsAfter: array<vec4f>;

// gl/imposters.ts SAMPLE: a still frame mixes two, a played one weighs four, a weight of nothing is not read.
fn siteSample(index: f32) -> vec4f {
  let at = u32(index + 0.5);
  if (group.curved < 0.5) {
    if (group.phase == 0.0) { return positionsFrom[at]; }
    return mix(positionsFrom[at], positionsTo[at], group.phase);
  }
  var sum = vec4f(0.0);
  if (group.weights.x != 0.0) { sum += group.weights.x * positionsBefore[at]; }
  if (group.weights.y != 0.0) { sum += group.weights.y * positionsFrom[at]; }
  if (group.weights.z != 0.0) { sum += group.weights.z * positionsTo[at]; }
  if (group.weights.w != 0.0) { sum += group.weights.w * positionsAfter[at]; }
  return sum;
}
` + SITE_READS;

/**
 * One position buffer at binding `binding`, read as it is: the shared positions stage's blend (`gpu/positions-stage.ts`)
 * or a still frame, which is what `siteSample` returns for a group whose uniforms say neither tween nor curve.
 */
export const positionsOne = (binding: number): string => /* wgsl */ `
@group(0) @binding(${binding}) var<storage, read> positionsFrom: array<vec4f>;
fn siteSample(index: f32) -> vec4f { return positionsFrom[u32(index + 0.5)]; }
` + SITE_READS;

