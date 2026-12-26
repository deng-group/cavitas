/** `gl/pieces.ts` in WGSL: the pieces of a layer's shapes, one quad a piece, solved in each pixel, or a triangle placed here. */
import { PIECE_TEXELS, type PieceKind } from "../../engine/layers/rows";
import { BASE, positionsAt } from "./shader-common";
import { LIGHTING } from "./shader-draw";
import { SPANS } from "./shader-piece-spans";
import { RIBBON_SHADER } from "./shader-ribbon";

/** The `Piece` uniforms' members in order, each with the floats it takes; a matrix's columns stand four floats apart. */
export const PIECE_LAYOUT = [
  ["lattice", 12], ["inverseLattice", 12], ["axes", 12],
  ["firstImage", 3], ["wraps", 1], ["images", 3], ["rowCount", 1], ["lower", 3], ["across", 1], ["upper", 3], ["cutOn", 1],
  ["cutPlane", 4], ["travel", 3], ["windowed", 1], ["timeWindow", 2], ["radiusScale", 2], ["head", 2], ["valueRange", 2],
  ["mapWindow", 2], ["valueLog", 1], ["painted", 1], ["layerBias", 1],
] as const;
const TYPES = { 1: "f32", 2: "vec2f", 3: "vec3f", 4: "vec4f", 12: "mat3x3f" } as const;
export const PIECE_FLOATS = 80;

const COMMON = BASE + positionsAt(3) + LIGHTING + /* wgsl */ `
struct Piece { ${PIECE_LAYOUT.map(([name, floats]) => `${name}: ${TYPES[floats]}`).join(", ")} };
@group(0) @binding(7) var<storage, read> rowsTo: array<vec4f>;
@group(0) @binding(8) var<storage, read> colorStrip: array<vec4f>;
@group(0) @binding(9) var<uniform> piece: Piece;

fn placed(end: vec4f) -> vec4f {
  if (end.w < -1.5) { return vec4f(end.xyz, 1.0); }
  if (end.w < -0.5) { return vec4f(piece.lattice * end.xyz, 1.0); }
  let site = siteSample(end.w);
  return vec4f(site.xyz + piece.lattice * end.xyz, site.w);
}
fn lookOf(row: u32, texel: u32) -> vec4f {
  let at = row * ${PIECE_TEXELS}u + texel;
  if (piece.across > 0.0) { return mix(rows[at], rowsTo[at], piece.across); }
  return rows[at];
}
fn endOf(row: u32, texel: u32) -> vec4f {
  let at = row * ${PIECE_TEXELS}u + texel;
  let here = placed(rows[at]);
  if (piece.across > 0.0) { return mix(here, placed(rowsTo[at]), piece.across); }
  return here;
}
fn stepOf(copy: u32) -> vec3f {
  let size = vec3u(piece.images + 0.5);
  return vec3f(vec3u(copy % size.x, (copy / size.x) % size.y, copy / (size.x * size.y)));
}
// How far copy number copy of a piece lying from low to high is moved into the window; its w is 0 where that image is outside it.
fn wrappedImage(copy: u32, low: vec3f, high: vec3f) -> vec4f {
  let image = ceil(piece.lower - high) + stepOf(copy);
  return vec4f(piece.lattice * image, select(1.0, 0.0, any(image + low >= piece.upper)));
}
fn imageOf(copy: u32, start: vec3f, end: vec3f, reach: f32) -> vec4f {
  if (piece.wraps < 0.5) { return vec4f(piece.lattice * (piece.firstImage + stepOf(copy)), 1.0); }
  // How far a ball of radius reach goes along each axis of the cell.
  let across = transpose(piece.inverseLattice);
  let spread = reach * vec3f(length(across[0]), length(across[1]), length(across[2]));
  let first = piece.inverseLattice * start; let last = piece.inverseLattice * end;
  return wrappedImage(copy, min(first, last) - spread, max(first, last) + spread);
}
fn paintOf(value: f32) -> vec3f {
  if (piece.painted < 0.5) { return group.tint; }
  if (piece.painted > 1.5) { return colorStrip[u32(value + 0.5)].rgb; }
  let span = piece.valueRange.y - piece.valueRange.x;
  var share = 0.0;
  if (span != 0.0) { share = select((value - piece.valueRange.x) / span, log(value / piece.valueRange.x) / log(piece.valueRange.y / piece.valueRange.x), piece.valueLog > 0.5); }
  let at = mix(piece.mapWindow.x, piece.mapWindow.y, clamp(share, 0.0, 1.0)) * 255.0;
  return mix(colorStrip[u32(at)].rgb, colorStrip[min(u32(at) + 1u, 255u)].rgb, fract(at));
}
fn clipped(view: vec3f) -> vec4f {
  let clip = frame.projection * vec4f(view, 1.0);
  return onTile(vec4f(clip.xy, (clip.z + clip.w) * 0.5, clip.w));
}
// The line of sight, solved from a point beside the piece, and the stretch of it every cut keeps.
var<private> sightFrom: vec3f;
var<private> sight: vec3f;
var<private> enter: f32 = -1e30;
var<private> leave: f32 = 1e30;
var<private> face: vec3f;
fn turnedOf(v: vec3f) -> vec3f { return (group.modelView * vec4f(v, 0.0)).xyz; }
fn keep(normal: vec3f, level: f32) {
  let turned = turnedOf(normal);
  let side = dot(turned, sightFrom - group.modelView[3].xyz) - level;
  let rate = dot(turned, sight);
  if (abs(rate) < 1e-9) { if (side > 0.0) { leave = -1e30; } return; }
  let at = -side / rate;
  if (rate > 0.0) { leave = min(leave, at); }
  else if (at > enter) { enter = at; face = normalize(turned); }
}
fn cut() -> bool {
  if (piece.wraps > 0.5) {
    let across = transpose(piece.inverseLattice);
    for (var axis = 0; axis < 3; axis++) { keep(across[axis], piece.upper[axis]); keep(-across[axis], -piece.lower[axis]); }
  }
  if (piece.cutOn > 0.5) { keep(piece.cutPlane.xyz, piece.cutPlane.w); }
  return enter < leave;
}
struct Lit { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 };
@fragment fn pieceFragment(in: PieceOut) -> Lit { return pieceLit(in); }
`;

