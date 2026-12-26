/**
 * The strip one stretch of a ribbon is drawn as, the same for every stretch: `STEPS` steps along it, `SIDES` corners
 * round it, and a face over either end. Both renderers place its corners on the card from the points about the stretch
 * (`gl/ribbon.ts`, `gpu/shader-ribbon.ts`).
 *
 * Corner `step * SIDES + side` is on the side; those of the two faces come after, a ring each.
 */
export const STEPS = 24;
export const SIDES = 32;
/** The first corner of the two faces. */
export const FACES = (STEPS + 1) * SIDES;

/** The triangles of the strip, taking every `along`-th step and every `round`-th side, seen from outside anticlockwise. */
function triangles(along: number, round: number): number[] {
  const corners: number[] = [];
  for (let step = 0; step < STEPS; step += along) for (let side = 0; side < SIDES; side += round) {
    const next = (side + round) % SIDES, here = step * SIDES, ahead = (step + along) * SIDES;
    corners.push(here + side, here + next, ahead + side, ahead + side, here + next, ahead + next);
  }
  for (const face of [0, 1]) for (let side = round; side + round < SIDES; side += round) {
    const from = FACES + face * SIDES, [second, third] = face ? [side, side + round] : [side + round, side];
    corners.push(from, from + second, from + third);
  }
  return corners;
}

/** The strip as it is cut for each size on the screen: seen close by, across a picture, and a few pixels wide. */
const cuts = [triangles(1, 1), triangles(3, 2), triangles(8, 4)];
export const STRIP_INDEX = Uint16Array.from(cuts.flat());
/** Where in `STRIP_INDEX` each of them stands. */
const [close, usual, small] = cuts.map(({ length: count }, at) => ({ start: cuts.slice(0, at).flat().length, count }));
/** Pixels an ångström covers at most on a picture `height` high, `depth` in front of the camera: what is nearest to it decides under perspective. */
export function pixelsAt({ elements: p }: { elements: ArrayLike<number> }, height: number, depth: number): number {
  return 0.5 * height * p[5] / (p[15] < 0.5 ? Math.max(depth, 1e-3) : 1);
}
/** Pixels an ångström covers below which few triangles do and above which many show, and the most stretches drawn in many. */
const SMALL_BELOW = 8, CLOSE_ABOVE = 24, CLOSE_MOST = 4096;
export const stripAt = (pixels: number, stretches: number): { start: number; count: number } =>
  pixels < SMALL_BELOW ? small : pixels > CLOSE_ABOVE && stretches <= CLOSE_MOST ? close : usual;
