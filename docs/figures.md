# Figures

A picture from cavitas is the structure, its title and the axis display. It
never contains the viewer's buttons or panel.

## From the panel

Open the **Export** tab and press **Save PNG**. The picture is what is on
screen, from the camera you set with the mouse.

- **Resolution** enlarges the canvas for the capture only (2× by default).
- **Transparent background** draws the scene over a clear ground, so the picture sits on any page.
- **Crop to content** trims the empty canvas. With it on:
  - **Centre the cell** widens the crop so the lattice box has equal blank space
    left and right.
  - **Margin** is the blank border kept round what was drawn, in pixels.

The title is the one shown at the top left of the viewer. Click it to rename it;
turn it off on the **Scene** tab (Title) for a picture captioned elsewhere.

## From Python

| Call | Writes |
|---|---|
| `cavitas.save_trace(frames, "band.png", ...)` | a sequence stacked as one still |
| `cavitas.trace_band(source, "band.png", ...)` | a NEB band at the poses a reader can tell apart ([band-trace.md](band-trace.md)) |
| `cavitas.save_frames(frames, "stills/", ...)` | one still per frame, all cropped to one box |
| `cavitas.save_axes(atoms, "axes.png", ...)` | the axis display alone, a key for stills drawn without it ([axes.md](axes.md)) |
| `cavitas.save_movie(frames, "run.gif", ...)` | a GIF, MP4 or WebM, or numbered PNGs for a path with no suffix |

These need `playwright` and its Chromium (`pip install playwright && playwright
install chromium`) and `Pillow`. A single structure is saved from the panel's
Export tab.

The first of these calls in a Python process starts a headless Chromium and
keeps it for the rest of the process, so later calls start drawing at once. A
picture's page opens with no panel and no controls, and nothing on it moves: it
runs under a reduced-motion preference, so a step cuts, atoms do not fade in or
out, and cavity markers do not grow in. A still of frame k is frame k.

```python
cavitas.save_trace(frames, "band.png", title="CO2 through the window",
                   axes=True, size="85mm", dpi=600, center_box=True)
```

### What each figure keyword does

| Keyword | Default | What it does |
|---|---|---|
| `size` | `(1280, 960)` | Pixels of canvas. `"85mm"` or `("85mm", "60mm")` fixes the printed width at `dpi`: the picture is drawn large enough and the file resampled to exactly that many pixels across, with the dpi stored in the PNG. A size in mm needs `dpi=`. In a cropped picture only the width is exact; the height is whatever the crop keeps, and a second size sets only the canvas's shape. |
| `dpi` | none | The printed resolution a size in millimetres is written at. |
| `scale` | `2` | How much the canvas is enlarged for the capture. |
| `margin` | `8` | Pixels of blank border round a cropped picture. |
| `center_box` | `False` | Widen a cropped picture so the lattice box is centred left to right. |
| `crop` | `True` | Trim the empty canvas. `crop=False` keeps the whole canvas. |
| `transparent` | from the theme | Clear background. `dark` stills are opaque, the others clear, unless you say. |
| `antialias` | `True` | `False` draws with no multisampling: half the time per still at `scale=5`, and only the edges of atoms and sticks change, by a fraction of a pixel. |
| `title` | none in stills | A caption at the top left, in the viewer's title style. |
| `axes` | off in stills | The axis display; see [axes.md](axes.md). |
| `light`, `theme` | | See [light-and-themes.md](light-and-themes.md). |
| `camera_angles`, `camera_offset`, `camera_zoom` | | The camera. Copy them from the Scene tab's Camera fields. |

### Several pictures of one scene

`cavitas.stills` keeps one page open for as many pictures as you take of it. A
figure script that sets the axis display apart from the structure, or sizes its
marks from where the cell stands, takes all of it from one page instead of
opening one per picture:

```python
import io
import cavitas
from PIL import Image

with cavitas.stills(atoms, size=(1200, 1200), camera_angles=(0.8, 0, 0), camera_zoom=1,
                    theme="light", show_unit_cell=True, axes={"labels": "xyz"}) as page:
    left, top, right, bottom = page.cell_box()      # the cell box, CSS pixels, from the camera
    page.marks(atom_text={0: "A"})                  # read only when a picture inks its marks
    scene = page.still(density=3, axes=False)       # PNG bytes: the scene, transparent
    triad = page.still(density=3, axes="only")      # the axis display alone; the scene is not drawn
    print(page.gpu)                                 # what drew it: SwiftShader means the CPU
Image.open(io.BytesIO(scene)).size                  # (3600, 3600)
```

