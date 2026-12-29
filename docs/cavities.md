# One cavity in sphere and region modes

```python
import cavitas

structure = cavitas.load_structure("sample_data/Al_0co2-1.cif", cavities=False).structure
found = cavitas.analyze_cavities(structure, guest="CO2", top_k=None)    # depth 1/3 of the rise, separation off
print(len(found), [cavity.label for cavity in found][:4], len(found.regions.regions))

view = cavitas.View(structure, cavity_mode="spheres")                    # one sphere per cavity, at its widest point
view = cavitas.View(structure, cavity_mode="regions", cavity_region_probe=1.26, cavity_depth=0.2)
```

Every search runs the cavity engine (`from cavitas import cavity`, [cavity-component.md](cavity-component.md)). It
maps the structure's empty space exactly, from every sphere that fits between the atoms at Alvarez radii, and cuts it
into cavities:

- **probe**: the clearance a guest centre needs. It is half the guest's kinetic radius, at least 0.3 Å, less 0.05 Å
  of tolerance; `region_probe=` (`cavity_region_probe=` on a view) sets it directly.
- **depth**: a space is its own cavity when its widest clearance exceeds the window out of it by at least this
  fraction of its rise above the probe, 1/3 unless `depth=` (`cavity_depth=`) sets it. Cavities whose widest points are nearer than two probe radii are one.
- **separation**: windows at least this wide always join the spaces on either side. It is off unless
  `separation=` (`cavity_separation=`) is given.

Each cavity is one sphere at its widest point, with that point's clearance as its radius, and one region: the grid
points a guest centre can stand on that lie in its part of the map. Its name (`A1`, `B3`, ...) is a family letter for
cavities related by symmetry, then a number; badges and `cavity_text=` use it. `accuracy` only sets the grid the
regions are drawn from: 0.5, 0.35 and 0.25 Å for `low`, `medium` and `exact`.

## Colouring regions by size

```python
view = cavitas.View(structure, show_cavities=True, cavity_mode="regions", cavity_color_by="size",
                    cavity_color_scale="plasma", cavity_size_spacing="rank", cavity_opacity=0.45)
```

A region is drawn in its cavity's colour under the scheme on the Cavities tab's **Colour** fold, the same colour as its
badge and its sphere: `cavity_color_by="group"` (the default) gives one colour per symmetry family, and
`cavity_color_by="size"` reads each cavity's free radius off `cavity_color_scale`, over `cavity_color_range` (the part
of the scale used) and `cavity_size_range` (the radii at its two ends, otherwise the scene's smallest and largest).
`cavity_opacity` is the regions' fill, as it is the spheres'. `"plasma"` runs from deep blue through magenta to orange
and stays saturated as a light fill over white; `"viridis"` and `"turbo"` are the other scales. Linear spacing places
each radius in proportion between the ends, so two cavities 0.03 Å apart are nearly one colour;
`cavity_size_spacing="rank"` gives every distinct radius an equal step, so three sizes take the two ends of the scale
and its middle. A colour or a hiding set for one cavity on the Cavities tab (`cavity_overrides=`) still wins. Channels
are one solid, in `channel_wall_color`, whatever the scheme.

## Outlining regions and channels

```python
view = cavitas.View(structure, cavity_mode="regions")                    # outlined by default: every edge, 2 px
view = cavitas.View(structure, cavity_mode="channels", region_outline="silhouette",
                    region_outline_width=3, region_outline_color="#202428", region_outline_opacity=0.8)
view = cavitas.View(structure, cavity_mode="regions", region_outline="none")
```

In Regions and Channels the surface is outlined on the screen as a drawing outlines a 3-D shape. `region_outline`
picks the edges: `"edges"` (the default) lines the silhouette, the line between two regions, a fold where a surface
passes behind itself and the edge of a face the cell box cuts open; `"silhouette"` only the silhouette and the lines
between regions; `"none"` nothing. The width is in screen pixels (1 to 8), the same on any display and in a saved
picture. Without `region_outline_color` each line is its region's colour, or the channel wall colour, darkened to 30 % of it, so it reads as ink against the translucent fill; the
opacity is the line's own, so a light fill keeps a firm line. An atom in front of an edge hides its line.

On the Cavities tab, Regions and Channels show **Outline** (None, Silhouette, Edges), then **Width**, **Opacity** and
**One colour**. The spheres keep their own **Border** row.
