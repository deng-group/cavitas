# Split: the linked camera

## Demand

- **A camera link between panes on one page is perfect and real time.** A turn,
  pan or zoom in one pane is seen in every linked pane in the same painted frame.
  Only the page's other copy (a notebook's frame, a synchronized window) may lag.
  *(user, 2026-09-24, asked twice)*
- **A linked operation changes every linked scene at once, before anything is
  drawn, and as fast as a lone viewer would. Do not change this.** The split
  owns the linked state. The pane under the hand gives the split what the hand
  made, once. The split sets every linked pane's scene in that same task and
  draws them together in its next frame. *(user, 2026-09-29)*
- A drag in a split costs about what the same drag costs a lone viewer of the
  same size. *(user, 2026-09-29)*
- **Each pane's structure keeps its own framing; linked panes move alike.** *(user, 2026-11-05: "a large system
  moves at different speed rate than a small system. consider optimize for user experience"; asked whether linked
  panes keep one ångström scale or each its own framing, they chose each its own: "Each fitted, same feel")* A
  linked zoom of 3× zooms every pane 3× from its own opening framing; a pan moves every pane by the same share of
  its view; a turn turns every pane by the same angle. A million-site box and a small molecule side by side both
  stay framed and move at the same pace on screen.
  Each pane's framing is its drawn cells alone, so panes of equal cells show them at one size and in one place
  *(user, 2026-11-10: "the display always depend on unit cell and unit cell only (size, relative position, etc)")*.
- **The axis triad in each pane's corner turns with its scene**: "the 3 axis
  at bottom left is not sync with the rest. that should sync as well".
  *(user, 2026-09-30)*

## Behaviour

- Every linked pane moves in the same frame as the pane being dragged, whether
  the page is served or sits in a notebook.
- Each pane still draws only once per animation frame while a band plays and
  the camera turns. A pane that is told a view only stands on it; it does not
  draw on receipt.
- Views travel in a canonical form: centred on the band, with zoom measured by
  the pane's shorter side, and measured against the sending pane's opening framing:
  the offset as a share of that framing's depth, the zoom as a multiple of it. The
  receiving pane sets the same shares against its own opening framing. Rearranging
  the grid keeps structures in view. **The opening framing is read as the band it was framed on**: its narrowness,
  the shift that centred it in the free band and the turn it had then are kept with it, so a pane that framed at
  another shape (a lone tab with the rail, later a column of a split) still measures against its structure centred and
  fitted, and linked panes of one structure draw it at one size, centred (user, 2026-11-09: "as u can see they are not
  equal size right now"). A pane not yet framed sends and takes views as
  they are.
- A pane put away is owed the view rather than handed it, and takes it when it
  is drawn again.
- A pane neither opens on nor writes the camera the viewer remembers for its
  scene. The link starts from a pane someone can see.
- Turning about the point under the pointer stays the pane's own job, because
  it needs the pane's pick.
- The hand gestures and Alt+wheel fog steps are forwarded to the pane.
- **Each pane hazes its own scene at the view the split has just placed**, in
  the frame it turns: the fog band is read at draw time (`viewer/fog.ts`),
  and every pane runs in the split's own document and draws into its canvas,
  so there is no copy to haze apart from the scene. The level and the colour
  stay settings, and stay the pane's. *(user, 2026-09-30: "optimize these from
  first principle and build them into the rendering engine level
  optimization")*
- **Each pane's axis triad is its own**, committed in the frame that draws the
  view (`flushSync`), as a lone viewer's is. A hand on it (a ring, an arm, the
  roll ring, a tumble inside it) turns the pane as a drag on the scene does, so
  every linked pane and every triad turn in one frame.
- The page's other copy hears a view only after the hand has rested for
  `PEER_REST` (150 ms).
## Never

- **Pane → split → pane before drawing.** It put every follower a frame behind
  the dragged pane. This is the design the current one replaced.
- **Drawing on receipt.** It drew every linked pane twice a frame while a band
  played.
- **Deferring the linked panes until the hand rests.** Rejected by the user on
  2026-09-24; only the peer copy waits.
