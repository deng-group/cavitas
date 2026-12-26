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
- Multisample antialiasing stays on. *(user, 2026-09-26)* Where WebGPU draws, it is WebGPU's frame that is multisampled;
  the hidden WebGL canvas under it is made without multisampling (`gpu/backend-choice.ts` `webGlMultisampled`,
  `window.__CAVITAS_WEBGL_MSAA__ = true` keeps the 4x canvas). What WebGL then draws itself, a browser with no card for
  WebGPU, a frame WebGPU refuses, an export, goes through a target of four samples (`gl/target-copy.ts`) and is to the
  pixel what a multisampled canvas shows; the target is given back when WebGPU draws again. The frame that stands
  only until the rows are on WebGPU's card is drawn at the canvas's one sample: a target for one frame
  is memory the driver does not give back whole.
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

- **Where the 2026-11-20 goal overrides the rule that speed is never bought visibly.** The user, 2026-11-20: "all
  features enabled at million object level to have a near 60 fps" on "a random pc", by approximation where needed,
  and "it should still look good"; under the user's blanket permission for that goal, these changes the viewer can
  see were decided:
  - a repeated marker's border and fill drawn as one quad (`webgpu.md`, "Marker pairs"): overlapping markers'
    layers change order;
  - the translucent periodic copies drawn as one layer at their opacity (`webgpu.md`, "One-layer copies"): only the
    nearest copy surface shows through, where the layers behind it showed too. Behind a boot switch, off by default:
    it costs a fast card time, and becomes the default only if it saves a fifth or more of the frame on a weak one.
    On the weak card it was measured on it cost more, so it stays off.
  - **The frame-cost governor** (`gl/governor.ts`):
    - it acts only where the backend measures what a frame costs the card (WebGPU: submission to completion, work
      queued before it included), and only once that cost is over its budget (18 ms until 2026-11-29; since then 14 ms
      held by the integral law of `md60.md`, which the coordinator adopted under the user's delegation), so a card that
      keeps up never sees it;
    - while the view moves or plays, the WebGPU frame is drawn at a share of its canvas's width and height (1, 0.85,
      0.7, 0.6, 0.5, 0.42, 0.35; under 0.35 only the last-resort shares 0.30 and 0.25, after the law has asked for less
      than the floor for four windows, `md60.md` 2026-11-29), upscaled to the canvas, at one sample a pixel and culled
      as a whole frame is (`md60.md`, 2026-11-29); the floor and the
      one sample were made the defaults on 2026-11-20 under the user's permission, as together they nearly doubled a weak
      card's frame rate on a large repeat with everything on;
    - the step down goes as far as the measured cost asks (since 2026-11-29 the cost read as affine in the area drawn,
      `gl/governor-model.ts`; before, as proportional to it), and a frame over 72 ms
      goes to the floor at once, even at a motion's first draw (a weak card taking seconds a frame of a density repeat
      never reached the three frames a decision waits for), except the draw that brings the view to rest, which is
      whole whatever the last frame cost; since 2026-11-29 a step makes no surface (`md60.md`) and a motion steps back up
      one share once the law and the affine model both leave a tenth of the area to spare there for two windows (before
      2026-11-29: the cost predicted there under 12 ms), with hysteresis (`gl/governor.ts` `climb`);
      `__CAVITAS_GOVERNOR_UP__ = false` keeps the least share reached, as before;
    - after the last moving draw, by 150 ms or two frame costs if that is longer, the frame is drawn at full density,
      and that picture is the exact one; a pause of 100 ms or three frame costs between moving draws drops the costs
      measured before it but keeps the share (2026-11-29: going whole after each pause made a slow card's 90 to 110 ms
      frames);
    - a rest does not forget the share: the next motion starts at the share the last one settled on, with its cost
      model, and the first two moving draws after a rest are not judged on the resting picture's cost (2026-12-07,
      user: "when rotating the structure, the frame rate would jump. avoid this"; starting each drag whole and stepping
      down again after a window was a burst of slow frames at the start of every drag, 19 slow frames in six two-second
      strokes on a card whose whole frame costs 30 ms, against 1 after, in `scripts/governor.test.ts`'s stroke model);
      the first motion of a scene is judged at once on the whole frame drawn before it, rather than drawn whole for a
      window;
    - an exact draw (a still, an export, a tile, a Python picture, a check) is always at full density;
    - a second after a scene's first whole frame, one frame at the floor share is drawn and the whole frame again in
      the same task, so the card compiles the smaller frame's pipelines before the first drag rather than in it (a weak
      card stalled for seconds on its first drag); the screen shows only the whole frame, and a density leaves that
      smaller frame, which only makes its pipelines: its march at rest is neither begun again nor cut short. The
      warming frame's targets are its own small ones, given back by the frame after it
      (`__CAVITAS_WARM__ = false` leaves it out, for checks);
    - only the 3D scene's canvas is drawn smaller: the page, the panel, text, labels drawn over the canvas and the
      widgets are not; neither canvas is resized for it (the WebGPU canvas since 2026-11-29), which would cost the page
      tens of milliseconds a step;
    - **Scene › Lower resolution while moving** (`adaptiveResolution`, Python `adaptive_resolution`, off by default, kept per machine) decides whether the governor acts for a viewer: off, every frame, moving or playing, is drawn at full density with its full samples *(user, 2026-12-15: "when there are not so many stuff to render, it still gets very blurry ... there should be a setting for us to choose if to enable the blur"; off by default since user, 2026-12-21: "its resolution do not decrease during rotation by default")*;
    - `window.__CAVITAS_GOVERNOR__ = false`, read once at boot, keeps every frame at full density; a share between 0
      and 1 draws every moving frame at that share, for checks on a card the governor would leave alone;
    - `__CAVITAS_GOVERNOR_FLOOR__` (a share up to 0.5) sets another floor, and `__CAVITAS_MOVING_SAMPLES__ = 4` keeps four
      samples; one sample culls as four do, and a frame with a points scene or splats keeps its samples. The samples are
      the viewer's own (`samples`, `restingSamples` in `gpu/drawer-context.ts`), never the page's: viewers share a device,
      and one drawn without antialiasing (`figure/picture.md`) or in motion changes no other.
  - **Far periodic copies drawn lighter while moving** (`webgpu.md`): only while the governor draws a frame smaller and
    only beyond the home cell's neighbours; there bonds, markers, atom contours, arrows, coordination hulls and the cell
    wire frame are not drawn, and atoms only from 1.5 drawn pixels of radius (decided 2026-11-20, widening its first limit of bonds under a pixel and
    markers without their border); at rest they are drawn in full again.

  Every other rule above stands.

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
  drawn rows keep the whole scene's order. Over 20,000 atoms the fog alone sets
  an exact draw apart from the frame on screen, whose band is measured from the
  brick boxes (`md60.md`).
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
- **Far cells as one volume** (`viewer/far-cells.ts`, `viewer/far-cells-mesh.ts`, `gpu/far-volume.ts`). On a WebGPU
  frame drawn smaller while the view moves, where the far copies (beyond the cell under study's neighbours) are thinned,
  the colour they carry is given back by one march through a periodic medium baked from the cell under study: 8^3
  voxels of its fractional box, twice. The solid half holds the atoms and the shown part of each stick; the see-through
  half holds the cavity markers, the region or channel walls (the label grid's faces, counted at two thirds for the
  staircase they trace, crossed entering and leaving as the region shader draws both, at 0.7 of their colour under the
  soft light, a region's far side mixed with white as that shader mixes it) and the coordination polyhedra's faces. A
  third, overlay half holds the density's surfaces (their triangles, crossed both ways at the copies' strength and at a
  share matched to the resting picture), laid over the rest as the density is, crossed to the opaque depth. While
  moving, the density is marched for the cell under study alone, and the overlay gives every other cell's, the cell
  under study's neighbours included (it is drawn before the translucent items, so a cavity's label stands over a
  neighbour's density while the view moves). Each voxel holds an extinction per angstrom and the
  colour of what stops a ray there: a body of surface area $S$ in a volume $V$ is met at the rate $S/4V$ per unit length
  over all directions (Cauchy's formula), so an atom adds $\pi r^2 \alpha$, a stick $\pi \rho l \alpha / 2$, and
  each body is spread over the eight voxels around it. Every pixel walks the medium through the block the far copies
  fill, past the near 3 x 3 x 3, front to back, one voxel a step, as the copies are drawn at rest (one layer: the
  nearest surface writes its depth): the first solid a ray meets shows at the copies' opacity and hides what is behind
  it, and the see-through in front of it lies over it, each fogged at its depth, until 97 % of rays have met a solid
  or the opaque depth is reached. A solid's colour is taken at half its own, the share a far body a few pixels across
  reads at in the resting picture (matched to it, not derived). Each cavity's boundary images are baked as the cells
  draw them. The march runs at half the frame's resolution, a ray through each 2 x 2 pixels stopped at the nearest of
  their opaque depths, and is laid over the picture with its four nearest values blended. It is drawn after the opaque
  items and before the translucent ones. Its cost follows the pixels drawn, not the copies. At rest, in every exact draw, and with `__CAVITAS_FAR_VOLUME__ = false`, it
  draws nothing. The far cells are baked again whenever the cavities or the polyhedra are drawn again. *(user,
  2026-11-20: "the goal is to have all features enabled at million object level to have a near 60 fps"; the moving
  picture had gone grey where the far copies were thinned; references: L. A. Santaló, *Integral Geometry and Geometric
  Probability*, 2004, for the mean chord and projected area; N. Max, "Optical models for direct volume rendering",
  IEEE TVCG 1(2), 1995, https://doi.org/10.1109/2945.468400, for the extinction march)*
- **Near rows alone while the far volume stands in** (`gpu/near-rows.ts`). Drawn whole, every far copy's row still
  runs the vertex stage only to be left out by `farCopy`. While the far volume marches and every far atom is drawn under
  1.5 pixels of radius at the block's point nearest the eye, the copies' atoms and sticks and the cavity markers are
  drawn only from their rows within two cells of the cell under study: listed once on the card by a compute pass (a
  row's cell does not move with the camera, and rows leave the page once uploaded), with the draw's arguments and the
  rows' largest radius read back once. `farCopy` still decides each listed row, so the picture is the whole draw's.
  A coordination hull mesh keeps each drawn cell's vertex range, and only the ranges of cells within two of home are
  drawn; a far triangle that remains, and the cell's wire frame in a far copy, are left in the vertex stage, before a
  pixel. A marker pair drawn from
  a list needs a ninth storage buffer in its vertex stage, asked of the device where the adapter has it; without it the
  markers are drawn whole. `__CAVITAS_NEAR_ROWS__ = false` draws every row. *(user, 2026-11-20, as above)*
- **Density moves at one sample, its pyramid of cells cut short** (`gpu/density.ts`, `gpu/density-rect.ts`). The density
  layer's pipelines are made for the samples of the frame they are drawn in, so a moving frame with density drawn smaller
  is drawn at one sample like any other, and the far volume and near rows serve it too. The rectangle the density is
  drawn in is projected from the corner cells of the drawn block alone, whose hull is the hull of every drawn cell's.
  *(user, 2026-11-20, as above)*
- **A surface on screen never goes out for the next one** (`gpu/density.ts`). While the scene moves (it changed less than
  250 ms ago: a run playing, a camera turning, a slider dragged) a density and a layer's field surface are marched whole in
  every frame, at the share the governor asks for. So is a change of what is drawn in a scene at rest, a jump of frames or a
  new surface: the atoms and the surface are shown in one frame. A scene at rest seen from elsewhere is marched in bands
  (below) over the last finished surface, which shows in the rows still to come, stretched where the frame's size has
  changed; after a picture, whose march takes its place, the next is whole. Only a scene's very first surface fills in from nothing. The last
  surface's targets are let go once the next is whole.
- **A resting density marched in bands** (`gpu/density.ts`, `gpu/surface-engine.ts` accumulate rows). A frame on screen
  at full size marches the density's surfaces one band of rows a frame, each band sized so its frame takes about 16 ms
  on the card (the first a thirty-second of the rows; each next one between a quarter and four times the last, as a band
  is timed a frame late), and asks for the next frame until the march is whole. The frame that draws the scene keeps a
  copy of it, resolved before the density is laid over it, and each band after it is drawn alone over that copy
  (`replay`, asked for with `bandOnly`): the scene is not drawn again for each band, which on a small card costs as much
  as the march it spreads out. Bands drawn alone may be as thin as 4 rows; bands that draw the scene (a card that keeps no
  copy, at one sample a pixel) are never more than 48, so a scene that alone takes a frame's time still fills in. A
  scene that changes is drawn by its own frame, which keeps the copy again. A band frame's cost reaches the frame-cost
  governor like any frame's: kept from it, a motion's first frame, drawn whole and so banded, left the governor no cost
  to step down on; the draw that brings the view to rest is whole whatever the cost, and the
  bands after it are drawn without the governor. A band drawn alone is no frame's cost: read as one, its fraction of a
  frame started the next motion whole on a slow card. It waits until its display frame's callbacks have run, so a motion
  that begins in that frame draws first, and the band, its march given up, draws nothing instead of the scene a second time.
- **How a card is judged slow.** The first band of a march is never judged: it carries the pipelines and uploads its
  state needed. A band is timed from when the work submitted ahead of it is done, so a card still busy with earlier
  frames, or a page still loading, does not read as slow; where the card reports both at once (Metal polls them
  together), from when it was encoded. A band drawn alone costs the march alone, so two in a row whose rows put the whole
  march past 500 ms mark the card slow. Where bands draw the scene, once they are cut as fine as they go (48) the
  fastest of at least two taking 2.5 times the aim marks it slow (whatever else shares the card only adds time), and
  four times ends the bands, the rest of the march done in the next frame. Only a scene with far cells
  (`view.farLattice`) is marked slow. `window.__CAVITAS_SLOW_DENSITY__ = true` at boot starts a card slow, for checks.
- **A slow card's rest: rough, then whole.** A slow card's first march at rest marches the cell under study and its
  neighbours (cells -1 to 1 along each axis) and reads every cell beyond from the far volume's baked medium, its overlay
  half at 0.35 of its extinction (matched by mean colour to the whole march's picture), one voxel a step, and is laid
  whole in one frame. The medium averages each cell, so this picture is not the whole march's: it shows each cell's
  pattern where the whole march shows the surfaces lined up through the depth of the repeat. The whole march then
  follows in bands drawn alone, each laid over the rough picture's rows not yet marched again, so the picture ends as
  the whole march's. A band drawn alone is laid over resolved pixels, so the screen may round a pixel on an edge one
  level from the picture. A frame of one sample a pixel at rest (`antialias=False`) keeps no copy to lay those bands
  over, so there the whole march is done in bands from the start.
- The finished picture is the whole march's on every card. A picture, an export or a check (`progressive` false)
  marches whole in its frame, asked for mid-march or over a rough picture alike, and so is the same whenever it is
  taken. The screen's picture is not at rest until its march is whole (`Renderer.drawnWhole`), which
  `window.cavitas.settled()` waits for. A heavy density no longer holds the card for one long frame
  (seconds on a small card at a large repeat). *(user, 2026-11-20, as above)*
- **Regions near home while moving** (`gpu/regions.ts`). On a frame drawn smaller, the region march and its surface
  are bounded to the near 3 x 3 x 3 (cells -1 to 1 along each axis), and the far regions' colour comes from the far
  volume's walls; the cells' opacities are still looked up from the drawn block's own first corner. *(user, 2026-11-20,
  as above)*

## Never

- Level of detail, point sprites, splats, budget cut-offs, or dynamic
  resolution to win frame rate (superseded for the million-atom MD goal by `md60.md`, *user, 2026-11-29: "allow
  simplification"*), except the frame-cost governor and the lighter far copies while moving that the
  user's 2026-11-20 goal allows, within the limits under Demand (the size rule above is not one: it depends on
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

- WebGPU draws the coverage pass (`gpu/coverage.ts`, 2026-11-20): the same points, test, colour, alpha and near-surface
  depth as `gl/coverage.ts`, from the coverage mesh's own list and draw range, its depth in WebGPU's own scale. Before,
  a frame with an atom under the rule went to WebGL whole, so a zoomed-out million-atom view had none of the WebGPU
  path. A mixed site's coverage is still refused by name to WebGL. On the
  963,144-atom block at zoom 0.6 its picture differs from WebGL's by 0.8 of a level on average, under the 2.1 levels the
  two backends differ by where no atom is under the rule.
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

- `web/scripts/density-rest.check.mjs`: a density on a page just opened, taken at once, mid-march and at rest, is what it
  is seconds later and after a turn, in bands, on a card marked slow and without antialiasing.
- `web/scripts/antialias.check.mjs`: a WebGL fallback's picture is the multisampled canvas's to the pixel.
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
