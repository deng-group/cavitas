# Panel: a card or the whole viewer

## Demand

- **The panel and the list are a small floating card or the whole viewer, never in between, so no viewer size leaves a card covering most of the scene or controls standing on each other.** *(user, 2026-11-26: "is there a smart way to avoid all problem at once? ie, make right (or left) panel smaller or cover whole screen."; then "do it, install and push when done")* It replaces the 640 px cut-off, under which a 640 to 1000 px card (a board's card, a notebook cell) kept a 400 px panel over about 60% of its scene with the lower half of the panel empty.

## Behaviour

- **One rule, from the viewer's own box.** `covers(width, height, cardWidth)` in `web/src/viewer/cover-rule.ts`: a surface covers the viewer when a floating card would take more than 45% of the viewer's width (`cardWidth`, the panel's width or the list's, whichever is wider) or need more than 85% of its height (`CARD_HEIGHT`, 362 px: the panel's home with its header, four rows of sections and the frame card's button, measured). The panel's default 400 px therefore floats from 889 px wide and 426 px tall.
- **A surface opens by itself only where it floats.** The panel, whether by default or because it was open last time, and a set's list stand open on arrival only where `covers` says they float beside the structure (`roomBeside` in `cover-rule.ts`), so a first visit shows the structure at every width. The list comes first, since a set is what somebody arrived for, and the panel is judged in the width the list leaves: at the default widths the panel alone opens from 889 px, the list from 889 px, and both from 1217 px. `panel_open=True` opens the panel at any size, and a hand opens either at any size.
- **A viewer narrowed past that gives the structure back.** Where the width shrinks from one at which an open surface floats to one at which it would not, the surface closes; one a hand opened as the whole viewer stays, and nothing reopens as the width grows again.
- **Measured on the viewer, not the window.** A lone viewer marks its root `data-cover` from a `ResizeObserver` on that root, and again when the panel's or the list's width changes; a split's pane marks itself from its free band (the pane less the page's rail) in `measureRoom` (`web/src/shell/pane.ts`). A viewer in a card, a cell, a shadow root or a pane gets the same answer from the same function. A CSS container query was the first plan; it cannot compare the box with the panel's width, which a person drags, so the measurement is the observer's.
- **Floating:** the panel is always the viewer's full height, from the top inset to the bottom inset (below the list's row where the row reaches over it), a card with its rounded corners whose pages scroll inside it; its home keeps the frame card's button at the foot. A split's pane's panel is the pane's full height on the same terms. The list keeps the viewer's height (`spec/design/design.md`). *(owner, 2026-12-10: "right panel should always be at full height for cavitas"; it replaces the card as tall as what it holds, which left empty scene under a short home page)*
- **Beside the card:** while the floating panel is open the picture moves into the free space left of it, and back as it closes, the camera untouched (`frameBesidePanel`, `../rendering/beside-panel.md`); covering, nothing moves.
- **Covering:** the surface is the viewer, with no inset, an opaque ground and no resizer. Opening one closes the other. What floats over the scene (the caption, the axis key, the widgets, the corner badges, and the playhead while the panel covers) stands down until it closes; the list keeps its row and playhead, which are its header and its edge.
- **The corner buttons stay off the list's row.** Where the row reaches across to the panel's button and the badges beside it (a viewer narrower than both together), they stand below the row (`--corner-drop`, `useCornerClearance` in `web/src/panels/Panel.tsx`), as the card does (`--panel-drop`).
- **The caption leaves room for every button in the corner.** Its end counts the panel's button and each badge standing beside it (`--corner-slots` in `web/src/styles.css`), and it ends in an ellipsis; where the corner has gone below the list's row, the caption has the row's line to itself.
- **Checked over a sweep.** `web/scripts/panel-fit.test.mjs` opens an exported run at widths 280 to 1600 px (every 80) and heights 300, 420, 560 and 800 px, closed, with its panel, its list and both, and checks at every size that the surfaces asked for are open, that each is a card of at most 45% or the whole viewer as `covers` says, and that no two visible controls overlap. `web/scripts/panel-touch.check.mjs` opens a page for the first time at widths 280 to 1600 px and checks that the structure is in sight, that a panel left open does not open where it would cover, and that the caption meets no button from 320 to 1600 px. `web/scripts/panel-room.test.ts` checks the rule at every width.

## Never

- A floating card wider than 45% of its viewer, or an open panel shorter than its viewer.
- A size rule read from the window, or a second rule written for one host or for how a page opens.

## References

- ResizeObserver, MDN: https://developer.mozilla.org/en-US/docs/Web/API/ResizeObserver
- CSS container queries, MDN (considered, not used): https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_containment/Container_queries
