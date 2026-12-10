# Rendering: the scene framed beside the open panel

## Demand

- "if you put energy aside, you should move the structure to the side as well so that it can render. See if cavitas has a smart find-empty-spot option; if not add it." *(owner, 2026-12-10, on the cavitas.app quickstart's NEB band opened on its Properties page)* Until then the scene was fitted once, at its first draw, to the band the open surfaces left; opening, closing or resizing the panel afterwards never moved it, so a panel opened later stood over half the structure.
- Seen 2026-12-10 in a browser: an exported page opened on its Properties page, shown in an iframe 900 px wide, kept the structure in the middle, half under the floating panel, until the panel was closed and opened again; a window `resize` did not help, and the same page 1120 px wide was framed from the start. The viewer had measured as covered while the iframe was laid out, and nothing measured the move again when the cover turned off.

## Behaviour

- **The picture moves, not the camera.** An open floating panel lays a move over the projection (`applyLens` in `web/src/viewer/gl/camera-math.ts`, kept per canvas in `web/src/viewer/lens.ts`): normalised device coordinates are scaled by `s` about the canvas's middle and moved by `x`. The view vector, `camera_angles`, `camera_offset`, `camera_zoom` and the Scene app's fields stay as they are, so closing the panel puts the scene back exactly, and a pan or zoom made while the panel is open is the camera's and stays.
- **Where it lands** (`lensBeside`). The framing band is the canvas less the list (and a split page's list) with the panel left out; the free space is that band up to the panel's left edge. The band's middle lands on the free space's middle, and `s` is the free space's narrowness over the band's, narrowness being `min(1, width / height)` as the fit reads it (`gl/viewer-fit.ts`): a free space wider than tall keeps the picture's size and only moves it; one narrower than tall shrinks it until a framing fitted to the canvas's height spans its width. A panel that is shut, hidden with the chrome, or the whole viewer (`viewer/cover.ts`) moves nothing.
- **When.** Measured off the laid-out surfaces a frame after anything that decides the move changes (`watchPanelAside`, `web/src/viewer/panel-aside.ts`): the panel or the list opening, their widths, the chrome shown or hidden, the setting, the canvas's size and the viewer's own (a `ResizeObserver` on the viewer's root, not the window's `resize`), and the viewer's `data-cover` (a `MutationObserver`), which can turn off with nothing else changing. So a page laid out in steps (an iframe that measures as covered on its first frame and then grows past the threshold) ends with the structure beside the open floating panel on its first stable layout. Opening and closing the panel or the list glide over 280 ms on the discrete-step ease (`blend.ts`); a dragged width, a resize, a cover change and the opening jump. Under reduced motion every change jumps. The opening framing (`fitScene`, the F key, Fit All and Central) is fitted to the band without the panel, and the move then carries it beside the panel, so a page that opens with its panel shows the structure beside it from the first frame.
- **The pointer reads the move back.** `normalisedPointer` (`viewer/pivot.ts`) undoes it, so picking, zoom about the pointer and the roll hold the point under the hand; a drag pans by its distance over `s`, so the scene keeps up with the finger. `viewer.project` and everything laid over the canvas from it (pick marks, the axis key, cell edges) read the moved projection.
- **A picture is the camera's.** `capturePng` (Save PNG, `window.cavitas.capture`, `save_frames` and the stills) takes the move off for the capture and puts it back after, so no picture carries room for a panel it does not show. The panel's own preview and a board's poster are what the frame shows, and keep it.
- **A setting, on by default.** `frameBesidePanel` ("Frame beside panel" in Scene, `frame_beside_panel=` from Python). Off, the panel floats over the scene as before, and the opening framing is fitted to the band beside an open panel, as it was. It stays with its window when every setting is shared.

## Never

- A move written into the view, the camera's numbers or a saved picture.
- A move while the panel covers the viewer, or a glide under reduced motion.

## Checks

`web/scripts/lens.test.ts`: the move for a shut, covering, wide and narrow free space and beside the list; the glide's ends; a point's projected place equal to the plain projection moved, with the camera and the depth untouched and the inverse projection consistent; the pointer read back through the move.

`web/scripts/panel-aside.test.ts`: a viewer covered by its panel moves nothing; one covered first whose `data-cover` then turns off with no size change, and one covered first that then grows past the threshold, both end with the move beside the floating panel; a stopped watch follows nothing.

## Status

Implemented 2026-12-10. Not yet checked in a browser on a GPU node.
