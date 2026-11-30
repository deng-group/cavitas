# Panel: dragging a cell edge repeats the cell

## Demand

- **Hovering a line of the unit cell turns the pointer into a drag; dragging it outwards repeats the cell in that direction into a supercell, with a little friction so it does not fire at once.** *(user, 2026-11-24: "when mouse hovers onto the line of the unit cell, it becomes drag state, which if drag outwards (add a bit friction so that it dont trigger just like that), it extends, like repeat, the unit cell to form the super cell in that direction")*
- **Dragging inwards takes cells away; at 1x1x1 the cell can only grow.** *(user, 2026-11-24: "if drag inwards from the unit cell, reduce the repeat. when its at 1x1x1, it can only expand")*
- **The cursor shows a drag at the cell edge.** *(user, 2026-11-24: "make the cursor drag when at unit cell edge")*
- **The gesture can be switched off in the settings, and is on by default.** *(user, 2026-11-24: "make this option closable in setting, default on")*
- **Every neighbouring cell is drawn fully opaque by default.** *(user, 2026-11-24: "default all neightbour unit cell always have 0% transparency by default")*

## Behaviour

- With a mouse or pen over the scene and no button down, a pointer within 6 CSS pixels of one of the twelve outer edges of the drawn block of cells shows the `grab` cursor; while the edge is held it shows `grabbing`.
- A left press on such an edge holds it instead of turning the scene (a finger reaches 14 pixels). Nothing changes until the hand has gone 24 pixels. Then, of the two faces the edge joins, the one whose outward lattice direction on screen lies closest to the drag is taken for the rest of the drag.
- Along that face's outward direction, the first cell is added half a cell's on-screen width past the friction, and one more for every further cell's width. Going back in takes the added cells away again, and past the start takes away cells on that face. An axis never goes below one cell or above nine, the Repeat field's own limit.
- A cell is added on the face that was pulled: the far face grows the axis towards +, the near face towards −. The repeat is written as the count and mode that draw exactly those cells, keeping the axis's mode when it can; a span reaching back further than `both` draws becomes `both` of the same count, one cell to the other side.
- The drag writes the repeat through the same setting as the Repeat fold, so it syncs, is remembered and is copied as Python like any other repeat.
- The edge is not taken while the Lattice box or Cut plane page has the left drag, nor while the cell edges are hidden.
- The switch is **Settings › Interaction › Drag › Drag cell edges** (`dragCellEdges`, Python `drag_cell_edges`), on by default, kept per machine like Twist to roll.
- `periodicOpacity` and `periodicGuestOpacity` default to 1: a repeated cell's framework and guests are drawn as solid as the cell under study.

## Never

- A press on an edge that changes the repeat before the hand has moved.
- Dragging an inner edge between two drawn cells: only the outer edges of the block are taken.

## Status

Implemented 2026-11-24. A span that `count` and `mode` cannot draw (more cells behind the cell under study than `both` puts there, with cells in front too) is written as `both`, so its last cell appears on the far side rather than under the hand.

## Where it lives

`web/src/viewer/edge-repeat.ts` (edges, hit test, friction, the repeat a span needs), `web/src/viewer/controls.ts` (the hover cursor and the `repeat` gesture), `web/src/viewer/viewport-helpers.ts` (`edgeUnder`, `edgeGrip`), `web/src/panels/tabs/InteractionTab.tsx` (the switch), `web/src/settings/schema-scene.ts`, `web/src/settings/schema-structure.ts`.

## Checks

`web/scripts/edge-repeat.test.ts`.