type Solved = Exclude<PieceKind, "triangle" | "ribbon">;
const vertexOf = (kind: Solved): string => {
  const round = kind === "sphere" || kind === "ellipsoid" || kind === "box";
  return /* wgsl */ `
const QUAD = array<vec2f, 4>(vec2f(-0.5, -0.5), vec2f(0.5, -0.5), vec2f(-0.5, 0.5), vec2f(0.5, 0.5));
struct PieceOut {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) start: vec3f,
  @location(1) @interpolate(flat) end: vec3f,
  @location(2) @interpolate(flat) radius: f32,
  @location(3) @interpolate(flat) values: vec2f,
};
${round ? "" : `fn rodCorner(vertex: u32, a: vec3f, b: vec3f, r: f32) -> vec2f {
  let P = frame.projection;
  let start = flatOf(a); let end = flatOf(b);
  let width = max(reachOf(a, r), reachOf(b, r)) + quadMargin() * onePixel();
  let axis = end - start;
  let span = length(axis);
  let along = select(vec2f(1.0, 0.0), axis / span, span > 1e-9);
  let quad = QUAD[vertex];
  let point = select(start - along * width, end + along * width, quad.x >= 0.0) + vec2f(-along.y, along.x) * (quad.y * 2.0 * width);
  if (isPerspective()) { return vec2f(P[0][0] * point.x - P[2][0], P[1][1] * point.y - P[2][1]); }
  return vec2f(P[0][0] * point.x + P[3][0], P[1][1] * point.y + P[3][1]);
}`}
@vertex fn pieceVertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> PieceOut {
  let count = u32(piece.rowCount);
  let row = instance % count;
  var look = rows[row * ${PIECE_TEXELS}u + 2u];
  look.x *= piece.radiusScale.x;
  if (piece.across > 0.0) { var to = rowsTo[row * ${PIECE_TEXELS}u + 2u]; to.x *= piece.radiusScale.y; look = mix(look, to, piece.across); }
  var start = endOf(row, 0u);
  var end = ${round ? "start" : "endOf(row, 1u)"};
  var shown = min(start.w, end.w) > 0.0;
  var values = look.yz;
  ${kind === "rod" ? `if (piece.windowed > 0.5) {
    let times = rows[row * ${PIECE_TEXELS}u + 3u].xy;
    if (piece.timeWindow.y < times.x || piece.timeWindow.x > times.y) { shown = false; }
    let part = clamp((piece.timeWindow - times.x) / max(times.y - times.x, 1e-9), vec2f(0.0), vec2f(1.0));
    let whole = start;
    start = mix(whole, end, part.x);
    end = mix(whole, end, part.y);
    values = mix(vec2f(values.x), vec2f(values.y), part);
  }` : ""}
  let axes = piece.axes;
  var reach = ${kind === "arrow" ? "max(look.x, piece.head.y)" : kind === "ellipsoid" ? "max(length(axes[0]), max(length(axes[1]), length(axes[2])))" : kind === "box"
    ? "0.5 * max(max(length(axes[0] + axes[1] + axes[2]), length(axes[0] + axes[1] - axes[2])), max(length(axes[0] - axes[1] + axes[2]), length(axes[0] - axes[1] - axes[2])))" : "look.x"};
  ${kind === "box" ? "start = vec4f(start.xyz + 0.5 * (axes[0] + axes[1] + axes[2]), start.w); end = start;" : ""}
  let image = imageOf(instance / count, start.xyz, end.xyz, reach);
  shown = shown && image.w > 0.5;
  var out: PieceOut;
  out.values = values;
  out.start = (group.modelView * vec4f(start.xyz + image.xyz + piece.travel, 1.0)).xyz;
  out.end = (group.modelView * vec4f(end.xyz + image.xyz + piece.travel, 1.0)).xyz;
  out.radius = select(0.0, look.x, shown);
  ${round ? `if (!shown) { reach = 0.0; }
  var view = out.start;
  view = vec3f(view.xy + QUAD[vertex] * reach * sphereHalf(out.start, reach) * 2.0, view.z);
  if (!shown) { view = out.start; }
  out.clip = clipped(view);` : `var ndc: vec2f;
  if (!shown || (isPerspective() && max(-out.start.z, -out.end.z) + reach <= 0.0)) { ndc = vec2f(2.0); }
  else if (isPerspective() && min(-out.start.z, -out.end.z) < 3.0 * reach) { ndc = QUAD[vertex] * 2.0; }
  else { ndc = rodCorner(vertex, out.start, out.end, reach); }
  out.clip = onTile(vec4f(ndc, 0.0, 1.0));`}
  return out;
}
`;
};

