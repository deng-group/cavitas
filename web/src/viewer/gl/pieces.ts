import { DoubleSide, GLSL3, LessEqualDepth, Matrix3, ShaderMaterial, Vector2, Vector3, Vector4 } from "three";
import { PIECE_TEXELS, type PieceKind } from "../../engine/layers/rows";
import { FOG, LIGHT_CHUNK, SAMPLE, shared } from "./imposters";
import { CORNERS, ROW_WIDTH } from "./instances";
import { SPANS } from "./piece-spans";
import { SPHERE_QUAD } from "./sphere-quad";
import { stickQuad } from "./stick-quad";
import { RIBBON_FRAGMENT, RIBBON_VERTEX } from "./ribbon";

/**
 * The pieces of a layer's shapes, one quad a piece, its surface solved in each pixel, as `gl/imposters.ts` draws atoms
 * (Sigg and others, "GPU-Based Ray-Casting of Quadratic Surfaces", 2006, https://doi.org/10.2312/SPBG/SPBG06/059-065).
 * A tube's stretch is a cylinder with round ends (Quilez, "Intersectors", https://iquilezles.org/articles/intersectors/),
 * so stretches meet with no joint. A triangle of a mesh is itself, its corners placed here, and a ribbon is strips of them (`ribbon.ts`).
 *
 * Rows are `engine/layers/rows.ts`'s, read by `gl_VertexID`: rows times copies are drawn at once, a copy one image of
 * the cell. A layer of kind `cell` finds each piece's first image reaching into the window itself.
 *
 * A cut shortens the line of sight to the part inside it before the piece is solved, so a cut piece shows a flat face.
 */
export const PIECE_CORNERS = (kind: Exclude<PieceKind, "ribbon">): number => (kind === "triangle" ? 3 : CORNERS);

/** The uniforms of a piece material beside `shared`'s. */
const pieceUniforms = () => ({
  rowsTo: { value: null },
  across: { value: 0 },
  rowCount: { value: 1 },
  lattice: { value: new Matrix3() },
  inverseLattice: { value: new Matrix3() },
  firstImage: { value: new Vector3() },
  images: { value: new Vector3(1, 1, 1) },
  wraps: { value: 0 },
  lower: { value: new Vector3() },
  upper: { value: new Vector3(1, 1, 1) },
  cutOn: { value: 0 },
  cutPlane: { value: new Vector4() },
  windowed: { value: 0 },
  timeWindow: { value: new Vector2() },
  radiusScale: { value: new Vector2(1, 1) },
  head: { value: new Vector2() },
  axes: { value: new Matrix3() },
  travel: { value: new Vector3() },
  painted: { value: 0 },
  valueRange: { value: new Vector2(0, 1) },
  valueLog: { value: 0 },
  mapWindow: { value: new Vector2(0, 1) },
  colorStrip: { value: null },
  layerBias: { value: 0 },
});

