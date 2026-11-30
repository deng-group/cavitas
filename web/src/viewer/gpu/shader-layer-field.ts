/** Public scalar/labelled fields on the retained scalar march.
 * Six-tetrahedron geometry and categorical votes: spec/engine/field-surface-reference.md.
 * The default density shader remains byte-for-byte the existing program.
 */
import { DENSITY_PRODUCER } from "./shader-density";
const bindings = /* wgsl */ `
@group(0) @binding(7) var fieldLabels: texture_3d<u32>;
@group(0) @binding(8) var fieldPalette: texture_2d<f32>;
@group(0) @binding(9) var secondaryField: texture_3d<f32>;
@group(0) @binding(10) var labelsTo: texture_3d<u32>;
@group(0) @binding(11) var paletteTo: texture_2d<f32>;
fn fieldWrap(p: vec3i) -> vec3i {
 let shape=vec3i(density.shape);let q=p%shape;return select(q,q+shape,q<vec3i(0));
}
fn labelAt(p: vec3i, second: bool) -> vec2u {
 let q=fieldWrap(p).zyx;
 if(second){return textureLoad(labelsTo,q,0).rg;} return textureLoad(fieldLabels,q,0).rg;
}
fn colourAt(s: Tetra, weights: vec4f, second: bool) -> vec4f {
 let points=array<vec3i,4>(s.a,s.b,s.c,s.d);
 var ids:array<u32,4>;var scores:array<f32,4>;var count=0;
 for(var i=0;i<4;i++){
  let q=labelAt(points[i],second);if(q.r==0u){continue;}
  var at=0;for(;at<count;at++){if(ids[at]==q.r){break;}}
  if(at==count){ids[at]=q.r;scores[at]=0.0;count++;}
  scores[at]+=weights[i]*max(bitcast<f32>(q.g),1.0/255.0);
 }
 var best=-1.0;var id=0u;
 for(var i=0;i<count;i++){if(scores[i]>best){best=scores[i];id=ids[i];}}
 if(id==0u){return vec4f(density.tint,1);}
 if(second){let width=textureDimensions(paletteTo).x;return textureLoad(paletteTo,vec2i(i32(id%width),i32(id/width)),0);}
 let width=textureDimensions(fieldPalette).x;return textureLoad(fieldPalette,vec2i(i32(id%width),i32(id/width)),0);
}
fn nextCorner(p: vec3i) -> f32 {
 return textureLoad(secondaryField,fieldWrap(p).zyx,0).r;
}
`;
const values = /* wgsl */ `fn tetraValues(s: Tetra) -> vec4f {
 let a=vec4f(corner(fieldWrap(s.a)),corner(fieldWrap(s.b)),corner(fieldWrap(s.c)),corner(fieldWrap(s.d)));
 let b=vec4f(nextCorner(s.a),nextCorner(s.b),nextCorner(s.c),nextCorner(s.d));
 return mix(a,b,density.padHigh);
}`;
export const LAYER_FIELD_PRODUCER = DENSITY_PRODUCER
  .replace("fn tetraValues", bindings + "\nfn tetraValues")
  .replace(/fn tetraValues\(s: Tetra\) -> vec4f \{[\s\S]*?\n\}/, values)
  .replace("let n=normalize((density.normal", "let paint=mix(colourAt(s,bary,false),colourAt(s,bary,true),density.padHigh);\n    let tint=paint.rgb;\n    let n=normalize((density.normal")
  .replace("density.opacity*share*mix(0.7,1.0,density.rank)", "density.opacity*share*paint.a*mix(0.7,1.0,density.rank)")
  // Conservative skipping for either endpoint cannot use only endpoint A's ranges.
  .replace("let skip=emptyRange(localO-offset,d,t);", "let skip=0.0;");
