/**
 * Where a stick's quad stands on the screen, as GLSL for the cylinder's vertex
 * shader.
 *
 * The quad is laid on the plane of projection over the stretch of the stick
 * that can show. It reaches past both ends and to both sides as far as the rim
 * of a sphere of the stick's radius reaches, which holds the stick's end
 * circle, and one device pixel more, so every sample of a pixel the stick
 * shades is inside it.
 *
 * **A small stick is one triangle standing over its quad, a large one the quad
 * itself.** Without a GPU a primitive costs its setup and its first 2x2 block
 * of fragments whatever its size, so for a stick a few pixels across one
 * triangle is cheaper than two, and past about four pixels its extra area costs
 * more than the triangle it saves (`TRIANGLE_PIXELS`). The pixel of margin
 * means every sample of a pixel the stick shades was already inside the quad,
 * so the larger triangle changes no pixel's coverage. The renderer picks one
 * of the two meshes each frame (`gl/primitives.ts`).
 *
 * **The stretch that can show stops at the surface of an opaque atom.** A
 * stick of radius `r` standing `aside` off the line through the centre of an
 * atom of radius `R` is wholly inside that atom for `sqrt(R^2 - (aside + r)^2)`
 * from its centre, and nothing outside the atom can see it there. In a
 * framework that is most of every stick. Each of those fragments would run the
 * whole ray–cylinder test only to lose the depth test, because `gl_FragDepth`
 * leaves nothing to reject it sooner. The stick itself is not cut: its ends,
 * its colour split and every ray are where they were. Only the quad no longer
 * covers what cannot show.
 *
 * Which atoms count is decided with the rows (`bondRows` in `viewer/rows.ts`); what is
 * inside an atom is discarded by the fragment whatever the atom's opacity, so a
 * translucent atom shows no stick through it either. `trim` is 0 for a stacked
 * group, and for the contour and the
 * stencil mark. Under perspective an atom reaching the camera's plane is left
 * alone, since no quad bounds its silhouette there (`gl/sphere-quad.ts`).
 */
import { BOUNDED } from "./sphere-quad";

/** A stick's radius on screen, in device pixels, under which it is drawn as one triangle. */
export const TRIANGLE_PIXELS = 3;

/** The vertex-shader GLSL for a stick drawn with `corners` vertices a row: 3 for the triangle, 6 for the quad. */
export const stickQuad = (corners: number): string => /* glsl */ `
uniform vec2 pixel;
uniform float trim;

/** Where a view point lands on the plane of projection, x and y in one unit. */
vec2 flatOf(vec3 view, bool perspective) {
  return perspective ? view.xy / -view.z : view.xy;
}

/**
 * How far from its centre, in that unit, the silhouette of a sphere of radius
 * r at a view point reaches: the far vertex of its ellipse, tan(t + a) - tan(t)
 * for half-angle a seen t off the axis.
 */
float reachOf(vec3 view, float r, bool perspective) {
  if (!perspective) return r;
  return r * dot(view, view) / (view.z * (view.z * sqrt(dot(view, view) - r * r) + length(view.xy) * r));
}

/** How far from the centre of an atom of radius atom a stick of radius r, aside off its centre line, is inside it. */
float buriedIn(float atom, float aside, float r) {
  return sqrt(max(atom * atom - (aside + r) * (aside + r), 0.0));
}

/**
 * The part of the span from whole to wholeEnd that can show, as fractions of
 * it: the stick's own, less what is buried in the opaque atom at either end.
 * covers holds those atoms' radii, 0 where there is none.
 */
vec2 shownOf(vec2 fractions, vec2 covers, vec3 whole, vec3 wholeEnd, float aside, float r) {
  float span = length(wholeEnd - whole);
  if (trim < 0.5 || span < 1e-6) return fractions;
  vec2 buried = vec2(buriedIn(covers.x, aside, r), buriedIn(covers.y, aside, r));
  if (projectionMatrix[3][3] < 0.5) {
    if (-(modelViewMatrix * vec4(whole, 1.0)).z <= ${BOUNDED} * covers.x) buried.x = 0.0;
    if (-(modelViewMatrix * vec4(wholeEnd, 1.0)).z <= ${BOUNDED} * covers.y) buried.y = 0.0;
  }
  return vec2(max(fractions.x, buried.x / span), min(fractions.y, 1.0 - buried.y / span));
}

/**
 * A corner of the primitive over the stretch from view point a to view point b,
 * in normalised device units. The quad runs from width before a to width past
 * b and width to either side. The triangle stands on the quad's near edge,
 * twice as wide, with its apex twice the quad's length away, so it is at least
 * the quad's width all along the quad.
 */
vec2 stickCorner(int corner, vec3 a, vec3 b, float r) {
  bool perspective = projectionMatrix[3][3] < 0.5;
  mat4 P = projectionMatrix;
  vec2 from = flatOf(a, perspective);
  vec2 to = flatOf(b, perspective);
  float width = max(reachOf(a, r, perspective), reachOf(b, r, perspective))
    + max(pixel.x / P[0][0], pixel.y / P[1][1]);
  vec2 axis = to - from;
  float span = length(axis);
  vec2 along = span > 1e-9 ? axis / span : vec2(1.0, 0.0);
  vec2 aside = vec2(-along.y, along.x);
  vec2 base = from - along * width;
  vec2 point;
  if (${corners} == 3) {
    point = corner == 2 ? base + along * 2.0 * (span + 2.0 * width) : base + aside * (corner == 0 ? 2.0 : -2.0) * width;
  } else {
    vec2 quad = QUAD[corner];
    point = (quad.x < 0.0 ? base : to + along * width) + aside * (quad.y * 2.0 * width);
  }
  return perspective
    ? vec2(P[0][0] * point.x - P[2][0], P[1][1] * point.y - P[2][1])
    : vec2(P[0][0] * point.x + P[3][0], P[1][1] * point.y + P[3][1]);
}

/** A corner of a primitive covering the whole screen, for a stick reaching the camera. */
vec2 screenCorner(int corner) {
  if (${corners} == 3) return corner == 0 ? vec2(-1.0) : corner == 1 ? vec2(3.0, -1.0) : vec2(-1.0, 3.0);
  return QUAD[corner] * 2.0;
}
`;
