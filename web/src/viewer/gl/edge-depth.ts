/**
 * Which borders and which parts take part in `edge_through="parts"`.
 *
 * A border drawn through shows through everything, which is what it is for: a
 * formate deep in a pore is outlined past the framework in front of it. Two
 * outlined formates one behind the other down the view are then drawn as two
 * whole outlines crossing, and the reader cannot tell which one is in front.
 * `"parts"` keeps the first property and drops the second: the border still
 * crosses every atom that belongs to no edged part, and is hidden where an
 * edged part stands nearer the camera.
 *
 * **Nearer is decided per pixel.** Before the scene is drawn, every edged part's
 * widened silhouette -- its atoms and sticks grown by its own border width, the
 * shape its fill and its ring cover together -- is drawn into a depth buffer of
 * its own, which holds nothing of the framework (`gl/parts-depth.ts`). A
 * `"parts"` border fragment is then dropped wherever that buffer holds something
 * nearer than the fragment itself. Its own part's silhouette is in the buffer
 * too, at the same depth as the ring drawn from it, so it never hides itself;
 * where a nearer part's ring crosses a farther part's ring, the nearer ring is
 * the nearer surface and the farther one is dropped there. A ranking of whole
 * parts by their centres, which this replaces, got that wrong wherever two
 * nearly coplanar parts interpenetrate on screen.
 *
 * Pure: values in, values out, so it is checked without a renderer.
 */

export type EdgeThrough = boolean | "parts";

/**
 * How much nearer the parts depth must be than a fragment to hide it, in window
 * depth (0 near, 1 far).
 *
 * A ring and the silhouette drawn from the same atom compute one depth by the
 * same expression, so they agree to the last bit or nearly; this is the margin
 * that keeps a border from being dropped by its own copy in the buffer, and is
 * far below any distance between two atoms.
 */
export const PARTS_DEPTH_SLACK = 1e-6;

/**
 * Whether a border is cut per pixel by the parts depth.
 *
 * @param part the part's own reading and whether it is a stacked layer.
 * @returns true for an unstacked `"parts"` border. A stacked part has its paint
 *   order stated and keeps it, as before.
 */
export function cutByPartsDepth(part: { through: EdgeThrough; stacked: boolean }): boolean {
  return part.through === "parts" && !part.stacked;
}

/**
 * Whether a drawn group writes its widened silhouette into the parts depth.
 *
 * @param group `edged`: it belongs to a part with an edge; `drawn`: that edge is
 *   drawn now (`edgeShows`); `hidden`: the group is left out; `stacked`: it is a
 *   stacked layer.
 * @returns true for every drawn, unstacked edged part, whatever its own
 *   `edge_through`: the demand is that a `"parts"` border is hidden by the edged
 *   parts in front of it, not only by the other `"parts"` ones.
 */
export function feedsPartsDepth(group: { edged: boolean; drawn: boolean; hidden: boolean; stacked: boolean }): boolean {
  return group.edged && group.drawn && !group.hidden && !group.stacked;
}

/**
 * The window a frame is being drawn into, as the parts depth is sized and read.
 *
 * @param viewport the renderer's current viewport in device pixels: `x`, `y`
 *   the lower-left corner in the framebuffer, `z`, `w` the width and height.
 * @returns `[x, y, width, height]`, whole pixels, at least 1 by 1. A border
 *   fragment at window position `p` reads the parts depth at `p - (x, y)`,
 *   because a pane of a shared canvas draws at an offset and the buffer is
 *   the pane's size.
 */
export function depthWindow(viewport: { x: number; y: number; z: number; w: number }): [number, number, number, number] {
  return [
    Math.round(viewport.x),
    Math.round(viewport.y),
    Math.max(1, Math.round(viewport.z)),
    Math.max(1, Math.round(viewport.w)),
  ];
}
