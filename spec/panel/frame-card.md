# Panel: the frame card — one copy that says which frame, and where it is looked at

## Demand

- An easy way to name the structure on screen to an agent, ideally an ID.
  *(user, 2026-10-02: "is there an easier way for me to e.g. give id to each
  structure (frame), so that I can desctibe the target structure easily to
  [the agent]? ideally its an ID.")*
- The ID tells everything: the agent receiving it does not know which
  notebook or which path it came from. *(user, 2026-10-02: "[the agent] dont know
  which notebook which path, thus the id ideally tells all info")*
- Universal: other people, in any folder, can use it. *(user, 2026-10-02:
  "ideally its universal, that means other people in random folder can still
  use it")*
- The identity is a digest of the whole source file plus the frame index, and
  the file's location travels with it. *(user, 2026-10-02: "全放没问题")*
- One copy button that carries all of it — the frame and the basic view
  settings: camera, atom selection, lattice box, cut. Shown only on the
  panel's home, at the bottom-right corner. A tooltip; a toast when it has
  copied. *(user, 2026-10-02: "copy 按钮直接包含所有信息，然后它只在home显示。
  有tooltips，点击有toast提示复制成功")*
- The card carries the address of what is looked at, not the figure's style;
  the table of what is attached was confirmed. *(user, 2026-10-02:
  "implement", answering the card and the table below)*

- A scene with no file still gives a card with the basics. *(user,
  2026-10-02: "这个pane如果没有，能不能也支持一些基础的")* The frame's
  coordinates are not in it: *(user, 2026-10-02, on a card carrying them:
  "this is too long. specific file detail not needed")*
- The card says how cavitas was launched — which notebook, or which script or
  path when it is run over ssh — rather than relying on where the data came
  from. *(user, 2026-10-02: "we dont report where the cif r from, rather, we
  report which notebook, or which path if its pure ssh. like we report cavitas
  launch method")* The file lines stay when the scene was read from a file,
  and so does `View(card)`. *(user, 2026-10-02, answering: "Keep when
  present")* A cell of up to three lines is written whole; a longer one by its
  last line and its length. *(user, 2026-10-02, answering: "Short cells in
  full")*
- A caption that is only the frame number, zero-padded or not, and a camera
  moved by less than the card writes, are noise. *(user, 2026-10-02, on a card
  with `label 00` and `camera_offset=(-0.0066, -0.0031, 0.0033)`: "not good")*

## Behaviour

On the panel's home, a 36 px icon button stands in the bottom-right corner.
Its drawn tooltip says "Copy frame card". A press puts the card on the
clipboard, the glyph becomes a check for about two seconds, and the notice
says "Frame card copied". A refused clipboard says "This browser refused the
clipboard". On any other level of the panel the button is not there.

The card is plain text, one fact a line, `key` then the value:

```
cavitas frame v1
from     notebook server:/home/me/display/turns.ipynb
cell     split(['4c64f247'], ['face a'])
file     server:/home/me/runs/band/ci-neb/band.extxyz
sha256   1e0c44aea1fc969d9e43898c136f1714ce432e188553ef60cd642178bc0fd243
frame    30 of 61
title    face a CI-NEB
energy   -709.289920 eV, +1.019 eV relative to frame 0
fmax     0.034 eV/Å
select   #44 C, #20 H, #80 O (cell 0 0 1)
measure  angle #44–#20–#80: 118.40°
view     camera_angles=(12, -30, 0), camera_offset=(0, 0, 0), camera_zoom=1.4, cut={"hkl": (1, 1, 0), "distance": 2.0}
```

| Line | Holds | Written when |
|---|---|---|
| `from` | how cavitas was launched: `notebook host:path.ipynb`; `kernel host:cwd` when a kernel cannot name its notebook; `ipython host:cwd`; `script host:path.py:line`; `python host:cwd` | always |
| `cell` / `line` | the notebook cell that built the view (whole up to three lines, else its last line and `(last of N lines)`), or the script's line; continuation lines indented under the value | there is code to show |
| `file` | `host:path`, the path as the caller gave it, made absolute, symlinks kept | the scene was read from a file |
| `sha256` | the digest of the file's raw bytes | with `file` |
| `frame` | the 0-based frame on screen and how many the file holds | a file of frames; a one-structure file has none |
| `title`, `label` | the scene's title, the frame's own caption | there is one, and the caption is not the frame number (`00` for frame 0 included) |
| `energy`, `fmax` | the frame's values as the frames carried them, and the energy relative to frame 0 | the frames carried them |
| `select`, `measure` | the picked atoms in pick order, as the Selection tab writes them, and what two to four of them measure | atoms are picked |
| `view` | camera (angles to 0.1°, offset to 0.1 Å, zoom to 0.01), projection, lattice box, repeat and cut, and the settings of features ([extensions](../engine/extensions.md)), in the keywords `cavitas.View` takes | any of them differs from the default once rounded |

- A scene built in memory has no file: the card has no `file` and no
  `sha256`; `from` and `cell` say where to look.
- The notebook is named by VS Code's `__vsc_ipynb_file__`, else by
  `JPY_SESSION_NAME` (JupyterLab, Notebook); the launch is read once, when the
  view is built, so a split's panes name the cell that built the split.
- Each pane of a split has its own card: its own frame on its own file.
- `cavitas.View(card)` takes the whole card back: it reads `file`, refuses if
  the bytes no longer hash to `sha256` (naming both digests), and opens on
  `frame` with `select` picked and `view` applied. Lines it does not read
  (`title` aside, which it keeps) are for the reader.
- `cavitas.Trajectory.read(path)` carries the source; a `Trajectory` built by
  hand carries one when `source=` names the file its coordinates are frames
  of, and is refused when the file's frame or atom count differs. A path
  handed to `View` carries its source too.

## Never

- Style in the card: colours, radii, opacities, light, fog, background, cavity
  styling. That is the figure, and Export's "Copy this view as Python" keeps
  it.
- Interface state in the card: panel width or open, sync, remembered settings,
  image size, playback rate.
- A digest of parsed or computed values standing in for a file's: identity is
  the raw bytes and a frame index.
- The frame's coordinates in the card (an extended XYZ block, built and
  removed on 2026-10-02): a 104-atom card ran to 120 lines, and the user found
  it too long for what it is for. A scene that should be openable from its
  card is read from a file.
- The path resolved through symlinks: a logical path survives the storage
  under it moving.
- The button on a tab or a page, or in an exported picture.

## Status

- In a split the page row owns the playhead; a card opened as one pane of a
  split starts there only if the page's playhead does.

## Where it lives

- `web/src/lib/frame-card.ts` writes the card; `web/src/panels/FrameCardButton.tsx`
  is the button; `panels/Panel.tsx` puts it on home.
- `cavitas/studio/frame_card.py` reads the launch, digests the source and reads a card back;
  `show.py` opens a card; `viewer/trajectory.py` carries `source`.

## Checks

- `web/scripts/frame-card.test.ts`: the lines written, and the ones left out.
- `tests/test_frame_card.py`: the source document, a card read back into a
  view, a changed file refused, a mismatched `source=` refused.