const PLACE = /* glsl */ `
uniform highp sampler2D instanceRows;
uniform highp sampler2D rowsTo;
uniform float across;
uniform float rowCount;
uniform mat3 lattice;
uniform mat3 inverseLattice;
uniform vec3 firstImage;
uniform vec3 images;
uniform float wraps;
uniform vec3 lower;
uniform vec3 upper;
uniform vec3 travel;

const vec2 QUAD[6] = vec2[6](
  vec2(-0.5, -0.5), vec2(0.5, -0.5), vec2(0.5, 0.5),
  vec2(0.5, 0.5), vec2(-0.5, 0.5), vec2(-0.5, -0.5)
);
vec4 texelOf(highp sampler2D rows, int row, int texel) {
  int at = row * ${PIECE_TEXELS} + texel;
  return texelFetch(rows, ivec2(at % ${ROW_WIDTH}, at / ${ROW_WIDTH}), 0);
}
/** An end in the scene's space, and whether its atom is there. */
vec4 placed(vec4 end) {
  if (end.w < -1.5) return vec4(end.xyz, 1.0);
  if (end.w < -0.5) return vec4(lattice * end.xyz, 1.0);
  vec4 site = siteSample(end.w);
  return vec4(site.xyz + lattice * end.xyz, site.w);
}
/** One texel of a row, on its way to the next frame's. */
vec4 lookOf(int row, int texel) {
  vec4 here = texelOf(instanceRows, row, texel);
  return across > 0.0 ? mix(here, texelOf(rowsTo, row, texel), across) : here;
}
vec4 endOf(int row, int texel) {
  vec4 here = placed(texelOf(instanceRows, row, texel));
  return across > 0.0 ? mix(here, placed(texelOf(rowsTo, row, texel)), across) : here;
}
vec3 stepOf(int copy) {
  ivec3 size = ivec3(images + 0.5);
  return vec3(copy % size.x, (copy / size.x) % size.y, copy / (size.x * size.y));
}
/** How far copy number copy of a piece lying from low to high is moved into the window; its w is 0 where that image is outside it. */
vec4 wrappedImage(int copy, vec3 low, vec3 high) {
  vec3 image = ceil(lower - high) + stepOf(copy);
  return vec4(lattice * image, any(greaterThanEqual(image + low, upper)) ? 0.0 : 1.0);
}
/** The same for a piece within reach of the line from start to end; a layer that is not wrapped moves by whole displayed cells. */
vec4 imageOf(int copy, vec3 start, vec3 end, float reach) {
  if (wraps < 0.5) return vec4(lattice * (firstImage + stepOf(copy)), 1.0);
  // How far a ball of radius reach goes along each axis of the cell.
  mat3 rows = transpose(inverseLattice);
  vec3 spread = reach * vec3(length(rows[0]), length(rows[1]), length(rows[2]));
  vec3 first = inverseLattice * start;
  vec3 last = inverseLattice * end;
  return wrappedImage(copy, min(first, last) - spread, max(first, last) + spread);
}
`;

const PAINT = /* glsl */ `
uniform float painted;
uniform vec2 valueRange;
uniform float valueLog;
uniform vec2 mapWindow;
uniform highp sampler2D colorStrip;
/** The colour of a value through its map, or of a category through its palette. */
vec3 paintOf(float value) {
  if (painted < 0.5) return tint;
  if (painted > 1.5) return texelFetch(colorStrip, ivec2(int(value + 0.5), 0), 0).rgb;
  float span = valueRange.y - valueRange.x;
  float share = span == 0.0 ? 0.0 : valueLog > 0.5 ? log(value / valueRange.x) / log(valueRange.y / valueRange.x) : (value - valueRange.x) / span;
  float at = mix(mapWindow.x, mapWindow.y, clamp(share, 0.0, 1.0)) * 255.0;
  return mix(texelFetch(colorStrip, ivec2(int(at), 0), 0).rgb, texelFetch(colorStrip, ivec2(min(int(at) + 1, 255), 0), 0).rgb, fract(at));
}
`;

const CUTS = /* glsl */ `
uniform mat4 modelViewMatrix;
uniform mat3 inverseLattice;
uniform float wraps;
uniform vec3 lower;
uniform vec3 upper;
uniform float cutOn;
uniform vec4 cutPlane;
/** The line of sight, solved from a point beside the piece, and the stretch of it every cut keeps. */
vec3 sightFrom;
vec3 sight;
float enter = -1e30;
float leave = 1e30;
vec3 face;
/** Keep the side of a plane, given in the scene's space, where dot(normal, point) is at most level. */
void keep(vec3 normal, float level) {
  vec3 turned = mat3(modelViewMatrix) * normal;
  float side = dot(turned, sightFrom - modelViewMatrix[3].xyz) - level;
  float rate = dot(turned, sight);
  if (abs(rate) < 1e-9) { if (side > 0.0) leave = -1e30; return; }
  float at = -side / rate;
  if (rate > 0.0) leave = min(leave, at);
  else if (at > enter) { enter = at; face = normalize(turned); }
}
void cut() {
  if (wraps > 0.5) {
    mat3 rows = transpose(inverseLattice);
    for (int axis = 0; axis < 3; axis++) { keep(rows[axis], upper[axis]); keep(-rows[axis], -lower[axis]); }
  }
  if (cutOn > 0.5) keep(cutPlane.xyz, cutPlane.w);
  if (enter >= leave) discard;
}
`;

