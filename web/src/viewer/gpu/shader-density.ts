import { FRAME_GROUP, VIEW } from "./shader-common";
import { TETRA_WGSL } from "../periodic-tetra";
import { SURFACE_SIMPLEX, surfaceOutlineCode, SURFACE_RANGE } from "./shader-surface";

export const DENSITY_BASE = FRAME_GROUP + /* wgsl */ `
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<uniform> group: Group;
struct Density {
 inverseView: mat4x4f, toFrac: mat4x4f, normal: mat4x4f,
 shape: vec3f, level: f32, origin: vec3f, rank: f32,
 low: vec3f, opacity: f32, cut: vec4f, tint: vec3f, cutOn: f32, offset: vec3f, strength: f32, high: vec3f, padHigh: f32, crop: vec4f,
 // A block of repeated cells drawn in one march: the lower corner of the cell under study in the block's fractional coordinates, the
 // share each cell of the block is drawn at, its own (centreShare) or a repeat's (others), and how many cells the block spans.
 centre: vec3f, others: f32, span: vec3f, centreShare: f32,
 // On a card too slow for the whole march at rest, a far cell (beyond the cell under study's neighbours) is not marched:
 // 1 reads it from the far cells' baked medium (gpu/far-volume.ts), which holds every level, so one level's draw does;
 // 2 passes it by. Then the medium's voxels a side and the share of its extinction the march lays in.
 medium: vec4f,
};
@group(0) @binding(2) var<uniform> density: Density;
` + VIEW + /* wgsl */ `
struct Pixel { @builtin(position) position: vec4f };
@vertex fn vertex(@builtin(vertex_index) i: u32) -> Pixel {
 let p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));return Pixel(vec4f(p[i],0,1));
}
`;
export const DENSITY_PRODUCER = DENSITY_BASE + TETRA_WGSL + SURFACE_SIMPLEX + SURFACE_RANGE + /* wgsl */ `
override FIRST_HIT: bool = false;
@group(0) @binding(3) var field: texture_3d<f32>;
@group(0) @binding(5) var voxelRanges: texture_3d<f32>;
@group(0) @binding(6) var brickRanges: texture_3d<f32>;
@group(0) @binding(4) var opaque: texture_2d<f32>;
@group(0) @binding(12) var farMedium: texture_3d<f32>;
fn emptyRange(o: vec3f, d: vec3f, t: f32) -> f32 {
 let p=(o+d*t)*density.shape-0.5;let rate=d*density.shape;
 let base=outgoingCell(p,rate);let shape=vec3i(density.shape);
 let remainder=base%shape;let wrapped=select(remainder,remainder+shape,remainder<vec3i(0));
 let brick=wrapped/4;let block=vec3f(base-wrapped);
 let low=block+vec3f(brick*4);let high=block+min(vec3f((brick+1)*4),density.shape);
 let bounds=textureLoad(brickRanges,brick.zyx,0).rg;
 if(density.level<=bounds.x || density.level>bounds.y){return rangeExit(p,rate,low,high);}
 let range=textureLoad(voxelRanges,wrapped.zyx,0).rg;
 if(density.level<=range.x || density.level>range.y){return rangeExit(p,rate,vec3f(base),vec3f(base+1));}
 return 0.0;
}
fn corner(p: vec3i) -> f32 {
 let shape=vec3i(density.shape);let q=select(p,p-shape,p>=shape);
 return textureLoad(field,q.zyx,0).r;
}
fn tetraValues(s: Tetra) -> vec4f {
 let shape=vec3i(density.shape);let remainder=s.a%shape;
 let base=select(remainder,remainder+shape,remainder<vec3i(0));
 return vec4f(corner(base),corner(base+s.b-s.a),corner(base+s.c-s.a),corner(base+1));
}
struct DensityHit { sum: vec4f, reveal: f32, distance: f32, normal: vec3f, share: f32 };
fn shareAt(p: vec3f) -> f32 { return select(density.others, density.centreShare, all(p >= density.centre) && all(p < density.centre + 1.0)); }
fn march(position: vec4f) -> DensityHit {
 let pixel=pictureOf(vec4f(position.xy+density.crop.xy,position.zw));let P=frame.projection;let flat=P[3][3]>0.5;
 let ndc=vec2f(2.0*pixel.x/frame.size.x-1.0,1.0-2.0*pixel.y/frame.size.y);
 let xy=(ndc-select(-P[2].xy,P[3].xy,flat))/vec2f(P[0][0],P[1][1]);
 let vd=select(normalize(vec3f(xy,-1)),vec3f(0,0,-1),flat);
 let dir=normalize((density.inverseView*vec4f(vd,0)).xyz);
 let origin=(density.inverseView*vec4f(select(vec3f(0),vec3f(xy,0),flat),1)).xyz;
 let o=(density.toFrac*vec4f(origin,0)).xyz;
 let d=(density.toFrac*vec4f(dir,0)).xyz;
 let safe=select(d,vec3f(1e-15),abs(d)<vec3f(1e-15));
 let a=(density.low-o)/safe;let b=(density.high-o)/safe;
 let lo=min(a,b);let hi=max(a,b);
 var t=max(max(lo.x,lo.y),max(lo.z,0.0));var far=min(min(hi.x,hi.y),hi.z);
 if(density.cutOn>0.5){let side=dot(density.cut.xyz,origin)-density.cut.w;let rate=dot(density.cut.xyz,dir);
  if(abs(rate)<1e-12){if(side>0.0){discard;}}
  else if(rate>0.0){far=min(far,-side/rate);}else{t=max(t,-side/rate);}
 }
 if(far<=t){discard;}
 // Keep ray arithmetic local to the volume: subtracting camera-sized coordinates at every
 // simplex face loses precision at grazing crossings and can duplicate a shared root.
 let entered=t;let localO=o+d*entered;far-=entered;t=0.0;
 let offset=density.origin-0.5/density.shape;
 let light=normalize(vec3f(-0.45,0.55,0.70));
 let tint=mix(density.tint,vec3f(1),0.4*(1.0-density.rank));
 let opaqueDepth=textureLoad(opaque,vec2i(position.xy),0).r;
 var hit=DensityHit(vec4f(0),0.0,0.0,vec3f(0),0.0);
 // At most four simplex intervals per crossed voxel; generous bound for arbitrary skew and repeats.
 let limit=i32(8.0*dot(density.shape,max(density.span,vec3f(1))))+32;
 var previous=-1e30;var previousFace=false;
 let mediumStride=1.0/(max(density.medium.y,1.0)*max(max(abs(d.x),abs(d.y)),abs(d.z)));
 let home=floor(density.centre+vec3f(1e-4));
 for(var i=0;i<limit && t<far;i++){
  // A far cell read from the baked medium: its overlay half, one voxel a step, laid in the same sums.
  if(density.medium.x>0.5){
   let at=localO+d*t;
   if(any(abs(floor(at)-home)>vec3f(1.5))){
    if(density.medium.x>1.5){t+=mediumStride;continue;}
    let size=i32(density.medium.y);
    let q=at-floor(at);
    let voxel=textureLoad(farMedium,min(vec3i(q*density.medium.y),vec3i(size-1))+vec3i(0,0,2*size),0);
    if(voxel.a>0.0){
     let view=(group.modelView*vec4f(origin+dir*(entered+t)+density.offset,1)).xyz;
     if(depthOf(view)>opaqueDepth+1e-7){break;}
     let alpha=clamp(1.0-exp(-voxel.a*density.medium.z*mediumStride),0.0,0.995);
     let z=-view.z/200.0;let weight=clamp(alpha*0.03/(1e-5+z*z*z*z),1e-2,3e3);
     hit.sum+=vec4f(voxel.rgb*alpha*weight,alpha*weight);hit.reveal+=-log(1.0-alpha);
     if(hit.reveal>4.6){break;}
    }
    t+=mediumStride;continue;
   }
  }
  let skip=emptyRange(localO-offset,d,t);
  if(skip>1e-5){t=min(far,t+skip);continue;}
  let interval=simplexInterval(localO-offset,d,t,far,density.shape);let s=interval.tetra;
  let values=tetraValues(s);
  let gradient=(values.y-values.x)*vec3f(s.b-s.a)+(values.z-values.y)*vec3f(s.c-s.b)+(values.w-values.z)*vec3f(s.d-s.c);
  let slope=dot(gradient,d*density.shape);let value=dot(s.w,values);
  let crossing=interval.probe+(density.level-value)/select(slope,1e-30,abs(slope)<1e-30);
  let rate=d*density.shape;
  let ra=dot(rate,vec3f(s.b-s.a));let rb=dot(rate,vec3f(s.c-s.b));let rc=dot(rate,vec3f(s.d-s.c));
  let bary=s.w+(crossing-interval.probe)*vec4f(-ra,ra-rb,rb-rc,rc);
  let face=min(min(abs(bary.x),abs(bary.y)),min(abs(bary.z),abs(bary.w)))<4e-5;
  // Shared-face roots can differ by float32 roundoff. Merge only coincident face hits,
  // leaving distinct crossings inside a simplex (including thin sheets) untouched.
  let duplicate=face && previousFace && crossing-previous<=16.0*1.1920929e-7*max(abs(crossing),1.0);
  // The reference emits no polygon for a lone equal-valued maximum vertex or edge.
  let polygon=any(values>vec4f(density.level)) || dot(select(vec4f(0),vec4f(1),values==vec4f(density.level)),vec4f(1))>=3.0;
  if(polygon && any(values<vec4f(density.level)) && any(values>=vec4f(density.level)) && abs(slope)>1e-20 && crossing>=t-1e-6 && crossing<=interval.end+1e-6 && crossing>previous && !duplicate){
   let view=(group.modelView*vec4f(origin+dir*(entered+crossing)+density.offset,1)).xyz;
   if(FIRST_HIT || depthOf(view)<=opaqueDepth+1e-7){
    let n=normalize((density.normal*vec4f(-gradient*density.shape,0)).xyz);
    let share=shareAt(localO+d*crossing);
    if(hit.distance==0.0){hit.distance=-view.z;hit.normal=n;hit.share=share;}
    let facing=select(n,-n,n.z<0.0);
    let lambert=max(dot(facing,light),0.0);
    let highlight=pow(max(dot(facing,normalize(light+vec3f(0,0,1))),0.0),48.0);
    let colour=min(tint*(0.5+0.5*lambert)+vec3f(0.35*highlight),vec3f(1));
    let edge=1.0-facing.z;
    let alpha=clamp(density.opacity*share*mix(0.7,1.0,density.rank)*(1.0+0.6*edge*edge),0.0,0.995);
    let z=-view.z/200.0;let weight=clamp(alpha*0.03/(1e-5+z*z*z*z),1e-2,3e3);
    hit.sum+=vec4f(colour*alpha*weight,alpha*weight);hit.reveal+=-log(1.0-alpha);
    // Past 99% covered, what lies behind moves the pixel by under one part in a hundred: a ray through a large repeat stops there.
    if(FIRST_HIT || hit.reveal>4.6){break;}
   }
   previous=crossing;previousFace=face;
  }
  t=interval.end;
 }
 return hit;
}
struct Accumulation { @location(0) sum: vec4f, @location(1) reveal: vec4f };
@fragment fn accumulate(pixel: Pixel) -> Accumulation {
 let hit=march(pixel.position);return Accumulation(hit.sum,vec4f(hit.reveal,0,0,0));
}
struct FillOutput { @location(0) colour: vec4f, @location(1) distance: f32 };
@fragment fn produceFill(pixel: Pixel) -> FillOutput {
 let hit=march(pixel.position);if(hit.distance==0.0){discard;}
 return FillOutput(vec4f(hit.normal*0.5+0.5,hit.share),hit.distance);
}
`;

