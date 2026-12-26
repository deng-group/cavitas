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
// Where the framework moved since the search, a point is read where it was then (region-warp.ts). The move is read here rather than where it began, which over the moves a framework makes is the same to a few hundredths of an ångström.
vec3 regionMove(vec3 f) { return (textureLod(regionWarp, f.zyx, 0.0).rgb * 255.0 - 128.0) * regionWarpScale; }
vec3 atRest(vec3 f) { return dot(regionWarpScale, vec3(1.0)) > 0.0 ? f - regionMove(f) : f; }
// The move at the wall being shaded: its light, its enclosure and its lines are read around it as one piece, so the warp's own grid leaves no mark on them.
vec3 regionShift = vec3(0.0);
// The field in one filtered read: the step's four frames, each already zero wherever it and its neighbours in time draw no region (region-curves.ts), one frame's, or two mixed.
float softField(vec3 f) {
  if (regionCurved > 0.5) return clamp(dot(textureLod(regionCurve, f.zyx, 0.0), regionWeights), 0.0, 1.0);
  if (regionMix <= 0.0) return textureLod(regionFieldA, f.zyx, 0.0).r;
  if (regionMix >= 1.0) return textureLod(regionFieldB, f.zyx, 0.0).r;
  return mix(textureLod(regionFieldA, f.zyx, 0.0).r, textureLod(regionFieldB, f.zyx, 0.0).r, regionMix);
}
// The field a march reads: where it has cubes, the interpolant they hold.
float field(vec3 f) {
  if (regionCubed < 0.5) return softField(f);
  return regionMix >= 1.0 ? tetraRead(regionFieldB, f, regionShapeB).r : tetraRead(regionFieldA, f, regionShapeA).r;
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
  float past = field(atRest(f)) - regionLevel;
  return regionInvert > 0.5 ? -past : past;
}
bool isInside(float past) { return regionInvert > 0.5 ? past > 0.0 : past >= 0.0; }
bool inside(vec3 f) { return isInside(within(f)); }
// Where a march changes sides: the samples either side of the change and how far past the level each is; first, the march began on the side looked for. held: cube and offset are the grid cube the later sample stands in and its place there.
struct Crossing { bool met; bool first; float before; float at; float pastBefore; float past; bool held; uvec2 cube; vec3 offset; };
const uint CUBE_TOPS = 0x80808080u;
// How near the level a sample stands close by the wall, a body thinner than a step being only ever passed so; nothing while a step is so small on the screen that such a body would not be seen (../region-detail.ts).
float closeBy() { return regionStride > 1.99 * regionStep ? 0.0 : 0.12; }
// The march of gpu/shader-cubes.ts, which says how it goes.
uint cubeByte(uvec2 cube, uint byte) { return ((byte > 3u ? cube.y : cube.x) >> (8u * (byte & 3u))) & 255u; }
float cubeWithin(uvec2 cube, vec3 w) {
  float largest = max(w.x, max(w.y, w.z));
  float smallest = min(w.x, min(w.y, w.z));
  float middle = w.x + w.y + w.z - largest - smallest;
  uint along = w.x >= w.y && w.x >= w.z ? 1u : w.y >= w.z ? 2u : 4u;
  uint without = w.x <= w.y && w.x <= w.z ? 1u : w.y <= w.z ? 2u : 4u;
  float value = float(cubeByte(cube, 0u)) * (1.0 - largest) + float(cubeByte(cube, along)) * (largest - middle)
    + float(cubeByte(cube, 7u - without)) * (middle - smallest) + float(cubeByte(cube, 7u)) * smallest;
  float past = value / 255.0 - regionLevel;
  return regionInvert > 0.5 ? -past : past;
}
vec3 cubeShape() { return regionMix >= 1.0 ? regionShapeB : regionShapeA; }
Crossing cubeCrossing(vec3 o, vec3 d, float begin, float far, bool inward, bool onWall) {
  vec3 shape = cubeShape();
  ivec3 whole = ivec3(shape);
  vec3 across = 1.0 / max(abs(d * shape), vec3(1e-20));
  bvec3 ahead = greaterThanEqual(d, vec3(0.0));
  uint way = (ahead.x ? 1u : 0u) + (ahead.y ? 2u : 0u) + (ahead.z ? 4u : 0u);
  float t = begin, before = begin, past = 0.0, pastBefore = 0.0;
  uvec2 cube = uvec2(0u);
  vec3 w = vec3(0.0);
  bool held = false, read = false, first = true, met = false;
  // A march ends by itself at far; the count only bounds the loop for compilers that ask.
  for (int turn = 0; turn < 100000; turn++) {
    vec3 q = fract(o + d * t) * shape - 0.5;
    vec3 base = floor(q);
    w = q - base;
    cube = texelFetch(regionCubes, wrappedNeighbour(ivec3(base), whole).zyx, 0).xy;
    bool above = (cube.x & cube.y & CUBE_TOPS) == CUBE_TOPS;
    held = !above && ((cube.x | cube.y) & CUBE_TOPS) != 0u;
    bool drawn = above != (regionInvert > 0.5);
    if (held) { past = cubeWithin(cube, w); drawn = isInside(past); }
    if (drawn == inward && !(first && onWall)) { met = true; break; }
    if (t >= far) break;
    before = t;
    float advance = held && abs(past) < closeBy() ? 0.5 * regionStride : regionStride;
    if (!held && drawn != inward) {
      vec3 reach = (float(cubeByte(cube, way) & 127u) - 1.0 + mix(w, 1.0 - w, vec3(ahead))) * across;
      before = t + min(reach.x, min(reach.y, reach.z));
      if (before >= far) break;
      advance = before - t + 0.5 * regionStride;
    }
    t = min(t + advance, far);
    read = held;
    pastBefore = past;
    first = false;
  }
  if (!met) return Crossing(false, false, begin, begin, 0.0, 0.0, false, uvec2(0u), vec3(0.0));
  if (first) return Crossing(true, true, begin, begin, 0.0, 0.0, false, cube, w);
  if (!read) pastBefore = within(o + d * before);
  if (!held) past = within(o + d * t);
  return Crossing(true, false, before, t, pastBefore, past, held, cube, w);
}
// The same with nothing worked out ahead: a read a step, half a step close by the wall, and two where the field is as far from the level as it goes, which is no nearer the wall than its samples are smoothed over (region-fields.ts).
Crossing sampledCrossing(vec3 o, vec3 d, float begin, float far, bool inward, bool onWall) {
  float t = begin, before = begin, past = 0.0, pastBefore = 0.0;
  for (int turn = 0; turn < 100000; turn++) {
    past = within(o + d * t);
    if (isInside(past) == inward && (turn > 0 || !onWall)) return Crossing(true, turn == 0, before, t, pastBefore, past, false, uvec2(0u), vec3(0.0));
    if (t >= far) break;
    before = t;
    pastBefore = past;
    float away = abs(past);
    t = min(t + regionStride * (away > 0.49 ? 2.0 : away < closeBy() ? 0.5 : 1.0), far);
  }
  return Crossing(false, false, begin, begin, 0.0, 0.0, false, uvec2(0u), vec3(0.0));
}
Crossing crossing(vec3 o, vec3 d, float begin, float far, bool inward, bool onWall) {
  if (regionCubed > 0.5) return cubeCrossing(o, d, begin, far, inward, onWall);
  return sampledCrossing(o, d, begin, far, inward, onWall);
}
float beside(Crossing met, vec3 o, vec3 d, float t) {
  vec3 w = met.offset + (t - met.at) * d * cubeShape();
  if (met.held && all(greaterThanEqual(w, vec3(0.0))) && all(lessThan(w, vec3(1.0)))) return cubeWithin(met.cube, w);
  return within(o + d * t);
}
`;