| On the page | What it does |
|---|---|
| `cell_box()` | `(left, top, right, bottom)` of the lattice box's projected corners in CSS pixels, with nothing drawn. The same at any density. |
| `marks(...)` | `arrows`, `arrow_legend`, `text`, `atom_text`, `cavity_text`, `legend`, as `save_frames` takes them, for every picture from now on. Nothing is redrawn. |
| `still(density=, axes=, transparent=, crop=, margin=)` | One PNG. `density` is device pixels per CSS pixel (default the page's own). `axes=False` leaves the axis display out, `"only"` returns it alone. |
| `painted()` | What the last still inked, in its CSS pixels: `arrows`, `text`, `atom_text`, `cavity_text`, `legend`. |
| `set(...)` | Change live settings with `View` keywords (`framework_opacity=0`). |
| `step(frame)` | Stand on a frame of a sequence, or on member `frame` of a set kept as one document per member (a band handed its cavities). |
| `gpu` | The WebGL renderer the browser reports. |

`cavitas.studio.still_page.warm()` starts the browser before the first page, so
a script can find its cavities on another thread meanwhile.

### How large the structure is drawn

A picture from Python draws the structure at **half** the size that would fill
the canvas (`camera_zoom=0.5`), so the title and the axis display, which keep
their size, stand in proportion to it. Pass `camera_zoom=1` to fill the canvas,
or any other number. The panel's Save PNG keeps the camera you see.

The camera you give is kept exactly: turn, pan and zoom.

The camera never goes inside the structure. A zoom that would bring it to the
front of what is drawn stops it 1 Å in front of the nearest drawn atom and goes
on magnifying from there: an orthographic picture by a smaller frustum, a
perspective one by a narrower field of view. `camera_zoom` means what it always
did, the size the rotation centre is drawn at, so the same number gives the
same magnification either side of that point. With a cut plane or a lattice box
that hides the front atoms, the camera comes in as far as the atoms still drawn.

```python
with cavitas.stills(atoms, size=(600, 600), camera_zoom=40) as page:
    close = page.still()      # 40 times the fitted size, the camera outside the cell
```

### Cropping

A cropped picture is cut to what the scene drew, plus `margin`. The title goes
in a band above it. The axis display, asked for in a corner, stands
diagonally past that corner of the structure — left of the leftmost atom and
below the lowest, for `bottom-left` — so it never covers an atom and the crop
stays tight.

`save_frames` crops every frame to one shared box, so frames laid side by side
line up.

### Speed and quality

A still at `scale=5` on a 1200 px canvas is a 5760 px picture, drawn on the CPU when there is no GPU. A transparent
still is one draw over a clear ground, so it costs what an opaque one does. The time goes as the pixels drawn: draw
at the density the picture needs, not more. A picture resampled down by about 2 in each direction is already
smooth, and `antialias=False` then changes nothing a reader sees. `cavitas.check_capture` measures a choice on your
own scene before you make it:

```python
rows = cavitas.check_capture(atoms, size=(1200, 1200), scale=5, theme="dark", show_cavities=True,
                             variants={"reference": {"transparent": True},
                                       "no antialias": {"transparent": True, "antialias": False},
                                       "opaque": {"transparent": False}})
pandas.DataFrame(rows)
```

Each row gives `variant`, `page_s`, `still_s`, `max_difference`, `changed_share`, `document_s`, `step_s`, `total_s`, `transparent`, `antialias`, `width`, `height` and
`mean_difference`. The difference is measured on what a reader sees, each picture laid over the scene's background:
the largest change of any channel (0-255), its mean, and the share of pixels changed by more than one level. A
variant is any keywords `save_frames` takes; given a built `View`, only `antialias`, `arrows`, `arrow_legend`, `text`, `atom_text`, `cavity_text`, `legend`,
`transparent`, `size`, `dpi` and `scale` can vary. `frame=` picks the frame of a sequence.

### Keeping a figure reproducible

The Export tab's **Copy this view as Python** writes the call that draws the
view on screen, including `axes=`, `light=`, `margin=` and the camera. Paste it
into the script that makes the figure.

## Retired spellings

`width=` and `height=` still work and warn; write `size=(width, height)`.
`show_axes=` is `axes=True` or `axes=False`.