const MEETS: Record<Solved, string> = {
  sphere: "meet(ballSpan(sightFrom, sight, in.start, in.radius));",
  rod: "meet(rodSpan(sightFrom, sight, in.start, in.end, in.radius));",
  arrow: `let span = distance(in.start, in.end);
  if (span < 1e-9) { discard; }
  let neck = mix(in.end, in.start, min(piece.head.x / span, 1.0));
  meet(shaftSpan(sightFrom, sight, in.start, neck, in.radius));
  meet(coneSpan(sightFrom, sight, neck, in.end, piece.head.y));`,
  ellipsoid: "meet(ellipsoidSpan(sightFrom, sight, in.start, stretched()));",
  box: "meet(boxSpan(sightFrom, sight, in.start, stretched()));",
};

const fragmentOf = (kind: Solved): string => SPANS + /* wgsl */ `
var<private> met: f32 = 1e30;
var<private> facing: vec3f;
fn meet(part: Span) {
  if (part.near > part.far || part.far < enter || part.near > leave) { return; }
  let at = max(part.near, enter);
  if (at >= met) { return; }
  met = at;
  facing = select(face, part.normal, part.near >= enter);
}
fn stretched() -> mat3x3f { return mat3x3f(turnedOf(piece.axes[0]), turnedOf(piece.axes[1]), turnedOf(piece.axes[2])); }
fn pieceLit(in: PieceOut) -> Lit {
  if (in.radius <= 0.0) { discard; }
  // The pixel's own line of sight, as an atom's is taken (gpu/shader-shapes.ts rayOf, centreOf), so the two agree to the last pixel.
  let P = frame.projection; let pixel = pictureOf(in.clip);
  let ndc = vec2f(pixel.x / frame.size.x * 2.0 - 1.0, 1.0 - pixel.y / frame.size.y * 2.0);
  sight = select(vec3f(0.0, 0.0, -1.0), normalize(vec3f((ndc.x + P[2][0]) / P[0][0], (ndc.y + P[2][1]) / P[1][1], -1.0)), isPerspective());
  let camera = select(vec3f((ndc.x - P[3][0]) / P[0][0], (ndc.y - P[3][1]) / P[1][1], 0.0), vec3f(0.0), isPerspective());
  sightFrom = camera + sight * dot((in.start + in.end) * 0.5 - camera, sight);
  if (!cut()) { discard; }
  ${MEETS[kind]}
  if (met > 1e29) { discard; }
  let hit = sightFrom + sight * met;
  let depth = depthOf(hit);
  if (depth < 0.0 || depth > 1.0) { discard; }
  let axis = in.end - in.start;
  let share = clamp(dot(hit - in.start, axis) / max(dot(axis, axis), 1e-12), 0.0, 1.0);
  let value = select(mix(in.values.x, in.values.y, share), select(in.values.y, in.values.x, share < 0.5), piece.painted > 1.5);
  return Lit(vec4f(fogged(paintOf(value) * lambert(facing), -hit.z), group.opacity), depth - piece.layerBias);
}
`;

