import { TETRA_WGSL } from "../periodic-tetra";
export const REGION_FIELD = TETRA_WGSL + /* wgsl */ `
override CHANNELS: bool = false;
override CURVE: bool = false;
override PAIR: u32 = 0u;
override HOLES: bool = false;
@group(0) @binding(3) var fieldA: texture_3d<f32>;
@group(0) @binding(4) var fieldB: texture_3d<f32>;
@group(0) @binding(5) var curve: texture_3d<f32>;
@group(0) @binding(6) var palette: texture_2d<f32>;
@group(0) @binding(7) var linear: sampler;
@group(0) @binding(9) var brickA: texture_3d<f32>;
@group(0) @binding(10) var brickB: texture_3d<f32>;
@group(0) @binding(11) var brickLow: texture_3d<f32>;
@group(0) @binding(12) var brickHigh: texture_3d<f32>;
fn paletteAt(label: f32, second: bool) -> vec4f {
 return textureLoad(palette,vec2i(i32(label*255.0+0.5),select(0,1,second)),0);
}
fn texelAt(p: vec3i, second: bool) -> vec4f {
 let shape=vec3i(select(region.shapeA,region.shapeB,second)); let at=wrappedNeighbour(p,shape).zyx;
 if(second){return textureLoad(fieldB,at,0);} return textureLoad(fieldA,at,0);
}
// The six-tetrahedron interpolant in two filtered reads with no sorting (gl/region-sampling.ts on the arithmetic). A region that is not drawn is emptied on the page before the texture is made, so no read tests what is drawn.
fn tetraRead(volume: texture_3d<f32>, f: vec3f, shape: vec3f) -> vec4f {
 let p=fract(f)*shape-0.5; let base=floor(p); let w=p-base;
 let largest=max(w.x,max(w.y,w.z)); let smallest=min(w.x,min(w.y,w.z)); let middle=w.x+w.y+w.z-largest-smallest;
 let first=(base+0.5+step(vec3f(largest),w)*((largest-middle)/max(1.0-middle,1e-20)))/shape;
 let second=(base+1.5-step(w,vec3f(smallest))*(1.0-smallest/max(middle,1e-20)))/shape;
 return (1.0-middle)*textureSampleLevel(volume,linear,first.zyx,0.0)+middle*textureSampleLevel(volume,linear,second.zyx,0.0);
}
fn field(f: vec3f) -> f32 {
 // The step's four frames, each already zero wherever it and its neighbours in time draw no region (region-curves.ts).
 if(CURVE){return clamp(dot(tetraRead(curve,f,vec3f(textureDimensions(curve)).zyx),region.weights),0.0,1.0);}
 if(PAIR==0u){return tetraRead(fieldA,f,region.shapeA).r;} if(PAIR==1u){return tetraRead(fieldB,f,region.shapeB).r;}
 return mix(tetraRead(fieldA,f,region.shapeA).r,tetraRead(fieldB,f,region.shapeB).r,region.across);
}
// The field in one filtered read, for shading that asks how solid a point some way off is.
fn softField(f: vec3f) -> f32 {
 if(CURVE){return clamp(dot(textureSampleLevel(curve,linear,f.zyx,0.0),region.weights),0.0,1.0);}
 if(PAIR==0u){return textureSampleLevel(fieldA,linear,f.zyx,0.0).r;} if(PAIR==1u){return textureSampleLevel(fieldB,linear,f.zyx,0.0).r;}
 return mix(textureSampleLevel(fieldA,linear,f.zyx,0.0).r,textureSampleLevel(fieldB,linear,f.zyx,0.0).r,region.across);
}
fn cellLabelIn(f: vec3f, second: bool) -> f32 {
 return texelAt(vec3i(floor(fract(f)*select(region.shapeA,region.shapeB,second))),second).g;
}
fn smoothLabel(f: vec3f, second: bool) -> f32 {
 let t=tetra(f,select(region.shapeA,region.shapeB,second)); let points=array<vec3i,4>(t.a,t.b,t.c,t.d);
 var labels:array<f32,4>;var scores:array<f32,4>;var n=0;
 for(var c=0;c<4;c++){
  let q=texelAt(points[c],second);if(q.g<=0.0){continue;}
  let vote=t.w[c]*max(q.b,1.0/255.0);var k=0;
  for(;k<n;k++){if(abs(labels[k]-q.g)<0.5/255.0){break;}}
  if(k==n){labels[k]=q.g;scores[k]=0.0;n++;} scores[k]+=vote;
 }
 var best=-1.0;var label=0.0;
 for(var k=0;k<n;k++){if(scores[k]>best){best=scores[k];label=labels[k];}}
 return label;
}
// How far past the level a point is, zero or more inside what is drawn; a cell that is not drawn is outside.
fn within(f: vec3f) -> f32 {
 if(HOLES && cellOpacity(f)<=0.0){return -1.0;}
 let past=field(f)-region.level;
 if(CHANNELS){return select(-past,-1e-9,past==0.0);}
 return past;
}
fn inside(f: vec3f) -> bool { return within(f)>=0.0; }
fn emptyUntil(f: vec3f, d: vec3f) -> f32 {
 if(region.brickSkip<0.5 || CHANNELS){return 0.0;}
 if(CURVE){let shape=vec3f(textureDimensions(curve));let at=brickCell(f,shape);
  let low=textureLoad(brickLow,at,0);let high=textureLoad(brickHigh,at,0);
  if(dot(select(low,high,region.weights>=vec4f(0)),region.weights)<region.level-1.0/255.0){return brickExit(f,d,shape);}
 }else{
  let a=region.shapeA.zyx;let b=region.shapeB.zyx;
  var bound=0.0;
  if(PAIR==0u){bound=textureLoad(brickA,brickCell(f,a),0).r;}
  else if(PAIR==1u){bound=textureLoad(brickB,brickCell(f,b),0).r;}
  else{bound=mix(textureLoad(brickA,brickCell(f,a),0).r,textureLoad(brickB,brickCell(f,b),0).r,region.across);}
  if(bound<region.level-1.0/255.0){return min(brickExit(f,d,a),brickExit(f,d,b));}
 }
 return 0.0;
}
`;
