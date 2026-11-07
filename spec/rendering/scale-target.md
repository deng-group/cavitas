# Rendering: the scale target

## Demand

- **10⁶ sites, 10⁵ frames, several synced panes, smooth with no GPU** (Chrome
  on SwiftShader, a software rasteriser). *(user, 2026-09-24)*
- Where speed and a complete picture conflict, the complete picture wins (see
  `full-view.md`). *(user, 2026-09-26)*
- A split of N panes costs close to what one pane costs, not N times. *(from
  code)*

## Behaviour

- **Nothing per display frame is O(atoms)** once a scene is large:
  - The playback curve is evaluated on the card from four bound frames, not on
    the CPU (`trajectories.md`).
  - The pose the CPU's readers want is handed over as a thunk and solved only if
    a pick asks for it (`deferred` in `Viewport.tsx`).
  - The fog of a scene over 20,000 atoms is measured from the bricks
    (`Detail.depthRange`), not from the atoms.
- **The one exception is the detail plan of a scene over its floor.** It counts
  the atoms of every brick it draws and writes each drawn row in the scene's
  order, once per new view. It does even that only where it pays at the
  machine's price per quad (`worthFor` in `gl/buried.ts`): a million sites on a
  GPU, or atoms under a pixel, skip counting atoms that bury nothing, and the
  whole scene is drawn.
- **A frame costs what the screen shows, not what the scene holds.**

## Status

- Thinning of visible atoms was removed on 2026-09-26.
- 2026-09-30 (`7c58077`): a notebook pane the page plays
  itself no longer draws or sends a frame packet on each step of the
  playhead, only what the page cannot draw. Since 2026-10-01 a pane sends nothing:
  every pane runs in the split's document (`spec/split/panes-and-layout.md`).

## Python preparation

Preparing topology, declined contacts and coordination polyhedra may batch
neighbor queries, cache element-pair cutoffs and replace temporary objects with
packed arrays. These changes preserve the existing bonding thresholds, guest
exclusions, periodic images, traversal-derived assembly shifts, contact
ordering, hull inputs, face ordering and failure behavior.

No performance change silently disables a layer or changes a scientific
setting. Scaling measurements state the enabled features and separate
numerical search cost, document construction cost and serialization cost.

## Where it lives

- `web/src/viewer/gl/` (`detail.ts`, `buried.ts`, `budget.ts`, `positions.ts`).

## Checks

A renderer change runs all of these, before and after, alternately and at least
twice:

- `web/scripts/picture-diff.mjs`: the picture did not change.
- `web/scripts/refine.test.mjs`: catches fractional refinement slices.
- `web/scripts/raster.bench.mjs`, `million.bench.mjs`, `detail.bench.mjs` (the
  plan at a million sites), `split-drag.bench.mjs` (check the page is
  `storage=packed` first; a stale documents page once faked a regression).
- A shared-canvas check reads the page screenshot with a dark pane, never only
  the canvas.
