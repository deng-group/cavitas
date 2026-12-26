/**
 * Where a line of sight enters and leaves each shape a layer is drawn with, and the side it enters by, in view space.
 * The far crossing is what lets a cut show a flat face: a cut that falls between the two opens the shape there.
 *
 * Quadrics after Quilez, "Intersectors" (https://iquilezles.org/articles/intersectors/); a cone's and a rod's spans are
 * the infinite shape's kept between the planes of its ends.
 */
export const SPANS = /* glsl */ `
struct Span { float near; float far; vec3 normal; };
const Span MISSED = Span(1.0, -1.0, vec3(0.0, 0.0, 1.0));

Span ballSpan(vec3 from, vec3 ray, vec3 centre, float radius) {
  vec3 offset = from - centre;
  float middle = -dot(offset, ray);
  vec3 aside = offset + ray * middle;
  float root = radius * radius - dot(aside, aside);
  if (root < 0.0) return MISSED;
  float reach = sqrt(root);
  return Span(middle - reach, middle + reach, (aside - ray * reach) / radius);
}

/** Where the ray is within radius of the line through base along the unit vector along; entered by its side. */
Span pipeSpan(vec3 offset, vec3 ray, vec3 along, float radius) {
  vec3 rayFlat = ray - along * dot(ray, along);
  vec3 offsetFlat = offset - along * dot(offset, along);
  float a = dot(rayFlat, rayFlat);
  if (a < 1e-12) {
    if (dot(offsetFlat, offsetFlat) > radius * radius) return MISSED;
    return Span(-1e30, 1e30, -ray);
  }
  float middle = -dot(rayFlat, offsetFlat) / a;
  vec3 aside = offsetFlat + rayFlat * middle;
  float root = radius * radius - dot(aside, aside);
  if (root < 0.0) return MISSED;
  float reach = sqrt(root / a);
  return Span(middle - reach, middle + reach, (aside - rayFlat * reach) / radius);
}

/** What part keeps between two planes across along, span apart: the ray starts offset past the first and gains rate on it. */
Span between(Span part, float offset, float rate, float span, vec3 along) {
  if (abs(rate) < 1e-9) {
    if (offset < 0.0 || offset > span) return MISSED;
    return part;
  }
  float first = -offset / rate, last = (span - offset) / rate;
  float near = min(first, last);
  if (near > part.near) { part.near = near; part.normal = rate > 0.0 ? -along : along; }
  part.far = min(part.far, max(first, last));
  return part;
}

/** A cylinder with flat ends. */
Span shaftSpan(vec3 from, vec3 ray, vec3 start, vec3 end, float radius) {
  vec3 axis = end - start;
  float length3 = length(axis);
  if (length3 < 1e-9) return MISSED;
  vec3 along = axis / length3;
  return between(pipeSpan(from - start, ray, along, radius), dot(from - start, along), dot(ray, along), length3, along);
}

/** A cylinder with round ends: the shaft and the ball at either end, one convex shape. Its side is read off where it is met, so the shaft's flat ends never show. */
Span rodSpan(vec3 from, vec3 ray, vec3 start, vec3 end, float radius) {
  Span whole = ballSpan(from, ray, start, radius);
  Span parts[2] = Span[2](ballSpan(from, ray, end, radius), shaftSpan(from, ray, start, end, radius));
  for (int part = 0; part < 2; part++) {
    if (parts[part].near > parts[part].far) continue;
    if (whole.near > whole.far) { whole = parts[part]; continue; }
    whole.near = min(whole.near, parts[part].near);
    whole.far = max(whole.far, parts[part].far);
  }
  vec3 met = from + ray * whole.near - start, axis = end - start;
  whole.normal = (met - axis * clamp(dot(met, axis) / max(dot(axis, axis), 1e-12), 0.0, 1.0)) / radius;
  return whole;
}

/** A cone from a disc of radius at base to its tip. */
Span coneSpan(vec3 from, vec3 ray, vec3 base, vec3 tip, float radius) {
  vec3 axis = tip - base;
  float length3 = length(axis);
  if (length3 < 1e-9) return MISSED;
  vec3 along = axis / length3;
  float slope = radius / length3;
  vec3 offset = from - tip;
  float up = dot(offset, along), rate = dot(ray, along);
  vec3 rayFlat = ray - along * rate, offsetFlat = offset - along * up;
  float a = dot(rayFlat, rayFlat) - slope * slope * rate * rate;
  float b = dot(rayFlat, offsetFlat) - slope * slope * rate * up;
  float c = dot(offsetFlat, offsetFlat) - slope * slope * up * up;
  if (abs(a) < 1e-9) a = a < 0.0 ? -1e-9 : 1e-9;
  float root = b * b - a * c;
  if (root < 0.0) return MISSED;
  float reach = sqrt(root) / abs(a);
  Span part = Span(-b / a - reach, -b / a + reach, vec3(0.0));
  // Steeper than its side, the ray is inside the cone before the first crossing and inside its mirror image after the second, or the other way round.
  if (a < 0.0 && rate > 0.0) part = Span(-1e30, part.near, vec3(0.0));
  else if (a < 0.0) part = Span(part.far, 1e30, vec3(0.0));
  if (part.near > -1e29) {
    vec3 flat3 = offsetFlat + rayFlat * part.near;
    float across = length(flat3);
    part.normal = across > 1e-9 ? normalize(flat3 / across + along * slope) : along;
  }
  return between(part, dot(from - base, along), rate, length3, along);
}

/** An ellipsoid whose half-axes are the columns of axes: a ball in the space they span. */
Span ellipsoidSpan(vec3 from, vec3 ray, vec3 centre, mat3 axes) {
  mat3 inward = inverse(axes);
  vec3 offset = inward * (from - centre), slope = inward * ray;
  float a = dot(slope, slope), middle = -dot(offset, slope) / a;
  vec3 aside = offset + slope * middle;
  float root = 1.0 - dot(aside, aside);
  if (root < 0.0) return MISSED;
  float reach = sqrt(root / a);
  return Span(middle - reach, middle + reach, normalize(transpose(inward) * (aside - slope * reach)));
}

/** A box whose edges are the columns of axes. */
Span boxSpan(vec3 from, vec3 ray, vec3 centre, mat3 axes) {
  mat3 inward = inverse(axes);
  vec3 offset = inward * (from - centre), slope = inward * ray;
  mat3 sides = transpose(inward);
  Span part = Span(-1e30, 1e30, -ray);
  for (int axis = 0; axis < 3; axis++) part = between(part, offset[axis] + 0.5, slope[axis], 1.0, normalize(sides[axis]));
  return part;
}
`;
