/**
 * A ribbon, one strip of triangles a stretch, its corners placed on the card from the points about it, so it moves with
 * the atoms the points are and nothing is sent. The curve and the frame follow Carson and Bugg, "Algorithm for ribbon
 * models of proteins" (1986, https://doi.org/10.1016/0263-7855(86)80010-8): the wide side is a quadratic B-spline of the
 * stretches' own directions. Contract: spec/engine/layers.md, Ribbons.
 *
 * A direction and its opposite are one section, so each is only turned to agree with the stretch being drawn, and the
 * stretch after it meets this one in the same section whichever way round either is.
 */
import { RIBBON } from "../../engine/layers/rows";
import { InstancedBufferGeometry, BufferAttribute, Vector3, type Matrix4, type Mesh } from "three";
import { FACES, SIDES, STEPS, STRIP_INDEX } from "../ribbon-strip";

/** The strip, drawn once a stretch and image: an instance a row, whose number the corners read it by. */
export function ribbonGeometry(): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(new BufferAttribute(STRIP_INDEX, 1));
  geometry.instanceCount = 0;
  return geometry;
}
const middle = new Vector3();
/** How far in front of the camera the nearest of a ribbon's `mesh` can stand. */
export function nearness(mesh: Mesh, modelView: Matrix4): number {
  const { centre, radius } = mesh.userData.ball as { centre: Vector3; radius: number };
  return -middle.copy(centre).applyMatrix4(modelView).z - radius;
}

export const RIBBON_VERTEX = /* glsl */ `
/** The width and the thickness every stretch shares, or 1 and 1. */
uniform vec2 head;
out vec3 vView;
out vec3 vCentre;
out vec3 vWide;
out vec3 vThin;
out vec3 vAlong;
out vec2 vSection;
out vec2 vHalf;
out vec2 vSlope;
out float vShare;
flat out float vSquare;
flat out float vFace;
flat out vec2 vValues;
/** The direction across the line from start to end that guide lies in. */
vec3 beside(vec3 start, vec3 end, vec3 guide) {
  vec3 line = normalize(end - start);
  vec3 off = guide - start;
  off -= line * dot(off, line);
  if (dot(off, off) < 1e-6) off = cross(line, abs(line.x) < 0.7 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0));
  return normalize(off);
}
/** The tangent of a cubic that follows a circle through equally spaced points on one: along way, as long as the chord asks. */
vec3 leaving(vec3 way, vec3 chord) {
  float span = length(chord);
  return way * 2.0 * span / max(1.0 + dot(way, chord) / span, 1.0);
}
void main() {
  int row = gl_InstanceID % int(rowCount);
  vec4 sizes = lookOf(row, 2);
  vec4 look = lookOf(row, 3);
  int flags = int(look.w + 0.5);
  vValues = vec2(sizes.z);
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  if ((flags & ${RIBBON.after}) == 0) return;
  bool before = (flags & ${RIBBON.before}) != 0;
  bool beyond = (flags & ${RIBBON.beyond}) != 0;
  vSquare = (flags & ${RIBBON.square}) != 0 ? 1.0 : 0.0;
  int corner = gl_VertexID;
  int face = corner < ${FACES} ? 0 : (corner - ${FACES}) / ${SIDES} + 1;
  // A face nobody sees is folded into a point.
  if (face == 1 && (flags & ${RIBBON.start}) == 0 || face == 2 && (flags & ${RIBBON.end}) == 0) return;
  vFace = face == 1 ? -1.0 : face == 2 ? 1.0 : 0.0;

  vec4 b = endOf(row, 0);
  vec4 c = endOf(row + 1, 0);
  if (min(b.w, c.w) <= 0.0) return;
  vec3 a = before ? endOf(row - 1, 0).xyz : 2.0 * b.xyz - c.xyz;
  vec3 d = beyond ? endOf(row + 2, 0).xyz : 2.0 * c.xyz - b.xyz;
  vec3 start = mix(b.xyz, (a + 2.0 * b.xyz + c.xyz) * 0.25, look.z);
  vec3 end = mix(c.xyz, (b.xyz + 2.0 * c.xyz + d) * 0.25, lookOf(row + 1, 3).z);
  vec3 chord = end - start;
  if (dot(chord, chord) < 1e-8) return;
  vValues.y = lookOf(row + 1, 2).z;

  vec3 own = beside(b.xyz, c.xyz, endOf(row, 1).xyz);
  vec3 earlier = before ? beside(a, b.xyz, endOf(row - 1, 1).xyz) : own;
  vec3 later = beyond ? beside(c.xyz, d, endOf(row + 1, 1).xyz) : own;
  if (dot(earlier, own) < 0.0) earlier = -earlier;
  if (dot(later, own) < 0.0) later = -later;

  int side = corner % ${SIDES};
  float s = face == 0 ? float(corner / ${SIDES}) / ${STEPS}.0 : float(face - 1);
  float t = 1.0 - s;
  // A path's last stretch goes on turning as it did: its free end is the other's mirror image.
  vec3 departs = normalize(c.xyz - a + 1e-6 * chord);
  vec3 arrives = normalize(d - b.xyz + 1e-6 * chord);
  vec3 line = normalize(chord);
  if (!before && beyond) departs = 2.0 * line * dot(line, arrives) - arrives;
  if (before && !beyond) arrives = 2.0 * line * dot(line, departs) - departs;
  vec3 leave = leaving(departs, chord);
  vec3 arrive = leaving(arrives, chord);
  vec3 centre = start * (t * t * (1.0 + 2.0 * s)) + leave * (s * t * t) + end * (s * s * (3.0 - 2.0 * s)) - arrive * (s * s * t);
  vec3 rate = 6.0 * s * t * chord + leave * (t * (1.0 - 3.0 * s)) + arrive * (s * (3.0 * s - 2.0));
  float speed = max(length(rate), 1e-6);
  vec3 along = rate / speed;
  vec3 wide = earlier * (0.5 * t * t) + own * (0.5 + s * t) + later * (0.5 * s * s);
  wide = normalize(wide - along * dot(wide, along));
  vec3 thin = cross(along, wide);

  // A round stretch swells and shrinks smoothly, a square one tapers straight, to an arrowhead's tip.
  float share = vSquare > 0.5 ? s : s * s * (3.0 - 2.0 * s);
  float pace = vSquare > 0.5 ? 1.0 : 6.0 * s * t;
  vec2 from = 0.5 * head * vec2(sizes.x, look.x);
  vec2 to = 0.5 * head * vec2(sizes.y, look.y);
  vHalf = mix(from, to, share);
  vSlope = (to - from) * pace / speed;
  float angle = float(side) * ${(2 * Math.PI / SIDES).toPrecision(9)};
  vSection = vec2(cos(angle), sin(angle));
  if (vSquare > 0.5) vSection /= max(abs(vSection.x), abs(vSection.y));
  vec3 place = centre + wide * (vSection.x * vHalf.x) + thin * (vSection.y * vHalf.y);
  vec4 image = imageOf(gl_InstanceID / int(rowCount), b.xyz, c.xyz, max(max(from.x, to.x), max(from.y, to.y)));
  if (image.w < 0.5) return;
  mat3 turn = mat3(modelViewMatrix);
  vCentre = (modelViewMatrix * vec4(centre + image.xyz + travel, 1.0)).xyz;
  vView = (modelViewMatrix * vec4(place + image.xyz + travel, 1.0)).xyz;
  vWide = turn * wide;
  vThin = turn * thin;
  vAlong = turn * along;
  vShare = s;
  gl_Position = projectionMatrix * vec4(vView, 1.0);
}
`;

