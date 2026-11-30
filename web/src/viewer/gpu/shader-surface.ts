/**
 * Shared first-hit engine. Programs supply surfaceConfig, surfaceWithin (how far past its level a point is, zero or more inside) and surfaceEmptyUntil.
 *
 * A ray that meets nothing comes back with `met` false and is discarded by the entry point, which returns at once: by the language's rules `discard` only stops a fragment's writes, and whether the rest of the program still runs for it is the compiler's choice.
 */
export const SURFACE_TRAVERSAL = /* wgsl */ `
struct SurfaceConfig { inverseView: mat4x4f, toFrac: mat4x4f, step: f32, low: vec3f, high: vec3f, cut: vec4f, cutOn: f32 };
struct SurfaceHit {
  f: vec3f, dir: vec3f, origin: vec3f, o: vec3f, d: vec3f,
  t: f32, far: f32, entry: bool, view: vec3f, met: bool,
};
fn traceSurface(position: vec4f) -> SurfaceHit { return traceSurfaceFrom(position, 0.0); }
// start: the view depth before which the ray is known to meet nothing (0: from the box). A start inside a body falls back to the box, so a wall is never mistaken for a cut face.
fn traceSurfaceFrom(position: vec4f, start: f32) -> SurfaceHit {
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
  var missed = SurfaceHit(o, dir, origin, o, d, 0.0, 0.0, false, vec3f(0.0), false);
  if(config.cutOn>0.5){
   let side=dot(config.cut.xyz,origin)-config.cut.w;let rate=dot(config.cut.xyz,dir);
   if(abs(rate)<1e-12){if(side>0.0){return missed;}}
   else if(rate>0.0){far=min(far,-side/rate);}else{near=max(near,-side/rate);}
  }
  if (far <= near) { return missed; }
  if (start > 0.0) {
    let a = (group.modelView * vec4f(origin, 1.0)).z;
    let b = (group.modelView * vec4f(dir, 0.0)).z;
    if (b < -1e-9) {
      let begin = (-start - a) / b;
      if (begin > near && begin < far && surfaceWithin(o + d * begin) < 0.0) { near = begin; }
    }
  }
  var t = near;
  var before = t;
  var past = surfaceWithin(o + d * t);
  var pastBefore = past;
  var beforeRead = true;
  let entry = t == near && past >= 0.0;
  var hit = entry;
  let steps=i32(ceil((far-near)/config.step))+1;
  for (var i = 0; i < steps && !hit; i++) {
    // Skip volume reads, preserving EVERY rounded addition of the reference sample lattice.
    // Multiplication by jump shifts a few hit/outline pixels even though the real-valued lattice is the same.
    let jump = i32(min(f32(steps - 1 - i), max(0.0, floor(surfaceEmptyUntil(o + d * t, d) / config.step) - 1.0)));
    for (var skipped = 0; skipped < jump; skipped++) { t += config.step; }
    i += jump;
    before = t;
    pastBefore = past;
    beforeRead = jump == 0;
    t += config.step;
    if (t > far) { break; }
    past = surfaceWithin(o + d * t);
    hit = past >= 0.0;
  }
  if (!hit) { return missed; }
  if (!entry) {
    // The crossing between the last sample outside and the first inside. A field of flat pieces is a straight line along the ray within a piece, so the chord through the two samples lands on the crossing where they share one; two reads, each replacing the end on its own side, close on it where they do not. Six halvings read six times to come within a sixty-fourth of a step.
    var a = before;
    var b = t;
    // After a jump over empty space the sample before the hit was never read.
    if (!beforeRead) { pastBefore = surfaceWithin(o + d * a); }
    for (var k = 0; k < 2; k++) {
      let m = a + (b - a) * clamp(pastBefore / (pastBefore - past), 0.0, 1.0);
      let pastM = surfaceWithin(o + d * m);
      if (pastM >= 0.0) { b = m; past = pastM; } else { a = m; pastBefore = pastM; }
    }
    t = a + (b - a) * clamp(pastBefore / (pastBefore - past), 0.0, 1.0);
  }
  let f = o + d * t;
  return SurfaceHit(f, dir, origin, o, d, t, far, entry,
    (group.modelView * vec4f(origin + dir * t, 1.0)).xyz, true);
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
  let ray = traceSurface(surfacePosition(pixel.position));
  if (!ray.met) { discard; return SurfaceOutput(vec4f(0.0), 0.0, vec2u(0u)); }
  let hit = surfaceSample(ray);
  return SurfaceOutput(hit.colour, hit.distance, hit.labels);
}
struct FillOutput { @location(0) colour: vec4f, @location(1) distance: f32 };
@fragment fn produceFill(pixel: Pixel) -> FillOutput {
  let ray = traceSurface(surfacePosition(pixel.position));
  if (!ray.met) { discard; return FillOutput(vec4f(0.0), 0.0); }
  let hit = surfaceSample(ray);
  return FillOutput(hit.colour, hit.distance);
}
struct SurfacePresent { @location(0) colour: vec4f, @builtin(frag_depth) depth: f32 };
@fragment fn present(pixel: Pixel) -> SurfacePresent {
  let ray = traceSurface(pixel.position);
  if (!ray.met) { discard; return SurfacePresent(vec4f(0.0), 1.0); }
  let hit = surfaceSample(ray);
  if (hit.distance == 0.0) { discard; return SurfacePresent(vec4f(0.0), 1.0); }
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

/** Exact simplex intervals for scalar fields. Visits cube faces and all three internal diagonal planes.
 * No fixed step can jump over a thin closed sheet. Region programs retain their established sample lattice.
 */
export const SURFACE_SIMPLEX = /* wgsl */ `
struct SimplexInterval { tetra: Tetra, probe: f32, end: f32 };
fn simplexInterval(o: vec3f, d: vec3f, t: f32, far: f32, shape: vec3f) -> SimplexInterval {
 let rate=d*shape;
 let speed=max(max(abs(rate.x),abs(rate.y)),max(abs(rate.z),1e-10));
 let epsilon=2e-6/speed;
 let p=(o+d*t)*shape-0.5;
 // At a nearly parallel face, advancing t can round back onto that same face.
 // Choose its outgoing simplex symbolically; never depend on a finite probe crossing it.
 let nearest=round(p);
 let biased=select(p,nearest+sign(rate)*2e-5,abs(p-nearest)<vec3f(2e-5));
 let base=vec3i(floor(biased));let w=p-vec3f(base);
 let sorting=w+rate*(2e-5/speed);var axes=vec3i(0,1,2);
 if(sorting[axes.x]<sorting[axes.y]){let a=axes.x;axes.x=axes.y;axes.y=a;}
 if(sorting[axes.y]<sorting[axes.z]){let a=axes.y;axes.y=axes.z;axes.z=a;}
 if(sorting[axes.x]<sorting[axes.y]){let a=axes.x;axes.x=axes.y;axes.y=a;}
 var b=base;var c=base;b[axes.x]++;c[axes.x]++;c[axes.y]++;
 let simplex=Tetra(base,b,c,base+1,vec4f(1.0-w[axes.x],w[axes.x]-w[axes.y],w[axes.y]-w[axes.z],w[axes.z]));
 var end=far;
 for(var axis=0;axis<3;axis++){
  if(abs(rate[axis])>1e-12){
   let boundary=f32(base[axis])+select(0.0,1.0,rate[axis]>0.0);
   let crossing=t+(boundary-p[axis])/rate[axis];
   if(crossing>t+epsilon){end=min(end,crossing);}
  }
 }
 for(var a=0;a<3;a++){for(var b=a+1;b<3;b++){
  let delta=rate[a]-rate[b];
  if(abs(delta)>1e-12){let crossing=t-(w[a]-w[b])/delta;
   if(crossing>t+epsilon){end=min(end,crossing);}
  }
 }}
 return SimplexInterval(simplex,t,end);
}
`;

/** Hit-map outline consumer. Programs supply distance reads, pixel radius and fold tolerance. */
export function surfaceOutlineCode(boundHitPixels = false): string { return /* wgsl */ `
// The hit pixel the last outline was taken from: the pixel itself, or the neighbour across the silhouette.
var<private> outlinePixel: vec2i;
fn surfaceOutline(p: vec2i, size: vec2i) -> f32 {
 let centre=outlineDistance(p);
 ${boundHitPixels ? "let extent=select(12,i32(ceil(outlineRadius(centre))),centre>0.0);" : ""}
 for(var y=-${boundHitPixels ? "extent" : "12"};y<=${boundHitPixels ? "extent" : "12"};y++){for(var x=-${boundHitPixels ? "extent" : "12"};x<=${boundHitPixels ? "extent" : "12"};x++){
  let q=p+vec2i(x,y);if(any(q<vec2i(0))||any(q>=size)){continue;}
  let other=outlineDistance(q);
  let distance=select(other,centre,centre>0.0);
  if(distance<=0.0 || f32(x*x+y*y)>pow(outlineRadius(distance),2.0)){continue;}
  if((centre==0.0)!=(other==0.0) && outlineVisible(p,distance)){outlinePixel=select(q,p,centre>0.0);return distance;}
  if(centre>0.0 && other>centre+outlineFold(centre) && outlineVisible(p,centre)){outlinePixel=p;return centre;}
 }}
 return 0.0;
}
`; }
export const SURFACE_OUTLINE = surfaceOutlineCode();

/** Conservative scalar ranges may skip whole cubes/bricks, but never an interval containing a level. */
export const SURFACE_RANGE = /* wgsl */ `
fn outgoingCell(p: vec3f, rate: vec3f) -> vec3i {
 let nearest=round(p);
 return vec3i(floor(select(p,nearest+sign(rate)*2e-5,abs(p-nearest)<vec3f(2e-5))));
}
fn rangeExit(p: vec3f, rate: vec3f, low: vec3f, high: vec3f) -> f32 {
 let boundary=select(low,high,rate>=vec3f(0));
 let distances=select((boundary-p)/rate,vec3f(1e30),abs(rate)<vec3f(1e-12));
 return min(min(distances.x,distances.y),distances.z);
}
`;
