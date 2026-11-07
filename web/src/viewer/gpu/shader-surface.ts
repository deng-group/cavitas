/** Shared first-hit engine. Programs supply surfaceConfig, surfaceInside and surfaceEmptyUntil. */
export const SURFACE_TRAVERSAL = /* wgsl */ `
struct SurfaceConfig { inverseView: mat4x4f, toFrac: mat4x4f, step: f32, low: vec3f, high: vec3f, cut: vec4f, cutOn: f32 };
struct SurfaceHit {
  f: vec3f, dir: vec3f, origin: vec3f, o: vec3f, d: vec3f,
  t: f32, far: f32, entry: bool, view: vec3f,
};
fn traceSurface(position: vec4f) -> SurfaceHit {
  let config = surfaceConfig();
  let pixel = pictureOf(position);
  let ndc = vec2f(2.0 * pixel.x / frame.size.x - 1.0, 1.0 - 2.0 * pixel.y / frame.size.y);
  let P = frame.projection;
  let flat = P[3][3] > 0.5;
  let xy = (ndc - select(-P[2].xy, P[3].xy, flat)) / vec2f(P[0][0], P[1][1]);
  let viewDir = select(normalize(vec3f(xy, -1.0)), vec3f(0.0, 0.0, -1.0), flat);
  let dir = normalize((config.inverseView * vec4f(viewDir, 0.0)).xyz);
  let origin = (config.inverseView * vec4f(select(vec3f(0.0), vec3f(xy, 0.0), flat), 1.0)).xyz;
  let o = (config.toFrac * vec4f(origin, 0.0)).xyz;
  let d = (config.toFrac * vec4f(dir, 0.0)).xyz;
  let safe = select(d, vec3f(1e-12), abs(d) < vec3f(1e-12));
  let t0 = (config.low-o) / safe;
  let t1 = (config.high-o) / safe;
  let low = min(t0, t1);
  let high = max(t0, t1);
  var near = max(max(low.x, low.y), max(low.z, 0.0));
  var far = min(min(high.x, high.y), high.z);
  if(config.cutOn>0.5){
   let side=dot(config.cut.xyz,origin)-config.cut.w;let rate=dot(config.cut.xyz,dir);
   if(abs(rate)<1e-12){if(side>0.0){discard;}}
   else if(rate>0.0){far=min(far,-side/rate);}else{near=max(near,-side/rate);}
  }
  if (far <= near) { discard; }
  var t = near;
  var before = t;
  let entry = t == near && surfaceInside(o + d * t);
  var hit = entry;
  let steps=i32(ceil((far-near)/config.step))+1;
  for (var i = 0; i < steps && !hit; i++) {
    // Skip volume reads, preserving EVERY rounded addition of the reference sample lattice.
    // Multiplication by jump shifts a few hit/outline pixels even though the real-valued lattice is the same.
    let jump = i32(min(f32(steps - 1 - i), max(0.0, floor(surfaceEmptyUntil(o + d * t, d) / config.step) - 1.0)));
    for (var skipped = 0; skipped < jump; skipped++) { t += config.step; }
    i += jump;
    before = t;
    t += config.step;
    if (t > far) { break; }
    hit = surfaceInside(o + d * t);
  }
  if (!hit) { discard; }
  if (!entry) {
    var a = before;
    var b = t;
    for (var k = 0; k < 6; k++) {
      let m = 0.5 * (a + b);
      if (surfaceInside(o + d * m)) { b = m; } else { a = m; }
    }
    t = b;
  }
  let f = o + d * t;
  return SurfaceHit(f, dir, origin, o, d, t, far, entry,
    (group.modelView * vec4f(origin + dir * t, 1.0)).xyz);
}
`;

/** A producer writes a compact hit once. Consumers never read the volume. */
export const SURFACE_OUTPUT = /* wgsl */ `
struct SurfaceSample { colour: vec4f, distance: f32, labels: vec2u };
struct SurfaceOutput {
  @location(0) colour: vec4f,
  @location(1) distance: f32,
  @location(2) labels: vec2u,
};
@fragment fn produce(pixel: Pixel) -> SurfaceOutput {
  let hit = surfaceSample(traceSurface(surfacePosition(pixel.position)));
  return SurfaceOutput(hit.colour, hit.distance, hit.labels);
}
struct FillOutput { @location(0) colour: vec4f, @location(1) distance: f32 };
@fragment fn produceFill(pixel: Pixel) -> FillOutput {
  let hit = surfaceSample(traceSurface(surfacePosition(pixel.position)));
  return FillOutput(hit.colour, hit.distance);
}
struct SurfacePresent { @location(0) colour: vec4f, @builtin(frag_depth) depth: f32 };
@fragment fn present(pixel: Pixel) -> SurfacePresent {
  let hit = surfaceSample(traceSurface(pixel.position));
  return SurfacePresent(hit.colour, clamp(depthOf(vec3f(0.0, 0.0, -abs(hit.distance))), 0.0, 1.0));
}
`;

/** Brick geometry shared by scalar and multi-frame field policies. Texture sampling supplies extrema. */
export const SURFACE_BRICKS = /* wgsl */ `
fn brickCell(f: vec3f, shape: vec3f) -> vec3i { return vec3i(clamp(floor(fract(f.zyx) * shape / 8.0), vec3f(0.0), ceil(shape / 8.0) - 1.0)); }
fn brickExit(f: vec3f, d: vec3f, shape: vec3f) -> f32 {
  let cell = vec3f(brickCell(f, shape));
  let boundary = floor(f.zyx) + min((cell + select(vec3f(0.0), vec3f(1.0), d.zyx >= vec3f(0.0))) * 8.0 / shape,vec3f(1.0));
  let distance = select((boundary - f.zyx) / d.zyx, vec3f(1e30), abs(d.zyx) < vec3f(1e-12));
  return min(min(distance.x, distance.y), distance.z);
}
`;
