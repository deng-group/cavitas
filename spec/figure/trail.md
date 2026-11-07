# Trail: where a molecule has been, on a single frame

## Demand

- Earlier positions of the moving molecule drawn into the same picture, each one outlined and labelled with its
  frame number, so the path is seen. *(user, 2026-10-09: "sample some CO2 ... copy them, and give them black
  background, so that we see the previous CO2, worth label on the edge O with frame number so that its clear")*
- Not dark: the copies were outlined as thickly as a `--border` and read as one black mass. *(user, 2026-10-09: "the
  CO2 looks too dark, also consider put numbers onto the atoms. its not looknig good, improve it")*
- The number is on an atom, shown through whatever covers it. *(user, 2026-10-09: "put numbers default on atoms with
  penetration, which I think is clearer")*
- Opaque and unfogged by default. *(user, 2026-10-09: "default no fog nor transparency")*
- By default the frames are chosen, not listed. *(user, 2026-10-09: "the algorism should pick best distribution of
  frames for a continuous minimal overlapping trajectory")*
- An option on the single-frame picture, never a mode of its own: every other option still works with it. *(user,
  2026-10-09: "it should be like a additional option based on single frame export so default it has all options,
  with additional option of having this trajectory, instead of the reverse"; "consider make it a cavitas feature
  bro")*
- The shown molecule is not singled out: no thicker border, no arrow of its own. *(user, 2026-10-09: "we dont need
  the arrow and dont need to make that CO2 thicker border, we can even remove that CO2 since we show trajectory")*
- Easy, with one guest tracked through the whole band. *(user, 2026-10-28: "we should be able to make this kind of
  plot very easily, with only one guest tracked throughout")* The plain call
  `cavitas.save_frames(band, "out", frames=[23], trail="auto", camera_angles=..., show_cavities=True)` draws it.
- A newer frame sits on an older frame, whatever the camera. *(user, 2026-10-28: "the molecule's layer thing must be
  made clear, ie, newer frame must sit on older frame ... as different angle this layer issue might change")*
- `"auto"` judges in space, not on screen. *(user, 2026-10-28, chose it: on screen a CO2 seen end-on overlaps its own
  turn, and the turn was not drawn)*
- Each pose drawn once and whole: no periodic repeat of it, and a molecule on a cell face reaches past the face rather
  than being cut. *(user, 2026-10-28, chose "keep molecule whole")*
- The slide pictures are drawn with `rendering="matte"`. *(user, 2026-10-09: "I think we now use matte for scene")*
  The trail does not set the rendering; the caller does.

## Behaviour

`trail=` is one keyword of `View`, and so of `save_frames`, `stills` and every picture built on a View of a sequence.

```python
cavitas.View(band, trail=[0, 8, 12, 16, 30])          # these frames
cavitas.View(band, trail="auto")                      # chosen: see below
cavitas.View(band, trail={"frames": "auto", "frame": 24, "sites": [104]})
cavitas.View(band, trail={"path": [0, 0.25, 0.5, 1]})  # points along the band, on a spline
cavitas.save_frames(band, "stills", frames=[24], trail="auto")   # one frame: it is the shown frame
```

- **The molecule** is the bonded, free (not framework) molecule holding `sites`; by default the free molecule that
  travels furthest over the sequence.
- **One sequence**: with a trail the band is drawn as one sequence (one document whose frames are the band's one
  continuous coordinates, as VMD's "Draw Multiple Frames" and OVITO's unwrapped trajectories draw them), whatever else
  is given, a cavity list included. Its bonds are the reference frame's, and stay true in every frame because every
  frame is the reference plus the path actually walked.
- **A copy** is that molecule as the scene draws it at a trail frame (the sequence's own unwrapped coordinates, rebased
  on the drawn structure), appended after every frame's atoms: no index of the structure changes, so every other
  keyword (`parts`, `arrows`, `atom_text`, `text`, cavities, cut, window) names the same atoms as without a trail.
- **Bonds**: a copy is bonded only inside itself, never to another copy, the shown molecule or the framework, however
  close; the structure's own bonds are as without a trail.
- **Look**: each copy opaque, unfogged, outlined 0.06 A in `#000000`, drawn once, whole: its periodic repeats not
  drawn. The shown molecule is drawn the same way unless a part of the caller's already holds it, which then keeps its
  own look.
- **Order**: every pose, the shown one included, painted in band order (frame number, or the path value, the shown
  frame at its own path value): a later one covers an earlier one wherever they overlap on screen, from any camera.
  The framework in front still hides them by depth (stacked parts, `spec/figure/parts-and-borders.md`), and inside one
  pose the atoms hide one another by depth.
- **One image**: every pose, copies and shown one, is drawn in the lattice image the shown pose takes under the
  window's guest rule (`spec/rendering/lattice-window.md`), so the trail moves as one with `box={"guests": ...}` and
  a band through a face is not split by the page placing each pose by its own centroid *(from code, 2026-10-29)*.
- **Cavities**: `show_cavities=True` with no cavities given draws the shown frame's cavities (the first frame's when
  none is shown), searched on that frame as the band holds it, before any copy is added, its molecules kept out of the
  host as for a single structure.
- **Labels**: each copy's frame number (a path value as written) on one atom of the molecule, the same in every
  copy: the end atom (one bond inside the molecule) leading the travel (first to last frame) over all the copies; for
  a molecule turning in place (travel under 1 A) the end atom furthest from its centre. Printed as `atom_text`, so
  shown through what covers it. Where its box (width by its characters, `label_clear` the width of two) would overlap
  a label already placed (the shown frame's first, then band order) it is dropped with a warning, never moved.
  *(user, 2026-10-09: "I think 8 is not in the right atom"; then "it needs to be a general tool, meaning should
  work with whatever molecule. but if its starts and ends with numbers at O, then the number position needs to be
  consistent")* `labels=False` places them without printing, for a caller
  that prints them itself (`document["trail"]["labels"]`).
- **`"auto"`**: a chain from the shown frame (`frame`, or the one `save_frames` writes; else the first) out to each
  end: each next copy is the furthest frame that still touches the one before (a drawn atom, outline included,
  within reach of one of the other, in space whatever the camera; an atom moving less than half as far as the
  molecule's furthest, the one it turns about, touches nothing), so the copies meet without piling up; the end frame
  takes the place of a last pick it would touch, and a copy standing where another already stands (each atom matched
  one to one with an atom of the same element of the other within 0.25 A, a 180 degree flip included) is left out. At most seven outlined
  groups exist in a scene (cavitas's stencil): a longer chain is thinned evenly, its ends kept. *(from code: the
  user asked for "best distribution ... continuous minimal overlapping"; a chain of touching copies is that reading,
  after evenly spaced non-overlapping copies drew only one copy on a CO2 that slides end-on)*
- **`path`**: s/s_end, s the cumulative path length over every atom; each atom of the molecule follows a cubic spline
  of its coordinates through every frame. A copy whose bond lengths are more than 0.02 A off the nearest frame's is
  warned about.
- **Refusals**: a target that is not a sequence; a frame outside it (naming the frame and the length); a `sites`
  atom of the framework; more than seven outlined groups.
- `document["trail"]` records the frames, the shown frame, the molecule's sites, each copy, the labels and any
  dropped label.

## Never

- Copies appended as plain atoms with bonds found from distances: two positions 1.7 A apart are bonded into chains,
  and a CO2 copy is no longer a CO2 (2026-10-09).
- Labels beside the atom: they floated into empty space in a turn in place and read as belonging to nothing.
- The shown molecule's label moved to a shared atom (a fan's C): every copy of a turn in place shares it.
- A crowded label moved to another atom of its copy (its other O, its C): the numbers then stand on different ends
  and the trail cannot be read as one atom's path.
- Translucent or fogged copies by default.

## Status

- Built 2026-10-09. The overlap test of `"auto"` uses the drawn atom radii (covalent x `atom_scale`), not sticks.
- 2026-10-28: one sequence, band order with the shown pose in its place, one placement per pose, auto in space,
  cavities searched for a band.
- 2026-10-28: inside one pose the atoms and sticks hide one another by depth. A pose is drawn only where no later
  pose's silhouette is marked in the stencil, so it shares no pixel with a later pose and may write depth; where a
  later layer is unmarked, shares the pose's bit (a merged trace) or is faded, the pose paints in order as before
  (`bodyCut` in `web/src/viewer/gl/scene.ts`). Where a later pose stands behind the framework and an earlier one in
  front of it, the framework is seen there: the earlier pose is cut by the later one's silhouette.

## Where it lives

`cavitas/studio/trail.py`; the hooks in `View.__init__` (`cavitas/studio/web.py`) and in `movie._viewer` (the route of
`save_frames` and `save_movie`), the shown frame in `save_frames` (`cavitas/studio/movie.py`), the labels kept beside a
picture's own `atom_text` in `mark_fields` (`cavitas/studio/still_page.py`). `with_trail` hands back a `FrameSet`, which
`_build_frames` (`cavitas/studio/selection_view.py`) draws as one sequence with any cavity list given. The trail's
explicit bonds reach the trajectory's reassembly (`_union` in `cavitas/studio/trajectory.py`), which before 2026-10-09
perceived its own and joined two copies across a cell face into one molecule, carrying one of them a cell away. Before
2026-10-28 a band given with a cavity list was drawn as one document per frame, each frame as its file wraps it, and
the reference frame's bonds then crossed the cell in every frame wrapped differently. Guide: `docs/trail.md`.

## Checks

`tests/test_trail.py`: copies bonded only inside themselves; a pose's own C hides its far O seen end-on (pixels); indices unchanged; every pose stacked in band order,
the shown one in its place; each pose drawn once; labels on the leading atom, dropped when crowded; `"auto"` copies
pairwise clear and spread, a turn in place fanned out seen end-on; a band with a cavity list drawn as one sequence,
no bond longer than 3 A in any frame, wrapped per image too; `show_cavities=True` searches a band; refusals by name.
