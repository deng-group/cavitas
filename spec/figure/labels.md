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
- **Callouts: a label and a line pointing at a target, with the line and the label's place and orientation set dynamically.** *(user, 2026-12-03: "add this feature to cavitas: label + pointed line to target position with dynamic line and label position orientation. the subagent is supposed to do online research on existing algorisms of orienting the lines and the labels.")* What the target may be (atoms, a point in cartesian or fractional coordinates, a cavity marker), the keyword names and the live update rate are inferred, not the user's words.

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
- **Callouts** (`callout=True`, or a label naming `point=` cartesian Å, `fractional=` fractions of the cell, or `cavity=` a marker's label; exactly one of `sites`, `point`, `fractional`, `cavity`, each refused by name when wrong; a point or a cavity is always a callout and `callout=False` on one is refused):
  - Candidates are the leader places only (sixteen directions, 1, 2, 4 and 6 em out), never beside; the leader costs no fixed 0.15, only its length. With `at` the leader is always drawn.
  - The leader is the label leader above; one to a bare point ends 2 px off it and the point is marked by a dot 2 px across at 12 px, in the label's ink over its halo. A cavity target is its marker, a disc of the marker's radius.
  - After the sweeps, two leaders that still cross trade places, each label taking its candidate nearest the other's box, kept when the pair then costs less; up to three rounds.
  - **Live**, every callout is placed on the canvas by the same planner, against every atom and bond drawn and every other text shown. Between plans it is held as an offset on screen from the middle of its target, so it follows the target exactly as the view turns, zooms, pans and plays, and its leader is drawn again from box to target on every draw. A plan is made again at most every 150 ms while the view moves and once when it comes to rest. In a plan, the place a callout held is cheaper by 0.12 (`STAY`), so it moves only for a clearly better place or when its own breaks a hard rule. A callout that moves glides, its offset closing by $1 - e^{-t/\tau}$:
    - $t$: time since the last draw (ms), at most 100
    - $\tau$: the glide's time constant, 90 ms
- `window.cavitas.text("painted")` returns the labels the last saved picture
  inked (text, sites, box, baseline, leader, place, crowded), in the page's CSS
  pixels on the uncropped picture; `window.cavitas.text()` is the plan for
  the canvas as it stands.

## Never

- A callout re-placed from scratch on every draw: it jitters as the view turns (the jitter reported for Stein and Décoret 2008 and Götzelmann et al. 2006).
- Callouts only from a force-directed layout: it does not keep leaders from crossing.
- Labels inside their objects with no leader (Kouřil et al. 2019): the demand is a line to the target.

- A label on top of its own group's atoms.
- A label that needs neighbouring frames: a single structure takes labels.
- An arrowhead on a leader: it would read as motion.
- Callout columns stacked at the structure's side: deferred on review
  as routing complexity that also widens a cropped picture; short leaders and
  `at` cover it for now.
- A text asterisk raised again and shrunk for `^*`: it came out a speck.

## Status

- Live callouts are planned against every drawn atom: each plan is a pass over the drawn scene, at most every 150 ms while the view moves; on a scene of millions of atoms this is not yet capped *(from code)*.
- The static export and the embed page draw callouts only where they share the live overlay; no separate check covers them *(from code)*.
- The JavaScript unit checks of the callout planner and the Python refusals were written on 2026-12-03 and not yet run: no GPU node of ours was running to run them on.

- `save_trace` refuses `text=`: a trace renumbers its layers' sites, so the
  sites a caller names are not the ones drawn there *(from code)*.
- Labels and arrows do not see cavity markers: a label may stand over a
  drawn cavity *(from code; whether it should avoid them is not asked yet)*.
- Automatic arrows are not re-placed in the label sweeps; a label yields to
  an arrow, never the reverse.
- The face is the page's system face, not a bundled font, so measured widths
  can differ between machines, as the title's and legend's do.

## References

- Christensen, Marks, Shieber, "An empirical study of algorithms for point-feature label placement", ACM TOG 14(3), 1995, https://doi.org/10.1145/212332.212334 (candidate places and discrete gradient descent).
- Bekos, Niedermann, Nöllenburg, "External Labeling Techniques: A Taxonomy and Survey", Comput. Graph. Forum 38(3), 2019, https://arxiv.org/abs/1902.01454 (leader quality criteria, crossing removal by swaps).
- Ali, Hartmann, Strothotte, "Label Layout for Interactive 3D Illustrations", J. WSCG 13, 2005, https://dspace5old.zcu.cz/bitstream/11025/1441/1/Ali.pdf (switching labels to uncross leaders).
- Tatzgern, Kalkofen, Grasset, Schmalstieg, "Hedgehog labeling", IEEE VR 2014, https://doi.org/10.1109/VR.2014.6802046 (hysteresis: a layout kept until a threshold is passed).
- Madsen, Tatzgern, Madsen, Schmalstieg, Kalkofen, "Temporal Coherence Strategies for Augmented Reality Labeling", IEEE TVCG 22(4), 2016, https://doi.org/10.1109/TVCG.2016.2518318 (a limited update rate and hysteresis preferred to continuous updates).
- Vaaraniemi, Treib, Westermann, "Temporally Coherent Real-Time Labeling of Dynamic Scenes", COM.Geo 2012, https://www.cs.cit.tum.de/fileadmin/w00cfj/cg/Research/Publications/2012/Force_Labeling/2012_Vaaraniemi_Temporally_Coherent_Real-Time_Labeling_of_Dynamic_Scenes.pdf (labels held at screen offsets from their anchors, continuous moves).
- Stein, Décoret, "Dynamic label placement for improved interactive exploration", NPAR 2008, https://maverick.inria.fr/Publications/2008/SD08/ ; Götzelmann, Hartmann, Strothotte, "Agent-Based Annotation of Interactive 3D Visualizations", Smart Graphics 2006, https://doi.org/10.1007/11795018_3 (per-frame placement and its jitter).
- Kouřil et al., "Labels on Levels", IEEE TVCG 25(1), 2019, https://doi.org/10.1109/TVCG.2018.2864491 (internal labels in crowded molecular scenes).
- PyMOL `label_placement_offset` / `label_connector`, https://pymol.org/d/setting:label ; ChimeraX `label`, https://www.cgl.ucsf.edu/chimerax/docs/user/commands/label.html (manual offsets, no search).

## Where it lives

`cavitas/studio/labels.py` (the keyword, the math text), `cavitas/studio/document.py`
(`text=`), `cavitas/studio/movie.py` (`save_frames`, warnings),
`web/src/viewer/labels.ts` (plan, callouts, uncrossing), `web/src/viewer/label-geometry.ts` (boxes, discs, leaders), `web/src/viewer/live-callouts.ts` (live callouts: memory, update rate, hysteresis, glide), `web/src/viewer/label-paint.ts` (measure and
ink, `paintLeader`), `web/src/viewer/mark-scene.ts` (the camera, spheres and sticks the arrows
and labels share), `window.cavitas.text()`.

## Checks

`web/scripts/callouts.test.ts`: a callout to atoms never stands beside them; a callout to a point puts its dot on the point and its leader ends 2 px off it; six callouts into one tight cluster cross no leaders and none is crowded; a held place survives a small obstacle (hysteresis) and gives way to a large one; the glide closes $1 - 1/e$ in one time constant and arrives; between plans a callout follows its target exactly and asks for a draw when the next plan is due; turning the view 2° at a time for 8° moves no callout. `tests/test_labels.py`: callouts to atoms, a point, a fractional point and a cavity, and each refusal.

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