/** Whether a kind stands round one point, and is drawn in a square, rather than along the line between two. */
const isRound = (kind: PieceKind): boolean => kind === "sphere" || kind === "ellipsoid" || kind === "box";

type Solved = Exclude<PieceKind, "triangle" | "ribbon">;
const vertexOf = (kind: Solved): string => {
  const round = isRound(kind);
  return /* glsl */ `
${SAMPLE}
${PLACE}
${SPHERE_QUAD}
${stickQuad(CORNERS)}
uniform float windowed;
uniform vec2 timeWindow;
uniform vec2 radiusScale;
uniform vec2 head;
uniform mat3 axes;
flat out vec3 vStart;
flat out vec3 vEnd;
flat out float vRadius;
flat out vec2 vValues;
${round ? "out vec3 vPlane;" : ""}
void main() {
  int drawn = gl_VertexID / ${CORNERS};
  int row = drawn % int(rowCount);
  int corner = gl_VertexID % ${CORNERS};
  vec4 look = texelOf(instanceRows, row, 2);
  look.x *= radiusScale.x;
  if (across > 0.0) { vec4 to = texelOf(rowsTo, row, 2); to.x *= radiusScale.y; look.xyz = mix(look.xyz, to.xyz, across); }
  vec4 start = endOf(row, 0);
  vec4 end = ${round ? "start" : "endOf(row, 1)"};
  bool shown = min(start.w, end.w) > 0.0;
  vValues = look.yz;
  ${kind === "rod" ? `if (windowed > 0.5) {
    vec2 times = texelOf(instanceRows, row, 3).xy;
    if (timeWindow.y < times.x || timeWindow.x > times.y) shown = false;
    vec2 part = clamp((timeWindow - times.x) / max(times.y - times.x, 1e-9), 0.0, 1.0);
    vec4 whole = start;
    start = mix(whole, end, part.x);
    end = mix(whole, end, part.y);
    vValues = mix(vec2(vValues.x), vec2(vValues.y), part);
  }` : ""}
  // How far the piece reaches from the line between its ends.
  float reach = ${kind === "arrow" ? "max(look.x, head.y)" : kind === "ellipsoid" ? "max(length(axes[0]), max(length(axes[1]), length(axes[2])))" : kind === "box"
    ? "0.5 * max(max(length(axes[0] + axes[1] + axes[2]), length(axes[0] + axes[1] - axes[2])), max(length(axes[0] - axes[1] + axes[2]), length(axes[0] - axes[1] - axes[2])))" : "look.x"};
  ${kind === "box" ? "start.xyz += 0.5 * (axes[0] + axes[1] + axes[2]); end = start;" : ""}
  vec4 image = imageOf(drawn / int(rowCount), start.xyz, end.xyz, reach);
  shown = shown && image.w > 0.5;
  vStart = (modelViewMatrix * vec4(start.xyz + image.xyz + travel, 1.0)).xyz;
  vEnd = (modelViewMatrix * vec4(end.xyz + image.xyz + travel, 1.0)).xyz;
  vRadius = shown ? look.x : 0.0;
  mat4 P = projectionMatrix;
  bool perspective = P[3][3] < 0.5;
  ${round ? `
  // The square an atom is drawn in (sphereMaterial, gl/imposters.ts), so a sphere and an atom at one place cover the same pixels.
  if (!shown) reach = 0.0;
  float awayBy = length(vStart);
  float spreadOut = awayBy > reach ? awayBy / sqrt(awayBy * awayBy - reach * reach) : 2.0;
  float axial = perspective ? awayBy / max(-vStart.z, 1e-4) : 1.0;
  float exact = perspective ? silhouetteHalf(vStart, reach) : 0.0;
  vec4 view = vec4(vStart, 1.0);
  view.xy += QUAD[corner] * reach * max(min(spreadOut * axial * axial, 8.0), exact) * 2.0;
  vPlane = view.xyz;
  gl_Position = P * view;
  ` : `
  vec2 ndc;
  if (!shown || (perspective && max(-vStart.z, -vEnd.z) + reach <= 0.0)) ndc = vec2(2.0);
  else if (perspective && min(-vStart.z, -vEnd.z) < 3.0 * reach) ndc = screenCorner(corner);
  else ndc = stickCorner(corner, vStart, vEnd, reach);
  gl_Position = vec4(ndc, 0.0, 1.0);`}
}
`;
};

