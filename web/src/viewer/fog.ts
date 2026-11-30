import type { PointSet, Vec3 } from "../types";

/**
 * Depth fog that thins the scene continuously from the front surface back.
 *
 * The obvious fog is a band between two fractions of the camera's whole slab,
 * and the slab is sized from the widest dimension of the structure, not from
 * how deep it is under the current rotation. A lattice repeated three cells
 * across and one cell thick therefore sits inside a slab several times its own
 * depth, and a band placed at fixed fractions of that slab lands mostly in
 * empty space: the control did nothing for a while and then hazed the whole
 * picture at once, front cells included, which is not a depth cue but a dimmer.
 *
 * Here the band is measured against the structure itself. Every frame, every
 * drawn atom is projected onto the direction the camera is looking along, which
 * gives the depth of what is actually on screen — see `depthOf`, and the box
 * that used to stand in for it.
 *
 * What is done with that depth is exponential-squared fog — `1 - exp(-t²)`,
 * OpenGL's `GL_EXP2` model, evaluated over the structure's own thickness rather
 * than over the camera's distance. It replaces a moving hard wall, which is
 * described and buried in `design-rendering.md`: the wall left everything behind
 * it at the background colour exactly, so a setting of a tenth deleted the back
 * tenth of the lattice outright and nothing about the rest of it changed. That
 * is a clipping plane with a soft edge, not aerial perspective. Under a curve
 * every layer is veiled a little more than the one in front of it, so the far
 * cells stay legible while plainly reading as far, which is what keeps the whole
 * structure in view while still saying which end of it is which.
 *
 * The `level` is a density rather than a distance, and it is the exponent's
 * scale: `t` runs 0 at the frontmost atom to `level` at the backmost, so the
 * haze at the back is `1 - exp(-level²)` whatever the scene's size or zoom. At
 * 1 the back keeps a little over a third of itself and the middle three
 * quarters; at 1.5 the back is down to a tenth and the middle to a half; past
 * about 4 the curve has collapsed onto the front surface and the control is
 * doing what the old wall did at full strength. That is the whole range, and it
 * is why the slider runs to 10 rather than to 1 — the top of it is headroom,
 * not the working part.
 *
 * **The curve itself is in one place now.** It used to be written twice — once
 * in GLSL, by substitution into a library's own shaders, and once here for the
 * badges, because that library's sprite shader compared a normalised device
 * depth against distances in angstroms and so never hazed a label at all. The
 * imposters compute it themselves from `fogNear`, `fogFar` and `fogLevel` (see
 * `gl/imposters.ts`), and the badges are still solved here because a sprite is
 * a picture of text rather than a surface: its opacity over the background is
 * exactly what mixing towards the background colour would have done.
 */

/**
 * A badge, the point it names, and how far towards the camera it stands off it.
 *
 * No renderer appears in it. `place` and `fade` are what the cue does to a tag
 * every frame, and what implements them is the label layer's business.
 */
export interface Tag {
  center: Vec3;
  radius: number;
  /**
   * How solid the marker this badge names is right now, while it is arriving.
   *
   * The cue owns a badge's opacity and rewrites it every frame, so a badge
   * whose marker was still fading in would be the two halves of one object
   * disagreeing about what time it is. It is a function rather than a number
   * because the badge outlives any one frame of the fade. `now` is the draw's clock, read once for every badge.
   */
  arrival?: (now: number) => number;
  place(x: number, y: number, z: number): void;
  fade(alpha: number): void;
}

/**
 * The band the haze is measured over, as distances from the camera.
 *
 * `near` is where the haze is nothing and `far` where `t` reaches `level` — not
 * where the haze is complete, which is nowhere.
 */
export interface Band {
  near: number;
  far: number;
  level: number;
}

/** Everything the cue reads at draw time, rather than at the time it was set up. */
export interface DepthSources {
  /**
   * How dense the haze is, as the value `t` reaches at the backmost atom.
   *
   * 0 is no fog at all. 1 leaves the back of the structure at `exp(-1)` of
   * itself, and the number grows from there; see the curve at the top of this
   * file for what the working part of the range is.
   */
  level(): number;
  /** Every drawn atom, in world coordinates. See `depthOf`. */
  points(): readonly Vec3[];
  tags(): readonly Tag[];
}

/**
 * How much of a point at the given distance has been taken by the haze.
 *
 * The same curve `gl/imposters.ts` writes in GLSL. `Math.exp` and GLSL's `exp`
 * are the same function to well past the precision either of them is drawn at.
 */
export function hazeAt(band: Band, depth: number): number {
  const span = Math.max(band.far - band.near, 1e-6);
  const t = Math.min(1, Math.max(0, (depth - band.near) / span)) * band.level;
  return 1 - Math.exp(-t * t);
}

