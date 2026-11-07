import { TETRA_GLSL } from "../periodic-tetra";
/** Periodic piecewise-linear scalar field and categorical votes. No clamped neighbour reads. */
export const REGION_SAMPLING = TETRA_GLSL + /* glsl */ `
vec4 texelAt(ivec3 p, bool second) {
  ivec3 shape = ivec3(second ? regionShapeB : regionShapeA);
  ivec3 at = wrappedNeighbour(p, shape).zyx;
  return second ? texelFetch(regionFieldB, at, 0) : texelFetch(regionFieldA, at, 0);
}
bool visibleLabel(float label, bool second) {
  uint id=uint(label*255.0+0.5), word=id>>5u;
  uint bits=second ? regionVisibleB[int(word>>2u)][int(word&3u)] : regionVisibleA[int(word>>2u)][int(word&3u)];
  return (bits & (1u << (id&31u))) != 0u;
}
float scalarCorner(ivec3 p, bool second) {
  vec4 t=texelAt(p,second); return visibleLabel(t.g,second) ? t.r : 0.0;
}
float scalarIn(vec3 f, bool second) {
  vec3 shape=second?regionShapeB:regionShapeA; Tetra t=tetra(f,shape);
  if(regionUnmasked){
    vec2 sums=vec2(t.w.x+t.w.y,t.w.z+t.w.w);
    vec3 ab=(vec3(t.a)+0.5+vec3(t.b-t.a)*(t.w.y/max(sums.x,1e-20)))/shape;
    vec3 cd=(vec3(t.c)+0.5+vec3(t.d-t.c)*(t.w.w/max(sums.y,1e-20)))/shape;
    return dot(sums,second?vec2(textureLod(regionFieldB,ab.zyx,0.0).r,textureLod(regionFieldB,cd.zyx,0.0).r):vec2(textureLod(regionFieldA,ab.zyx,0.0).r,textureLod(regionFieldA,cd.zyx,0.0).r));
  }
  return dot(t.w,vec4(scalarCorner(t.a,second),scalarCorner(t.b,second),scalarCorner(t.c,second),scalarCorner(t.d,second)));
}
float curveCorner(ivec3 p, ivec3 shape) {
  bool visible=false;
  if(regionMix<1.0)visible=visibleLabel(texelAt(p,false).g,false);
  if(regionMix>0.0)visible=visible || visibleLabel(texelAt(p,true).g,true);
  if(!visible)return 0.0;
  return dot(texelFetch(regionCurve,wrappedNeighbour(p,shape).zyx,0),regionWeights);
}
float field(vec3 f) {
  if (regionCurved > 0.5) {
    ivec3 shape=textureSize(regionCurve,0).zyx; Tetra t=tetra(f,vec3(shape));
    return clamp(dot(t.w,vec4(curveCorner(t.a,shape),curveCorner(t.b,shape),curveCorner(t.c,shape),curveCorner(t.d,shape))),0.0,1.0);
  }
  if (regionMix <= 0.0) return scalarIn(f,false);
  if (regionMix >= 1.0) return scalarIn(f,true);
  return mix(scalarIn(f,false),scalarIn(f,true),regionMix);
}
float cellLabelIn(vec3 f, bool second) {
  vec3 shape=second?regionShapeB:regionShapeA;
  return texelAt(ivec3(floor(fract(f)*shape)),second).g;
}
float smoothLabel(vec3 f, bool second) {
  Tetra tetra_=tetra(f,second?regionShapeB:regionShapeA);
  ivec3 points[4]=ivec3[4](tetra_.a,tetra_.b,tetra_.c,tetra_.d);
  float labels[4],scores[4]; int n=0;
  for(int c=0;c<4;c++) {
    vec4 t=texelAt(points[c],second); if(t.g<=0.0 || (!regionUnmasked && !visibleLabel(t.g,second)))continue;
    float vote=tetra_.w[c]*max(t.b,1.0/255.0); int k=0;
    for(;k<n;k++)if(abs(labels[k]-t.g)<0.5/255.0)break;
    if(k==n){labels[k]=t.g;scores[k]=0.0;n++;} scores[k]+=vote;
  }
  float best=-1.0,label=0.0;
  for(int k=0;k<n;k++)if(scores[k]>best){best=scores[k];label=labels[k];}
  return label;
}
float cellOpacity(vec3 f) {
  ivec3 shape=textureSize(regionOpacity,0).zyx;
  ivec3 cell=clamp(ivec3(floor(f-regionLow)),ivec3(0),shape-1);
  return texelFetch(regionOpacity,cell.zyx,0).r;
}
bool inside(vec3 f) {
  return (!regionHoles || cellOpacity(f)>0.0) && ((regionInvert>0.5)!=(field(f)>=regionLevel));
}
`;