const TRIANGLE = /* wgsl */ `
struct PieceOut {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) normal: vec3f,
  @location(1) @interpolate(flat) values: vec3f,
  @location(2) share: vec3f,
  @location(3) view: vec3f,
};
@vertex fn pieceVertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> PieceOut {
  let count = u32(piece.rowCount);
  let row = instance % count;
  let a = endOf(row, 0u); let b = endOf(row, 1u); let c = endOf(row, 2u);
  let first = piece.inverseLattice * a.xyz; let second = piece.inverseLattice * b.xyz; let third = piece.inverseLattice * c.xyz;
  var image = vec4f(piece.lattice * (piece.firstImage + stepOf(instance / count)), 1.0);
  if (piece.wraps > 0.5) { image = wrappedImage(instance / count, min(first, min(second, third)), max(first, max(second, third))); }
  var out: PieceOut;
  out.normal = turnedOf(cross(b.xyz - a.xyz, c.xyz - a.xyz));
  out.values = lookOf(row, 3u).xyz;
  out.share = vec3f(f32(vertex == 0u), f32(vertex == 1u), f32(vertex == 2u));
  let here = select(select(c, b, vertex == 1u), a, vertex == 0u);
  out.view = (group.modelView * vec4f(here.xyz + image.xyz + piece.travel, 1.0)).xyz;
  out.clip = select(vec4f(2.0, 2.0, 2.0, 1.0), clipped(out.view), min(a.w, min(b.w, c.w)) > 0.0 && image.w > 0.5);
  return out;
}
fn pieceLit(in: PieceOut) -> Lit {
  sight = select(vec3f(0.0, 0.0, -1.0), normalize(in.view), isPerspective());
  sightFrom = in.view;
  if (!cut() || enter > 0.0 || leave < 0.0) { discard; }
  var normal = normalize(in.normal);
  if (dot(normal, sight) > 0.0) { normal = -normal; }
  let largest = select(select(2u, 1u, in.share.y >= in.share.z), 0u, in.share.x >= in.share.y && in.share.x >= in.share.z);
  let value = select(dot(in.values, in.share), in.values[largest], piece.painted > 1.5);
  return Lit(vec4f(fogged(paintOf(value) * lambert(normal), -in.view.z), group.opacity), depthOf(in.view) - piece.layerBias);
}
`;

export const pieceShader = (kind: PieceKind): string => COMMON + (kind === "triangle" ? TRIANGLE : kind === "ribbon" ? RIBBON_SHADER : vertexOf(kind) + fragmentOf(kind));
