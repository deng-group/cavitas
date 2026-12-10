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
turn it off on the **Scene** tab (Title) for a picture captioned elsewhere. A
scene with no title shows none: name it in the Scene tab's Title field.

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

### The one rule for figure options

Every picture call (`View`, `save_trace`, `save_frames`, `save_movie`, `trace_band`) takes the same figure keywords, and the panel sets the same things. Each has a short form for the common case and a dict for the rest:

```py
axes="bottom-left"      # or True, False, or a dict — see axes.md
light=(24, 30)          # degrees right and up, from the camera
theme="dark"            # "light", "dark" or "print"
size="85mm", dpi=600    # or size=(1280, 960) pixels
length_scale="2mm"      # one ångström drawn 2 mm long at dpi, in every picture — see below
margin=8                # pixels of blank border round a cropped picture
center_box=True         # equal blank space left and right of the lattice box
arrows=True             # which way atoms move at the frame — see arrows.md
```

A value cavitas cannot use is refused with a message that names the spelling that works, so a typo never silently does nothing.

### What each figure keyword does

| Keyword | Default | What it does |
|---|---|---|
| `size` | `(1280, 960)` | Pixels of canvas. `"85mm"` or `("85mm", "60mm")` fixes the printed width at `dpi`: the picture is drawn large enough and the file resampled to exactly that many pixels across, with the dpi stored in the PNG. A size in mm needs `dpi=`. In a cropped picture only the width is exact; the height is whatever the crop keeps, and a second size sets only the canvas's shape. |
| `dpi` | none | The printed resolution a size in millimetres, or a `length_scale` in a paper unit, is written at. |
| `length_scale` | none | How long one ångström is drawn, in place of the fitted framing: `"2mm"`, `"0.2cm"`, `"0.08in"` or `"5.7pt"` with `dpi=`, or canvas pixels (`40` or `"40px"`). See [One scale for every picture](#one-scale-for-every-picture). |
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
or any other number. The panel's Save PNG keeps the camera you see. A zoom is
relative to the canvas and the cell, so the same zoom draws a large cell, or a
wider canvas, at another scale; `length_scale` fixes the scale itself (next section).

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

### One scale for every picture

`length_scale` draws every picture at one physical scale, whatever the
structure and the figure's size: `length_scale="2mm"` makes one ångström 2 mm
long on paper at the `dpi` given, so panels of different cells laid out side by
side compare by eye, and a cell edge of 17.1 Å is 34.2 mm in every one of them.

```python
import cavitas
from pymatgen.core import Lattice, Structure

small = Structure(Lattice.cubic(9.0), ["Zn", "O"], [[0, 0, 0], [0.5, 0.5, 0.5]])
large = Structure(Lattice.cubic(17.1), ["Al", "O"], [[0, 0, 0], [0.25, 0.25, 0.25]])
for name, structure in (("small", small), ("large", large)):
    cavitas.save_frames([structure] * 2, f"panels/{name}", frames=[0], length_scale="2mm", dpi=600,
                        camera_angles=(0, 0, 0), show_unit_cell=True, title="")
```

The 9 Å cell's lattice box is 18 mm wide in `panels/small/frame-00000.png` and
the 17.1 Å cell's 34.2 mm in `panels/large/frame-00000.png`: 47.2 pixels to the
ångström in both, at 600 dpi, recorded in each file.

- **Units.** `mm`, `cm`, `in` and `pt` are the printed length of one ångström and
  need `dpi=`, as a size in millimetres does. A number, or `"40px"`, is canvas
  pixels, counted as `size=(1280, 960)` and `margin` count them; the file holds
  `scale` times as many (80 at the default `scale=2`). A bad value is refused
  with these spellings.
- **To give one edge a length**, divide: for the cell edge a to be 40 mm, write
  `length_scale=f"{40 / structure.lattice.a}mm"`.
- **Instead of the zoom.** The scale replaces the fitted framing and
  `camera_zoom`; giving both is refused. `camera_angles` and `camera_offset`
  still turn and move the camera.
- **Exact in an orthographic picture**, the default, at every depth. A
  perspective picture (`camera_projection="perspective"`) is drawn at the scale
  at the rotation centre, the middle of the drawn cells; nearer atoms are
  drawn larger and farther ones smaller.
- **Never resampled.** The file is the canvas drawn at `scale`, so its pixels
  are the scale's own. `size` is the canvas: in pixels, or `"85mm"` /
  `("85mm", "60mm")` with `dpi=`, which the file then matches within a pixel.
- **Cropped (the default)**, the picture is cut to what was drawn, so its size
  follows the structure and the scale stays. With no `size`, the canvas is
  made large enough for the drawn cells, half as wide again as the sphere
  through their corners; `save_frames` warns if a structure still reaches the
  canvas's edge, and a larger `size=` gives it room.
- **Uncropped** (`crop=False`), the canvas is the picture: `size` sets the
  figure, `length_scale` the scale inside it, and what does not fit is cut off
  by the frame.
- `save_trace`, `trace_band` (`--length-scale` on `cavitas trace`), `save_frames`
  and `check_capture` take any unit; `save_movie` takes canvas pixels.
  `View(..., length_scale=40)` and `cavitas.stills(..., length_scale=40)` open
  the camera at 40 CSS pixels to the ångström; the Export tab's Save PNG then
  writes Resolution times the screen's density as many, and the mouse wheel
  zooms away from it as usual. A picture call given a built `View` draws it at
  the call's `length_scale`, in place of the view's own zoom.
- `cavitas.covering` works out a view built with `length_scale` at that scale.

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
`transparent`, `size`, `dpi`, `scale` and `length_scale` can vary. `frame=` picks the frame of a sequence.

### Keeping a figure reproducible

The Export tab's **Copy this view as Python** writes the call that draws the
view on screen, including `axes=`, `light=`, `margin=` and the camera. Paste it
into the script that makes the figure.

## Retired spellings

`width=` and `height=` still work and warn; write `size=(width, height)`.
`show_axes=` is `axes=True` or `axes=False`.
