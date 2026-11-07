# Figure: text labels beside groups of atoms

## Demand

- Text put accurately next to a group of chosen atoms, as arrows are put next
  to chosen atoms. *(user, 2026-10-05: "u see that cavitas can add arrows next
  to selected atoms/groups. can u also add "add label" so that I can put text
  accurately next to groups of selected atoms")*
- Arrows and labels placed with one logic that saves space. *(user,
  2026-10-05: "ideally arrows and labels can have a smart logic to save
  space")*
- Python only, as `arrows=` is: no panel control, no live drawing. *(user,
  2026-10-05, choosing "Python only")* The live drawing part is superseded:
  every labelled object's text is drawn live, centred on its anchor
  (`live-text.md`, user 2026-11-04). The placement below is the picture's.
- Both placements available: a label kept touching its group, and a label
  moved to free space with a leader line to its group. *(user, 2026-10-05: "I
  want both methods to be avaliable")*
- Math in a label written as LaTeX `$...$`. *(user, 2026-10-05, choosing "Yes,
  $...$ subset")*
- The keyword is `text=`, since `labels=` already names a sequence's frame
  captions (`View(frames, labels=[...])`). *(user, 2026-10-05, choosing
  "text=")*
- Good design: learnt from the impeccable design skill, and decided with
  outside review. *(user, 2026-10-05: "I want
  good design. thus for the arrow and the text, u first learn impeccable, then
  consult [...] for advice")* The decisions advised and
  taken are the placement, leader, halo and keyword rules below.

## Behaviour

- One keyword, `text=`, on `View` and `save_frames`, beside `arrows=`:
  - `{"HCOO$^*$": [20, 21, 22, 23], "CO$_2$": "guest"}`: text to the atoms it
    names, which are site indices, an element or a part name, as `arrows=`
    takes them;
  - `{"CO$_2$": {"sites": "guest", "leader": False}}`: text to its atoms and
    options;
  - a list of dicts, each with `text` and `sites`, when one text is used twice;
  - `True` labels every part with its own name.

  A bad value is refused by name. There is no bare `{"text": ..., "sites":
  ...}` form: it would be ambiguous with a label whose text is "text".
- Options: `color` (CSS colour; default the picture's ink), `size` (type in
  CSS px, 12), `halo` (the border's CSS colour; default the picture's ground;
  `None` for none) and `halo_width` (its reach beyond the glyphs in CSS px;
  default 0.08 em), as on every kind of text (`live-text.md`), `margin` (px of air between the group and its label's halo, 4),
  `leader` (`True`: the label *may* leave its group on a leader, it does not
  always), `at` (`[right, up]` Å in the camera's plane from the group's centre:
  where the label box's centre stands, no search; a leader is drawn to it when
  it stands off the group).
- The group is the copy of its atoms that stands together: the first named
  atom's own drawn copy (the outlined copy when its part is outlined once),
  then, for each other atom, the drawn copy nearest the atoms taken so far. A
  molecule wrapped across a face is labelled where it is drawn whole.
- **Anchoring.** A label is a box anchored by the edge facing its group: on
  the group's right its left edge, on its left its right edge, above it its
  bottom edge, below it its top edge, all centred on the group's centre; a side
  label is centred on the middle of its main text, not on a box a superscript
  has made taller.
- **Candidates.** Sixteen directions round the group's centre on screen. In
  each, the box is pushed out until its halo clears every atom and bond of the
  group by `margin`: the label *beside* its group. With `leader=True` the box
  also stands 1, 2, 4 and 6 em further out (6 em, 72 px at 12 px, is the
  longest automatic leader).
- **Hard rules**, broken only when nothing else is left, and then the label is
  reported crowded and `save_frames` warns: never over an arrow, a dot, a cross
  or another label (halo and 2 px included); never a leader across another
  leader, a label or an arrow; never past the canvas.
- **Cost** among the rest:
  - the share of the box over atoms and bonds of anything else (×1);
  - the share of its leader over them (×0.25);
  - how much the picture's crop grows, the added area over itself plus the
    structure's (×0.3): one sum for every mark, so two marks in one margin pay
    for it once;
  - a leader: 0.15, and 0.02 an em of its length;
  - side preference worth at most 0.01: right, left, above, below, then the
    diagonals;
  - a group that also carries a motion arrow prefers its label on the arrow's
    tail side (0.02 at most).
- **Order.** Arrows are placed first: each belongs to one atom and has five
  places at most. Labels are then placed one by one, the most constrained
  first (fewest places that break no hard rule), then swept: each is lifted
  and placed again against all the others, while any label finds a cheaper
  place, at most five sweeps. After Christensen, Marks and Shieber (ACM TOG
  1995).
- **Leader.** Straight, no head, 0.75 px at 12 px type (scaled with `size`),
  in the label's colour over a halo. It runs from the middle of the label's
  edge facing the group, 2 px beyond the halo, to 2 px off the rim of the
  group's nearest atom. Drawn only when that gap is wider than 8 px.
- **Type.** The picture's own face (the title's and the legend's), regular
  weight, 12 CSS px. Plain text as typed; `$...$` is math: a letter italic, a
  digit or sign upright, a minus a true minus (−), spaces ignored, `_` and `^`
  lower and raise the next character or `{group}` at 0.7 the size, two levels
  deep, by 0.22 and 0.42 of the size it hangs from. `^*` is the plain
  asterisk at full size, which is drawn superior already (HCOO*); a `*`
  elsewhere in math is the operator ∗. Commands drawn: `\mathrm{}` and
  `\text{}` (upright; `\text` keeps spaces), `\mathit{}`, `\mathbf{}`, Greek
  letters (lower case italic, capitals upright), `\AA`, `\circ`, `\cdot`,
  `\times`, `\pm`, `\to`, `\rightarrow`, `\leftarrow`, `\leftrightarrow`,
  `\rightleftharpoons`, `\ddagger`, `\dagger`, `\infty`, `\approx`, `\sim`,
  `\leq`, `\geq`, `\neq`, `\prime`, spacing `\,` `\;` `\:` `\ ` `\quad`, and
  `\$ \% \_ \{ \}`. `\$` is a dollar sign outside math. Any other command, and
  an unclosed `$` or `{`, is refused by name. Python reads the text into runs
  once; the page only draws them.
- **Halo.** 0.08 em beyond the glyphs' outline (a 0.16 em stroke), in the
  background colour, every halo of a label laid before any of its ink; `halo`
  and `halo_width` set its colour (or none) and reach, and the clearances above
  use that reach.
- **Lines.** A `\n` starts a new line, each centred across the widest, 1.2 em
  apart; a side label is centred on the middle between its first and last
  lines' main text (`live-text.md`).
- Labels are inked onto the captured picture before it is cropped, so a crop
  keeps them, and in the panel's Save PNG when the view was built with
  `text=`. The face is waited for before the text is measured.
- A label none of whose atoms is drawn gets nothing, and `save_frames` warns,
  naming the text and why.
- `window.cavitas.text("painted")` returns the labels the last saved picture
  inked (text, sites, box, baseline, leader, place, crowded), in the page's CSS
  pixels on the uncropped picture; `window.cavitas.text()` is the plan for
  the canvas as it stands.

## Never

- A label on top of its own group's atoms.
- A label that needs neighbouring frames: a single structure takes labels.
- An arrowhead on a leader: it would read as motion.
- Callout columns stacked at the structure's side: deferred on review
  as routing complexity that also widens a cropped picture; short leaders and
  `at` cover it for now.
- A text asterisk raised again and shrunk for `^*`: it came out a speck.

## Status

- `save_trace` refuses `text=`: a trace renumbers its layers' sites, so the
  sites a caller names are not the ones drawn there *(from code)*.
- Labels and arrows do not see cavity markers: a label may stand over a
  drawn cavity *(from code; whether it should avoid them is not asked yet)*.
- Automatic arrows are not re-placed in the label sweeps; a label yields to
  an arrow, never the reverse.
- The face is the page's system face, not a bundled font, so measured widths
  can differ between machines, as the title's and legend's do.

## Where it lives

`cavitas/studio/labels.py` (the keyword, the math text), `cavitas/studio/document.py`
(`text=`), `cavitas/studio/movie.py` (`save_frames`, warnings),
`web/src/viewer/labels.ts` (plan), `web/src/viewer/label-paint.ts` (measure and
ink), `web/src/viewer/mark-scene.ts` (the camera, spheres and sticks the arrows
and labels share), `window.cavitas.text()`.

## Checks

`web/scripts/labels.test.ts`: a lone group's label clears it by margin and
halo, its main text centred on the group; a side taken by another atom is
passed over; arrows either side send it above; a group closed in all round
sends it out on a leader that ends 2 px off the rim and starts at the facing
edge, and `leader=False` keeps it touching; `at` is obeyed; a label at the
structure's edge stays inside rather than widen the picture; two labels never
meet; a label with no drawn atom is left out with why. Zeroing the hard-rule
weight fails the arrow and overlap checks.
`tests/test_labels.py`: every keyword form and refusal, the math runs, and in
Chromium a pair of CO2 whose painted label boxes hold not one non-background
pixel of the same scene shot without labels (it failed with 574 pixels when
cavity markers were drawn under them).

On a CI-NEB band of twelve alternating formates, frame 12, card camera
`(11, -1.6, -0.8)`, H arrows on, the twelve formates labelled `HCOO$^*$ 1..12`:
ten labels over 0% of the unlabelled picture's ink (arrows included), two over
9%, one sent out on a leader, none crowded or left out.
