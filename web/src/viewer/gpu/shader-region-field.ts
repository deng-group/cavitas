import { TETRA_WGSL } from "../periodic-tetra";
/** What a region program reads: the field a picture draws, made one ahead of the march (`region-bake.ts`), with a texel a grid cube to march by (`../field-cubes.ts`) and one a sample to shade its walls by (`../field-walls.ts`); and the frames either side of a step (one twice at rest), for the region numbers alone. */
export const REGION_FIELD = TETRA_WGSL + /* wgsl */ `
override CHANNELS: bool = false;
override HOLES: bool = false;
@group(0) @binding(3) var fieldA: texture_3d<f32>;
@group(0) @binding(4) var fieldB: texture_3d<f32>;
@group(0) @binding(5) var baked: texture_3d<f32>;
@group(0) @binding(6) var palette: texture_2d<f32>;
@group(0) @binding(7) var linear: sampler;
@group(0) @binding(8) var cubes: texture_3d<u32>;
@group(0) @binding(9) var walls: texture_3d<f32>;
@group(0) @binding(14) var warp: texture_3d<f32>;
// Where the framework moved since the search, a region's number is read where the point was then (gl/region-sampling.ts).
fn regionMove(f: vec3f) -> vec3f { return (textureSampleLevel(warp,linear,f.zyx,0.0).rgb*255.0-128.0)*region.moveScale; }
fn atRest(f: vec3f) -> vec3f {
 if(dot(region.moveScale,vec3f(1.0))<=0.0){return f;}
 return f-regionMove(f-regionMove(f));
}
fn paletteAt(label: f32, second: bool) -> vec4f {
 return textureLoad(palette,vec2i(i32(label*255.0+0.5),select(0,1,second)),0);
}
fn texelAt(p: vec3i, second: bool) -> vec4f {
 let shape=vec3i(select(region.shapeA,region.shapeB,second)); let at=wrappedNeighbour(p,shape).zyx;
 if(second){return textureLoad(fieldB,at,0);} return textureLoad(fieldA,at,0);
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
// The six-tetrahedron interpolant in two filtered reads with no sorting (gl/region-sampling.ts on the arithmetic): how far inside some region a point is, 0 to 1.
fn field(f: vec3f) -> f32 {
 let p=fract(f)*region.grid-0.5; let base=floor(p); let w=p-base;
 let largest=max(w.x,max(w.y,w.z)); let smallest=min(w.x,min(w.y,w.z)); let middle=w.x+w.y+w.z-largest-smallest;
 let first=(base+0.5+step(vec3f(largest),w)*((largest-middle)/max(1.0-middle,1e-20)))/region.grid;
 let second=(base+1.5-step(w,vec3f(smallest))*(1.0-smallest/max(middle,1e-20)))/region.grid;
 return (1.0-middle)*textureSampleLevel(baked,linear,first.zyx,0.0).r+middle*textureSampleLevel(baked,linear,second.zyx,0.0).r;
}
// How far past the level a value of the field is, zero or more inside what is drawn.
fn pastLevel(value: f32) -> f32 {
 let past=value-region.level;
 if(CHANNELS){return select(-past,-1e-9,past==0.0);}
 return past;
}
// The same at a point; a cell that is not drawn is outside.
fn within(f: vec3f) -> f32 {
 if(cubeHidden(f)){return -1.0;}
 return pastLevel(field(f));
}
fn cubeShape() -> vec3f { return region.grid; }
fn cubePast(value: f32) -> f32 { return pastLevel(value/255.0); }
fn cubeInside(above: bool) -> bool { return above!=CHANNELS; }
// While a grid spacing is small on the screen the march steps a whole one (../region-detail.ts), and what is thinner is no more than a few pixels.
fn cubeClose() -> f32 { return select(0.12,0.0,region.stride>1.99*region.step); }
fn cubeHidden(f: vec3f) -> bool {
 if(HOLES){return cellOpacity(f)<=0.0;}
 return false;
}
fn cubeRoom(f: vec3f, d: vec3f) -> f32 {
 if(!HOLES){return 1e30;}
 let g=f-region.opacityLow;
 let ends=select(floor(g)-g,floor(g)+1.0-g,d>=vec3f(0.0))/select(d,vec3f(1e-12),abs(d)<vec3f(1e-12));
 return max(0.0,min(ends.x,min(ends.y,ends.z)));
}
`;
