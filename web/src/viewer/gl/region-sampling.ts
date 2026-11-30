import { TETRA_GLSL } from "../periodic-tetra";
/**
 * Periodic piecewise-linear scalar field and categorical votes. No clamped neighbour reads.
 *
 * `tetraRead` is the six-tetrahedron interpolant in two filtered reads with no sorting: with the point's offsets in its grid cube ordered largest, middle, smallest, the tetrahedron's four vertices weigh 1 - largest, largest - middle, middle - smallest and smallest. The first two lie along the largest offset's axis from the cube's base corner and the last two along the smallest's into its far corner, so each pair is one filtered read on that edge, weighing 1 - middle and middle. Which axis is largest or smallest is a comparison, not a sort; equal offsets place a read on a vertex, where either choice is the same read.
 *
 * A region that is not drawn is emptied on the page before the texture is made (`RegionDraw.hold`), so no read tests what is drawn.
 */
export const REGION_SAMPLING = TETRA_GLSL + /* glsl */ `
vec4 texelAt(ivec3 p, bool second) {
  ivec3 shape = ivec3(second ? regionShapeB : regionShapeA);
  ivec3 at = wrappedNeighbour(p, shape).zyx;
  return second ? texelFetch(regionFieldB, at, 0) : texelFetch(regionFieldA, at, 0);
}
vec4 tetraRead(sampler3D volume, vec3 f, vec3 shape) {
  vec3 p = fract(f) * shape - 0.5;
  vec3 base = floor(p);
  vec3 w = p - base;
  float largest = max(w.x, max(w.y, w.z));
  float smallest = min(w.x, min(w.y, w.z));
  float middle = w.x + w.y + w.z - largest - smallest;
  vec3 first = (base + 0.5 + step(vec3(largest), w) * ((largest - middle) / max(1.0 - middle, 1e-20))) / shape;
  vec3 second = (base + 1.5 - step(w, vec3(smallest)) * (1.0 - smallest / max(middle, 1e-20))) / shape;
  return (1.0 - middle) * textureLod(volume, first.zyx, 0.0) + middle * textureLod(volume, second.zyx, 0.0);
}
float field(vec3 f) {
  // The step's four frames, each already zero wherever it and its neighbours in time draw no region (region-curves.ts).
  if (regionCurved > 0.5) return clamp(dot(tetraRead(regionCurve, f, vec3(textureSize(regionCurve, 0)).zyx), regionWeights), 0.0, 1.0);
  if (regionMix <= 0.0) return tetraRead(regionFieldA, f, regionShapeA).r;
  if (regionMix >= 1.0) return tetraRead(regionFieldB, f, regionShapeB).r;
  return mix(tetraRead(regionFieldA, f, regionShapeA).r, tetraRead(regionFieldB, f, regionShapeB).r, regionMix);
}
// The field in one filtered read, for shading that asks how solid a point some way off is: within a grid cube it differs from the march's interpolant by less than the cube's own spread.
float softField(vec3 f) {
  if (regionCurved > 0.5) return clamp(dot(textureLod(regionCurve, f.zyx, 0.0), regionWeights), 0.0, 1.0);
  if (regionMix <= 0.0) return textureLod(regionFieldA, f.zyx, 0.0).r;
  if (regionMix >= 1.0) return textureLod(regionFieldB, f.zyx, 0.0).r;
  return mix(textureLod(regionFieldA, f.zyx, 0.0).r, textureLod(regionFieldB, f.zyx, 0.0).r, regionMix);
}
float cellLabelIn(vec3 f, bool second) {
  vec3 shape=second?regionShapeB:regionShapeA;
  return texelAt(ivec3(floor(fract(f)*shape)),second).g;
}
float smoothLabel(vec3 f, bool second) {
  Tetra tetra_=tetra(f,second?regionShapeB:regionShapeA);
  ivec3 points[4]=ivec3[4](tetra_.a,tetra_.b,tetra_.c,tetra_.d);
  float weights[4]=float[4](tetra_.w.x,tetra_.w.y,tetra_.w.z,tetra_.w.w);
  float labels[4],scores[4]; int n=0;
  for(int c=0;c<4;c++) {
    vec4 t=texelAt(points[c],second); if(t.g<=0.0)continue;
    float vote=weights[c]*max(t.b,1.0/255.0); int k=0;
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
// How far past the level a point is, positive inside what is drawn; a cell that is not drawn is outside.
float within(vec3 f) {
  if (regionHoles && cellOpacity(f) <= 0.0) return -1.0;
  float past = field(f) - regionLevel;
  return regionInvert > 0.5 ? -past : past;
}
bool isInside(float past) { return regionInvert > 0.5 ? past > 0.0 : past >= 0.0; }
bool inside(vec3 f) { return isInside(within(f)); }
`;
