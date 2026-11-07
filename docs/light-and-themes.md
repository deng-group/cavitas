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
