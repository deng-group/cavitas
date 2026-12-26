# Rendering: the lattice box as a sliding window

## Demand

- The crystal is a continuously repeating lattice; the box is a window over it.
  A UI slides the box and re-creates it with an atom or a set of atoms as anchor.
  *(user, 2026-10-01: "we have a continuously repeating lattice structure, and
  how we will have a UI, which slides the lattice box, and it will re-create the
  box using an atom or a set of atoms as anchor")*
- **Pure window.** When the box edge passes through a molecule or linker, exactly
  the atoms whose own position is inside the box are drawn; a bond to an atom
  outside is not drawn. *(user, 2026-10-01: chose "Pure window")*
- **A guest is never split by the box.** *(user, 2026-10-02, on a CO2 drawn as a
  lone C=O outside the box at frame 0 of a CI-NEB band whose guest reaches the
  b face at its last frame: "why is there a broken CO2? pls fix"; chose "Guest
  whole, one image" over keeping the per-atom crop and adding the run's copies
  whole)* The pure window holds for the framework; a guest molecule is drawn
  whole, in one image, at every frame.
- **Which equivalent cavity a guest at the edge is drawn in is chosen from Python.** *(user, 2026-10-29: "when a guest
  is at the edge, we can decide which equivalent cavity is displayed, like a short cut"; "its for img export
  primarily, so its python or cli based"; on which images: "you decide. make it flexible")*
- **The anchor is edge atoms.** *(user, 2026-10-01: "I was thinking using edge
  atoms")*
- **Sliders along a, b, c, designed after ASE.** *(user, 2026-10-01: "from the
  code its abc, but like pls design it, and see how like ase does it")*
- **A button in the Structure tab opens a dedicated page where the box is
  dragged**, after the cavity page; both designs, sliders and drag. *(user,
  2026-10-01: "add a button in the structure tab, which if clicks go to a
  specialized tab which enables user to drag the lattice box. u can check how the
  special tab logic is for cavities. I am thinking lets have both designs to make
  it clear")*
- **Python moves the box too.** *(user, 2026-10-01: "the lattice box movement
  should be good for python based triggering as well")*
- **No atom added and no atom hidden; a tolerance at the faces.** An atom near a
  face is drawn on the side its bonds are on, once. *(user, 2026-10-01: "the rule
  is you must not plot additional atoms (unless periodic context is on but we
  discuss that later), and you also must not hide any atom. consider add
  tolerance. if on one side it reaches tolerence less, then make that one display
  the other one dont")*
- **Periodic context is what keeps a sequence continuous, later.** The clean box
  comes first; periodic context then lays out every atom shown over the frames so
  the view does not jump. *(user, 2026-10-01: "over different frames the
  structure might shfit, thats why we have periodic context, is so that after a
  clean lattice box (no further plot, no missing atom), we can then layout all
  atoms we will be displaying so that the viewpoint is continueous"; "the idea
  is, after the crop, all atoms that will be displaying will be displayed from
  the frame from the begining")*
- **A single frame opens with periodic context off, and may turn it on, with the
  guests left out.** *(user, 2026-11-06: "single frame periodic context default off
  with switch disabled"; then, 2026-12-07, asked "do you want periodic context for
  single structures with guests left out", the user answered with that sentence.)*
  A single frame has no run for "auto" coverage to cover, so its periodic context
  is the copies within `boundaryPadding` of the box ("manual" coverage), and its
  switch turns "manual" coverage on and off, leaving `showPeriodicContext` and so
  the bonds completed across faces as they were; the coverage choice is not shown
  for it. Its guests are left out (`showGuestPeriodicContext` opens off on a single
  frame unless the call names it). With "auto" coverage a single frame adds
  nothing, so every scene built from the raw defaults draws as before
  (`document/context.ts` `contextShown`, `state/defaults.ts` `resolveSettings`).
  A sequence opens with it on. *(user, 2026-11-06: "while single frame periodic
  context is default off, on md perodic context is default on")* The switch
  belongs to the structure, not the device: a run left with it off reopens off,
  and turning it off on one run leaves every other run on
  (`web/src/state/defaults.ts`, `resolveSettings`; `web/src/document/context.ts`,
  `contextShown`).
- **ASE's `extend` is removed.** *(user, 2026-10-01: "这个要删")*
- **The drag does not jump, and the box and its atoms follow the hand smoothly.**
  *(user, 2026-10-01: "the movement have coordinate bug that it jumps from one to
  the other places while dragging", "make the drag and the new strructure display
  more smooth")*

## Behaviour

- One setting, `window` = `{origin: [u, v, w], offset: [da, db, dc], tolerance: 1}`.
  The drawn cell spans `origin + offset` to that point + 1 on each lattice axis;
  a repeat continues from it. It is a figure setting: it comes from the call or
  the panel and is not remembered on the device.
- **As ASE draws it** (`ase.build.cut`, ase 3.29.0). An atom is drawn in the one
  image that puts its own fractional position in `[corner, corner + 1)` on every
  axis, a position within 1e-6 of a face counting as on it (low face in, high
  face out), so every atom is drawn exactly once and the result equals
  `ase.build.cut(atoms, origo=corner)` atom for atom when `tolerance` is 0. An
  atom within `tolerance` angstroms of a face (measured square to it) may stand
  instead one cell across, at most that far past the opposite face; it is drawn
  there and not on the near side, so every atom is still drawn exactly once,
  none added and none hidden. A move is taken only when it joins the atom to
  strictly more of its drawn partners, so the bonds drawn grow with every move
  and the search ends where no single move would join more; moves are taken best
  first (more joined, then less far past a face, then by where the atom stands,
  never by its index), each checked again as it is taken, so the result does not
  depend on the order the sites are listed in. A bond to the atom's own image is
  not counted: one atom drawn once can never close it. Which bonds count is the
  page's one rule for drawn bonds (`web/src/viewer/bond-rule.ts`: a guest's bond
  to the rest only when a part names it). A bond is drawn only
  between two drawn atoms at the bond's own image.
- **A chain is not placed at all.** A scene with residues ([Bio](../figure/bio.md))
  is drawn where its file has every atom, at every frame, wherever the box
  stands: a protein seldom lies in the cell it was solved in, and cut into it is
  no protein.
- **A guest molecule is placed whole.** A guest molecule is the guest sites
  joined by guest–guest bonds. Each frame, its atoms are joined to each other
  by minimum image along those bonds, and the whole molecule is drawn in the one
  image that puts its centroid (the plain mean of its atoms) in `[corner,
  corner + 1)`. A centroid within `GUEST_ON_FACE_A` = 0.01 Å of a face (measured
  square to it) counts as on it, low face in, so a guest lying in a face, as a
  CO2 at a = 0 does to 1e-6 Å over a band, stands in one image the whole run.
  `window.guests` (Python `box={"guests": ...}`) overrides that image: a list of rules `{"sites", "side", "image"}`,
  the last rule naming any site of a guest holding (`sites` null names every guest). `side` `"high"` puts a centroid
  lying in a face on the high face instead of the low; `image` (three integers) steps the guest that many whole cells
  on from there. Python takes `"high"`, `(i, j, k)`, one rule or a list, and leaves `guests` out of the window when
  none is given. `box.py`'s `placement` follows the same rule, so `box_cuts` reports the same images.
  The tolerance never moves a guest atom. Since every frame places each guest
  whole, the run's periodic context below adds guests whole too.
- **The stored cell is a box at corner 0** and follows the same rule; there is
  no second path for it. *(user, 2026-10-01: agreed "可以让偏移 0 也用新规则",
  and that periodic context completes one layer of cut bonds on a single
  structure: "我觉得没问题")*
- **Moving the box on its page turns periodic context off until the page is
  left.** *(user, 2026-10-02: "pls auto turn periodic context off when changing
  unit cell"; then "when we exist moving lattice box, if periodic contextt is
  closed for lattice box movement, then turn it back on"; and "python dont turn
  it off. it turns off in the UI is for user to know clearly the number of atoms
  selected")* A slider, a drag or Reset on the Lattice box page that changes the
  corner sets `showPeriodicContext` to false, so the atoms on screen are the
  box's own; the added atoms stood on the moved box's faces at full opacity and
  read as the cell's own (18 Al in an 8-Al cell on a CI-NEB band: 8
  cropped, 10 completion). Leaving the page (back, Esc, another tab, a cavity,
  the cut page) turns it back on if a move on the page turned it off. A patch
  that sets `showPeriodicContext` while the page is open is the user's choice and
  leaving keeps it. A tolerance change alone, and `move_box` from Python, leave
  it as it is (`moveBox`, `leftBox`, `web/src/state/store.ts`).
- **Atoms come and go with a fade.** *(user, 2026-10-02: "also can u make atoms
  appear and disappear with fading animation?")* When the same structure is
  drawn again with a different set of atoms (the box moved, the tolerance,
  periodic context or a repeat changed, a frame stepped at rest with no cut
  plane on), an atom the
  new set gains fades in and one it loses fades out over 250 ms (`FADE_MS`); an
  atom in both does not change at all. An atom is the same atom when its site
  and image are. A bond fades with an atom at either end that fades. A step onto
  another member keeps its own animation, a playing run cuts, reduced motion
  cuts, and a scene of more than 200,000 drawn atoms cuts
  (`web/src/viewer/fade.ts`). **The fade is fog, not transparency.** *(user,
  2026-10-02: "I realized using transparency to deal with lattiec box moving
  atom animation is not as good as fog. use fog instead with adaptive background
  adjustment (like fog adjust to background at the begining)"; asked whether
  that means the shell round a moving box only or the arrive/leave fade too,
  chose both)* An atom fading is drawn opaque, as a resting one is, and is mixed
  towards the background colour on top of the depth fog: one arriving starts as
  the background colour and clears to its own, one leaving goes to the
  background colour and is then gone. The colour it is mixed towards is the
  background the scene has now, the same one the depth fog takes, so it is
  never a default white on a dark ground. Its contour is mixed with it.
- **While the box moves, the atoms around it come in by nearness.** *(user,
  2026-10-02: "the closer it is the less transparent rather than suddent
  appearng"; "when starting moving there can be fade in by transparency"; "all
  atoms inside the box should be zero transparent. the ones thats having the
  transparency animation are the ones around the box")* Every atom inside the
  box is solid, moving or not. During a drag or a slider move the page also
  draws every image within `AROUND_A` = 3 A outside the box that the box does
  not draw, always in fog: drawn opaque, mixed `AROUND_VEIL` = 0.6 of the way
  to the background colour at a face and all the way `AROUND_A` out; bonds to
  them are mixed as far as their more fogged end. *(user, 2026-10-02: "by
  the edge of the lattice box ... they goes from almost non-transparent to
  transparent suddently. just keep them transparent"; then the same day, fog
  in place of transparency, above)* **None of them stands in front of the box.**
  *(user, 2026-10-02: "for the lattice movement, can we dont display the atoms
  in front of the viewpoint? as that would cause overlap"; chose "past a face
  toward me" over "nearer than the box")* An image outside a face whose outward
  normal points towards the camera is not drawn, so nothing stands between the
  eye and the box; those beside and behind it are. Which faces those are is
  read from the camera when the scene is rebuilt. These surroundings ease in over
  250 ms as a move starts and out once the box has rested 150 ms or the drag is
  let go; at rest only the box's own atoms are on screen. They are never
  picked, counted or measured as the scene's (`web/src/viewer/fade.ts`
  `aroundEntries`). The timed fade is not used mid-move.
- **Editing the box stops playback.** *(user, 2026-10-02: "also while editing
  lattice box stop animation")* Opening the Lattice box page pauses a playing
  run, and play is held off until the page is left.
- **Periodic context.** Off: the crop alone, a sequence cropped frame by frame
  (below). On, it adds, and only adds:
  - for a sequence, every image of every atom any frame's crop shows, drawn from
    the first frame to the last, so the atoms in view never change while the
    run plays and nothing is re-placed per frame. The frames are read one at a time and none is kept. A run whose frames are not all
    at hand (one document per member, one fetched as it plays, or more than 20 million
    coordinates) is laid out from the box each atom travels in over the run instead. A
    fetched run's boxes are worked out as it opens (`travelled` in
    `cavitas/studio/periodic_context.py`, `rust/cavitas-scene/src/context.rs`), from at
    most 20 million positions: every few frames of a longer run, its last always;
  - for a fetched run, a molecule or a lone atom that travels a cell or more is in every
    drawn cell it passes through *(user, 2026-12-26: guests are watched as they diffuse)*:
    at every frame, inside every drawn cell, is all that the same run carried in its page
    draws there, and nothing that is not the image of an atom of that frame. It keeps its one copy on its own path, as far as that goes, and beside it
    are the images that reach into the drawn cells between the two frames on screen
    ("Bodies that travel", below);
  - with `"manual"`, every image within `boundaryPadding` angstroms of the box;
  - with `completeBondsAcrossFaces`, one layer: the far atom of each bond the
    crop (or the laid-out run) cuts, and no further;
  - with any image of a guest atom it adds, the rest of that guest molecule in
    the same image, so a padding shell or a completion never draws a guest in
    part.
  The images a sequence's frames crop to are all drawn as the box's own atoms,
  none faded for being outside the box at the frame on screen. Atoms added by
  completion or padding are drawn as periodic context (`periodicContextOpacity`),
  and the Guests switch withholds only those from a guest, never its crop. On ALF
  the default view is 128 atoms (104 + 24), as before; on a CI-NEB
  band, 144 (104 + 40), 140 before. A sequence is placed
  frame by frame, by the coordinates of the frame on screen, and the scene is
  re-placed whenever the frame changes, playing or not, so no frame has an atom
  outside the box (between two frames a morph may carry an atom across a face
  before the next frame places it).
- **The anchor** (Python's `window=`, resolved before the setting is validated,
  `cavitas/studio/cell_origin.py`):
  - `{"origo": 44}`: atom 44 at the corner, as ASE's `origo=int`;
  - `{"origo": [44, 20]}`: the set made whole by minimum image from its first
    atom; on each axis the corner at the set's lowest coordinate, so every anchor
    atom stands on or just inside the low faces;
  - `{"origo": (u, v, w)}`: a fractional point;
  - `"offset"` and `"tolerance"` (angstroms, 0 to 3) pass through. `"extend"`,
    unknown keys, no sites and a site the structure lacks are refused by name.
  - `center_on="cell"`, `"corner"` or `(u, v, w)` is the retired spelling of
    `window` with the origin at 0, −½ or the point − ½. Its site form
    (`{"sites", "face"}`) is refused, naming `window={"origo": ...}`.
- **The Lattice box page.** The Structure tab's Repeat fold has a **Lattice box**
  row: the corner the cell is drawn from and a **Move box** button. The button
  opens a page that replaces the panel's body, as a cavity's page does; the back
  button and Esc return to the Structure tab. The page shows the anchor, three
  sliders a, b, c for `offset` (−1 to 1 of a cell, step 0.001; double-click
  resets one to 0), Tolerance (0 to 3 Å), and Reset. While it is open the cell edges are drawn in the
  accent colour.
- **Dragging the box.** While the page is open, a left drag in the viewer moves
  the box in the plane of the screen: the drag in pixels becomes a displacement in
  the camera plane (`perPixel`), then world, then fractional, added to the offset
  the drag started from, never wrapped back into a cell (a wrap threw the box a
  cell away under the hand); Shift snaps to 0.01.
  A right drag still pans and the wheel still zooms; turning is by the axis
  display or once the page is closed. Depth is moved with the sliders. The camera
  does not move while the box does.
- **The box keeps up with the hand at any size** (`web/src/viewer/box-slide.ts`;
  the user, 2026-10-01: "u need to make sure this change dont reduce
  performance"). A slider or drag move is applied to `window` at once while the
  last scene rebuild took under 40 ms; on a larger structure it is held as a
  draft, the box alone drawn there each frame. A drag of a scene that rebuilds
  within 250 ms re-places the atoms under the box once every rebuild, so they
  follow the hand; a slower one is re-placed once the hand has rested 150 ms or
  let go. A rebuild keeps the shader programs of the layers it replaces: the old
  layers are disposed two animation frames later, after the new ones have drawn. The stored cell
  (corner 0) is a box like any other.
- **From Python** *(user, 2026-10-01: "we will need The simpler Python
  interface: box=, box_cuts, quiet_box"; built the same day, with a
  review folded in)*:
  - `View(structure, box=...)`: `{"corner": (u, v, w)}` fractional, or
    `{"sites": [i, j]}` atom indices from 0 on the low faces, either with
    `"offset"` and `"tolerance"`; a tuple is short for a corner and a list of
    ints for sites; a list of floats is refused (as JSON the two read alike);
    `None` is the stored cell. `window=` and `center_on=` are retired spellings;
    two of them together are refused. Coordinates must be finite.
  - `cavitas.box_cuts(source, box, frame=0)`: every atom with its image, its
    fractional position there, whether the tolerance moved it and how far past
    a face (Å); every drawn bond cut, with both sites, their images and the faces
    it leaves by; counts. By the page's rule, in `cavitas/studio/box.py`, which
    `tests/test_viewer_cut_fixture.py` records and `web/scripts/cut.test.ts`
    holds equal to the page, image for image.
  - `cavitas.quiet_box(source, keep=None, clearance=1.0, tolerance=1.0)`: per
    axis, the bonds a face plane at each position cuts (worst frame); candidate
    corners from the quietest positions, each scored by the page's rule at every
    frame; the box that cuts fewest, then keeps atoms furthest from the faces.
    `keep=` atoms must stand `clearance` Å inside every face; when no candidate
    does, the refusal says how close the best came.
  - `view.move_box(box, offset=, tolerance=)`: what is left out keeps what the
    page holds now, a drag by hand included (a new `box` starts from offset 0);
    `view.box` the page's box with its `corner`; `view.cuts()` box_cuts for the
    box and frame on screen.
- **From Python, on a view on screen.** `view.move_box(box, offset=...,
  tolerance=...)`
  resolves the anchor and sends the page a settings patch; the page
  applies it as the panel's own write. `view.box` reads the box the page holds,
  including one the user dragged.
- **A window Python names takes the field's own defaults** for any key it leaves out: `box=` writes `origin`,
  `offset` and `tolerance`, and the page fills `guests: []`. It kept the raw value, and every viewer showing its
  chrome (the effects badge reads `guests`) crashed on a `box=`, in a split and alone. *(from code, 2026-10-29)*


### Bodies that travel

- **Which.** The kernel follows every molecule and every other atom along its own path as the run opens, step by step by
  the minimum image, and names those whose path spans a cell or more on some axis (`periodicContext.travels`, a list of
  sites a body). An atom of no molecule that goes half a cell from where it began is followed as a molecule of one from
  then on, in the frames too: placed at the image nearest the first frame it jumped a whole cell there. At most 100,000
  such atoms are; a run with more keeps them near the first frame.
- **What is drawn.** For the gap between two frames, every image of a body whose atoms, as large as they are drawn, reach
  into the drawn cells at either (within `boundaryPadding` of them where that is set), beside the copy on its path. A copy that is picked stays too, wherever it goes, with its mark. Images are whole numbers of cells from the
  body's path, so within a gap every copy slides along the run's own curve and none jumps; the set changes only at a
  frame, where one leaves or comes in outside the cells. A set is worked out from the frames on screen alone, so a frame
  looks the same however it was reached.
- **Whole.** A body's atoms share an image, and every bond between two drawn atoms of such bodies is drawn.
- **One truth.** The copies are drawn groups like any other (`DrawnGroup.entries`), written anew when the set changes, so
  picking, `points()`, marks, colours, covering, exports, the cut and repeats read them as they stand.
- **A run whose cell changes** has the same: its reader names the bodies at every frame, and each frame's own scene draws
  their copies where its atoms stand.
- **Costs.** A run in which nothing travels makes none of this.
- `web/src/viewer/travelling.ts`, `restock` in `web/src/viewer/gl/scene.ts`; `travelled` in
  `cavitas/studio/periodic_context.py`, `rust/cavitas-scene/src/{context,run_context}.rs`. `imagesInBox`
  (`web/src/viewer/origin.ts`) says which copy of an atom stands in the box at a frame.
- Checked by `web/scripts/travelling.test.ts`, `stream-faces.test.mjs` (against the run carried in its page, at every
  frame and between frames) and `stream-io.check.mjs` (against the file, opened by `cavitas/io`).

## Never

- Placing each piece whole by its centroid (the whole-piece model kept on branch
  `unified-placement-2026-10-01`): the user chose the pure window.
- A face chosen by a rule (gaps between atoms or between centroid layers): the
  user places the box with the anchor, the sliders and the drag.
- Atoms added outside a moved box to finish what it cuts (completion, whole
  linkers, metal stubs): tried on 2026-10-01 and refused.
- Hiding an atom whose bonds all leave the box: tried on 2026-10-01 and refused;
  the tolerance joins it to its partners instead.
- Fading atoms by transparency, in the timed fade and in the shell round a
  moving box: built on 2026-10-02 and replaced the same day by fog at the
  user's word ("not as good as fog").
- A gizmo of a, b, c arms on the page, and the crystal drawn fading around the
  box while it is moved: both built on 2026-10-01 and removed at the user's word.

## Where it lives

- `web/src/state/schema.ts` (`window`), `web/src/viewer/origin.ts` (the corner,
  each atom's image), `web/src/viewer/periodic-context.ts` (nothing added to a
  moved box, the floating atoms left out), `web/src/viewer/Viewport.tsx` (the
  frame a sequence is placed by, layers retired after the next draw),
  `web/src/viewer/box-slide.ts` (live, follow, rest).
- `web/src/panels/BoxPage.tsx`, `web/src/panels/Panel.tsx`,
  `web/src/panels/tabs/StructureTab.tsx`, `web/src/state/store.ts` (the page).
- `web/src/viewer/controls.ts` (the drag), `web/src/lib/bridge.ts` (a patch from
  Python, the box reported back).
- `cavitas/studio/cell_origin.py` (the anchor), `cavitas/studio/web.py`
  (`window=`, `move_box`, `box`), `cavitas/studio/transport.py` (`settings_in`).

## Checks

- `web/scripts/cut.test.ts`: on ALF, for an atom, a set and a point anchor and
  with offsets, the page draws the atoms `ase.build.cut` keeps at the same
  positions with tolerance 0 (`tests/test_viewer_cut_fixture.py` records them);
  with the tolerance, every atom exactly once, none past a face by the tolerance
  or more, a moved atom holding more partners than where ASE put it; the same
  with periodic context off and as a sequence; no stick to an atom not drawn.
- `web/scripts/lattice-window.test.ts`: a guest lying in a face is drawn on the high face, or a chosen whole cell on,
  under `window.guests`, and follows the last rule naming one of its sites; `tests/test_box_cuts.py` the same
  from Python, with its refusals.
- `web/scripts/lattice-window.test.ts`: a guest the face parts is drawn whole
  on its centroid's side; a guest lying in a face over a run, its centroid
  ±1e-6 Å either side, is drawn once, whole, at every frame, periodic context
  on; fails with the guest rule switched off. A CO2 a 1 Å padding shell reaches
  by one O is copied whole, and is not without the whole-copy pass. `tests/test_box_cuts.py` holds
  `box_cuts` to the same rule.
- On a CO2 CI-NEB band (31 frames, the
  CO2 in the a = 0 face, reaching the b = 0 face at frame 30): 3 CO2 atoms drawn
  at every frame, all in image (0, 0, 0); before the rule, 8 at frame 0, a C and
  an O of them at b ≈ 1.5 outside the box.
- On three CI-NEB bands at the box (−0.234, −0.052, 0), all
  61 frames: none missing, none doubled; atoms with no drawn bond 10.8–11.6 per
  frame at tolerance 0, 0–0.2 at 1 Å, atoms past a face at most 0.95 Å.
- `tests/test_cell_origin.py`: each anchor spelling, the refusals, `center_on`.
- `web/scripts/box-drag.test.ts`: a drag on a turned camera gives the offset the
  displacement implies, and passes half a cell without a jump.
- `web/scripts/window.bench.mjs` (a box move to its frame) and
  `web/scripts/box-drag.bench.mjs` (the frame gap while dragging the box, against
  a plain turn), before and after, alternately.
- `tests/test_viewer_transport.py`: `move_box` reaches the page; `box` reads back.
