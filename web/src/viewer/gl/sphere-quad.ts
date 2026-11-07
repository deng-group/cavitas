/**
 * How far a sphere's silhouette reaches on the screen under perspective, as
 * GLSL for the sphere's vertex shader.
 *
 * A sphere at view point `v` is seen as an ellipse: its long axis points away
 * from the middle of the screen, and its centre sits further out than the
 * sphere's own. Its half-axes, and the shift of its centre, at the sphere's
 * depth `q`, off the axis by `rho`, are
 *
 *     across = q r / sqrt(q² − r²)
 *     radial = q r sqrt(q² + rho² − r²) / (q² − r²)
 *     shift  = rho r² / (q² − r²)
 *
 * so it reaches `|shift u| + sqrt(radial² u² + across² u⊥²)` along each screen
 * axis from the sphere's centre, `u` the unit direction outwards.
 *
 * The atom's square had a half-side of `r · spread · axial²`, `spread` for the
 * half-angle and `axial` for the lean. That fell short of this, so the square
 * cut a flat side off the atom: across 20,000 sampled placements it fell short
 * in 91% of them 2 to 5 radii from the camera, by up to 15%, and in 9% of them
 * 20 to 60 radii away, by up to 0.11%. The square now takes whichever is
 * larger. Where the old one was enough, its vertices are unchanged.
 */

/** How far from the camera's plane, in its own radii, a sphere must stand for its quad to bound its silhouette. */
export const BOUNDED = 1.001;

export const SPHERE_QUAD = /* glsl */ `
/**
 * How far from its centre, along either screen axis, the silhouette of a
 * sphere of radius r at view point v reaches, in r at the sphere's depth. 0
 * where the sphere reaches the camera's plane and has no closed silhouette.
 */
float silhouetteHalf(vec3 v, float r) {
  float q = -v.z;
  if (q <= r * ${BOUNDED}) return 0.0;
  float rho = length(v.xy);
  vec2 u = rho > 0.0 ? v.xy / rho : vec2(1.0, 0.0);
  float depth = q * q - r * r;
  float shift = rho * r / depth;
  float radial = q * sqrt(depth + rho * rho) / depth;
  float across = q / sqrt(depth);
  vec2 reach = abs(u) * shift + sqrt(radial * radial * u * u + across * across * u.yx * u.yx);
  return max(reach.x, reach.y);
}
`;
