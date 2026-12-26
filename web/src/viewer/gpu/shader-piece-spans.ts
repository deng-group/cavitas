/** `gl/piece-spans.ts` in WGSL: where a line of sight enters and leaves each shape a layer is drawn with. */
export const SPANS = /* wgsl */ `
struct Span { near: f32, far: f32, normal: vec3f };
const MISSED = Span(1.0, -1.0, vec3f(0.0, 0.0, 1.0));

fn ballSpan(start: vec3f, ray: vec3f, centre: vec3f, radius: f32) -> Span {
  let offset = start - centre;
  let middle = -dot(offset, ray);
  let aside = offset + ray * middle;
  let root = radius * radius - dot(aside, aside);
  if (root < 0.0) { return MISSED; }
  let reach = sqrt(root);
  return Span(middle - reach, middle + reach, (aside - ray * reach) / radius);
}
fn pipeSpan(offset: vec3f, ray: vec3f, along: vec3f, radius: f32) -> Span {
  let rayFlat = ray - along * dot(ray, along);
  let offsetFlat = offset - along * dot(offset, along);
  let a = dot(rayFlat, rayFlat);
  if (a < 1e-12) {
    if (dot(offsetFlat, offsetFlat) > radius * radius) { return MISSED; }
    return Span(-1e30, 1e30, -ray);
  }
  let middle = -dot(rayFlat, offsetFlat) / a;
  let aside = offsetFlat + rayFlat * middle;
  let root = radius * radius - dot(aside, aside);
  if (root < 0.0) { return MISSED; }
  let reach = sqrt(root / a);
  return Span(middle - reach, middle + reach, (aside - rayFlat * reach) / radius);
}
fn between(given: Span, offset: f32, rate: f32, span: f32, along: vec3f) -> Span {
  if (abs(rate) < 1e-9) {
    if (offset < 0.0 || offset > span) { return MISSED; }
    return given;
  }
  var part = given;
  let first = -offset / rate; let last = (span - offset) / rate;
  let near = min(first, last);
  if (near > part.near) { part.near = near; part.normal = select(along, -along, rate > 0.0); }
  part.far = min(part.far, max(first, last));
  return part;
}
fn shaftSpan(start: vec3f, ray: vec3f, base: vec3f, end: vec3f, radius: f32) -> Span {
  let axis = end - base;
  let long = length(axis);
  if (long < 1e-9) { return MISSED; }
  let along = axis / long;
  return between(pipeSpan(start - base, ray, along, radius), dot(start - base, along), dot(ray, along), long, along);
}
fn joined(whole: Span, part: Span) -> Span {
  if (part.near > part.far) { return whole; }
  if (whole.near > whole.far) { return part; }
  return Span(min(whole.near, part.near), max(whole.far, part.far), whole.normal);
}
fn rodSpan(start: vec3f, ray: vec3f, base: vec3f, end: vec3f, radius: f32) -> Span {
  var whole = joined(joined(ballSpan(start, ray, base, radius), ballSpan(start, ray, end, radius)), shaftSpan(start, ray, base, end, radius));
  let met = start + ray * whole.near - base; let axis = end - base;
  whole.normal = (met - axis * clamp(dot(met, axis) / max(dot(axis, axis), 1e-12), 0.0, 1.0)) / radius;
  return whole;
}
fn coneSpan(start: vec3f, ray: vec3f, base: vec3f, tip: vec3f, radius: f32) -> Span {
  let axis = tip - base;
  let long = length(axis);
  if (long < 1e-9) { return MISSED; }
  let along = axis / long;
  let slope = radius / long;
  let offset = start - tip;
  let up = dot(offset, along); let rate = dot(ray, along);
  let rayFlat = ray - along * rate; let offsetFlat = offset - along * up;
  var a = dot(rayFlat, rayFlat) - slope * slope * rate * rate;
  let b = dot(rayFlat, offsetFlat) - slope * slope * rate * up;
  let c = dot(offsetFlat, offsetFlat) - slope * slope * up * up;
  if (abs(a) < 1e-9) { a = select(1e-9, -1e-9, a < 0.0); }
  let root = b * b - a * c;
  if (root < 0.0) { return MISSED; }
  let reach = sqrt(root) / abs(a);
  var part = Span(-b / a - reach, -b / a + reach, vec3f(0.0));
  if (a < 0.0 && rate > 0.0) { part = Span(-1e30, part.near, vec3f(0.0)); } else if (a < 0.0) { part = Span(part.far, 1e30, vec3f(0.0)); }
  if (part.near > -1e29) {
    let flat3 = offsetFlat + rayFlat * part.near;
    let across = length(flat3);
    part.normal = select(along, normalize(flat3 / max(across, 1e-9) + along * slope), across > 1e-9);
  }
  return between(part, dot(start - base, along), rate, long, along);
}
fn inverted(m: mat3x3f) -> mat3x3f {
  let a = cross(m[1], m[2]); let b = cross(m[2], m[0]); let c = cross(m[0], m[1]);
  return transpose(mat3x3f(a, b, c)) * (1.0 / dot(m[0], a));
}
fn ellipsoidSpan(start: vec3f, ray: vec3f, centre: vec3f, axes: mat3x3f) -> Span {
  let inward = inverted(axes);
  let offset = inward * (start - centre); let slope = inward * ray;
  let a = dot(slope, slope); let middle = -dot(offset, slope) / a;
  let aside = offset + slope * middle;
  let root = 1.0 - dot(aside, aside);
  if (root < 0.0) { return MISSED; }
  let reach = sqrt(root / a);
  return Span(middle - reach, middle + reach, normalize(transpose(inward) * (aside - slope * reach)));
}
fn boxSpan(start: vec3f, ray: vec3f, centre: vec3f, axes: mat3x3f) -> Span {
  let inward = inverted(axes);
  let offset = inward * (start - centre); let slope = inward * ray;
  let sides = transpose(inward);
  var part = Span(-1e30, 1e30, -ray);
  for (var axis = 0; axis < 3; axis++) { part = between(part, offset[axis] + 0.5, slope[axis], 1.0, normalize(sides[axis])); }
  return part;
}
`;
