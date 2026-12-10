# Panel: dragging a cell edge repeats the cell

## Demand

- **Hovering a line of the unit cell turns the pointer into a drag; dragging it outwards repeats the cell in that direction into a supercell, with a little friction so it does not fire at once.** *(user, 2026-11-24: "when mouse hovers onto the line of the unit cell, it becomes drag state, which if drag outwards (add a bit friction so that it dont trigger just like that), it extends, like repeat, the unit cell to form the super cell in that direction")*
- **Dragging inwards takes cells away; at 1x1x1 the cell can only grow.** *(user, 2026-11-24: "if drag inwards from the unit cell, reduce the repeat. when its at 1x1x1, it can only expand")*
- **The cursor shows a drag at the cell edge.** *(user, 2026-11-24: "make the cursor drag when at unit cell edge")*
- **At the cell edge the pointer is an arrow pointing towards the next unit cell, not a grab.** *(user, 2026-11-30: "when dragging unit cell border, instead of the grab icon, its an arrow, that is poining towards the next unit cell direction")*
- **The gesture can be switched off in the settings, and is on by default.** *(user, 2026-11-24: "make this option closable in setting, default on")*
- **Every cell of the block is equal under a drag; the cell under study does not stay in the block.** *(user, 2026-12-07: "right now there is this setting that it seems one unit ccell will always be at the center. no need. all unit cell are equivalent when drag so that the original unit cell can change, as right now the drag, when in reducing way, but on the original unit cell, the supercell on the other end contract, which is werid")*
- **Every neighbouring cell is drawn fully opaque by default.** *(user, 2026-11-24: "default all neightbour unit cell always have 0% transparency by default")*

## Behaviour

- With a mouse or pen over the scene and no button down, a pointer within 6 CSS pixels of one of the twelve outer edges of the drawn block of cells shows an arrow cursor (black with a white outline, 32 px, hotspot at its middle) pointing out of the block on screen, towards the next cell beside the edge: of the two faces the edge joins, along the one whose next cell lies furthest from the edge's line on screen (a face seen nearly edge on runs along that line, so its cell is hidden and its direction is not where the next cell shows; user, 2026-11-30: "the arrow direction sometimes is not correct, ie, when the next cell is to the right it points up"). When the edge itself is seen end on (under 12 px on screen) the arrow points between both faces' next cells, weighted by how long each cell is on screen, towards the cell diagonally beyond the corner. The press keeps that arrow; once the friction is passed and a face is taken, the arrow turns to that face's outward direction, towards the next cell on that face, and stays so for the rest of the drag, pushing in included. Where the browser cannot draw the arrow it falls back to `move`.
- A left press on such an edge holds it instead of turning the scene (a finger reaches 14 pixels). Nothing changes until the hand has gone 24 pixels. Then, of the two faces the edge joins, the one whose outward lattice direction on screen lies closest to the drag is taken for the rest of the drag.
- Along that face's outward direction, the first cell is added half a cell's on-screen width past the friction, and one more for every further cell's width. Going back in takes the added cells away again, and past the start takes away cells on that face. An axis never goes below one cell or above nine, the Repeat field's own limit.
- A cell is added or taken away only on the face that was pulled; the opposite face never moves. The repeat is written as the count and mode that draw exactly those cells from where the lattice box stands, keeping the axis's mode when it can, else another mode. A span no mode draws from there (the cell under study taken away by pulling its own face in, or a span reaching back further than `both` draws) keeps the axis's mode and moves the lattice box (`window.offset`) along that axis by the whole cells that make the mode draw it, in the same write as the repeat. A whole-cell move of the box changes no atom's place on screen: the cells under the hand stay where they are.
- The drag writes the repeat through the same setting as the Repeat fold, so it syncs, is remembered and is copied as Python like any other repeat.
- The edge is not taken while the Lattice box or Cut plane page has the left drag, nor while the cell edges are hidden.
- The switch is **Settings › Interaction › Drag › Drag cell edges** (`dragCellEdges`, Python `drag_cell_edges`), on by default, kept per machine like Twist to roll.
- `periodicOpacity` and `periodicGuestOpacity` default to 1: a repeated cell's framework and guests are drawn as solid as the cell under study.

## Never

- A press on an edge that changes the repeat before the hand has moved.
- Dragging an inner edge between two drawn cells: only the outer edges of the block are taken.

## Status

Implemented 2026-11-24. Since 2026-12-07 a span that `count` and `mode` cannot draw from where the box stands moves the box by whole cells (`repeatFor` returns the shift, `setRepeat(axis, repeat, shift)` writes both); before, it was written as `both`, so the far face moved instead of the one under the hand.

## Where it lives

`web/src/viewer/edge-repeat.ts` (edges, hit test, friction, the repeat a span needs, the arrow cursor), `web/src/viewer/controls.ts` (the hover cursor and the `repeat` gesture), `web/src/viewer/viewport-helpers.ts` (`edgeUnder`, `edgeHoverCursor`, `edgeGrip`), `web/src/panels/tabs/InteractionTab.tsx` (the switch), `web/src/settings/schema-scene.ts`, `web/src/settings/schema-structure.ts`.

## Checks

`web/scripts/edge-repeat.test.ts`.
