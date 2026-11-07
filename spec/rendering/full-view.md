# Rendering: what a frame may leave out

## Demand

- **While a structure turns, an atom may be left undrawn only if**
  1. it is buried under a set number of opaque atoms, or
  2. it is outside the view.

  **Every other atom is drawn in full, with its bonds. Speed is never bought in
  a way the viewer can see.** *(user, 2026-09-26)*
- **An atom or bond too small to see is not drawn.** "dont display bonds if
  they are too small", then "This also applies to atoms. Dont draw if its too
  small" *(user, 2026-10-20)*; confirmed as: an atom or bond whose drawn radius
  is under 0.5 device pixels is not drawn, at rest and while moving alike; an
  exported still applies the rule at its own resolution, so a large export
  keeps what a small screen drops ("Do it", user, 2026-10-20).
- **An atom too small to draw keeps its colour.** "at this scale the red r gone
  see if we can avoid this. no detail is fine but try to have the color"
  *(user, 2026-10-21, of a zoomed-out 1.1 × 10⁶-site ALF, where the O and H
  atoms fell under the size rule and the picture lost its red)*. Decided as a
  coverage colour pass *(user, 2026-10-21)*:
  - an atom under the size rule is not drawn as an atom; its colour goes into
    the pixels it covers, weighted by its projected area, and depth-aware, so
    an atom hidden behind a nearer surface tints nothing;
  - no atom is enlarged, and nothing is drawn as a fat dot;
  - as the view zooms in and an atom crosses the rule, its coverage hands over
    smoothly to the drawn atom, with no popping;
  - exports stay exact.
- The canvas density is not lowered during a drag. *(user, 2026-09-26)*
- Multisample antialiasing stays on. *(user, 2026-09-26)*
- **For scenes of 10⁷ atoms and more, the on-screen picture may approximate**
  *(user, 2026-10-21, for the 10⁷-atom design; not built yet, so today's
  renderer still follows the rules above)*. The user: "we dont need to display
  atoms in full, and we dont even need for float 32 consider use e.g. float 16
  if its visually similar and scientific"; on the bound, "pixel acceptable. we
  are only talking about rendering. for actual scientific work we use raw
  data."
  - What may approximate:
    - positions quantised (16 bits or fewer per tile);
    - atoms of a pixel or less drawn as points, the colour of those under the
      size rule carried by the coverage pass;
    - distant tiles drawn coarser;
    - lighter drawing while the view moves or plays.
  - The bound: an atom's position on screen is within one device pixel of the
    exact picture. Approximation is checked against the exact rendering of
    fixed scenes by a pixel-difference test, so nothing visibly vanishes or
    jumps: the failure of 2026-09-26 that set the first rule above.
  - Always exact:
    - exported pictures (Save PNG, Python stills, figures), rendered once in
      full detail;
    - picked atoms, measurements, copied coordinates, Python's data and saved
      scene files, which come from the raw data.