/**
 * Where the haze begins and how far it takes `t` to reach the level.
 *
 * Both are distances from the camera in angstroms, which is what the shaders
 * compare a fragment's depth against, and what the badges below are measured in
 * too.
 *
 * The near edge is pinned to the frontmost atom rather than to the camera,
 * which is the one departure from how fog is normally set up and the reason the
 * control is usable at all. Real fog thickens with distance from the eye, and a
 * structure a hundred angstroms across sitting a hundred and fifty from the
 * camera is a thin shell of that distance: a density chosen to say anything
 * about the structure's own depth would have hazed all of it equally, and one
 * chosen to leave the front clear would have said nothing. Anchoring at the
 * front surface makes the density mean what the panel says it means — how much
 * is lost across the structure — at any zoom and any size of cell.
 */
export function bandFor(
  view: number[],
  level: number,
  points: PointSet | DepthRange | Reach | null,
  cameraZ: number,
  standoff = Math.max(1, cameraZ - view[3]),
): Band | null {
  if (!(level > 0) || !points) return null;
  // Where the camera stands from the rotation centre: the view's depth, floored, or further back where that depth is
  // inside the structure (`stance` in `gl/camera-math.ts`).
  const center = standoff;

  const measured = "front" in points ? points : rangeOf(view, points);
  if (!measured) return null;
  const { front, back } = measured;
  // Nothing recedes in a scene with no depth to it, and a fog over it would be
  // a flat wash rather than a cue.
  const span = front - back;
  if (!(span > 0)) return null;

  // `t` reaches the level at the backmost atom, so `1 - exp(-level²)` is what
  // the back has lost and the level is read off the structure rather than off
  // the scene's distance or scale.
  const near = center - front;
  return { near, far: near + span, level };
}

/**
 * How deep the drawn structure actually is, under the rotation it is drawn in.
 *
 * This used to be read off the corners of the axis-aligned box the atoms
 * occupy, and a box has corners the structure does not: turn a cube-shaped
 * lattice to any angle away from square-on and its corner-to-corner span along
 * the view direction reaches over 1.7 times its own thickness. The level was
 * then taken as a fraction of that inflated span, so the band was stretched
 * across empty space at both ends — the front layer was already hazed at levels
 * that should not have touched it, and the back layer never went away at all.
 * That is why the control read as a dimmer rather than as a depth cue.
 *
 * Every drawn atom is projected instead, which costs one rotation per atom per
 * frame and gives the depth of the thing itself. `level` then means what the
 * panel says it means: the fraction of the structure, from the back forward,
 * the haze has reached, so each step of the slider takes another slice of real
 * atoms and a level of 1 leaves only the frontmost surface standing.
 *
 * The atoms are their centres, not their surfaces. Half of the frontmost sphere
 * therefore sits in front of the band and half of it inside — which reads as
 * roundness on the layer that is meant to be the crisp one, and is the reason
 * this is not corrected for.
 */
/**
 * How far the drawn atoms reach along a direction, asked of whoever holds them
 * rather than of a list: a scene of a million atoms answers from its bricks
 * (`gl/detail.ts`) without placing more than the few at its front and back.
 */
export type DepthRange = (dx: number, dy: number, dz: number) => { front: number; back: number } | null;

/** How far the drawn atom centres reach towards the camera (`front`) and away (`back`), from the rotation centre. */
export interface Reach {
  front: number;
  back: number;
}

/** The drawn atoms' reach along the camera's axis under `view`, from a list or from whoever holds them. */
export function rangeOf(view: number[], points: PointSet | DepthRange): Reach | null {
  return typeof points === "function" ? rangeAlong(view, points) : depthOf(view, points);
}

/** The z row of the view's rotation, and what its translation adds to it. */
function viewAxis(view: number[]): { zx: number; zy: number; zz: number; shifted: number } {
  const x = view[4];
  const y = view[5];
  const z = view[6];
  const w = view[7];
  const zx = 2 * (x * z - w * y);
  const zy = 2 * (y * z + w * x);
  const zz = 1 - 2 * (x * x + y * y);
  return { zx, zy, zz, shifted: zx * view[0] + zy * view[1] + zz * view[2] };
}

function rangeAlong(view: number[], range: DepthRange): { front: number; back: number } | null {
  const { zx, zy, zz, shifted } = viewAxis(view);
  const reach = range(zx, zy, zz);
  return reach ? { front: reach.front + shifted, back: reach.back + shifted } : null;
}

function depthOf(view: number[], points: PointSet): { front: number; back: number } {
  let front = -Infinity;
  let back = Infinity;

  // Only camera-space z is needed. Calling `toCamera` here used to allocate a
  // shifted point, a quaternion slice, the rotation's scratch array and its
  // result for every drawn atom on every frame. Fog is on by default, so a
  // repeated 10,000-atom scene produced tens of thousands of tiny objects per
  // refresh and eventually let garbage collection interrupt playback. This is
  // the z row of the same quaternion rotation written once in scalar form.
  const x = view[4];
  const y = view[5];
  const z = view[6];
  const w = view[7];
  const zx = 2 * (x * z - w * y);
  const zy = 2 * (y * z + w * x);
  const zz = 1 - 2 * (x * x + y * y);
  const shifted = zx * view[0] + zy * view[1] + zz * view[2];
  points.forEach((point) => {
    const depth = zx * point[0] + zy * point[1] + zz * point[2] + shifted;
    if (depth > front) front = depth;
    if (depth < back) back = depth;
  });
  return { front, back };
}
