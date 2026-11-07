import { TETRA_WGSL } from "../periodic-tetra";
export const REGION_FIELD = TETRA_WGSL + /* wgsl */ `
override CHANNELS: bool = false;
override CURVE: bool = false;
override PAIR: u32 = 0u;
override HOLES: bool = false;
override UNMASKED: bool = false;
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
fn visibleLabel(label: f32, second: bool) -> bool {
 let id=u32(label*255.0+0.5);let word=id>>5u;
 var bits=region.visibleA[word>>2u][word&3u];
 if(second){bits=region.visibleB[word>>2u][word&3u];}
 return (bits & (1u<<(id&31u))) != 0u;
}
fn scalarCorner(p: vec3i, second: bool) -> f32 {
 let t=texelAt(p,second); return select(0.0,t.r,visibleLabel(t.g,second));
}
fn scalarIn(f: vec3f, second: bool) -> f32 {
 let shape=select(region.shapeA,region.shapeB,second); let t=tetra(f,shape);
 if(UNMASKED){
  let sums=vec2f(t.w.x+t.w.y,t.w.z+t.w.w);
  let ab=(vec3f(t.a)+0.5+vec3f(t.b-t.a)*(t.w.y/max(sums.x,1e-20)))/shape;
  let cd=(vec3f(t.c)+0.5+vec3f(t.d-t.c)*(t.w.w/max(sums.y,1e-20)))/shape;
  if(second){return dot(sums,vec2f(textureSampleLevel(fieldB,linear,ab.zyx,0.0).r,textureSampleLevel(fieldB,linear,cd.zyx,0.0).r));}
  return dot(sums,vec2f(textureSampleLevel(fieldA,linear,ab.zyx,0.0).r,textureSampleLevel(fieldA,linear,cd.zyx,0.0).r));
 }
 return dot(t.w,vec4f(scalarCorner(t.a,second),scalarCorner(t.b,second),scalarCorner(t.c,second),scalarCorner(t.d,second)));
}
fn curveCorner(p: vec3i, shape: vec3i) -> f32 {
 var visible=false;
 if(PAIR!=1u){visible=visibleLabel(texelAt(p,false).g,false);}
 if(PAIR!=0u){visible=visible||visibleLabel(texelAt(p,true).g,true);}
 if(!visible){return 0.0;}
 return dot(textureLoad(curve,wrappedNeighbour(p,shape).zyx,0),region.weights);
}
fn field(f: vec3f) -> f32 {
 if(CURVE){let shape=vec3i(textureDimensions(curve)).zyx;let t=tetra(f,vec3f(shape));
  return clamp(dot(t.w,vec4f(curveCorner(t.a,shape),curveCorner(t.b,shape),curveCorner(t.c,shape),curveCorner(t.d,shape))),0.0,1.0);}
 if(PAIR==0u){return scalarIn(f,false);} if(PAIR==1u){return scalarIn(f,true);}
 return mix(scalarIn(f,false),scalarIn(f,true),region.across);
}
fn cellLabelIn(f: vec3f, second: bool) -> f32 {
 return texelAt(vec3i(floor(fract(f)*select(region.shapeA,region.shapeB,second))),second).g;
}
fn smoothLabel(f: vec3f, second: bool) -> f32 {
 let t=tetra(f,select(region.shapeA,region.shapeB,second)); let points=array<vec3i,4>(t.a,t.b,t.c,t.d);
 var labels:array<f32,4>;var scores:array<f32,4>;var n=0;
 for(var c=0;c<4;c++){
  let q=texelAt(points[c],second);if(q.g<=0.0 || (!UNMASKED && !visibleLabel(q.g,second))){continue;}
  let vote=t.w[c]*max(q.b,1.0/255.0);var k=0;
  for(;k<n;k++){if(abs(labels[k]-q.g)<0.5/255.0){break;}}
  if(k==n){labels[k]=q.g;scores[k]=0.0;n++;} scores[k]+=vote;
 }
 var best=-1.0;var label=0.0;
 for(var k=0;k<n;k++){if(scores[k]>best){best=scores[k];label=labels[k];}}
 return label;
}
fn inside(f: vec3f) -> bool {
 if(HOLES && cellOpacity(f)<=0.0){return false;}
 return CHANNELS != (field(f)>=region.level);
}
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
