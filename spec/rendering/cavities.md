# Rendering: cavity markers

## Demand

- The cavities of a large supercell (512 in an ALF 4×4×4) are drawn and played
  without slowing the frame. *(from code)*
- A followed sequence's cavities move with the atoms. *(from code)*
- In a notebook split, a followed sequence's markers and badges must move with
  the atoms in the same frame, not a frame later. *(user, 2026-09-30:
  "optimize these from first principle and build them into the rendering
  engine level optimization")*
- In a sequence whose framework moves, once any frame's cavities are searched,
  every frame's own cavities are searched, so the markers change with the
  frames. This holds for a pressed Find cavities as well as for Auto search,
  and the per-frame searches run in parallel processes, also from a plain
  script. *(user, 2026-10-14: "as long as one frame has its cavity searched,
  all other frames need to search their individual cavities"; "make it
  efficient for the circles to calc and try not introduce crashes")*

- **One cavity, one mark.** *(user, 2026-10-30: "keep the original sphere mode, with one edition: one cavity one
  sphere"; "design cavity app so there is a switch")* Sphere mode draws each cavity once, as its largest sphere,
  however many clearance maxima it holds. Region mode draws each cavity as the region of space it owns, of any
  shape. A setting switches between them. A sequence draws each frame's spheres one per cavity, and in region mode
  each frame's own regions, changing as the frames play. *(user, 2026-10-30: "when md plays, filled cavity shape
  need to change as well")*

- **The line between two regions is smooth, not the grid's staircase.** *(user, 2026-11-06, on SIFSIX-bpmh-Zn's
  regions with stepped borders and outlines: "this also looks too messy can u improve the smoothing?")* Each point
  takes the region the eight grid cells around it vote for, weighted by nearness and by how much of its own
  neighbourhood each cell's region holds (`web/src/viewer/gl/region-layer.ts`, `fieldOf` and `smoothLabel`); the
  colour and the outline follow that line. The march itself still reads one cell, so drawing costs no more.
- **One fast search for spheres and regions, at a chosen accuracy.** *(user, 2026-10-30: "spehre and filling should
  share one cavity detection mechanism and it should be made fast ... filling type cavity display dont need that
  accurate detection"; "we can adjust the speed for detection with a accuracy setting. in view the accuracy can be
  made low"; "all filling display can be made cached")* `low` (the viewer's default), `medium` and `exact` use one continuous cavity network, with sampled regions. Every frame searched is
  kept, in the session and in the page, so playing and switching modes search nothing.
- **Regions drawn without artefacts, and smoothly.** *(user, 2026-10-30: "further objects sometimes get displayed to
  the front"; "its slow and laggy when played in animation")* Only the nearest surface shows; a frame between two
  frames is drawn between their regions, so a region grows, shrinks, splits and closes as the atoms move. *(user:
  "cavity might split or disappear which also need smooth animation")*
- **A cavity comes and goes by fading, sphere and region alike.** *(user, 2026-11-06: "Turn both fill and sphere
  cavity in and out animation as simple fade"; it replaced the morph in and out of 2026-10-30.)* A set of spheres or regions that
  arrives (a search's answer) fades in over the marker transition, and the set it replaces fades out. In a played
  sequence, a cavity that opens or closes between two frames keeps its own size (a sphere) or shape (a region) through
  that step and only its opacity changes; a split's or a merge's parts still travel from or into the cavity they share.
- **Channels: the regions turned inside out.** *(user, 2026-11-07: "add a new feature, that is, we display the
  channel (like the reverse of cavity so that the channel or cavity bit is empty and in this case we dont show tags)";
  "in this case the cavity list should be remvoed and add one more setting called channel mesh color")* A third cavity
  mode, `channels`, draws the same regions with the region layer's inside test reversed: the cell is a solid wherever no
  region is, in one colour (`channelWallColor`) at the fill's opacity, so each cavity is an empty channel through it.
  The cell box's faces show the solid cut open, lighter; the walls are lit by the field's gradient turned outward from
  the solid. No cavity is a mark of its own there: no sphere, no badge, and the Cavities tab drops the list, the colour
  and the tag settings. Every region is cut, whatever was hidden in the list before the switch.
- **Regions and channels are outlined as a drawing outlines a 3-D shape.** *(user, 2026-11-07: "in cavity modes both
  channel and region need an outline option to show 3D to 2D outline for clearer edges"; design confirmed the same
  day: "Yes, spec and build")* The outline of 2026-10-31 (below, one device pixel and a half, inside the shape only,
  in the fill's own opacity) was a hairline on a Retina screen and faint over a light fill; this replaces it.
  - **What is outlined.** Four kinds of edge, each where the picture of the surface breaks: the *silhouette*, where a
    region (or the channels' solid) meets nothing behind it; the *boundary* between two regions; a *fold*, where one
    surface passes behind another of the same region or solid, so its depth jumps on screen; and the *cut edge*,
    where a face the cell box cuts open meets the wall. `regionOutline` is `edges` (all four, the default),
    `silhouette` (silhouette and boundaries only) or `none`.
  - **How it looks.** `regionOutlineWidth` CSS pixels wide (1–8, default 2), the same width on any screen, in a
    split's pane and in a saved picture; centred on the edge, so it reaches outside a silhouette as well as in, with a
    soft last pixel. `regionOutlineColor` is `auto` (the region's own colour, or the wall colour, darkened to 30 % of
    it: `OUTLINE_SHADE` in `web/src/viewer/surface-shading.ts`, read by the WebGL and WebGPU programs alike) or a
    colour. *(2026-12-10: the borders of translucent size-coloured fills were not obvious at 45 %; at 30 % the line
    reads as ink in the region's hue.)* `regionOutlineOpacity` (default 1) is its own, not the fill's, so a light fill keeps a firm line. The
    nearer surface owns an edge: its line is drawn at its depth, so an atom in front hides it and a farther surface
    never draws over a nearer one. It fades in and out with the regions, takes the depth fog, and in a played
    sequence each frame's boundaries cross over the middle of the step as the colour does.
  - **The same settings for both modes,** apart from the sphere rim (`cavityBorderMode` and its width and opacity are
    the spheres' only). `region_outline=`, `region_outline_width=`, `region_outline_color=` and
    `region_outline_opacity=` in Python.
  - **Mechanism** *(from design, 2026-11-07)*: the screen-space edge detection molecular viewers use (ChimeraX's
    silhouettes, Mol*'s outline), after Saito and Takahashi's G-buffer lines. Before the outline is drawn, the regions
    are marched once more, on a layer of their own and with no shading, into a half-float attachment holding at each
    pixel the nearest surface's region number on each frame of the step, its view depth and whether it is wall or cut
    face, and a byte attachment holding the line's colour and fade: 12 bytes a pixel with the depth buffer, made only
    while an outline is drawn and given back when it is turned off (`gl/region-outline.ts`) *(user, 2026-11-07:
    "make it very efficient (both speed and memory")*. A full-screen pass over the regions' box on screen then compares
    each pixel with taps on three rings out to half the width: a hit against a miss is a silhouette, two region
    numbers a boundary, wall against cut face a cut edge, and a depth jump that a plane through the pixel does not
    explain (the second difference across it, so a surface seen at a grazing angle is not lined: ChimeraX's
    `depthJump` artefact) a fold. The four neighbour rays the old outline re-marched at every pixel are gone, so the
    fill pass is cheaper and a wider line costs no more marching.
  - **Measured** on the M1 at 2880 x 1800, the Al formate cell filling the view, median of three interleaved rounds
    (`web/scripts/region-outline.bench.mjs`): regions 15.2 ms a frame without the outline and 27.2 with it (before:
    24.4 and 52.1); channels 19.7 and 30.5 (before: 34.6, and 50 to 64 with the outline). Each hit now looks its region up once, and only
    for the frames the step shows (none in channels), which makes the fill alone a third faster; and outlined, the
    fill starts each ray a few steps short of the surface the buffer holds and stops a ray that meets none.
  - **Status.** On a cut face seen at a grazing angle the fill's edge steps from grid cell to grid cell (the march
    reads the nearest cell's region number), and the line traces those steps; it predates the outline. WebGPU:
    `region-webgpu.md`.
  - **References.** T. Saito and T. Takahashi, "Comprehensible rendering of 3-D shapes", *SIGGRAPH '90*, Comput.
    Graph. 24(4):197–206, doi:10.1145/97880.97901 (lines from depth and normal discontinuities in screen buffers).
    ChimeraX `graphics silhouettes` (width, colour, `depthJump` as a fraction of the scene's depth),
    <https://www.cgl.ucsf.edu/chimerax/docs/user/commands/graphics.html#silhouettes>, and the
    [chimerax-users thread on wide silhouettes](https://plato.cgl.ucsf.edu/pipermail/chimerax-users/2020-May/001103.html).
    Mol*'s `OutlinePass` (`scale` 1–5, depth `threshold`, `color`, `includeTransparent`; `mol-canvas3d/passes/outline`
    since v4, in `postprocessing.ts` before), <https://github.com/molstar/molstar/tree/master/src/mol-canvas3d/passes>. B. Golus, "The Quest for
    Very Wide Outlines" (2020), <https://bgolus.medium.com/the-quest-for-very-wide-outlines-ba82ed442cd9>, on brute-force
    tap cost against width and the jump-flood algorithm beyond about ten pixels, which is why the width stops at 8.
- **Regions and channels drawn as clean, smooth bodies whose shape reads.** *(user, 2026-11-17: "the 3D shader is not
  good looking either, ie, channel is not clear"; on the channels of the aluminium formate cell: "this looks shit. I
  want clean looking ones. make it looks premium")*
  - **A smooth surface.** A large region's surface is the smoothed labels alone. The floor that held every labelled
    point at least 0.6 inside stood each labelled point at a convex step of an oblique wall out of the smoothed surface,
    as a stair one grid cell high; it is kept only for a small region (under 27 cells), which it keeps visible
    (`web/src/viewer/gl/region-fields.ts`, the page's build and the compute passes alike).
  - **Smooth light.** A wall is lit by the field's slope smoothed over the samples around it, which is continuous where
    the march's interpolant is flat pieces with a kink at every grid cell (`cavity-march.md`, "One read a wall"); the
    crease line reads the field through a cubic B-spline (`cubicRead`, `web/src/viewer/surface-shading.ts`), whose slope
    and curvature are continuous too. The march and the surface it finds are unchanged by either.
  - **A wall is darker where it is enclosed, and denser where it turns from the eye.** Five points along the wall's
    outward normal, out to 4 Å, are asked how solid they are, ahead of the picture where that can be
    (`cavity-march.md`); a point outside the displayed block
    or past the cut plane counts as open. An entirely enclosed wall loses 55 % of its light and gains 45 % of the way
    to opaque. A wall seen edge-on gains 60 % of the way to opaque, by the square of how far it turns away, so the body
    is clear where it faces the eye and what stands inside it still shows.
  - **Channels.** The solid cut open by the block shows its own colour, lightened by 12 % (it was lightened by 55 %,
    which on a white ground left it nearly white). Where a ray leaves the solid it meets a tunnel's wall from behind:
    that wall is shaded as a wall, with its enclosure and its rim, not as a lighter far side.
  - **References.** C. Sigg and M. Hadwiger, "Fast third-order texture filtering", *GPU Gems 2* (2005), chapter 20,
    <https://developer.nvidia.com/gpugems/gpugems2/part-iii-high-quality-rendering/chapter-20-fast-third-order-texture-filtering>.
    F. Hernell, P. Ljung and A. Ynnerman, "Local ambient occlusion in direct volume rendering", *IEEE TVCG* 16(4),
    2010, doi:10.1109/TVCG.2009.45 (occlusion read from the volume around a point). Mol*'s `xrayShaded` opacity by
    viewing angle,
    <https://github.com/molstar/molstar/blob/308603c3/src/mol-gl/shader/chunks/common-frag-params.glsl.ts>.
- **A wall is lined where it turns sharply, and the line can be switched off.** *(user, 2026-11-17: "I wish that the
  edge of the openings, like any spot with a larger curvature, can have the dark line as well, and there is an option
  to turn the line on or off")* `regionCrease` (default on; `region_crease=` in Python; Crease lines on the Cavities
  tab, shown while there is an outline) lines the nearest wall along the crest of any rim tighter than a radius of
  about 0.7 Å, in the outline's width, colour and opacity.
  - **Mechanism** *(from design, 2026-11-17)*: the field's second derivative along a direction in the wall's tangent
    plane is that direction's curvature times the field's slope. A few cheap reads give the plane's curvature tensor,
    whose larger principal curvature and its direction follow in closed form, and most walls are seen there to be too
    flat for a line. Near a crease the smooth field is read at five points across it, whose second differences there and
    either side place the crest by a parabola, and the line is drawn within half its width of the crest, with a soft
    last pixel (`surfaceCrease`), in the fill itself: no buffer, and nothing along the march.
  - **Reference.** G. Kindlmann, R. Whitaker, T. Tasdizen and T. Möller, "Curvature-based transfer functions for
    direct volume rendering: methods and applications", *IEEE Visualization 2003*, doi:10.1109/VISUAL.2003.1250414
    (curvature of a level surface from the field's derivatives; ridge and valley lines of controlled thickness).
- **A played step costs the march what a still frame does.** *(user, 2026-11-17: "focus on optimzie the cavity movement
  animation")* Each frame's smoothed inside-ness is made once, one byte a point, zero wherever that frame and its
  neighbours in time draw no region (`smoothed`, `web/src/viewer/gl/region-curves.ts`), and kept for the frames around
  the playhead, so a step forward smooths one new frame and copies three. WebGPU makes the packed step one field a
  picture and marches that; WebGL reads the packed step filtered, one read a sample (`cavity-march.md`). What is drawn
  is tested once a frame, not at a sample, so a frame at rest and the steps either side of it hold the same bytes for it.
- **Shading belongs to the surface engine, not to the cavities.** *(user, 2026-11-17: "consider if this can be applied
  to other shape as well so that the optimization is really on the rendering engine part. which, engine should be a
  primary core of the project")* The smooth read, the enclosure and the crease line are `surface-shading.ts`, in GLSL
  and WGSL from one description; a field surface supplies `surfaceField` and `creaseTensor` for the line, and
  `surfaceSolid` and `surfaceOpen` where its enclosure is read at the hit, and takes them. Regions and channels use them on
  WebGL and WebGPU. Density surfaces do not yet.
  - **Field reads sit in loops.** A shader compiler that expands every function where it is called keeps one copy of
    the field read for each call; twenty-six more calls made the WebGL program too large for a software renderer to
    build. The slope makes its eight reads in one loop and the crease its five in another.
- **The same picture for less work a pixel.** *(user, 2026-11-17: "Now focus on performance boost. Use aggresive
  method. Focus on math and gpu optimization")* What changes is the arithmetic that finds and lights the surface, the
  same on WebGL and WebGPU. What a march reads ahead of itself, and what is approximated for speed, is `cavity-march.md`.
  *(mechanisms from design, 2026-11-17)*
  - **The six-tetrahedron field in two reads, with no sorting** (`tetraRead`, `web/src/viewer/gl/region-sampling.ts`,
    `field`, `web/src/viewer/gpu/shader-region-field.ts`), wherever a point is not read from the cube it stands in. With a point's three offsets in its grid cube ordered largest, middle,
    smallest, its tetrahedron's vertices weigh 1 - largest, largest - middle, middle - smallest and smallest. The first
    two lie along the largest offset's axis from the cube's base corner, the last two along the smallest's into its far
    corner; each pair is one filtered read on that edge, weighing 1 - middle and middle. Largest and smallest are a
    maximum and a minimum, so no sample sorts the offsets or builds the four vertices. The interpolant is the one the
    march had.
  - **The crossing by chords, not halvings** (`gl/region-material.ts`, `traceSurface` in
    `web/src/viewer/gpu/shader-surface.ts`). The march keeps how far past the level each sample is, not only which side.
    The field is a straight line along the ray inside a tetrahedron, so the chord through the last sample outside and
    the first inside lands on the crossing where the two share one; two reads, each replacing the end on its own side,
    close on it where they do not (false position;
    [Press et al., Numerical Recipes, section 9.2](https://numerical.recipes/book.html)). Six halvings read six times to
    come within a sixty-fourth of a step.
  - **A frame with a hidden region is its own field, made on the page** (`drawnField`,
    `web/src/viewer/gl/region-drawn-field.ts`). Inside-ness is smoothed again from the drawn regions' points alone and
    a hidden region's points hold nothing. So no sample tests what is drawn (each used to look four grid points up and
    test each against a bitset), the two-read interpolant and the smooth shading serve every frame, and the wall a
    hidden neighbour leaves is as smooth as any other, where emptying its points one by one left a stair at every grid
    step. One more field's bytes for each of the two held frames, only while a region is hidden.
  - **A ray that meets nothing returns.** After `discard` each program returns at once; whether the rest of a
    discarded fragment's program still runs is otherwise the compiler's choice.
  - **Tried and not kept** *(measured on a GPU; the numbers are kept outside the repository)*: a WebGL program of its
    own for the played step, compiled without the two-frame reads, drew slower than the one program choosing at each
    read; so did nothing else that only rearranged the same reads (vector sums in place of matrix columns, the slope's
    reads in nested loops or one, the march loop left by `break`).
  - **Status.** Open: on WebGL the hit's shading reads cost more than the same arithmetic costs on WebGPU, for a
    reason not found. A wall left by a hidden neighbour is smooth but terraced where the two regions met along grid
    planes, and the crease line follows the terraces.
- **The Cavities tab shows each mode's own settings.** *(user, 2026-11-07: "these only works for spherical cavities.
  hide them when we are using the fill method")* Style, the outline's width and opacity, hiding the marker behind,
  blending and copies across a face are about spheres and show with Spheres only. The fold's header carries two check
  marks, Show (the cavities drawn at all) and Tags (named), reachable with the fold shut *(user: "both the layer ...
  and the cavity tag can have their selection on the foldable. if a switch is too big of a space then use another,
  like check mark")*; Tags is not offered for channels.
- **A followed sequence's spheres, regions and badges move smoothly, at no extra cost a frame.** *(user, 2026-11-06:
  "spherical and fill cavity in md need to be smooth, use technique such as caching, spline, etc, and make it
  efficient so that dont make it too costly"; "Use webgpu technique ... and math for this. Also damped smart tracking
  of cavity labels")*
  - **A sphere follows its cavity's smoothed path, not each frame's search exactly.** Each name's unbroken run of
    frames is fitted once, when the track or Motion damping changes (`web/src/engine/smoother.ts`): one-frame spikes are replaced
    first (below), then a Whittaker smoother fits the centres and radii (a discrete smoothing spline: least squares
    plus `lambda` times the squared second differences, solved in O(n) through its five-band matrix), with Huber
    reweighting so a frame whose widest point hops away counts for little and a lasting move becomes a glide
    with `lambda = (d / (2*pi))^4` for Motion damping `d` frames. A steady drift is kept exactly. The card's curve through four frames runs through the
    smoothed points.
  - **A badge is damped harder than its sphere.** It stands on the same fit with a heavier `lambda`
    (40 times the sphere's penalty), fitted from the same raw path, as a third texel of its lineage on the card,
    so the name drifts calmly over a sphere that turns quickly. Changing Motion damping updates centres, radii
    and label anchors together, including runs drawn as a separate scene per frame. Smooth motion off restores
    raw centres, radii and anchors, bypassing spike cleaning too. Fits and timeline uploads stay outside playback.
  - **A region moves on the atoms' curve.** The inside-ness of the frame before, the step's two frames and the frame
    after are packed in one texture's four channels and weighted as the atoms are, so the surface has no kink at each
    frame; one texture read a march step replaces two. Each point is first smoothed through time (below), and a frame
    at rest is drawn from the same smoothed field, so stopping or starting changes nothing on screen. Its colour and
    outline cross from one frame's to the next's over the middle of the step rather than switching halfway. Where the
    four grids differ in shape, two frames are mixed as before.
  - **A frame's region field is made ahead of the playhead, on the GPU where the browser has WebGPU.** The eight frames
    the playhead reaches next have their fields built by WebGPU compute passes (needle cut, seed, six separable blur
    passes, pack) and read back asynchronously, and otherwise on the page in slices of a few milliseconds
    (`web/src/viewer/gl/region-fields.ts`); the two give the same field byte for byte. A frame reached before its field
    is ready builds it at once, so the picture is never wrong, only late. The next step's packed curve is made while
    the page is idle.
- **Approximations that keep the cavities steady and the cost bounded, and why each is there.** *(user, 2026-11-06:
  "add approximation strategies so that it avoids werid spikes and efficient to run large structures"; "Makesure for
  the technique u use u noye them dowm")* An MD run's searches can find a cavity much wider on one frame than on the
  frames around it, a region present or absent on one frame only, and a cavity's copies across a cell face changing
  from frame to frame, which used to rebuild its markers so they and their badges popped. Every approximation below
  changes only what is drawn: the cavities, their names and the volumes reported for them are the search's.
  - *Spike filter (Hampel)* on each cavity's centre and radius before the path is fitted: within two frames either
    side, a value further than 3 x 1.4826 x the window's median absolute deviation from the window's median is replaced
    by that median (`despike`). A lasting change moves the median with it and stays.
  - *Copies across a face are instances of their own.* Every whole-cell image of a lineage that reaches into the cell
    on some frame is a lineage of its own on the card, present on the frames its sphere reaches into the cell, so a
    cavity drifting across a face fades out on one side and in on the other over a step. Each copy keeps its cavity's
    name, colour, badge text and per-cavity settings. A lineage is built once from its own shape and never rebuilt for
    a frame's copies (`TrackedMarkers.timeline`, `MarkerLayer.place`).
  - *Median-guarded time smoothing of the fill*: each point's inside-ness is (before + 2 m + after) / 4 with m the
    median of the three frames, so a steady or steadily changing point keeps its value and a one-frame blip or hole
    takes its neighbours' (`packedCurve`, `web/src/viewer/gl/region-layer.ts`).
  - *Needles and fins cut from the drawing*: before a frame's field is made, a labelled cell with fewer than 8 of its
    26 neighbours in its own region (a needle has 2, the edge of a one-cell sheet 5, a flat face 17) is drawn empty; a
    region under 27 cells is left whole (`withoutSpikes` on the page, `despike` in the compute pass). The volume
    reported for a region is the search's, uncut.
  - *Coarser drawing for large structures*: a frame's region grid over 1,000,000 points is drawn coarsened by a whole
    factor along every axis, each coarse cell taking the label most of its fine cells carry (`FIELD_POINTS`,
    `drawnLabels`); the reported volumes stay the search's.
  - *A memory budget*: fields kept are bounded to 96 MiB and the drawn labels they are made from to 48 MiB, least
    recently used first (`FIELD_BYTES`): the frames around the playhead, 24 frames of the largest field, and a frame
    left behind is made again if it is played again; packed curves to the last three steps.
  - *Off the page's frame*: coarsening, the needle cut and the field are made in slices of 6 ms on the page, or on the
    GPU, never in one long task.
- **A progress bar while the frames are searched.** *(user: "a loading bar showing how much frames are searched and
  cached")*
- **Symmetry names the same cavity.** *(user: "classify by symmetry can also help identifying the same cavity")*
- **Name, colour and symmetry family are one property of a cavity and never change while it lasts.** *(user,
  2026-10-30: "name, color and symmetry are fundamentally linked and its foundamental properties of a cavity. if this
  change, u did not even make it right")* A cavity keeps its name on every frame of a sequence; its colour is its
  family's; a cavity that opens later is named in the family symmetry puts it in and coloured as that family.

- **One map of the empty space, cut on demand, by an independent engine.** *(user, 2026-10-31: "cavitas current
  method is shit as I cannot cleanly differentiate if a space belongs to the same channel"; "first map the whole
  inner space first, and then with the whole inner space we can then split it based on demand"; "use contact
  points to determine boundaries"; "it should be a independently importable engine"; "its a separate component
  of cavitas")*
  - The engine is part of the cavity component, `from cavitas import cavity` (`../library/components.md`), and
    imports nothing from the rest of cavitas; `cavitas.components.cavity` is its retired spelling
    *(user, 2026-10-31: "it should be more of a component than package")*.
  - The map is built once per frame, exactly, from every empty sphere that touches four atoms and the paths between
    them that touch three, with Alvarez radii *(user: "Alvarez worked well")*. How: `../rust/cavity-search.md`.
  - Views cut it with three radii. **Each has an automatic default that a person can change.** *(user: "should
    with a default automatic method to determine one and can be tuned by human")*
    - **Probe p:** the smallest clearance a guest's centre needs. It comes from the guest with a small tolerance
      *(user: "with a bit mergin or tolerance")*, or is set by hand.
    - **Depth threshold δ:** a space is its own cavity when its widest clearance minus the window leading out of
      it is at least the fraction δ of how far the widest point rises above the probe. The default δ is 1/3, so it
      scales with the probe and the space by itself *(user, 2026-11-01: "shouldnt it be automatic?"; no-D3
      Zr-offset A and B and no-D3 Ge-centred A and B "should be same type")*. An absolute 0.1 Å (2026-10-31)
      could not keep the 1.5 Å pockets of the offset hosts apart while joining the 2.39 Å lobe of the no-D3
      centred hosts to its pocket; the gap-based default before it flipped between hosts.
    - **Windows are measured passages** *(user, 2026-10-31, on the no-D3 Zr offset cell: "C and D should be B";
      "do it now")*: the narrowest place on the widest way between two widest points, where the sphere touches
      three atoms. A space barely above its real neck to a wider one is part
      of it.
    - **Widest points nearer than two probe radii are one cavity** when a guest centre can pass between them *(user,
      2026-10-31: "do it now")*. A bulge tied between two equally wide spaces (a mirror) goes to neither alone, so
      symmetric copies agree: where all three join they are one, as in a straight channel, else its points go to the
      nearer side *(from design, 2026-12-29: AFI's channel was cut in two)*. Decisions within 0.02 Å of a threshold are reported as close calls.
      Behind a window narrower than p, a space is its own cavity only when it stands at least the noise depth
      (0.05 Å) above that window; a bulge whose neck is a hair narrower than p stays with its space *(user,
      2026-10-31, on two pieces of one cavity labelled B and C: "B and C should be classfied as the same cavity",
      "make it robust")*. Only windows a guest centre can cross count towards a channel's periodic dimensions.
    - **A cavity widest at several points alike** (within 1e-6 Å, as symmetry makes them) stands at the one first in the
      standard cell, so its centre and its name do not hang on the last bit of the coordinates, on the machine, or on
      whether Python or the compiled kernel searched.
    - **Separation radius s:** windows at least s wide always join the spaces on either side. It is off by
      default and lowered by hand to coarsen.
  - **One sphere per cavity, at its widest point** *(user, 2026-10-31: "for each channel or pore there is only one
    sphere sit at the largest spot")*. A pocket or a channel is drawn as one sphere, at its widest node with that
    node's clearance as radius.
  - The exact sphere menu (Nelder-Mead refinement) and the pyzeo backend are removed *(user: "remove them")*.
  - **Region mode is a proper display, not a density** *(user, 2026-10-31: "replace it with proper cavity display instead
    of this density thing")*: each cavity's region from the component's grid labels.
    - Every cavity has a region of at least the grid cell holding its widest point, so a cavity barely wider than
      the probe still shows *(user: "check why B class is not displaying")*.
    - Each region is outlined on the screen, as a drawing outlines a 3-D shape *(user: "it should be computed as the
      edge of the display, like the border from 3D to 2D conversion for clarity")*. *(Superseded 2026-11-07 by the
      outline above: this one re-marched rays 1.5 device pixels to each side, inside the shape only, and was drawn
      while the cavity border was "rim".)*
    - One badge for each area a cavity's region covers on screen *(user, 2026-11-06: "in the fill state, I want one big
      area to have 1 cavity label only")*. The cell box cuts a region into pieces; pieces that stand apart on screen
      are each named *(user: "all segments should be displayed")*, and pieces whose footprints touch in the view, as
      the two pieces at opposite faces do when seen along the axis between them, are one area named once, at the
      piece nearest the camera. Each piece carries its footprint (`segmentAreas`: the centres of at most 64 coarse
      blocks it fills, and the radius one block reaches), and the badges are joined again whenever the camera turns.
    - The Cavities tab's per-cavity changes reach regions: a hidden cavity's region is not drawn and lets the ray
      through to what lies behind it, and a recoloured or re-opaqued cavity draws its region so. The cavity opacity
      sets the regions' opacity *(user, 2026-10-31: "cavity transparency and visibility not working")*.
    - A region takes its lead cavity's colour under the colour scheme, from `cavityPaint` as the badge and the sphere
      do: by group the family colour, by size the free radius read off the chosen scale, on each frame of a followed
      sequence from that frame's cavity *(owner, 2026-12-10: the region display "coloured by cavity size with an
      obvious, good-looking contrast"; before this a region kept the family colour Python wrote into it, so
      `cavity_color_by="size"` and the scale reached the badges and never the fills)*. A region no cavity of the
      scene leads keeps the colour Python wrote. Channels are one solid in `channelWallColor`, whatever the scheme.
      A region is filed under its lead cavity's label, so when the page regroups the cavities at a grouping rung
      (`web/src/state/grouping.ts`, `regroup`) the regions are renamed with them and take their new colour; otherwise
      a rung that relabels the cavities (an exported ALF cell whose search labels A2, A1, B1, ... the rung reads as
      A1 to H1) leaves every region naming another cavity or none, and the fills fall back to the family colours.
    - A region is drawn as two layers: its outer surface (the cavity wall) darker than its colour; a face the cell
      box cuts it at, and its far surface seen through it, lighter *(user: "inner and outer layer should have
      different color to show difference. outer surface can have a deeper color"; "I asked for inner outer color to be
      monotonically different")*.
    - A region is the cavity's space, not only where a guest centre fits: from the probe-level points (and the cell of
      its widest point) it grows outward one grid step at a time into space with clearance of at least half the probe
      (at least 0.3 A), until it meets another cavity *(user: "B is not displaying")*.
    - The region field is smoothed by a Gaussian of about one grid step, once per grid, so drawing costs nothing
      more *(user: "if it dont hurt performance, consider apply some gaussian smooth to the surface")*.
  - **IDs** *(user: "they should use ID to declare if they belongs to the same pore or cavity. thus the symmetry
    operation is important as the ID should survive a supercell"; "A and B are by type, 1, 2, 3 are the helper
    number for user to name"; on the picture with A1, B1, B2, B3: "I prefers this one")*:
    - A cavity's badge is its ID. The letter is its type, its symmetry class from the crystal's whole space group
      (spglib's standardized cell, so a supercell keeps every operation), and must be right.
    - The number is shared by the copies of one pore, the cavities related by a lattice translation. It is a
      helper for naming, ordered by position in the standardized conventional cell, so a cell and any supercell of
      it get the same IDs.
    - The colour is the ID's. Each cavity also keeps a unique label (letter and serial) for cavitas's own
      bookkeeping and `cavity_text=`.
    - Measured: the aluminium formate gives A1, B1, B2, B3. The Zr offset host with D3 gives A1-A4, B1-B4 and
      C1-C4, the same for a 2x1x1 supercell.

- **One frame's cavities move with the framework.** *(user, 2026-12-21: "cavitas channel feature, when playing, is not
  moving with the framework, the same goes to cavity. see if there is a smart way to make it continueous, efficient,
  and dynamic")* A streamed run, a written page and a run still being searched have no cavities of their own on most
  frames. They drew one frame's spheres, regions and channels standing still while the atoms moved through them. Those
  are now attached to the framework's atoms on the frame searched and carried by them. A frame that was searched is
  drawn from its own search, unmoved.
  - **Regions and channels: the field is not made again, the place it is read at moves** *(from design, 2026-12-22)*.
    Points of a small lattice over the cell (about 0.5 Å apart, coarser in a large cell) each take the moves of the
    twelve nearest atom surfaces, nearest first, a share that falls to nothing at the thirteenth so no point changes
    hands abruptly (`WallAttachment`, `web/src/engine/attachment.ts`). The moves of the frames on screen are blended by
    the atoms' own weights into one small texture (`gl/region-warp.ts`), and the field is read at each point less its
    move (`atRest`): by the march itself on WebGL, and on WebGPU once a picture, by the passes that make the one field it
    marches (`cavity-march.md`). A move is linear in the atoms' coordinates, so the walls are on the atoms' curve, at the
    display's rate, with no blur between frames and no search.
  - **A wall is shaded with one move** on WebGL: the light, the enclosure and the crease line read the field around the
    hit with the hit's own move, so the lattice leaves no mark on the wall.
  - **Spheres and badges: the centre stays the widest point among its atoms, and the radius their gap**
    (`SphereAttachment`). A mean of the atoms' moves carries the sphere into a wall that closes in; the widest point
    does not. It is found by a few Newton steps on the soft minimum of the gaps to the 32 nearest surfaces, once a data
    frame, and written into the position textures a followed track uses (`MarkerRide`, `web/src/engine/marker-follower.ts`),
    so the card moves the spheres between frames as it moves the atoms.
  - **What carries.** The atoms that are not guests, at the radii atoms are drawn whole at. The images of an atom near a
    point are chosen once, on the frame searched; coordinates are continuous along a run, so no minimum image is taken
    after it and a drift past half a cell moves nothing abruptly.
  - **Limits.** Carrying moves and deforms what the search found; it cannot open, close, split or merge a cavity. Only a
    frame's own search does. A run whose cell changes plays as a scene a frame and is not carried: its cavities keep
    their fractional places until the frames are searched (`dressedFrame`).
  - **References.** T. W. Sederberg and S. R. Parry, "Free-form deformation of solid geometric models", *SIGGRAPH '86*,
    Comput. Graph. 20(4):151–160, doi:10.1145/15886.15903 (a body deformed by moving a lattice around it). Y. Kurzion
    and R. Yagel, "Interactive space deformation with hardware-assisted rendering", *IEEE Comput. Graph. Appl.* 17(5),
    1997 (a volume deformed by bending where it is read, not by resampling it).

## Behaviour

- Following preserves custom `Bonding.pairs` in spawned processes. Serializing and restoring a bonding rule
  preserves its cutoff values, digest and immutability; custom pairs must not break the pool and force threads.

- **Structure first, following in the background** *(user, 2026-10-30)*: the atoms draw and the playhead works
  before the first cavity batch returns. Following never gates drawing or frame delivery. Cached frame cavities
  become drawable as they arrive; searching retains the existing accuracy and parallel workers.
- After each completed batch, a cache-only request links its prefix for drawing beside the next batch's searches. Prefixes use the final
  tracker's unchanged policy. Their geometry is provisional and drawn without labels until the complete sequence
  settles persistent events; a frame not searched yet holds the last searched frame's cavities and regions, carried
  by the framework (Demand, "One frame's cavities move with the framework"), rather than showing none *(user, 2026-11-06: "the sphere and fill always have the fade in and out animation
  between frames causing it to flash. rather, I demand smooth")*. Preview linking never starts a search
  for an evicted frame, and never rebuilds atom buffers or resets the playhead.
- Following shares the corner's loading ring with frame/viewpoint loading and whole-run caching. Its hover/focus
  card says `Cavities: k of n frames searched`; no separate cavity progress badge stands beside it.

- **A cavity is rows, not a mesh.** Every marker is drawn by the one
  `MarkerBatch` (`gl/markers.ts`), one mesh per style. Every badge is drawn by the
  one `BadgeBatch` (`gl/labels.ts`) out of one atlas.
- A cavity is a handle whose `root.position`, `swell` and `fade` rewrite its rows
  at the next `flush`, which `MarkerLayer` calls at the end of `update`, `place`
  and `tick`.
- A followed sequence's cavities are placed by the playback driver on every
  draw (`PlaybackScene.place`, `viewer/mark-band.ts`). They are built once per
  lineage and moved on the atoms' curve, never rebuilt per frame and never on a
  clock of their own.
- Markers are unlit and their colours are never filtered by `saturation`
  (`design-rendering.md`).
- On the Python side, `group_cavities_by_symmetry` measures a cavity only
  against each family's first member, and a track keeps each frame's spheres in
  the kernel (`cavity_track._found`), since a frame is searched in a worker whose
  table the next track may never reach.
- **Markers are followed on the card, in a lone viewer and in every pane of a
  split.** `TrackedMarkers.timeline` gives every lineage three texels a frame —
  centre, radius and its badge's place, and a presence that folds in whether the lineage is
  there at that frame (`step`'s arrives/leaves), whether the filters admit
  it (`shown`) and, for each of its whole-cell images, whether that image reaches into the cell — in position
  textures of their own, bound to the same four
  frames as the atoms (`companionOf`, `PlaybackScene.bound`/`solved`). A
  pane's own playback binds these the same way, so the shader that draws a
  marker (`sphereMaterial`'s `siteRadius`, `easedPresence`) moves it with
  exactly the uniforms that move the atoms. Every lineage shown anywhere is
  built once, when the track arrives; no lineage is built and no row is
  written as the frames play.
- **Badges are placed, sized and hazed in the vertex shader** (`gl/labels.ts`):
  where a badge stands (its lineage's marker, stood off towards the eye along
  the eye's ray), how large it is (pixels on screen, in clip space) and how
  hazed. A row is written only when a badge comes, goes, moves by hand or
  fades in — never once a frame.
- **No badge sort.** The far-to-near sort used to order every draw is gone: a
  badge held in front of the scene writes a depth of its own — the smallest
  the depth buffer holds, less the nearer it is — so it stands over the whole
  scene and over every badge behind it with no ordering; one standing in the
  scene keeps its ordinary depth test.
- `window.cavitas.markers()` names only the cavities on the step actually
  drawn (`Standing.onStep`), now that every lineage stands on the card from
  the first frame; before, a track with more lineages than the current step's
  slots listed every lineage ever seen.
- Picture-diff result (`5d35971`, a labelled still scene with a followed band
  added): at most 605 of 388,800 pixels differ from the pre-card-placement
  picture, all one-pixel fringes at badge edges (the faintest badges, under
  2% alpha, are now cut) and none in the order overlapping badges stand in.

- **Regions** (`cavityRegions`): a grid of region numbers over the cell: the points whose clearance is at least half
  the search's probe radius (at least 0.3 Å; in an MD run a CO2 centre reached 0.55–1.2 Å against its 1.65 Å kinetic
  radius), each given to the cavity it reaches by periodic steepest ascent to a continuous peak. The page turns
  each grid once into a field (`web/src/viewer/gl/region-layer.ts`,
  `fieldOf`: inside-ness smoothed over neighbours, at least 0.6 on a labelled point of a small region, beside the region number) and
  marches it along each pixel's ray inside the cell box: the first crossing of the cut level is the surface, coloured
  as its region, lit by the field's gradient, written at its own depth, drawn after every translucent layer, in the
  lead's colour under the colour scheme (`cavityPaint`) at the cavity opacity. In region mode the spheres draw no fill or rim and keep only their badge in
  the cell: no copy across a face or in a neighbouring cell. Scenes over 4 million grid points carry no regions and
  say why.
- **Followed sequences**: the page asks for the frames 16 at a time (`prefetch: [start, end]`), each kept by the
  session (`frame_spheres`), and the shared loading ring lists "Cavities: k of n frames searched" on hover or focus;
  cached prefix geometry arrives between batches, and the complete track is then linked from what is kept. Each frame's search returns its region grid and every sphere, at the reference frame's
  floor. **A cavity keeps its name while it lasts** (`cavity_track._followed`; *(user, 2026-10-30: "a genuine split or
  merge ends the old identities: always new names")*): regions continue the last frame's one to one (the pairing that
  shares the most, pairs sharing ≥ `link_overlap` of the smaller; a region left unpaired continues the nearest
  unpaired region of the frame before whose centre is within `TrackingPolicy.link_reach`, 1.5 A, across cell faces,
  so a cavity that moved further in one frame than it overlaps does not close and open again *(user, 2026-11-06: "smart
  connection of different frame cavities")*); a split, merge, opening or closing counts only if
  it lasts `TrackingPolicy.event_frames` frames (default 20; `cavity_event_frames=` on a view) — a shorter one is the
  outline flickering at the merge threshold and changes no name (a brief piece is its parent's; a cavity that comes
  back within the window is the one that left). A lasting event ends the cavities it touches and every cavity out of
  it is new, named in the family a reference symmetry operation maps it into, next number up, else its parent's
  family, else a new family. On 80 frames of a CO2 MD run (low accuracy): 28 / 24 / 17 / 12 names
  for windows of 5 / 10 / 20 / 40 frames, against ~180 when every change counted. A frame whose region grid has
  another size (a run whose cell changes) is read at the reference grid's points, nearest first. Without region
  grids, frames are linked by sphere overlap, then by the same reach, and a split or merge always names new cavities.
  `cavityTrack.regions[frame]` names each region.
- **Colour is the ID's** (`legend.family_colors` over the cavities' IDs) where cavities carry IDs (the cavity
  component); otherwise one palette colour per family letter, in the families' order, for every scene; the size groups remain only for the size scheme's legend. The playback driver places the
  regions as it places the atoms (`PlaybackScene.place`): four frames' smoothed fields in one texture, weighted by the
  atoms' curve, with the step's two frames' labels and colours in two more; a region present in one only keeps its
  shape through the step and fades, in its own frame's colour.
- **Arrival**: a new set of regions fades in over the marker transition, and the set it replaces fades out at the
  same time; restyling keeps the regions on
  screen (`RegionStage`, one a viewer, outliving the polyhedra layer it stands in).
- `cavityMode` (`spheres` | `regions`) and `cavityAccuracy` (`low` | `medium` | `exact`), on the Cavities tab above
  the marker style; `cavity_mode=` and `cavity_accuracy=` in Python.

## Never

- A mesh and a sprite per cavity. They were 3,450 draw calls a frame for 512
  cavities; the batches are 13.
- Every cavity against every other in grouping.
- A second cavity search in the browser. It would have to match the Python one
  to 1e-12 and repeats the two-viewer mistake. Per-frame search stays in the
  kernel.
- **Per-step CPU placement of markers.** Rebuilding or repositioning a
  marker's row on every step, on the CPU, is what the card-bound textures
  above replace.
- **Per-draw badge sort and CPU layout.** Sorting badges far-to-near, and
  working out a badge's screen position and size on the CPU
  (`BadgeBatch.layout`), both ran on every draw; both are gone, replaced by
  the vertex shader above.


## Checks

- `tests/test_cavity_regions.py`: maxima of one elongated cavity group into one; two chambers behind a narrow
  window stay two; the grouping is unchanged by atom order and by a lattice translation; the regions cover the
  probe-reachable space of seeded pieces only.
- `tests/test_cavity_grid.py`: the low search finds the exact search's large cavities within 0.6 Å and 0.05 Å of
  radius; every sphere stands in its cavity's region; symmetric cavities share a family as the exact search's do;
  an exact search's digest is unchanged.
- `tests/test_cavity_tracking.py`: a measured region overlap links cavities whose spheres do not meet.
- `tests/test_cavity_network.py`: continuous peaks and periodic windows, running component tops, P1 without merge
  orbits, exact skew-cell clearance, exclusions, certified sampling bounds and accuracy-independent partitions.
- `web/scripts/cavity-mode.test.ts`: the region field holds a lone labelled point inside and is made once per grid;
  regions and channels are outlined by their own settings (every edge by default, silhouette alone, none; width kept
  between 0.5 and 8 px); the outline pass draws and lets the fill read its buffer only while there is an outline, and
  stands around the fill (buffer before, line after).

- `web/scripts/framework-ride.test.ts`: the nearest surfaces across the cell's faces are those of a search of every
  image; a framework moving as one body takes walls and spheres with it exactly; nothing moves on the frame searched,
  neighbouring points move alike, guests carry nothing, and the walls take the atoms' own weights.
- `web/scripts/framework-ride.pictures.mjs <moving.json> <out-dir> <frame>=<scene.json>`: a carried frame's picture
  against the picture of that frame's own search, for two builds, on WebGL and WebGPU.
- `web/scripts/cavity.bench.mjs <page> drag|play`, against the same page built
  with `show_cavities=False`.
- `web/scripts/cavity-band.test.ts`: markers are built once, and their travel
  on the card matches the CPU curve; a steady drift stays exact, a lone hop counts for little, a lasting move glides,
  and a badge's path swings less than its sphere's.
- `web/scripts/region-curve.test.ts`: four frames' inside-ness packed in order, made once, read backwards as their own
  curve, and given up for a frame without regions or grids of another shape.
- `web/scripts/region-curve.test.ts`: a packed frame is zero where it and its neighbours in time draw no region, a
  hidden region is left out, and a frame at rest holds the bytes the steps either side hold for it.
- `web/scripts/check-region-wgsl.mjs`: the region programs validate under naga.
- `web/scripts/surface-reads.test.ts`: the two-read interpolant equals the four weighed vertices all over the cell, on
  its faces and where offsets tie; the slope's two reads an axis are the spline's derivative and stay inside their
  pairs of samples; a field with a region hidden holds nothing at its points, and is the field itself when none is.
- `web/scripts/surface-engine.check.mjs`: the shared march's crossing against an analytic sphere's.
- `web/scripts/region-play.bench.mjs <moving.json>`: a still frame, a frame mid-step and the page's time crossing
  into a step, on WebGL and WebGPU, this build beside a baseline bundle (`BASELINE=`), with a picture of each;
  `REPEAT=` draws each timed frame several times for a GPU that draws one inside the wait for its completion.
- `web/scripts/region-curve.test.ts`: the median guard drops a one-frame blip and fills a one-frame hole; a grid over
  the budget is coarsened by majority; needles and fins are cut and a small region kept.
- `web/scripts/picture-diff.mjs` against a labelled still scene with a
  followed band.
- `web/scripts/cavity-track.test.mjs`: a press with Auto search off asks for
  the track once.
- `tests/test_viewer_frame_pool.py`: a script's frame pool answers, hands a
  search's own error back, falls back to threads on what it cannot run, and
  leaves no worker behind when its helper is killed.

- `web/scripts/cavity-loading.test.mjs`: 48 frames, served and widget-message routes; atoms drawn before the first
  batch returns, seeks and playback during following, cached prefix markers, determinate ring, hover/focus counts,
  and a late preview unable to replace the complete track.
- `tests/test_viewer_cavity_partial.py`: prefix geometry never repeats a search, never mutates the session
  document, preserves complete tracking, and skips previews when earlier cache entries were evicted.
- `tests/test_bonding.py`: custom pairs survive every pickle protocol and deepcopy with identical cutoffs and
  digest, and remain frozen.
- `web/scripts/notebook-cavity-real.py`: the original 80-frame Zr-centred CO2 cells in a real JupyterLab kernel and
  widget; following retains process workers, atoms
  and playback work before the first batch response, and the one ring names cavities and their frame count.
