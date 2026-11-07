import { REGION_FIELD } from "./shader-region-field";
import { SURFACE_TRAVERSAL, SURFACE_OUTPUT, SURFACE_BRICKS } from "./shader-surface";
/** The WebGL region march, on the drawer's linear depth scale. Explicit LOD keeps divergent rays legal. */
import { FRAME_GROUP, VIEW } from "./shader-common";
export const REGION_BASE = FRAME_GROUP + /* wgsl */ `
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<uniform> group: Group;
` + VIEW + /* wgsl */ `
struct Region {
  inverseView: mat4x4f,
  toFrac: mat4x4f,
  normal: mat4x4f,
  shapeA: vec3f, across: f32,
  shapeB: vec3f, curved: f32,
  weights: vec4f,
  solid: vec4f,
  level: f32, fade: f32, step: f32, invert: f32,
  window: vec4f,
  // radius, folds, foldDepth, opacity
  line: vec4f,
  lineColour: vec3f, ownColour: f32,
  unused: f32, brickSkip: f32,
  gather: vec4f,
  low: vec3f, holes: f32,
  high: vec3f, padHigh: f32,
  cut: vec4f,
  opacityShape: vec3f, cutOn: f32,
  visibleA: array<vec4u,2>, visibleB: array<vec4u,2>,
};
@group(0) @binding(2) var<uniform> region: Region;
@group(0) @binding(13) var opacities: texture_3d<f32>;
fn cellOpacity(f: vec3f) -> f32 {
 let cell=clamp(vec3i(floor(f-region.low)),vec3i(0),vec3i(region.opacityShape)-1);
 return textureLoad(opacities,cell.zyx,0).r;
}
fn fractionalAt(p: vec2i, distance: f32) -> vec3f {
 let pixel=pictureOf(vec4f(vec2f(p)+region.window.xy+0.5,0,1));let P=frame.projection;let flat=P[3][3]>0.5;
 let ndc=vec2f(2.0*pixel.x/frame.size.x-1.0,1.0-2.0*pixel.y/frame.size.y);
 let xy=(ndc-select(-P[2].xy,P[3].xy,flat))/vec2f(P[0][0],P[1][1]);
 let v=vec3f(select(xy*distance,xy,flat),-distance);
 return (region.toFrac*vec4f((region.inverseView*vec4f(v,1)).xyz,0)).xyz;
}
fn fogged(colour: vec3f, depth: f32) -> vec3f {
  let t = clamp((depth - group.fogNear) / max(group.fogFar - group.fogNear, 1e-6), 0.0, 1.0) * group.fogLevel;
  return mix(colour, group.fogColor, 1.0 - exp(-t * t));
}
fn lambert(normal: vec3f) -> f32 {
  return group.lightFloor + max(dot(normal, group.lightDirection), 0.0) * (1.0 - group.lightFloor);
}
struct Pixel { @builtin(position) position: vec4f };
@vertex fn vertex(@builtin(vertex_index) index: u32) -> Pixel {
  let corners = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return Pixel(vec4f(corners[index], 0.0, 1.0));
}
`;
export const REGION_MARCH = REGION_BASE + SURFACE_BRICKS + /* wgsl */ `
`;
const REGION_FUNCTIONS = REGION_FIELD + /* wgsl */ `
struct Hit {
  f: vec3f, dir: vec3f, origin: vec3f, o: vec3f, d: vec3f,
  t: f32, far: f32, entry: bool, colour: vec4f,
  first: f32, second: f32, own: bool, label: f32, view: vec3f,
};
fn surfaceConfig() -> SurfaceConfig { return SurfaceConfig(region.inverseView,region.toFrac,region.step,region.low,region.high,region.cut,region.cutOn); }
fn surfacePosition(p: vec4f) -> vec4f { return vec4f(p.xy + region.window.xy, p.zw); }
fn surfaceInside(f: vec3f) -> bool { return inside(f); }
fn surfaceEmptyUntil(f: vec3f, d: vec3f) -> f32 { return emptyUntil(f, d); }
fn sampleSurface(ray: SurfaceHit) -> Hit {
  let f = ray.f;
  let across = smoothstep(0.0, 1.0, region.across);
  var firstAt = 1.0 / 255.0;
  var secondAt = 1.0 / 255.0;
  var first = vec4f(1.0);
  var second = vec4f(1.0);
  if (!CHANNELS) {
    first = vec4f(0.0); second = vec4f(0.0);
    if (across < 1.0) { firstAt = smoothLabel(f, false); first = paletteAt(firstAt, false); }
    if (across > 0.0) { secondAt = smoothLabel(f, true); second = paletteAt(secondAt, true); }
  }
  var colour = mix(first, second, across);
  if (first.a < 0.004) { colour = vec4f(second.rgb, second.a * across); }
  else if (second.a < 0.004) { colour = vec4f(first.rgb, first.a * (1.0 - across)); }
  if (CHANNELS) { colour = region.solid; }
  colour.a *= region.fade;
  if (colour.a < 0.004) { discard; }
  let own = first.a < 0.004 || (second.a >= 0.004 && region.across >= 0.5);
  return Hit(f, ray.dir, ray.origin, ray.o, ray.d, ray.t, ray.far, ray.entry, colour,
    floor(select(secondAt, firstAt, across < 1.0) * 255.0 + 0.5),
    floor(select(firstAt, secondAt, across > 0.0) * 255.0 + 0.5),
    own, select(firstAt, secondAt, own), ray.view);
}
fn gradient(f: vec3f, h: vec3f) -> vec3f {
  return vec3f(field(f + vec3f(h.x, 0.0, 0.0)) - field(f - vec3f(h.x, 0.0, 0.0)),
    field(f + vec3f(0.0, h.y, 0.0)) - field(f - vec3f(0.0, h.y, 0.0)),
    field(f + vec3f(0.0, 0.0, h.z)) - field(f - vec3f(0.0, 0.0, h.z)));
}
fn shade(hit: Hit) -> vec4f {
  var back = hit.t;
  var leaves = false;
  for (var i = 0; i < i32(ceil((hit.far-hit.t)/region.step))+1; i++) {
    back += region.step;
    if (back > hit.far) { break; }
    let g = hit.o + hit.d * back;
    var left = false;
    if (CHANNELS) { left = !inside(g); }
    else { left = field(g) < region.level || abs(cellLabelIn(g, hit.own) - hit.label) > 0.5 / 255.0; }
    if (left) { leaves = true; break; }
  }
  let h = 1.0 / select(region.shapeA, region.shapeB, region.across >= 0.5);
  let outward = select(-1.0,1.0,CHANNELS);
  var facing=vec3f(0,0,1);
  if(!hit.entry){
   let slope=(transpose(region.toFrac)*vec4f(gradient(hit.f,h)/(2.0*h),0)).xyz;
   var normal=-hit.dir;
   if(dot(slope,slope)>=1e-12){normal=outward*normalize(slope);}
   facing=normalize((region.normal*vec4f(normal,0)).xyz);
  }
  let near = hit.colour.a * group.opacity * cellOpacity(hit.f);
  var shaded = hit.colour.rgb * 0.7 * lambert(facing);
  if (hit.entry) { shaded = mix(hit.colour.rgb, vec3f(1.0), 0.55); }
  var rgb = shaded;
  var alpha = near;
  if (leaves) {
    let backSlope = (transpose(region.toFrac) * vec4f(gradient(hit.o + hit.d * back, h), 0.0)).xyz;
    var backNormal = hit.dir;
    if (dot(backSlope, backSlope) >= 1e-12) { backNormal = -outward * normalize(backSlope); }
    let inner = mix(hit.colour.rgb, vec3f(1.0), 0.55) * lambert(normalize((region.normal * vec4f(backNormal, 0.0)).xyz));
    let far = hit.colour.a * group.opacity * cellOpacity(hit.o+hit.d*back);
    alpha = near + (1.0 - near) * far;
    rgb = (near * shaded + (1.0 - near) * far * inner) / max(alpha, 1e-4);
  }
  return vec4f(fogged(rgb, -hit.view.z), alpha);
}
`;

export const REGION_PRODUCER = REGION_MARCH + REGION_FUNCTIONS + SURFACE_TRAVERSAL + SURFACE_OUTPUT + /* wgsl */ `
fn surfaceSample(ray: SurfaceHit) -> SurfaceSample {
  let hit = sampleSurface(ray);
  return SurfaceSample(shade(hit), select(-hit.view.z, hit.view.z, hit.entry), vec2u(u32(hit.first), u32(hit.second)));
}
`;
