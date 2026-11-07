/** Camera-specialized analytic sphere hits. */
export const SPLAT_MODES = /* wgsl */ `
override ORTHOGRAPHIC: bool = true;
override PACKED_FRAMES: bool = false;
override QUADS_ONLY: bool = false;
override SPLATS_ONLY: bool = false;
const TILE_INSIDE = 0x80000000u;
fn movingFrames() -> bool { return PACKED_FRAMES; }
fn perspectiveCamera() -> bool { return !ORTHOGRAPHIC; }
`;

export const SPLAT_POINT = /* wgsl */ `
// A perspective sphere's pixels are looked for only inside its silhouette's bounds, widened by BOUND_MARGIN pixels
// for the card's single precision, within the old square; BOUND_AUDIT looks over the old square and counts every hit
// outside those bounds, which must be none.
override TIGHT_BOUNDS: bool = true;
override BOUND_MARGIN: f32 = 0.25;
override BOUND_AUDIT: bool = false;
var<private> boundMisses: u32;
// The picture pixels whose centres the sphere (view centre c, radius r) can cover: the planes through the eye tangent
// to it along x and along y, taken to the picture, widened by the margin; low > high where nothing is proved.
fn tightBounds(c: vec3f, r: f32) -> vec4i {
  let q = -c.z;
  let lead = q * q - r * r;
  let sx = q * q + c.x * c.x - r * r;
  let sy = q * q + c.y * c.y - r * r;
  if (!(lead > 1e-6 * q * q) || !(sx > 0.0) || !(sy > 0.0)) { return vec4i(1, 1, 0, 0); }
  let u = (vec2f(c.x * q) + vec2f(-1.0, 1.0) * r * sqrt(sx)) / lead;
  let v = (vec2f(c.y * q) + vec2f(-1.0, 1.0) * r * sqrt(sy)) / lead;
  let P = frame.projection;
  let x = ((P[0][0] * u - P[2][0]) * 0.5 + 0.5) * frame.size.x;
  let y = (0.5 - (P[1][1] * v - P[2][1]) * 0.5) * frame.size.y;
  let lowAt = vec2f(min(x.x, x.y), min(y.x, y.y)) - BOUND_MARGIN;
  let highAt = vec2f(max(x.x, x.y), max(y.x, y.y)) + BOUND_MARGIN;
  if (any(lowAt != lowAt) || any(highAt != highAt) || any(abs(lowAt) > vec2f(1e7)) || any(abs(highAt) > vec2f(1e7))) { return vec4i(1, 1, 0, 0); }
  return vec4i(vec2i(ceil(lowAt - 0.5)), vec2i(floor(highAt - 0.5)));
}
fn splatOrtho(c: vec3f, r: f32, e: u32, low: vec2i, high: vec2i) {
  let P = frame.projection;
  for (var y = low.y; y <= high.y; y += 1) {
    // Same pixel-to-view arithmetic as besideOrtho; this coordinate is constant along the row.
    let yView = ((1.0 - (f32(y) + 0.5) / frame.size.y * 2.0) - P[3][1]) / P[1][1];
    for (var x = low.x; x <= high.x; x += 1) {
      let xView = (((f32(x) + 0.5) / frame.size.x * 2.0 - 1.0) - P[3][0]) / P[0][0];
      let aside = vec2f(xView, yView) - c.xy;
      let root = r * r - dot(aside, aside);
      if (root < 0.0) { continue; }
      let hit = vec3f(xView, yView, c.z + sqrt(root));
      // Orthographic depth follows the same full projection, including an off-centre export tile.
      let clip = P * vec4f(hit, 1.0);
      let d = clip.z / clip.w * 0.5 + 0.5;
      if (d < 0.0 || d > 1.0) { continue; }
      let normal = (hit - c) / r;
      storeWord(2u * wordAt(vec2i(x, y)), wordOf(d, e, max(dot(normal, group.lightDirection), 0.0)));
    }
  }
}
fn splatPoint(c: vec3f, r: f32, e: u32, reach: f32) {
  let centre = pictureAt(c);
  let low = max(vec2i(ceil(centre - reach - 0.5)), vec2i(frame.origin));
  let high = min(vec2i(floor(centre + reach - 0.5)), vec2i(frame.origin + frame.extent) - 1);
  if (ORTHOGRAPHIC) {
    splatOrtho(c, r, e, low, high);
    return;
  }
  var lowest = low;
  var highest = high;
  let tight = tightBounds(c, r);
  let proved = TIGHT_BOUNDS && all(tight.xy <= tight.zw);
  if (proved && !BOUND_AUDIT) { lowest = max(low, tight.xy); highest = min(high, tight.zw); }
  for (var y = lowest.y; y <= highest.y; y += 1) {
    for (var x = lowest.x; x <= highest.x; x += 1) {
      let pixel = vec2f(f32(x), f32(y)) + 0.5;
      let hit = hitAt(pixel, c, r);
      if (hit.w < 0.0) { continue; }
      if (BOUND_AUDIT && proved && (any(vec2i(x, y) < tight.xy) || any(vec2i(x, y) > tight.zw))) { boundMisses += 1u; }
      let d = depthOf(hit.xyz);
      if (d < 0.0 || d > 1.0) { continue; }
      let normal = (hit.xyz - c) / r;
      storeWord(2u * wordAt(vec2i(x, y)), wordOf(d, e, max(dot(normal, group.lightDirection), 0.0)));
    }
  }
}
`;