export const DENSITY_COMPOSITE = DENSITY_BASE + surfaceOutlineCode(true) + /* wgsl */ `
@group(0) @binding(3) var accumulation: texture_2d<f32>;
@group(0) @binding(4) var revealage: texture_2d<f32>;
@group(0) @binding(5) var opaqueDepth: texture_2d<f32>;
@fragment fn composite(pixel: Pixel) -> @location(0) vec4f {
 let p=vec2i(pixel.position.xy-density.crop.xy);let sum=textureLoad(accumulation,p,0);
 let coverage=1.0-exp(-textureLoad(revealage,p,0).r);
 return vec4f(sum.rgb/max(sum.a,1e-5),coverage);
}
fn outlineDistance(p: vec2i) -> f32 { return textureLoad(revealage,p,0).r; }
fn outlineRadius(distance: f32) -> f32 { return clamp(0.04/max(pixelAt(-distance),1e-8),0.5,12.0); }
fn outlineVisible(p: vec2i, distance: f32) -> bool { return true; }
fn outlineFold(distance: f32) -> f32 { return max(0.08,4.0*pixelAt(-distance)); }
struct OutlineOutput { @location(0) colour: vec4f, @builtin(frag_depth) depth: f32 };
@fragment fn outline(pixel: Pixel) -> OutlineOutput {
 let p=vec2i(pixel.position.xy-density.crop.xy);
 let distance=surfaceOutline(p,vec2i(density.crop.zw));if(distance<=0.0){discard;}
 let tint=mix(density.tint,vec3f(1),0.4*(1.0-density.rank));
 return OutlineOutput(vec4f(tint,density.strength*textureLoad(accumulation,outlinePixel,0).a),clamp(depthOf(vec3f(0,0,-distance)),0.0,1.0));
}
`;
