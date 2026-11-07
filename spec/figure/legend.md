# Figure: a legend picture

## Demand

- A key for cavity colours, exported the way the arrow legend is. *(user,
  2026-10-07: "a kind of legend export, just like how the arrows are like, so
  that it shows color versus radius (with options of volumes as well)";
  "separate legend img with size control")* The consumer is a slide script that places legends in a slide box by type size in
  points.
- More kinds than cavities. *(user, 2026-10-07: "and also add atom legend and
  other type of legend u can think of pls"; asked which, answered
  "everything": atoms by element, cavity families, outlined parts)*
- A text box. *(user, 2026-10-07: "consider also provide a text box option";
  asked whether a box round any legend or a free-text legend, answered
  "Both")*
- Several legends in one call are one picture. *(user, 2026-10-07: "stack in
  one. u design")*
- Smart arrangement, and every legend vertical or horizontal. *(user,
  2026-10-08: "is there flex option for legend block images for smart
  arrangement? also all legend can be verticle or horizontal"; the proposal of
  `wrap`, `auto` with `fit`, and text in a row was answered "do")*
- Horizontal by default. *(user, 2026-10-08: "in your previous case u show
  volumn legend as verticle, default horizotal")* The cavity bar, atoms and
  parts default to a row; the guide's volume example is horizontal.
- Element discs at their atoms' size. *(user, 2026-10-08: "it would be nice if
  the default option for element legend is to have atoms in their actual size
  (in normalizedd scale")*
- A colour key for coloured lines. *(user, 2026-11-04: "can cavitas plot specialized lines, ie, colored lines, and
  then with color label to represent these interactions?")* The interactions are guest–host contacts found by
  ProLIF, one colour an interaction type: "C–H···O hydrogen bond", "C···F contact". The entry name `shapes`, a disc
  for a labelled solid, and the refusal of one label drawn two ways are inferred, not the user's words.

## Behaviour

- One keyword, `legend=`, on `View` and `save_frames`. With it, the saved
  picture is the key alone. It is a canvas exactly the key's size at the
  picture's density, transparent or on the background as the picture is, and
  the scene is not drawn. Its value is an entry name, a list of entry names or
  `{entry: options}`, or a dict of entries plus the stack's own keys. Entries
  stack in the order given.
- `cavities`: under size colouring, a bar in the markers' colours and colour
  window, with the ends pinned by `cavity_size_range`. Each tick sits where
  the markers' spacing (linear, log or rank) puts its radius. `quantity`
  selects free radius in Å or $\frac{4}{3}\pi r^3$ in Å³; a volume tick sits
  where its radius does. Ticks default to the two ends. A tick outside the
  scale is left out, and `save_frames` warns about it. Labels show 2 decimals
  for a radius and none for a volume, adding decimals only where two labels
  would otherwise read the same. The default title is "Free radius (Å)" or
  "Cavity volume (Å³)". Opacity defaults to the markers' `cavity_opacity`.
  Layout is a row (labels below) or a column (small values at the bottom,
  labels to the right, 0.4 em clear of the ticks so a tick never reads as a
  minus sign). Under group colouring the entry is one disc per family in the
  family's colour with its mean free radius. The scene needs cavities or a
  pinned scale; otherwise the call is refused, and the refusal names both
  fixes.
- `atoms`: a disc and a symbol for each element, in the scene's colours at
  the panel's saturation. Elements default to the structure's own, in Hill
  order. `sizes="drawn"` (the default) makes each disc as wide as the
  framework draws that element (`atom_radii`, `atom_scale`, the stick floor),
  scaled so the largest is 1.2 em, with a floor of a fifth of that.
  `"equal"` draws every disc at 0.9 em. A disc has a rim in the ink at a
  third of its strength, so a white H still shows on white.
- `parts`: a ring in each outlined part's edge colour and opacity, a fifth of
  an em thick, with the part's name. It defaults to every outlined part. A
  named part with no outline is left out with a warning.
- `arrows`: the arrow legend's rows, drawn as `arrow_legend` with
  `place="alone"` draws them. The call must give `arrows=`.
  `arrow_legend={"place": "alone"}` together with `legend=` is refused.
- `text`: the caller's lines, with `$...$` math, set to the start, centre or
  end.
- `shapes`: one swatch for each distinct `label` among the scene's `shapes=`, in the order the labels first appear:
  a line 2 em long in the shape's colour and opacity, solid or dashed as the line is (a dash 0.32 em, a gap 0.22
  em, stretched so it ends on a dash), or a disc for a labelled solid; then the label, `$...$` math. Shapes with the
  same label share the swatch. A column by default; row, wrap and auto as atoms. No labelled shape, or one label on
  shapes of different colour, style or opacity, is refused by name.
- `box`: on any entry or on the whole stack, a panel with a fill (the
  background by default), a border (the ink by default), a border width,
  padding and corner radius.
- Layout. Every entry is a row or a column: the bar, the swatch keys, the
  arrow rows, and the text lines, which can be side by side 1 em apart.
  Atoms, parts and text can also `"wrap"` at `width`. The key takes `"column"`
  (the default), `"row"`, `"wrap"` with `width` (entries left to right, a new
  line before one would pass it, lines `gap` apart, aligned across the line),
  or `"auto"` with `fit=(width, height)`. `"auto"` tries a column, a row and
  every wrap of consecutive entries, with every entry left at its default (or
  set to `"auto"`) turned first to rows and then to columns. Of those that fit
  the box at the size asked, it keeps the one nearest the box's aspect ratio.
  It never scales the type. If none fits, `save_frames` refuses before
  writing and names the size the nearest needs. `wrap` without `width`,
  `auto` without `fit`, `width` or `fit` with another layout, and an entry's
  `"auto"` under a key that is not `"auto"` are all refused by name.
- Every length is in CSS pixels. The type defaults to 12 px for the whole
  stack, and any entry can override it. Text is measured by its real glyph
  bounds, so an Å's ring at the picture's top edge is not cut off.
- `window.cavitas.legend("painted")` returns the last saved key: its size,
  where every entry, swatch, bar and tick stands, and what was left out with
  why.

## Never

- `cavity_legend=` as its own keyword (the first plan): five kinds would have
  meant five keywords, and stacking them would have needed a sixth.
- A refusal under group colouring (the first plan): the families are the key
  that colouring needs.
- A halo round legend text: the key stands on nothing, so the halo only
  outlined the text in the background colour on a slide of another colour.

## Status

- Only `place="alone"`: a key inside or beside the structure, as
  `arrow_legend` offers, is not built.
- No panel control: Python only, as for `arrow_legend`.

## Where it lives

`cavitas/studio/picture_legend.py` (the keyword), `cavitas/studio/document.py`
and `cavitas/studio/movie.py` (plumbing, warnings),
`web/src/viewer/legend/` (`blocks.ts` text, box and stack; `swatches.ts`;
`cavities.ts` bar and families; `legend.ts` the entries and the page's pen),
`web/src/viewer/screenshot.ts` (`legend`, `keyAlone`),
`window.cavitas.legend()`.

## Checks

`web/scripts/legend.test.ts`: wrap breaks and widths, tick placement in radius and volume, ticks out
of range, decimals, the bar's size in a row and a column, stacking and boxes.
`web/scripts/shape-lines.test.ts`: one swatch per label, its colour and glyph, the line glyph's width.
`tests/test_picture_legend.py`: defaults, order, every option, every refusal,
`View` carrying the key, and in Chromium a bar whose two end pixels are the
colours of its range's two ends, and `auto` fitting a 220 x 420 box with
everything vertical and refusing a 100 x 60 one.
