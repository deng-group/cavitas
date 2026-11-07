import { contourColor } from "../lib/color";

/**
 * A contour around the atoms, for telling one sphere from the one behind it.
 *
 * The depth fog says which end of the structure is near. It cannot say which of
 * two spheres at the same depth is in front, and in a lattice that is most of
 * the picture: hundreds of identical circles, overlapping, many of them the same
 * element and so the same colour. The lighting used to carry that separation and
 * carries less of it the softer the setting gets — `matte` is a 1.4:1 band, and
 * two touching carbons in it are very nearly one shape. This is what fills that
 * gap, and it is why the setting matters most where the light matters least.
 *
 * It became more necessary rather than less when the fog stopped being a wall.
 * The wall deleted the far cells outright, which solved crowding by removing the
 * crowd; the curve leaves every one of them on screen and merely veils them, so
 * there is more overlapping to resolve now than there was before. See
 * `design-rendering.md`.
 *
 * What is drawn is a pushback outline: every sphere's own silhouette, not the
 * silhouette of the group. The drawing traditions are unanimous that the group
 * is the right unit — landscape massing, Ghibli's large-shapes-first
 * backgrounds, pixel art's selective outlining all say the contour belongs
 * where the mass meets the background and not between two adjacent forms. This
 * is the cruder thing, and it is worth having anyway because of what a *dark*
 * line between two touching spheres approximates: a contact shadow, which is
 * the cue those same traditions reach for instead. It is a contact shadow
 * arrived at by accident and drawn in the wrong places as well as the right
 * ones, which is the honest description of the trade.
 *
 * The proper version darkens by how much nearer a pixel is than its neighbours —
 * Eye-Dome Lighting, or QuteMol's depth-scaled silhouettes — and needs a
 * screen-space pass over a depth buffer this scene deliberately keeps the cavity
 * markers out of. That is the next step and this is not it.
 *
 * **How it is drawn here.** The same atoms and sticks are drawn a second time,
 * before the real ones, widened by `WIDTH` and flooded with one colour. The
 * real solids then draw over the middle of each, and what is left showing is a
 * ring of exactly that width around every silhouette. Two things fall out of
 * that arrangement rather than having to be arranged. The cavity markers are
 * simply not in the pass — they are a separate layer and nothing adds them —
 * which is right, because a marker is a void rather than a body and a
 * silhouette around one would be actively wrong. And the widened solids run
 * through the same fog as everything else, so the contour fades on the depth
 * curve along with the atom it belongs to: crisp on the front layer, dissolving
 * behind. That is edge quality carrying depth — hard edges in front, lost edges
 * behind — which is the cue this would otherwise have had to fake.
 */

/**
 * How thick the contour is, in angstroms.
 *
 * The width is a world distance, so it would grow with the atoms on screen as
 * the scene is zoomed into and swallow them at the far end; `MAX_PIXELS` caps it
 * where that would start, which is what keeps a contour a contour rather than a
 * halo.
 *
 * **It is one width against atoms that are now drawn at three sizes**, and that
 * is a choice rather than an oversight. A carbon is three and a half angstrom
 * across drawn whole, one and a half drawn at its covalent radius, and half of
 * one at the ball-and-stick fraction, so the same line is proportionally
 * heavier the smaller the atoms get. Scaling the contour with them was
 * considered and declined: a contour is ink on a drawing rather than a property
 * of what is drawn, and a line drawing does not thin its outlines when the
 * subject is small. At 0.04 of an angstrom it is a hairline against the largest
 * of the three and still well under the weight that reads as a cel-shaded
 * cartoon against the smallest — and it is off by default, so anybody who
 * disagrees is already reaching for the switch.
 */
export const WIDTH = 0.04;

/** The most screen a contour may take, however far the scene is zoomed in. */
export const MAX_PIXELS = 2.5;

/**
 * How wide the contour may be drawn right now, in angstroms.
 *
 * `perPixel` is how much world one pixel covers at the depth the structure is
 * sitting at, so the cap is the width in angstroms that comes to `MAX_PIXELS`
 * on screen. Zoom in far enough and the cap is what is returned; at any normal
 * framing it is the fixed width.
 */
export function outlineWidth(perPixel: number): number {
  if (!(perPixel > 0)) return WIDTH;
  return Math.min(WIDTH, MAX_PIXELS * perPixel);
}

/** The ink a contour is drawn in, which is read off the background. */
export function outlineColor(background: string): string {
  return contourColor(background);
}