- **The points path: where the approximation begins, and what it may do.**
  *(decided under the user's delegation, 2026-10-23: "make decisions urself";
  the target is 30 frames a second, GPU p95 ≤ 33 ms, at 10⁷ sites on the user's
  laptop)* The mechanics are in `webgpu.md`, "The points path".
  - *The threshold.* A lone viewer's scene of `POINTS_FROM_SITES`
    (2,000,000) sites or more is drawn through the points path, within the
    10⁷ relaxed rule above. Below it the rules above hold unchanged. A scene under it never changes path.
  - *One sample a pixel.* An atom the size rule draws whose radius is at most
    `POINT_PX` (1.25) device pixels at its depth is a point: at every pixel
    whose centre its sphere covers, the hit of the ray through that centre, at
    the exact f32 position, shaded as its quad's fragment would be. The nearest
    point owns the pixel and writes its colour and depth to all of the pixel's
    samples: such an atom's silhouette is not antialiased. A larger atom, and
    every other mesh, keeps today's four samples a pixel. The picture stays the
    same while the view moves.
  - *Coverage.* An atom under the size rule is not drawn; the nearest one
    standing in front of what a pixel shows lays its colour over it at the
    opacity of its projected area (`π r²`, at most `π / 4`), lit by the mean of
    the Lambert term over its disc, as the coverage pass does. One such point a
    pixel, the nearest, not a chain blended in draw order:
    `__CAVITAS_COVERAGE__ = false` leaves it out, as it does the WebGL pass.
  - *Exports.* A still, a tiled still and Save PNG of a points scene are drawn
    by the points path at the picture's own resolution, never by building the
    WebGL scene: that scene does not fit. The size rule and
    `POINT_PX` are measured in the picture's pixels, so a large export draws as
    antialiased quads the atoms the screen drew as points; positions are the
    page's f32 columns, unquantised, so every atom stands where the exact path
    puts it, and an export differs from today's exact still only on the
    silhouettes of atoms of 1.25 px radius or less in the export's own pixels
    (measured in `webgpu.md`). A picture the points path refuses is refused by
    name rather than built the old way.
  - *Bonds.* A bond under the size rule stays hidden. One at or over it is a
    stick drawn from the bond columns (`webgpu.md`), the size rule judged on
    the stick's radius as today.
  - *Played runs.* A run streamed and packed in a worker plays through the points path from its packed frames
    (`webgpu.md`); an export of a played frame draws them packed, within half a 65535th of a tile's span of the
    floats (0.084 mÅ on M2), not from the floats. *(decided under the user's delegation, 2026-10-23)*
  - *What it never does:* quantise a still scene's positions, draw a tile coarser, enlarge an
    atom, or leave out anything but what is out of view or under the size
    rule.

## Behaviour

- `gl/detail.ts` groups the atoms into 8 Å bricks. For a scene over its budget,
  each brick is drawn fully or not at all. It is left out only when:
  - it is outside the frustum, or
  - it is buried: every 8 px cell touched by the rectangle its box covers already holds
    `BURIED` (4) opaque atoms wholly in front of it, each covering the entire clipped cell
    (`gl/buried.ts`, `burial-coverage.md`). A covered centre alone proves nothing. The count
    runs front to back over the atoms actually drawn, so a channel seen end on
    shows what stands at its far end.
- **The size rule** (`HIDDEN_PIXELS` = 0.5, `gl/primitives.ts`). An atom's
  shader compares its own radius, a bond's the group's bond radius (so the lanes
  of a double bond go with it), against 0.5 device pixels at its depth (at the
  bond's nearer end under perspective); one under it draws no quad, so neither
  its outline nor its mark. Under an orthographic camera a whole mesh is left
  out when its largest radius is under the rule, which spares the GPU its
  vertices too. An atom under the rule buries nothing (`gl/detail.ts`). The rule
  is the same for every draw, so a moving frame is still the resting one, and a
  tiled still measures pixels in the full picture.
- **The coverage pass** (`gl/coverage.ts`) carries the colour of every atom the
  size rule leaves undrawn; bonds under the rule stay undrawn, since the demand
  names atoms. *(the design below was decided by the implementing agent from the
  measurements given, 2026-10-21)*
  - Such an atom is one point of one device pixel at its centre, at an opacity
    of its projected area, `π r²` for `r` device pixels of radius (at most
    `π / 4`, what the drawn atom covers at the rule), times its own and its
    group's opacity. Its colour is lit by the mean of the Lambert term over the
    disc a sphere presents (the Lambert sphere's phase law), then fogged at its
    near surface and veiled, as the atom's own fragments are; a mixed site's
    sectors are averaged by their shares.
  - It is drawn after every opaque atom and stick, depth-tested against them at
    its sphere's near surface on the ray through its centre, and it writes that
    depth: whatever stands nearer hides it, and a point drawn after it and
    farther behind in its pixel tints nothing there. Points are drawn largest
    atom first: the largest is the next to be drawn as an atom, and an atom is
    drawn before every point. Smallest first, a carbon's point lay over the
    oxygens wherever it stood, and the picture jumped when carbon crossed the
    rule.
  - Measured against the exact picture (the rule off, drawn at four times the
    density and box-filtered) on the 1.1 × 10⁶-site ALF at 1.12 px/Å without
    sticks: turned off its axes, the mean error a pixel channel is 11.15 levels
    without the pass and 4.23 with it, and O-red is 0 %, 57 % and 65 % (exact)
    of the covered pixels; seen down a cell axis, 63 % against 61 %. Writing no
    depth gave 85 % and 51 %.
  - Seen down a lattice axis, atoms standing exactly one behind another in a
    column each lay down their colour, where in the exact picture the front one
    hides the rest: such a view comes out brighter than the exact one (mean red
    level 6.7 against 2.9), with its hue right. The pass assumes the atoms
    sharing a pixel stand at different places within it.
  - A frame draws only the rows that can be under the rule: each group's rows
    are listed by radius, and the range drawn is those under the rule at the
    deepest atom (under perspective, the bricks' depth range). A group with none
    draws no coverage at all, so a scene with no atom under the rule draws as it
    did before the pass.
  - The detail plan does not choose its rows: it draws every one of them, moving
    or at rest, so a moving frame is still the resting one; a coverage point
    buries nothing.
  - **An exported picture carries the pass**, measured at the picture's own
    resolution as the size rule is, so a still is what the screen showed at the
    still's size: a large export draws as atoms what the screen covered, and
    whatever it still leaves under the rule keeps its colour. Every atom at or
    over the rule is drawn exactly as without the pass.
  - `window.__CAVITAS_COVERAGE__ = false`, read once at boot, leaves the pass
    out: for a benchmark only.
- A translucent or stacked group hides nothing.
- **A moving frame is pixel for pixel the resting one wherever it draws.** The
  drawn rows keep the whole scene's order.
- **A plan is kept while the camera is still** (`gl/detail.ts`). It is made
  again when the camera, the canvas or the meshes drawn change, when it left a
  brick out as buried (the atoms in front have moved), or, for a plan that left
  bricks out by the frustum, when a brick's box has moved by more than a
  quarter of the margin its frustum test was grown by. That margin, `MOTION`
  (4 Å), is given only to a plan made while the atoms move: one made at rest
  culls exactly. A plan that draws every row is kept whatever the atoms do.
  Drawing a brick more than needed draws the same picture, so a kept plan's
  frame is the one a plan made again would draw. A plan made again that draws
  the very bricks the lists on the card were written for does not write them
  again. `window.__CAVITAS_CHECK_PLAN__` (read once at boot) makes the plan
  again exactly at every frame a kept one would have drawn, draws that, and
  counts any brick it shows that the kept plan did not draw
  (`playbackReport().planMisses`). *(coordinator, 2026-10-23)*
- The budget (`gl/budget.ts`) decides only whether a scene is planned at all.
  Under its `floor` (what one frame holds at the machine's price per quad), the scene is drawn whole
  with no CPU work. A slow frame lowers the floor only on the second slow gap in
  a row.
- At rest, `gl/refine.ts` draws the whole scene in budget slices into a
  multisampled target. It slices in whole rows (`Math.floor` of a learned,
  fractional budget).
- **A draw that an export reads back is `draw(true)`** (`Viewer.pngURI` does
  it). A plain `draw()` may be budgeted.

## Never

- Level of detail, point sprites, splats, budget cut-offs, or dynamic
  resolution to win frame rate (the size rule above is not one: it depends on
  size on the output, never on motion or frame rate). They made bricks of a 3×3×3 ALF band visibly
  vanish while it turned, and bought no time, since that frame was paid in
  pixels rather than primitives. A splat that draws exactly the samples, depth
  and shade the atom's quad would draw is not one of these: it changes how a
  picture is made, not what it shows, and is held to the same pictures
  (`spec/rendering/webgpu.md`, the splat path; `gpu-splat.mjs`). *(decided
  2026-10-23 under the user's delegation: "make decisions urself")* Past
  `POINTS_FROM_SITES` the points path above draws small atoms at one sample a
  pixel under the 10⁷ rule; it never thins, coarsens or skips what shows.
- Judging a speed change by frame rate alone. It must also leave the picture
  unchanged (`picture-diff.mjs`).
- An atom under the size rule enlarged, or drawn as a dot wider than one device
  pixel, to keep its colour *(user, 2026-10-21)*.

## Status

- WebGPU does not draw the coverage pass yet: a frame with an atom under the
  rule is refused by name to WebGL (`spec/rendering/webgpu.md`).
- The lists are now kept as one bit a row between plans (`gl/row-bits.ts`):
  only the rows of bricks whose level changed are flipped, through an index
  of rows by brick made once, and the list is read off the set bits in the
  whole scene's order; a plan changing more than a quarter of the rows sets
  them again in one walk. Checked while M2 plays, whole and zoomed in: 0
  bricks missed. `refine.test.mjs` draws as main does (19,242 of 19,242
  vertices fitted, 19,240 close, 0 pixels differ).
- M2 seen whole (2026-10-23, `playbackReport().plans`): playing, and still
  while the camera turns, every plan draws every row, none counting atoms:
  `worthFor` finds burying would not repay the count. So a WebGL frame of M2,
  playing or still, draws the whole scene, and there is no burial to keep
  while playing.
- Positions quantised to 16 bits a tile are in use for a fetched run composed
  in a worker, from 2026-10-22 (`frame-composer.md`): at most half a tile's
  step off, 0.084 mÅ on M2, and drawn from the floats where a device pixel is
  finer than that and in every exported picture. Measured against the exact
  frame at 320 × 200, 0 pixels differ.

## Where it lives

- `web/src/viewer/gl/detail.ts`, `buried.ts`, `budget.ts`, `refine.ts`,
  `coverage.ts`, `row-bits.ts`.

## Checks

- `web/scripts/refine.test.mjs`: the moving frame equals the resting one, and
  the slices are whole rows.
- `web/scripts/picture-diff.mjs` before and after.
- `web/scripts/row-bits.test.ts`: the kept bits list exactly the drawn
  bricks' rows, ascending, whether a plan flips a few bricks or walks them all.
- `web/scripts/detail-kept.test.ts`: a plan that culled by the frustum is kept
  while the atoms move under a quarter of its margin, made again past it or
  when the camera moves, and its lists are not written again for the same
  bricks; `__CAVITAS_CHECK_PLAN__` on a played run counts the bricks a kept
  plan missed (0 on M2, whole and zoomed).
- `web/scripts/coverage.test.mjs`: with atoms under the rule O-red comes back,
  on the screen and in an export; an atom crossing the rule moves the colour of
  8-pixel blocks no more than 2.5 ordinary zoom steps do, where without the pass
  it moves more; a scene with nothing under the rule draws no coverage; a
  moving frame is the resting one. `web/scripts/coverage.test.ts`: the list and
  the range drawn.