export const RIBBON_FRAGMENT = /* glsl */ `
uniform mat4 projectionMatrix;
uniform float layerBias;
in vec3 vView;
in vec3 vCentre;
in vec3 vWide;
in vec3 vThin;
in vec3 vAlong;
in vec2 vSection;
in vec2 vHalf;
in vec2 vSlope;
in float vShare;
flat in float vSquare;
flat in float vFace;
flat in vec2 vValues;
out vec4 fragment;
void main() {
  sight = isOrthographic ? vec3(0.0, 0.0, -1.0) : normalize(vView);
  sightFrom = vView;
  cut();
  // Which way the side faces here: across a flat face, or as the ellipse does, leaning where the ribbon widens.
  vec2 section = vSection;
  if (vSquare > 0.5) section = abs(section.x) > abs(section.y) ? vec2(sign(section.x), 0.0) : vec2(0.0, sign(section.y));
  else { section = normalize(section); section /= vHalf; section /= length(section); }
  vec3 normal = vFace != 0.0 ? normalize(vAlong) * vFace
    : normalize(section.x * vWide + section.y * vThin - vAlong * dot(section * (vSquare > 0.5 ? section : normalize(vSection)), vSlope));
  vec3 met = vView;
  bool opened = false;
  // The far wall, seen through a cut that opened the stretch on this side: the cut's own flat face stands there.
  if (enter > -1e29 && enter < 0.0 && dot(normal, sight) > 0.0) {
    vec3 within = vView + sight * enter - vCentre;
    vec2 at = vec2(dot(within, vWide), dot(within, vThin)) / vHalf;
    opened = (vSquare > 0.5 ? max(abs(at.x), abs(at.y)) : length(at)) <= 1.0 && abs(dot(within, vAlong)) < 4.0;
    if (opened) { met += sight * enter; normal = face; }
  }
  if (!opened && (enter > 0.0 || leave < 0.0)) discard;
  vec4 clip = projectionMatrix * vec4(met, 1.0);
  gl_FragDepth = clip.z / clip.w * 0.5 + 0.5 - layerBias;
  float value = painted > 1.5 ? (vShare < 0.5 ? vValues.x : vValues.y) : mix(vValues.x, vValues.y, vShare);
  fragment = vec4(fogged(paintOf(value) * lambert(normal), -met.z), groupOpacity);
}
`;
