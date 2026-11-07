# Figure: text printed on cavities

## Demand

- Non-label text on cavities, as on atoms. *(user, 2026-10-07: "see if we can
  add non label text to cavities, just like how we do with atoms. if such
  feature does not exist, create a plan file")* The plan was then
  asked to be implemented the same day.
- For a slide: "LC" and "SC", "large" and "small", a free radius or a letter
  on a chosen marker, sized in the picture's type scale, readable over the
  translucent marker and the atoms behind it. *(from the plan, written for
  a slide)*
- Indicator lines as for atoms, simple, every feature kept. *(user,
  2026-10-07: "Default use indicator lines just like how atoms do so, make it
  simple but preserve all features")* A leader only when needed, in the look
  of `atom_text`. *(user, 2026-10-07, choosing "Only when needed" and "Like
  atom_text")*
- The text is at the centre of the circle. *(user, 2026-10-07: "Bruh the text
  should be in the center of the circle")* So a leader is for a text that
  cannot stand at its centre, not a placement beside the marker.
- The indicator lines are off by default. *(user, 2026-10-07: "And this
  indicator lines is default off")*
- A cavity's badge and its text are different things. *(user, 2026-10-07: "So
  u see the designed difference between cavity label and text")* The badge
  (`labelCavities`) is the marker's name in the cavity's colour, a live
  setting; the text is the caller's words, in pictures only.
- A text never covers a motion arrow: the arrow keeps its place and the text
  moves out, by default. *(user, 2026-10-08, choosing "Move it, by default"
  when asked what to do where an arrow covers a cavity's text centre; asked
  for by slide pages, where the travelling CO2's arrow stands at the
  centre of the cavity it enters)*

## Behaviour

- One keyword, `cavity_text=`, on `View` and `save_frames`, beside
  `atom_text=`:
  - `True`: every cavity drawn carries its own label;
  - a label or a family (the label with its number dropped), or a list of
    them: those cavities, their labels;
  - `{label or family: text}`: those cavities, that text; a label given beside
    its own family keeps its own text;
  - a dict of options, `cavities` (any of the above) with `size`, `color`,
    `periodic`, `leader`, `halo` and `halo_width` (as on atoms:
    `atom-text.md`); a list of such dicts is one each. A `\n` starts a new
    line, the block centred on the marker.

  A name that matches no cavity, and a scene with no cavities, are refused by
  name.
- The look of `atom_text`: the picture's face at weight 600, near-black inside
  a white border, one size per spec fitted to the smallest chosen marker
  within 7 to 12 px unless `size` is given. A leader is a line in the same ink
  over the same white border.
- It stands at the centre of the cavity's own marker in the central cell;
  with `periodic` at the centre of every copy drawn as well.
- Down an axis cavities line up and share a centre. The cavity nearer the
  camera keeps the centre *(from code: the first build printed "SC" over the
  visible LC marker)*. Each one behind is left out, naming the one in front
  and `leader=True`, and `save_frames` warns.
- With `leader=True` it is moved out instead by the `text=` planner with its
  marker as the group (margin 4 px; the same sixteen directions, hard rules
  and costs, planned together with any atom labels), always on a leader to its
  own marker's rim, clear of every centred text.
- A centre whose text box (white border included) a motion mark's painted
  shape covers is held by the mark, with or without `leader`. The text moves
  to the nearest place inside its own circle, a pixel at a time, straight
  headings before slanted, clear of every mark and centred text (reported as
  `nudged`); when the circle has no such place it goes out on a leader as
  above (`away`). It still holds its centre, so copies behind it are left out
  as behind any text. Texts hidden behind a nearer cavity keep the rule above.
  *(from code, 2026-10-08: inside first keeps the text on its circle, as the
  user's centre rule asks, and the picture's size; 504 at 124 pt)*
- A cavity whose own marker is not drawn (filtered out, behind the camera)
  gets nothing, and `save_frames` warns naming it; a moved text that finds no
  clear place is warned of as a crowded label is.
- `window.cavitas.cavityText("painted")` returns the texts the last saved
  picture inked (label, text, centre, size, colour, copy, place `centre`, `nudged` or
  `away`, and when moved its box, leader and crowded) and the cavities left
  out with why.
- Drawn on the live canvas too, centred on each marker, with no leader and no
  nudge: a text whose centre a nearer cavity's holds is left out live
  (`live-text.md`, user 2026-11-04, superseding "pictures only"). `save_trace`
  refuses it.

## Where it lives

`cavitas/studio/cavity_text.py` (the keyword), `cavitas/studio/document.py`
and `cavitas/studio/movie.py` (wiring and warnings),
`web/src/viewer/cavity-text.ts` (which markers, centre and overlap),
`web/src/viewer/labels.ts` and `label-paint.ts` (placing a moved text, the
`PRINTED` look), `web/src/viewer/mark-scene.ts`.

## Checks

`web/scripts/cavity-text.test.ts`: centred on the marker; one fitted size
within 7-12 px; own marker only unless `periodic`; a cavity not drawn left out
with why; near-black ink by default; of two sharing a centre the nearer keeps
it, and the other is left out naming it, or with `leader` moved out on a
leader ending at its own rim, clear of the centred texts.
A text over an arrow moves without `leader`, the arrow left where it was: inside a marker with
room, the least way; out on a leader otherwise; copies behind it left out; the same with `leader`.
In Chromium, its painted place is `nudged` or `away` and clear of the arrow.
`tests/test_cavity_text.py`: every keyword form and refusal, and in Chromium
two texts at their markers' centres with near-black ink and white border.
On ALF frame 0 with `{"A": "LC", "B": "SC"}`: tilted, all eight at their
centres; down c, four at their centres and the four behind left out with a
warning each, or with `leader=True` on leaders, none crowded or left out.