/** What each kind meets on the line of sight: its near and far crossings, the side it is entered by, and the value there. */
const MEETS: Record<Solved, string> = {
  sphere: "meet(ballSpan(sightFrom, sight, vStart, vRadius));",
  rod: "meet(rodSpan(sightFrom, sight, vStart, vEnd, vRadius));",
  arrow: `float span = distance(vStart, vEnd);
  if (span < 1e-9) discard;
  vec3 neck = mix(vEnd, vStart, min(head.x / span, 1.0));
  meet(shaftSpan(sightFrom, sight, vStart, neck, vRadius));
  meet(coneSpan(sightFrom, sight, neck, vEnd, head.y));`,
  ellipsoid: `mat3 stretched = mat3(modelViewMatrix) * axes;
  meet(ellipsoidSpan(sightFrom, sight, vStart, stretched));`,
  box: `mat3 stretched = mat3(modelViewMatrix) * axes;
  meet(boxSpan(sightFrom, sight, vStart, stretched));`,
};

const fragmentOf = (kind: Solved, round = isRound(kind)): string => /* glsl */ `
${FOG}
${LIGHT_CHUNK}
${PAINT}
${CUTS}
${SPANS}
uniform mat4 projectionMatrix;
uniform vec2 head;
uniform mat3 axes;
uniform float layerBias;
flat in vec3 vStart;
flat in vec3 vEnd;
flat in float vRadius;
flat in vec2 vValues;
uniform vec2 pixel;
uniform vec2 origin;
${round ? "in vec3 vPlane;" : ""}
out vec4 fragment;
float met = 1e30;
vec3 facing;
/** Take a part of the piece where it is nearer than what was met: its own side, or the flat face a cut opens in it. */
void meet(Span part) {
  if (part.near > part.far || part.far < enter || part.near > leave) return;
  float at = max(part.near, enter);
  if (at >= met) return;
  met = at;
  facing = part.near >= enter ? part.normal : face;
}
void main() {
  if (vRadius <= 0.0) discard;
  // The pixel's own line of sight, so pieces that meet in a pixel see the same one; a round piece under perspective takes an atom's, across its square (sphereMaterial, gl/imposters.ts).
  vec2 ndc = (gl_FragCoord.xy - origin) * pixel - 1.0;
  mat4 P = projectionMatrix;
  vec3 plane = isOrthographic ? vec3((ndc.x - P[3][0]) / P[0][0], (ndc.y - P[3][1]) / P[1][1], 0.0) : ${round ? "vPlane" : "vec3((ndc.x + P[2][0]) / P[0][0], (ndc.y + P[2][1]) / P[1][1], -1.0)"};
  sight = isOrthographic ? vec3(0.0, 0.0, -1.0) : normalize(plane);
  vec3 camera = isOrthographic ? vec3(plane.xy, 0.0) : vec3(0.0);
  sightFrom = camera + sight * dot((vStart + vEnd) * 0.5 - camera, sight);
  cut();
  ${MEETS[kind]}
  if (met > 1e29) discard;
  vec3 hit = sightFrom + sight * met;
  vec4 clip = projectionMatrix * vec4(hit, 1.0);
  float depth = clip.z / clip.w;
  if (abs(depth) > 1.0) discard;
  gl_FragDepth = depth * 0.5 + 0.5 - layerBias;
  vec3 axis = vEnd - vStart;
  float share = clamp(dot(hit - vStart, axis) / max(dot(axis, axis), 1e-12), 0.0, 1.0);
  float value = painted > 1.5 ? (share < 0.5 ? vValues.x : vValues.y) : mix(vValues.x, vValues.y, share);
  fragment = vec4(fogged(paintOf(value) * lambert(facing), -hit.z), groupOpacity);
}
`;

