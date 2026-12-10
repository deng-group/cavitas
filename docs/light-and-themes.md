# Light and themes

## Where the light comes from

```python
cavitas.View(structure, light=(24, 30))    # the default
cavitas.View(structure, light=(-60, -20))  # from the lower left
```

`light=(right, up)` is in degrees, seen from the camera: `right` from −180 to
180 (negative is from the left), `up` from −90 to 90 (negative is from below).
The light moves with the camera, so turning the structure keeps the same
lighting on screen.

How hard the light falls is a separate setting, `rendering`:

| `rendering` | Look |
|---|---|
| `"soft"` (default) | the modelling kept, lifted off black |
| `"shaded"` | full directional light: the far half of every sphere dark |
| `"matte"` | almost flat colour |

The panel: **Scene** tab, **Canvas** fold — Shading, and the two Light sliders.

## Themes

```python
cavitas.View(structure, theme="dark")
cavitas.save_trace(frames, "band.png", theme="print", cell_color="#333333")
```

| Theme | Background | Cell edges | Guest edges | Still background |
|---|---|---|---|---|
| `light` | white | grey | white | transparent |
| `dark` | `#181818` | light grey | dark | opaque |
| `print` | white | black | white | transparent |

A theme writes those colours once and is then forgotten. Anything you change
afterwards — a keyword beside `theme=`, or a colour set in the panel — wins,
and never fights a stored theme. Fog, the outline ink and the panel's own
colours follow the background by themselves.

The panel: **Scene** tab, **Canvas** fold, **Theme** buttons.

## No background

```python
cavitas.View(structure, show_background=False)
cavitas.View(structure, show_background=False).export("card.html")
```

`show_background=False` draws no background at all: the canvas clears to
transparent and the page behind the scene is transparent too, so the structure
sits directly on whatever page hosts the viewer (an HTML card on a board, an
iframe, a notebook cell, where the frame also drops its border). The buttons
and the panel keep their own backgrounds. `background_color` is still the colour
the fog, the outline ink and the panel's colours are composed for, so set it to
the colour of the host page when that is not white. A still saved from such a
view is transparent unless `transparent=False` is given.

The panel: **Scene** tab, **Canvas** fold, **Show background**.
