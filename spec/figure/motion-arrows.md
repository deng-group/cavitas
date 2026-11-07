# Figure: arrows showing which way atoms move

## Demand

- Arrows generated automatically at a frame (for example frame 12 of a band)
  that show clearly how atoms move, such as the formate C–H's H. Creative and
  designed: clear, not crowded, and showing the direction clearly, including
  into or out of the page. *(user, 2026-10-03: "can u automatically generate
  arrows, e.g. at frame 12, which indicates the movement of atoms cleatly, say
  the formate's C-H's H atom's movement direction. I expect some creativity
  and design, which, while make it clear, not crowded, yet shows the direction
  of the movement of the atom, e.g. into or out of the page, clearly.")*
- For image export. *(user, 2026-10-03: "I think u r clear that this is for
  image export")*
- The tangent, not the full path. Where to put an arrow automatically is a
  skill; tried on other frames, such as the band's other peak, where atoms are
  hidden. *(user, 2026-10-03: "Try not make it full path, lets look at tangent
  because where to automatically put the arrow is a piece of skill, u can try
  other frames eg the other peak on the neb, which have hidden atoms.")*
- Define what an arrow does when its hidden atom has a border drawn through.
  *(user, 2026-10-03: "Given if hidden atoms are given penetrative border, how
  should the arrow behave")*
- Try different styles and pick the best; flexible, with a clean Python
  interface; arrow colour, size, margin and orientation can be changed.
  *(user, 2026-10-03: "Go try different style and pick the best method from
  your preference. … Make it flexible tho, and make the pythob function
  interface clean"; "Eg pick some arrow style, allow user change arrow color
  size and margin orientation etc pls also design")*
- Arrows may overlap atoms, and that is the default. *(user, 2026-10-03: "can u
  make a sample plot, which I allow arrow to overlap atoms (and u can set it
  default)")*
- Two arrows very close and pointing the same way are drawn once, after
  looking at how others do it. *(user, 2026-10-03: "Add a rule, if 2 arrow are
  very close and they are same direction, we draw them once"; "Search on line
  see how others do it, then implement")*
- One placement method for every direction, because arrows for vertical
  movement overlapped more. *(user, 2026-10-03: "vertical movement seems to
  have more overlapping arrows. Thus i want a more universal arrow method. U
  can design it for me")*
- ⊙/⊗ are drawn on the atoms. *(user, 2026-10-03: "⊙/⊗ i like rhis being
  drawing on to the atoms")*
- Write it in the spec, simplify the Python interface, commit. *(user,
  2026-10-03)*
- Arrows and the new text labels placed with one logic that saves space, and
  the arrow's design reviewed with the impeccable skill and a second review.
  *(user, 2026-10-05: "ideally arrows and labels can have a smart logic to save
  space"; "for the arrow and the text, u first learn impeccable, then consult
  [...] for advice")* See `labels.md`.
- For the slides, a caller plans each mark itself (direction, place, size) and
  cavitas paints that plan exactly and says what it painted: an arrow speaks
  for the whole formate, and every arrow on every slide is the same size.
  *(user, 2026-10-03, settled over several rounds for a slide deck; "check
  the image and arrow before putting them into ppt")*
- A dot or cross that is visibly intended, the same on every slide. *(user,
  2026-10-03: "add a circle to it to show that it is intentional? but the
  circle is tricky as different atoms have different size")* Opt-in, the
  defaults unchanged. *(user, 2026-10-03, choosing "opt-in keys": a spec that
  gives `ring=` or `tail=` draws its own fixed-size ring, at the tail if given)*

## Behaviour

- One keyword, `arrows=`, on `View` and `save_frames`. `True` takes every
  site moving at least half as far as the fastest at that frame; `"H"` an
  element or a part name; a list of indices those sites. A dict sets `sites`
  and any of `style`, `color`, `size`, `length`, `margin`, `orientation`,
  `place`, `overlap`, `merge`; a list of dicts is one spec each. A bad value
  is refused by name.
- The direction is the tangent at frame k, from frame k−1 to frame k+1 (one
  side at the ends). Every arrow has the same length (`length`, default 1.1 Å),
  because NEB images are spaced evenly by construction, so the spacing says
  nothing about speed.
- Within 60° of the page an arrow is drawn, foreshortened as the camera sees
  it and widened at its nearer end. Further out, a ring on the atom holds a dot
  (towards the viewer) or a cross (away). The symbol is always on its atom
  *(user, 2026-10-03)*.
- Placement, `place="auto"` (default), is one rule for every direction. The
  direction never moves; only the arrow's position does. Five candidates:
  - from the rim ahead;
  - from the rim 45° to either side;
  - beside the atom on either side.

  Each is scored on what its painted ink would cover on screen, at any depth,
  sampled along its centre line, along both edges of its shaft's halo and at
  its barbs: drawn atoms and sticks (×1), marks already placed (×2), the
  canvas edge (×3), and how much the picture's crop grows for it, the added
  area over itself plus the structure's (×0.3, the same sum the labels pay),
  plus a preference of 0 for ahead, 0.1 for diagonal and 0.2 for beside. What
  touches the atom on screen -- a neighbour overlapping its disc, its own
  bonds -- is not counted where the arrow leaves the atom (within its radius,
  the margin and two barbs of its centre), and is counted beyond. The
  cheapest candidate wins. `place="ahead"` or `"beside"` fixes the position
  *(user, 2026-10-03; envelope, departure region and crop from review,
  2026-10-05)*.
- `overlap=True` (default): an arrow may lie over atoms when nothing clearer is
  free, drawn solid, and a buried atom keeps its mark *(user, 2026-10-03)*.
  `overlap=False` also scores what stands in front of the arrow's own depth:
  - spheres drawn at opacity 0.6 or more hide it (half-opacity periodic copies
    are seen through);
  - a hidden stretch is drawn as its outline;
  - an atom at least 90% hidden gets no mark unless its part has an edge drawn
    through, and `save_frames` warns, naming the site and the fix.
- `merge` (default 12 px; `True` is 12, `False` is none): two marks of one
  spec are drawn once when all of these hold:
  - they are the same kind: two arrows, two ⊙ or two ⊗;
  - they point within 20° on screen and tilt within 30° out of it;
  - their atoms stand closer than `merge` on screen.

  The mark stays on the member most in view (nearest among equals), in the
  members' mean direction, and lists every site it stands for. It stays the
  kind its members were: two arrows whose mean leans past 60° are still one
  arrow. Each candidate
  is compared with the mark it would join, so a row cannot chain into one
  arrow. A ⊙ beside a ⊗ is never merged.

  This follows Telea and van Wijk (Vis 1999), who merge neighbouring arrows
  that point alike and stand close, and draw their mean. It departs from them
  twice: closeness is a circle, not their ellipse stretched along the arrow,
  and the arrow stays on a real atom, not at the cluster's centre. VMD's NMWiz
  does not merge; it thins by selection *(user, 2026-10-03)*.
- An atom whose part has an edge takes the edge's colour for its mark, and the
  edge serves as the ⊙/⊗ ring.
- An atom drawn faint (a group below 0.6 opacity) keeps its mark; it only
  hides nothing behind it. An atom at or behind a perspective camera's plane
  gets none.
- Style `solid` (default), `dart` or `line`. A head is never wider, barb to
  barb, than 0.7 of the arrow's length, so a short arrow is not a triangle. The colour is the picture's ink
  (whichever of white or near-black reads on the background) unless a part
  edge or `color` says otherwise. Every mark has a halo in the background
  colour, so it reads over any atom.
- The marks are inked onto the captured picture before it is cropped, so a
  crop keeps them, and they show in the panel's Save PNG as well. The live
  canvas does not draw them.
- A trace refuses `arrows=`, naming `save_frames`.
- A keyword value that is not a finite number (NaN, infinity) is refused by
  name; numpy integers, floats and one-dimensional arrays are taken as Python's
  own; `overlap` is True or False; `arrows=[]` is no arrows.
- `save_frames` warns of what the still it has just written left out, read
  from that picture's own plan.
- A caller's own plan: `direction` (a world vector drawn instead of the
  tangent), `foreshorten=False` (an in-page arrow drawn flat at its full
  `length`, no taper; past 60° still a dot or cross) and `tail` (`[right, up]`
  Å in the camera's plane from the atom's centre: where the arrow starts, no
  placement search). A scene of one frame draws the specs that give
  `direction` and lists the rest as omitted.
- A dot or cross from a spec that gives `ring` (CSS px) or `tail` draws a ring
  of its own: `ring` pixels in radius (or the atom's radius plus `margin` when
  only `tail` is given), centred at the tail (or on the atom), in the mark's
  colour, never the part edge. A ring given on an outlined atom with no tail is
  a second ring round it, as asked. Without either key, the symbol is as above.
- A legend saying what the marks mean. *(user, 2026-10-03: "add legend for
  arrow, dot, and cross's meaning with adjustable legend position (also include
  if its even turned on or not)"; the proposed design confirmed the same day)*
  `arrow_legend=` on `View` and `save_frames`: off by default; `True`, or a
  dict of `corner` (`"top-left"`, `"top-right"` (default), `"bottom-left"`,
  `"bottom-right"`), `place` (`"outside"` (default) beside the drawn
  structure, level with its top or bottom, `gap` px off its left or right
  edge; `"inside"` within its box at that corner), `gap` (8 px), `size` (type,
  12 px) and `labels` (any of `arrow`, `toward`, `away`). It lists only the
  kinds the picture inks, in that order, each glyph drawn as the picture's
  first mark of that kind; each row is as tall as its glyph, head and halo
  included. A cropped picture grows to keep it, `save_frames` included (its
  stills are shot with room either side and trimmed to one box); an uncropped
  one holds it inside the canvas. Python only, no panel control *(user,
  2026-10-03: "No GUI needed but add python control")*.
- The legend as a picture of its own, set apart from the structure. *(user,
  2026-10-05: "make a separate legend image generation logic on cavitas ...
  always put at bottom right with the font size matching the target"; "for dot
  and cross u add legend as well")* `arrow_legend` also takes `place: "alone"`
  (the saved picture is the legend by itself, just its size, at the picture's
  density, nothing else drawn; its glyphs still take the picture's marks, so the
  caller plans the same arrows), `layout` (`"column"` (default) stacks the rows,
  `"row"` sets them side by side on one line, 1.6 type sizes apart) and `kinds`
  (`"inked"` (default), or a list of `arrow`, `toward`, `away` listed whether or
  not the picture inks them, a kind it does not ink drawn in its first mark's
  colour, style and size; a dot or cross borrowed from an arrow takes a ring as
  tall as the arrow's head). An arrow glyph is 16 to 40 px long at the default
  12 px type and keeps that share of the type at any size, so large type set for
  a dense picture does not shrink the arrow to a dot.
- `window.cavitas.arrows("painted")` returns the marks the last saved picture
  inked, recorded once they are on it, in the page's CSS pixels on the
  uncropped picture: the same numbers at `scale=1` and `scale=2`.
- A picture asked at a density whose canvas the browser will not hold is drawn
  at the highest density it will (5 becomes 4.8 on a 1200 px page), never
  enlarged and shifted against the marks.

## Never

- The full path drawn as a curve (first proposal): the user asked for the tangent.
- A ⊗ drawn with a halo over the atom: on a hydrogen it hid the atom entirely.
- A ring of its own on an atom that has a border: two concentric rings.
- An arrow placed behind its atom, pointing at it: it reads as "this atom", not
  as motion.
- ⊙/⊗ standing beside the atom on a tick: the user wants them on the atom.
- A diagonal "out of the page" arrow beside the atom: on paper it reads as
  in-page diagonal motion, and the axis display already writes that direction
  as ⊙.
- A merged arrow on the frontmost member: at frame 12 that put both merged
  arrows on H20 and H22, which are nearer but 100% hidden behind a C.
- Telea's 2:1 ellipse for closeness: at 7 px/Å a 12 px ellipse reaches 3.4 Å
  along the arrow.
- Counting atoms only when placing: at frame 20, H29 and H30 were moved beside
  their atoms, across an O and its bonds, because the bonds scored nothing and
  the C right behind the H scored 0.22 against "ahead".
- Avoiding atoms by default, with hollow stretches and buried atoms left out:
  replaced by overlap as the default (user, 2026-10-03); kept as `overlap=False`.
- The keys `share`, `head_on`, `through` and `place="behind"`: folded into
  fixed choices to keep the keyword small.

## Status

- Perspective is approximated per atom; pictures are normally orthographic.

## Where it lives

`cavitas/studio/arrows.py` (the keyword), `cavitas/studio/document.py`
(`arrows=`), `cavitas/studio/movie.py` (`save_frames`, warnings),
`web/src/viewer/arrows.ts` (plan), `web/src/viewer/arrow-paint.ts` (ink),
`web/src/viewer/mark-scene.ts` (camera, spheres and sticks, shared with labels),
`web/src/viewer/arrow-legend.ts` (the legend),
`web/src/viewer/screenshot.ts` (`marks`), `window.cavitas.arrows()`,
`web/src/viewer/gl/density.ts` (`sizeWithinBuffer`).

## Checks

`web/scripts/arrows.test.ts` covers placement, kinds, taper, hidden stretches,
borders, merging, and the up-under-a-column, stick and touching-neighbour
cases. Mutations it catches: the dot and cross swapped, the tail-clearance
correction removed, the coverage score removed, and the merge anchored on
the frontmost member. `tests/test_arrows.py` covers the keyword, every
refusal, and a synthetic band in Chromium; a capture at device ratio 5 on a
1200 px page keeps each atom exactly below its mark (it failed by 5.7 and 20 px
before the buffer fix), and a 2x capture reports the marks a 1x one does.

`web/scripts/arrows.test.ts` also holds: two merged arrows at 59.8° stay an
arrow; 300,000 drawn atoms plan without overflowing the stack (it threw
before 2026-10-05); an atom behind a faint one keeps its arrow.
`tests/test_labels.py` holds the NaN, numpy and `overlap` refusals.

On a CI-NEB band of twelve alternating formates, frames 12 and 20, with the card camera
`(11, -1.6, -0.8)`:
- Every reported direction and angle matches an independent numpy computation.
- With `overlap=False`, frame 12 omits H20 and H22 and frame 20 omits H21, H28
  and H31: exactly the atoms that computation finds 100% hidden.
- By default all twelve H carry a mark.
- Frame 12 draws ten marks: H23 stands for H20 and H21 for H22, on the H in
  view. Frame 20 merges nothing.
- At frame 20 H30 starts at the rim 45° off ahead, clear of the bond, where
  "ahead" crossed its own C and "beside" an O. H29 did too until 2026-10-05;
  scored on its whole painted envelope, the 45° place covers 24% and ahead 28%,
  less apart than ahead's 0.1 preference, so it now starts ahead. H13 at frame
  12 moved the other way on a tie (0.307 against 0.310). Every other mark,
  merge and omission is as before, by both `overlap` settings.
