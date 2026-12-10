import { REGION_FIELD } from "./shader-region-field";
import { RESOLVE_COMMON, RESOLVE_COMPUTE, RESOLVE_FILL } from "./surface-resolve-wgsl";
import { SURFACE_TRAVERSAL, SURFACE_OUTPUT, SURFACE_BRICKS } from "./shader-surface";
/** The WebGL region march, on the drawer's linear depth scale. Explicit LOD keeps divergent rays legal. */
import { FRAME_GROUP, VIEW } from "./shader-common";
import { CREASE_WGSL, CREASE_REACH, CUBIC_WGSL, CUBIC_SLOPE_WGSL, OCCLUSION_WGSL, OCCLUSION_DARKEN, OCCLUSION_VEIL, OUTLINE_SHADE, RIM_POWER, RIM_VEIL, SECTION_LIGHTEN } from "../surface-shading";
export const REGION_BASE = FRAME_GROUP + RESOLVE_COMMON + /* wgsl */ `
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
  crease: f32, brickSkip: f32,
  // The view depths the region's box spans, nearest and farthest: a marched pixel's distance is kept in fifteen bits across them.
  depthNear: f32, depthFar: f32,
  gather: vec4f,
  low: vec3f, holes: f32,
  high: vec3f, padHigh: f32,
  cut: vec4f,
  opacityShape: vec3f, cutOn: f32,
  // x: device pixels per hit-layer pixel along each axis (1 or 2); zw: the hit layer's extent in its own pixels.
  lowres: vec4f,
  // The drawn cells' first corner, which the cells' opacities are counted from; low is where the march starts, which a
  // moving frame drawn smaller narrows to the cell under study and its neighbours.
  opacityLow: vec3f, padOpacity: f32,
};
@group(0) @binding(2) var<uniform> region: Region;
@group(0) @binding(13) var opacities: texture_3d<f32>;
fn cellOpacity(f: vec3f) -> f32 {
 let cell=clamp(vec3i(floor(f-region.opacityLow)),vec3i(0),vec3i(region.opacityShape)-1);
 return textureLoad(opacities,cell.zyx,0).r;
}
fn fractionalAt(p: vec2i, distance: f32) -> vec3f {
 let pixel=pictureOf(vec4f(vec2f(p)+region.window.xy+0.5,0,1));let P=frame.projection;let flat=P[3][3]>0.5;
 let ndc=vec2f(2.0*pixel.x/frame.size.x-1.0,1.0-2.0*pixel.y/frame.size.y);
 let xy=(ndc-select(-P[2].xy,P[3].xy,flat))/vec2f(P[0][0],P[1][1]);
 let v=vec3f(select(xy*distance,xy,flat),-distance);
 return (region.toFrac*vec4f((region.inverseView*vec4f(v,1)).xyz,0)).xyz;
}
fn resolveView() -> ResolveView { return ResolveView(region.window, region.lowres, region.step, region.depthNear, region.depthFar); }
fn halved() -> bool { return region.lowres.x > 1.5; }
fn layerExtent() -> vec2i { return select(vec2i(region.window.zw), vec2i(region.lowres.zw), halved()); }
// A hit-layer pixel's place on the full picture, local to the region's window: a halved layer's pixel j stands at full pixel 2j+1.
fn fullPixel(p: vec2i) -> vec2i { return select(p, 2 * p + 1, halved()); }
fn lineRadius() -> f32 { return max(0.5, region.line.x / region.lowres.x); }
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
fn surfacePosition(p: vec4f) -> vec4f { return vec4f(p.xy * region.lowres.x + region.window.xy, p.zw); }
fn surfaceWithin(f: vec3f) -> f32 { return within(f); }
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
  let own = first.a < 0.004 || (second.a >= 0.004 && region.across >= 0.5);
  return Hit(f, ray.dir, ray.origin, ray.o, ray.d, ray.t, ray.far, ray.entry, colour,
    floor(select(secondAt, firstAt, across < 1.0) * 255.0 + 0.5),
    floor(select(firstAt, secondAt, across > 0.0) * 255.0 + 0.5),
    own, select(firstAt, secondAt, own), ray.view);
}
fn surfaceSolid(g: vec3f) -> f32 {
  let solid = smoothstep(region.level - 0.12, region.level + 0.12, softField(g));
  if (CHANNELS) { return 1.0 - solid; }
  return solid;
}
fn surfaceOpen(g: vec3f, point: vec3f) -> bool {
  if (any(g < region.low) || any(g > region.high)) { return true; }
  if (region.cutOn > 0.5 && dot(region.cut.xyz, point) - region.cut.w > 0.0) { return true; }
  return HOLES && cellOpacity(g) <= 0.0;
}
` + CUBIC_WGSL + CUBIC_SLOPE_WGSL + /* wgsl */ `
const INSIDENESS = vec4f(1.0, 0.0, 0.0, 0.0);
// The field as the crease line reads it: smooth (surface-shading.ts), so the wall is lined as a smooth body.
fn surfaceField(g: vec3f) -> f32 {
  if (CURVE) { return clamp(cubicRead(curve, linear, g.zyx, vec3f(textureDimensions(curve)), region.weights), 0.0, 1.0); }
  if (PAIR == 0u) { return cubicRead(fieldA, linear, g.zyx, region.shapeA.zyx, INSIDENESS); }
  if (PAIR == 1u) { return cubicRead(fieldB, linear, g.zyx, region.shapeB.zyx, INSIDENESS); }
  return mix(cubicRead(fieldA, linear, g.zyx, region.shapeA.zyx, INSIDENESS), cubicRead(fieldB, linear, g.zyx, region.shapeB.zyx, INSIDENESS), region.across);
}
` + OCCLUSION_WGSL + CREASE_WGSL + /* wgsl */ `
// The smooth field's slope across the cell (per unit of fractional position), exactly (cubicSlope).
fn fieldSlope(g: vec3f) -> vec3f {
  if (CURVE) { let size = vec3f(textureDimensions(curve)); return (cubicSlope(curve, linear, g.zyx, size, region.weights) * size).zyx; }
  if (PAIR == 0u) { return (cubicSlope(fieldA, linear, g.zyx, region.shapeA.zyx, INSIDENESS) * region.shapeA.zyx).zyx; }
  if (PAIR == 1u) { return (cubicSlope(fieldB, linear, g.zyx, region.shapeB.zyx, INSIDENESS) * region.shapeB.zyx).zyx; }
  return mix((cubicSlope(fieldA, linear, g.zyx, region.shapeA.zyx, INSIDENESS) * region.shapeA.zyx).zyx, (cubicSlope(fieldB, linear, g.zyx, region.shapeB.zyx, INSIDENESS) * region.shapeB.zyx).zyx, region.across);
}
var<private> inked: bool;
fn shade(hit: Hit) -> vec4f {
  inked = false;
  // Where the ray leaves what it entered, found in strides of three march steps through a region (a body narrower than a stride is crossed unseen) and of one through the channels' solid, whose thin sheets between tunnels a longer stride lost (a band of the wall shaded wrongly) and placed between the last two samples by the chord through their distances past the level.
  let stride = select(3.0, 1.0, CHANNELS) * region.step;
  var back = hit.t;
  var leaves = false;
  var before = hit.t;
  var pastBefore = 0.0;
  for (var i = 0; i < i32(ceil((hit.far-hit.t)/stride))+1; i++) {
    before = back;
    back += stride;
    if (back > hit.far) { break; }
    let g = hit.o + hit.d * back;
    var left = false;
    var past = 0.0;
    if (CHANNELS) { past = within(g); left = past < 0.0; }
    else { past = field(g) - region.level; left = past < 0.0 || abs(cellLabelIn(g, hit.own) - hit.label) > 0.5 / 255.0; }
    if (left) {
      leaves = true;
      if (past < 0.0 && i > 0) { back = before + (back - before) * clamp(pastBefore / max(pastBefore - past, 1e-6), 0.0, 1.0); }
      else if (!CHANNELS && i > 0) {
        let middle = 0.5 * (before + back);
        let m = hit.o + hit.d * middle;
        if (field(m) < region.level || abs(cellLabelIn(m, hit.own) - hit.label) > 0.5 / 255.0) { back = middle; }
      }
      break;
    }
    pastBefore = past;
  }
  let outward = select(-1.0,1.0,CHANNELS);
  var facing=vec3f(0,0,1);
  let toFractional=mat3x3f(region.toFrac[0].xyz,region.toFrac[1].xyz,region.toFrac[2].xyz);
  let toEye=select(normalize(-hit.view),vec3f(0,0,1),frame.projection[3][3]>0.5);
  // How enclosed the wall is (surface-shading.ts), and how far it turns from the eye: a tunnel's inside reads darker, a rim denser.
  var enclosed=0.0; var rim=0.0; var ink=0.0;
  let pixelWorld=select(-hit.view.z,1.0,frame.projection[3][3]>0.5)*(2.0/frame.size.y)/frame.projection[1][1];
  let lineColour=select(hit.colour.rgb*${OUTLINE_SHADE.toFixed(2)},region.lineColour,region.ownColour>0.5);
  if(!hit.entry){
   let slope=(transpose(region.toFrac)*vec4f(fieldSlope(hit.f),0)).xyz;
   var normal=-hit.dir;
   if(dot(slope,slope)>=1e-12){normal=outward*normalize(slope);}
   facing=normalize((region.normal*vec4f(normal,0)).xyz);
   enclosed=surfaceOcclusion(hit.f,hit.origin+hit.dir*hit.t,normal,toFractional);
   rim=pow(1.0-abs(dot(facing,toEye)),${RIM_POWER.toFixed(1)});
   if(region.crease>0.5){ink=region.line.w*surfaceCrease(hit.f,normal,hit.dir,toFractional,${CREASE_REACH.toFixed(2)}*region.step,length(slope),pixelWorld,max(0.75,region.line.x));}
  }
  let standing = group.opacity * cellOpacity(hit.f);
  var near = hit.colour.a * standing;
  near += (1.0 - near) * min(1.0, ${OCCLUSION_VEIL.toFixed(2)} * enclosed + ${RIM_VEIL.toFixed(2)} * rim) * region.fade * clamp(standing, 0.0, 1.0);
  var shaded = hit.colour.rgb * 0.7 * lambert(facing) * (1.0 - ${OCCLUSION_DARKEN.toFixed(2)} * enclosed);
  if (hit.entry) { shaded = mix(hit.colour.rgb, vec3f(1.0), select(0.55, ${SECTION_LIGHTEN.toFixed(2)}, CHANNELS)); }
  // A crease is inked over the wall, in the outline's own colour and opacity.
  shaded = mix(shaded, lineColour, ink);
  inked = ink > 0.25;
  near = max(near, ink * region.fade * clamp(standing, 0.0, 1.0));
  var rgb = shaded;
  var alpha = near;
  if (leaves) {
    let behind = hit.o + hit.d * back;
    let backSlope = (transpose(region.toFrac) * vec4f(fieldSlope(behind), 0.0)).xyz;
    var backNormal = hit.dir;
    if (dot(backSlope, backSlope) >= 1e-12) { backNormal = -outward * normalize(backSlope); }
    let backFacing = normalize((region.normal * vec4f(backNormal, 0.0)).xyz);
    let backStanding = group.opacity * cellOpacity(behind);
    var far = hit.colour.a * backStanding;
    var inner = mix(hit.colour.rgb, vec3f(1.0), 0.55) * lambert(backFacing);
    if (CHANNELS) {
      // Where the ray leaves the channels' solid it meets a tunnel's wall from behind: the thing to be seen, so it is shaded as a wall is.
      let backEnclosed = surfaceOcclusion(behind, hit.origin + hit.dir * back, -backNormal, toFractional);
      let backRim = pow(1.0 - abs(dot(backFacing, toEye)), ${RIM_POWER.toFixed(1)});
      inner = hit.colour.rgb * 0.7 * lambert(backFacing) * (1.0 - ${OCCLUSION_DARKEN.toFixed(2)} * backEnclosed);
      far += (1.0 - far) * min(1.0, ${OCCLUSION_VEIL.toFixed(2)} * backEnclosed + ${RIM_VEIL.toFixed(2)} * backRim) * region.fade * clamp(backStanding, 0.0, 1.0);
    }
    alpha = near + (1.0 - near) * far;
    rgb = (near * shaded + (1.0 - near) * far * inner) / max(alpha, 1e-4);
  }
  return vec4f(fogged(rgb, -hit.view.z), alpha);
}
`;

export const REGION_PRODUCER = REGION_MARCH + REGION_FUNCTIONS + SURFACE_TRAVERSAL + SURFACE_OUTPUT + /* wgsl */ `
fn surfaceSample(ray: SurfaceHit) -> SurfaceSample {
  let hit = sampleSurface(ray);
  if (hit.colour.a < 0.004) { return SurfaceSample(vec4f(0.0), 0.0, vec2u(0u)); }
  let colour = shade(hit);
  // A pixel the crease line inks carries it in its distance's last bit, so the halved layer's blocks around a line are marched at full resolution and the line keeps its width.
  let distance = bitcast<f32>((bitcast<u32>(select(-hit.view.z, hit.view.z, hit.entry)) & ~1u) | select(0u, 1u, inked));
  return SurfaceSample(colour, distance, vec2u(u32(hit.first), u32(hit.second)));
}
`;

/** The halved layer's resolve passes over the region producer (surface-resolve-wgsl.ts). */
export const REGION_BLOCK_MARCH = REGION_PRODUCER + RESOLVE_COMPUTE;
export const REGION_RESOLVE = REGION_PRODUCER + RESOLVE_FILL;
