# Figure: the text of labelled objects, live on the canvas

## Demand

- **Text on contact lines, in two lines, black in a white border.** *(user, 2026-11-04, on a notebook view of a MOF
  binding site with dashed contact lines from `shapes=`: "turn them dash lines with different color, with black text
  mentioning what they are, \n, distance in A (2 line, horizontally centered, black color white border).")* The text
  is the caller's `text` on each line (`"O···H–C\n2.620 Å"`): a name, a line break, the distance.
- **In the live viewer, not only on pictures.** *(user, 2026-11-04, asked whether to add it to the live viewer, where
  a shape's `text` was inked on saved pictures only, chose "Add live labels to cavitas".)*
- **One live label layer for every kind of labelled object.** *(user, 2026-11-04: "live label should be something that
  applies to all object I dont know how cavitas is currently being designed".)* So `text=` labels on atoms
  (`labels.md`), `atom_text=` (`atom-text.md`), `cavity_text=` (`cavity-text.md`) and a shape's `text` (`shapes.md`)
  are all drawn live, from the same scene fields, with one style vocabulary. The key names `halo` and `halo_width`,
  the live placement and the pixel-size border are inferred, not the user's words.

## Behaviour

- **Every labelled object's text is drawn over the live canvas**, in the notebook, a served page and a split pane:
  each `text=` label, `atom_text`, `cavity_text` and shape `text` the scene carries, and those an agent hands a view
  that is already open (`cavitas annotate`, `view.agent.annotate`; `ViewerHandle.setMarks`) *(from code)*.
- **Centred on its object's anchor**, with no search and no leader: a `text=` label on the middle (mean, in 3-D) of
  the copy of its atoms that stands together, moved by `at` when given; a shape's on its centre, a line's on its
  middle; `atom_text` on its atom's own drawn copy; `cavity_text` on its marker's centre (and on every copy with
  `periodic`). A text= label or a shape's text is centred by its box; printed text by its block's middle, as in a
  picture. The emptiest-place search, the leaders, the nudges off arrows and `leader=True` on `cavity_text` are the
  picture's only (`labels.md`, `cavity-text.md`): live, a cavity's text whose centre a nearer cavity's text holds is
  left out.
- **Screen-facing, constant pixel size** (`size` / `text_size` in CSS pixels; printed text fitted to its atoms or
  markers as in a picture, so it follows the zoom within 7–12 px), redrawn on every draw: it follows its anchor as the
  view turns, zooms and pans, and as frames play.
- **An overlay.** It is drawn over the scene, so a covered object's text still reads. A text whose box, border
  included, stands wholly off the canvas, or whose anchor is behind the camera, is not drawn.
- **Lines.** A `\n` in any text starts a new line: each line is centred across the widest, the next baseline 1.2 em
  below (further where a script reaches), the same live and in pictures. Python reads `$...$` math one line at a time,
  so a `$` must close on its own line, refused by name otherwise. Math is drawn live exactly as in pictures (the runs
  Python read; `labels.md`).
- **One style vocabulary**, the same keys on every kind (a shape's take the `text_` prefix its other text keys carry):

  | | `text=` | `atom_text=`, `cavity_text=` | shape |
  |---|---|---|---|
  | ink | `color`, default the picture's ink | `color`, default near-black `#111111` | `text_color`, default the picture's ink |
  | size, CSS px | `size`, 12 | `size`, fitted 7–12 | `text_size`, 12 |
  | border colour | `halo`, default the picture's ground | `halo`, default white | `text_halo`, default the picture's ground |
  | border reach, CSS px | `halo_width`, default 0.08 em | `halo_width`, default 0.16 em | `text_halo_width`, default 0.16 em |
  | weight | 400 | 600 | 400 |

  `halo=None` draws no border. The ink and border are the same live and in a picture; on the default white ground a
  shape's text is near-black (`#20242a`) in a white border 2 px wide at 12 px. A picture plans its labels' clearances
  with the border's own reach.
- **Callouts are the exception to centring**: a `text=` label with `callout=True`, or naming a point or a cavity, stands out on a leader to its target and is placed live by the picture's planner, kept steady between plans and gliding when it moves (`labels.md`, user 2026-12-03); `shownText()` lists it as kind `callout` with its leader and dot.
- **A shape's `leader=False`** puts its text centred on the shape (a line's on its middle), with no search and no
  leader, in a picture as live (`at` [0, 0] in the `text=` planner).
- `window.cavitas.shownText()` returns what the live canvas shows now: each text's kind (`label`, `shape`, `atom`,
  `cavity`), text, anchor and box in CSS pixels of the canvas, first baseline, size, ink, border colour and the
  border's reach in em.

## Never

- A second canvas on a page whose scene carries no text: the overlay is made the first time there is text to show.
- A pointer stopped by the text: the overlay takes no pointer, so every gesture reaches the scene.
- Live text in a captured picture: a picture inks its own labels with its own placement, and the overlay is not part
  of the capture.

## Status

- Live text is redrawn on every draw from the atoms named by the scene's text, which costs a pass over the drawn
  atoms on each draw while any `text=` or `atom_text` is shown *(from code)*.
- Live `text=` labels stand on their atoms' middle and may cover them; a picture keeps them beside *(from code)*.
- A legend label (`label=` on a shape) with `\n` is measured as one line in the key.

## Where it lives

`web/src/viewer/live-text.ts` (plan and overlay), `web/src/viewer/label-paint.ts` (`layoutLines`, `inkRuns`, the
border colour), `web/src/viewer/atom-text.ts` (`borderOf`), `web/src/viewer/viewport-lifecycle.tsx` (the overlay on
each draw), `cavitas/viewer/labels.py` (`label_runs` lines, `halo_fields`), `cavitas/viewer/shapes.py`
(`text_halo`, `text_halo_width`).

## Checks

`web/scripts/text-lines.test.ts`: runs split by line; a one-line text laid out as before; lines 1.2 em apart, the
block as wide as its widest line; each line inked centred across the widest; every border before any ink, none when
turned off; printed text in lines centred on its anchor; each kind's default border and a given one; a shape with
`leader=False` at [0, 0].
`tests/test_text_lines_and_borders.py`: `\n` into runs with `line`, math per line and its refusal, the border keys on
every kind and their refusals.
`tests/test_live_text.py` (Chromium, pixels counted in a screenshot of the live page): on a grey ground, a `text=`
label, `atom_text`, `cavity_text` and a dashed line's text, each two lines, each with near-black ink in both halves of
its box, each half centred on the box within 2.5 px, a clear row between, and over 40 white border pixels the bare
scene does not have; the camera turned, the cavity's text moved with its marker and still in two centred lines. On a
white ground a dashed line's text with `leader=False`: its box centred on the line's middle, over 60 ink pixels, the
pixels bordering the glyphs white where the bare scene shows the line's colour, and the saved picture's label box on
the same middle within 1.5 px. Panned 400 Å away, no text is drawn; a scene with no text has no overlay canvas.