const TRIANGLE_VERTEX = /* glsl */ `
${SAMPLE}
${PLACE}
flat out vec3 vNormal;
flat out vec3 vValues;
out vec3 vShare;
out vec3 vView;
void main() {
  int drawn = gl_VertexID / 3;
  int row = drawn % int(rowCount);
  int corner = gl_VertexID % 3;
  vec4 a = endOf(row, 0);
  vec4 b = endOf(row, 1);
  vec4 c = endOf(row, 2);
  vec3 first = inverseLattice * a.xyz;
  vec3 second = inverseLattice * b.xyz;
  vec3 third = inverseLattice * c.xyz;
  vec4 image = wraps < 0.5 ? vec4(lattice * (firstImage + stepOf(drawn / int(rowCount))), 1.0)
    : wrappedImage(drawn / int(rowCount), min(first, min(second, third)), max(first, max(second, third)));
  vNormal = mat3(modelViewMatrix) * cross(b.xyz - a.xyz, c.xyz - a.xyz);
  vValues = lookOf(row, 3).xyz;
  vShare = vec3(corner == 0, corner == 1, corner == 2);
  vec4 view = modelViewMatrix * vec4((corner == 0 ? a : corner == 1 ? b : c).xyz + image.xyz + travel, 1.0);
  vView = view.xyz;
  gl_Position = min(a.w, min(b.w, c.w)) > 0.0 && image.w > 0.5 ? projectionMatrix * view : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const TRIANGLE_FRAGMENT = /* glsl */ `
${FOG}
${LIGHT_CHUNK}
${PAINT}
${CUTS}
uniform float layerBias;
flat in vec3 vNormal;
flat in vec3 vValues;
in vec3 vShare;
in vec3 vView;
out vec4 fragment;
void main() {
  sight = isOrthographic ? vec3(0.0, 0.0, -1.0) : normalize(vView);
  sightFrom = vView;
  cut();
  if (enter > 0.0 || leave < 0.0) discard;
  gl_FragDepth = gl_FragCoord.z - layerBias;
  vec3 normal = normalize(vNormal);
  if (dot(normal, sight) > 0.0) normal = -normal;
  int largest = vShare.x >= vShare.y && vShare.x >= vShare.z ? 0 : vShare.y >= vShare.z ? 1 : 2;
  float value = painted > 1.5 ? vValues[largest] : dot(vValues, vShare);
  fragment = vec4(fogged(paintOf(value) * lambert(normal), -vView.z), groupOpacity);
}
`;

const shadersOf = (kind: PieceKind): { vertexShader: string; fragmentShader: string } =>
  kind === "triangle" ? { vertexShader: TRIANGLE_VERTEX, fragmentShader: TRIANGLE_FRAGMENT }
    : kind === "ribbon" ? { vertexShader: SAMPLE + PLACE + RIBBON_VERTEX, fragmentShader: FOG + LIGHT_CHUNK + PAINT + CUTS + RIBBON_FRAGMENT }
      : { vertexShader: vertexOf(kind), fragmentShader: fragmentOf(kind) };

/** How a piece is drawn: solid, or, for a see-through layer, its depth alone and then its nearest surface over that depth. */
export type PiecePass = "solid" | "depth" | "colour";
/** How much nearer a see-through piece's colour stands than its depth, past the rounding between the two draws. */
export const LAYER_BIAS = 1e-6;

export function pieceMaterial(kind: PieceKind, pass: PiecePass): ShaderMaterial {
  const material = new ShaderMaterial({
    glslVersion: GLSL3,
    side: DoubleSide,
    transparent: pass !== "solid",
    depthWrite: pass !== "colour",
    colorWrite: pass !== "depth",
    depthTest: true,
    depthFunc: LessEqualDepth,
    uniforms: { ...shared({}), ...pieceUniforms() },
    ...shadersOf(kind),
  });
  material.uniforms.layerBias.value = pass === "colour" ? LAYER_BIAS : 0;
  material.userData.imposter = "piece";
  material.userData.piece = kind;
  return material;
}
