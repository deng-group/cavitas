/** A cylinder's end sections lie entirely inside its end spheres; only bound the exposed section. */
export const STICK_BOUND = /* wgsl */ `
fn stickBound(a: vec3f, b: vec3f, covers: vec2f, radius: f32) -> vec2f {
  // At axial distance t, every cylinder surface point is sqrt(t*t + radius*radius) from the end.
  // Round inward, allowing 64 float32 epsilons at the coordinate scale plus a sample's pixel margin.
  let scale = max(1.0, max(length(a), max(length(b), max(length(b - a), max(covers.x, covers.y)))));
  let guard = 0.00000762939453125 * scale + MARGIN * pixelAt(max(a.z, b.z));
  return max(vec2f(0.0), sqrt(max(vec2f(0.0), covers * covers - radius * radius)) - guard);
}
`;
