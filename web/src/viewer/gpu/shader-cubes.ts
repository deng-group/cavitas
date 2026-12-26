/**
 * The march through a field held as one texel a grid cube (`../field-cubes.ts`): a cube the surface may pass through is its eight samples, from which the interpolant is worked out at the sample the march takes in it; any other says how far its side reaches the way the ray is heading, and the march goes straight to the first sample beyond.
 *
 * A march is a chain of reads each waiting on the last, so what it costs is how many there are: one a cube looked at, where a distance, then the field, then the crossing's two chords were each a read of their own.
 *
 * A program supplies cubes, the texture; cubeShape, how many cubes a cell holds along each fractional axis; cubePast, how far past the level a sample of the field from 0 to 255 is, zero or more inside; cubeInside, whether a cube whose samples are all from the level up is inside what is drawn; cubeClose, how near the level a sample stands close by the wall (a body thinner than a step is only ever passed so), or nothing where such a body would not be seen; cubeHidden, whether a point stands in a cell that is not drawn; cubeRoom, how far a ray goes before it leaves the cell it stands in, or farther than any where every cell is drawn; and surfaceWithin.
 */
export const SURFACE_CUBES = /* wgsl */ `
const CUBE_TOPS = 0x80808080u;
// The byte bits 0, 1 and 2 name along the fractional axes: a cube's sample there, or how far its side reaches that way.
fn cubeByte(cube: vec2u, byte: u32) -> u32 { return (select(cube.x, cube.y, byte > 3u) >> (8u * (byte & 3u))) & 255u; }
// The six-tetrahedron interpolant at offset w in a cube, from its samples: along the largest offset's axis from the first corner, then the middle one's, then the smallest's to the last.
fn cubeWithin(cube: vec2u, w: vec3f) -> f32 {
  let largest = max(w.x, max(w.y, w.z));
  let smallest = min(w.x, min(w.y, w.z));
  let middle = w.x + w.y + w.z - largest - smallest;
  let along = select(select(4u, 2u, w.y >= w.z), 1u, w.x >= w.y && w.x >= w.z);
  let without = select(select(4u, 2u, w.y <= w.z), 1u, w.x <= w.y && w.x <= w.z);
  return cubePast(f32(cubeByte(cube, 0u)) * (1.0 - largest) + f32(cubeByte(cube, along)) * (largest - middle)
    + f32(cubeByte(cube, 7u - without)) * (middle - smallest) + f32(cubeByte(cube, 7u)) * smallest);
}
// Where the ray first changes sides, looking every step while the surface may pass through the cube it stands in, twice as often where it passes close by the wall and that shows, and leaving any other cube at once, for just beyond all it knows of. The last look is at far, so a body the block's end cuts thin is not passed by, and none is past the end of a cell where the next may not be drawn.
// One flat loop, a cube a turn, and what else is read is read after it: neighbouring rays then wait for each other only as long as the longest of them looks, where a loop within the loop for a cube's own samples, or a read where a ray happened to stop, had every ray wait at each.
fn cubeCrossing(o: vec3f, d: vec3f, begin: f32, far: f32, step: f32, inward: bool, onWall: bool) -> Crossing {
  let shape = cubeShape();
  let whole = vec3i(shape);
  let across = 1.0 / max(abs(d * shape), vec3f(1e-20));
  let close = cubeClose();
  let ahead = d >= vec3f(0.0);
  let way = dot(select(vec3u(0u), vec3u(1u, 2u, 4u), ahead), vec3u(1u));
  var t = begin;
  // The cube the ray stands in, its place there, and whether the surface may pass through that cube, so that past was worked out in it; before, a point behind known to be on the other side, and read, whether pastBefore was worked out at it.
  var cube = vec2u(0u);
  var w = vec3f(0.0);
  var held = false;
  var past = 0.0;
  var before = begin;
  var read = false;
  var pastBefore = 0.0;
  var first = true;
  var met = false;
  loop {
    let f = o + d * t;
    let room = cubeRoom(f, d);
    let q = fract(f) * shape - 0.5;
    let base = floor(q);
    w = q - base;
    cube = textureLoad(cubes, wrappedNeighbour(vec3i(base), whole).zyx, 0).xy;
    let above = (cube.x & cube.y & CUBE_TOPS) == CUBE_TOPS;
    held = !above && ((cube.x | cube.y) & CUBE_TOPS) != 0u;
    var inside = cubeInside(above);
    if (held) { past = cubeWithin(cube, w); inside = past >= 0.0; }
    let hidden = cubeHidden(f);
    if (hidden) { held = false; inside = false; }
    if (inside == inward && !(first && onWall)) { met = true; break; }
    if (t >= far) { break; }
    before = t;
    var advance = select(step, 0.5 * step, held && abs(past) < close);
    if (!held && inside != inward) {
      let reach = (f32(cubeByte(cube, way) & 127u) - 1.0 + select(w, 1.0 - w, ahead)) * across;
      before = t + min(room, select(min(reach.x, min(reach.y, reach.z)), 1e30, hidden));
      if (before >= far) { break; }
      advance = before - t + 0.5 * step;
    }
    t = min(t + min(advance, room + 0.05 * step), far);
    read = held;
    pastBefore = past;
    first = false;
  }
  if (!met) { return Crossing(false, false, begin, begin, 0.0, 0.0, false, vec2u(0u), vec3f(0.0)); }
  if (first) { return Crossing(true, true, begin, begin, 0.0, 0.0, false, cube, w); }
  // Only the two points the change lies between are read, where their cubes had spared it.
  if (!read) { pastBefore = surfaceWithin(o + d * before); }
  if (!held) { past = surfaceWithin(o + d * t); }
  return Crossing(true, false, before, t, pastBefore, past, held, cube, w);
}
// surfaceWithin at t beside a crossing: from the cube the crossing was found in where the point is still in it, else read.
fn cubeBeside(met: Crossing, o: vec3f, d: vec3f, t: f32) -> f32 {
  let w = met.offset + (t - met.at) * d * cubeShape();
  if (met.held && all(w >= vec3f(0.0)) && all(w < vec3f(1.0))) { return cubeWithin(met.cube, w); }
  return surfaceWithin(o + d * t);
}
`;