- **Restoring or writing the per-scene remembered camera in a pane.** A turn
  remembered from another notebook raced the link, and one pane stayed tilted
  (the VASP pane the user saw).
- **A camera that a pane sends to the peer on every frame.** The peer draws
  every pane on the same card, and it took that card from the pane under the
  hand.

## Where it lives

- Every split page, served or in a notebook: the camera is written in the
  pointer event itself (`viewer/controls.ts`). The pane says so as it is
  written (`Viewer.whenViewSet`), the split places every linked pane in that
  task, and a pane told it only stands on it (`take` in `shell/pane.ts`). The
  draw each pane makes in that animation frame shows it.
- A linked pane does not echo back a pose the split set.
- `PEER_REST` and `toPeerAtRest` are in `shell/conversation.ts`.

## Status

- Until 2026-10-01 a notebook pane was a sandboxed iframe, and the page drew a
  copy of it from packets the pane sent (`viewer/gl/mirror.ts`). Everything
  that copy needed is gone with it: the page hazing the copy itself
  (`b7fcfa2`), drawing each pane's triad (`PaneAxesSurface`), taking the input
  over the panes (`shell/input.ts`, `shell/pane-input.ts`), numbering the views
  it handed out so a stale pose could not stand the copy back (`68feeaa`), and
  a pane standing on a linked view without drawing, since its draw was a packet
  the page threw away. Two failures of that copy are recorded here because a
  second copy of a pane must not come back: a pane that re-stated its old
  camera while a linked view was in flight stood its copy on the old camera
  under the new fog, and the five panes of the user's F12 split lit up one at a
  time as each happened to redraw (2026-09-30).

## Checks

- `web/scripts/notebook-split.test.mjs` fails if a linked pane moves in a later
  frame than the one dragged.
- `web/scripts/link-cost.test.mjs` prints what a turn costs: frames apart,
  pointer-to-picture ms, work per frame, traffic. Run it before and after any
  change to the split or the controls. `REAL=<page.html>
  REAL_PANES=<n>` adds a split of your own (a cell's `_repr_html_()`).
  Three things it once got wrong, each of which faked a result
  (fixed 2026-09-30):
  - **The hand's moves are sent on a clock of their own** (23 ms apart,
    which sweeps every phase of a 16.7 ms frame), never a fixed time after
    the browser acknowledged the last. Sent that way, each move landed
    wherever the page's frames happened to end, so a page that finished its
    frames sooner measured *slower* while the page's main thread did less work.
  - **A draw belongs to the animation frame it ran in** (the frame time its
    callback was handed), not to whichever frame start its clock time falls
    after; a long frame runs past the next one's start, and its last panes
    read as a frame late.
  - **A move is answered by the first draw after the page handled it**, not
    after it was made: a move made while a frame is being drawn is the next
    frame's, and the rest of that frame is the previous move's.
  - **A rail step is read from the phase a pane is drawn with**, not from the
    `uniform1f` calls: panes share compiled programs and three sets a uniform
    only where the program does not already hold it, so a second pane at the
    first one's phase made no call, and once playback kept its frames in place
    (one upload a data frame) the rail read 24 of 35 steps as a frame apart
    that `instant.test` showed were one instant.
- `busy/frame` counts only animation-frame callbacks and message handlers.
  Work React schedules after a frame, and layout and paint, are not in it,
  so it is not comparable across a change that moves work into or out of the
  frame; compare the main thread's total over a drag from a trace instead.
- The first build of the one document committed each triad in an
  animation frame asked for from inside the draw, which is the next frame,
  and in one document those commits ran ahead of every pane's next draw. The
  triad now commits in a microtask after the frame's draws (`viewerCamera` in
  `viewer/Axes.tsx`), so it is in the same frame as its scene, and the rings
  and far ends it fades out are no longer redrawn while unseen
  (`GizmoFace.tsx`). A pane no longer lays out a triad nobody sees.
  *(2026-11-29)* At rest that commit renders nothing: the triad's numbers are written onto its elements
  (`viewer/gizmo-figure.ts` `triadPainter`, `rendering/md60.md`); a hover, a drag or a new paint order renders.
