# A probability density in the scene

`volume=` draws a probability density over the cell into the picture, beside the framework: where a guest's centre of
mass spent its time in an MD run, say. Give it a grid, the samples, or both, as a `cavitas.Density`:

```python
import numpy as np
import cavitas

# centres: (N, 3) cartesian positions of the guest's centre of mass, one per MD frame, from a molecule made whole
lengths = np.linalg.norm(cell, axis=1)
bins = np.ceil(lengths / 0.2).astype(int)
fractional = np.linalg.solve(cell.T, centres.T).T % 1.0
grid, _ = np.histogramdd(fractional, bins=bins, range=[(0, 1)] * 3)   # smooth it yourself if you want it smooth

field = cavitas.Density(grid, cell=cell, origin=(0.5 / bins) @ cell, samples=centres)
cavitas.View(host, volume=field)                                      # nested surfaces at 10 % and 50 % of the peak
cavitas.View(host, volume=field, volume_style={"mode": "cloud"})      # 100,000 dots drawn from the density
cavitas.View(host, volume=field, volume_style={"mode": "cloud", "density": 300_000, "scale": "log"})  # rare sites too
cavitas.View(host, volume=field, volume_style={"mode": "contours"})   # each level's outline, turning with the view
```

`grid[i, j, k]` is the density at `origin + (i/nₐ) a + (j/n_b) b + (k/n_c) c`; a histogram's values stand at bin
centres, so its `origin` is half a bin. Values between grid points are the periodic six-tetrahedron interpolant, and the
grid is normalised so that it integrates to one over the cell (Å⁻³). cavitas never smooths it. A density straddling a
cell face is drawn whole, and `box=` slides the lattice box so a site sits in the middle of the picture:

```python
cavitas.View(host, volume=field, box={"corner": (-0.5, 0, 0)})
```

`save_frames` and `stills` take `volume=` and `volume_style=` too. The density stands still while a run plays, under
the moving atoms, spline frames included.

## The three modes

| `mode` | What is drawn |
|---|---|
| `"surface"` | Nested translucent surfaces where the density equals each level, a fraction of the peak. One hue: the outer level lighter and fainter, the inner the hue itself. The panel names each level "10% of peak" and says how much probability it encloses |
| `"cloud"` | Dots whose number per volume follows the density, as an electron cloud is drawn. With a grid: 100,000 dots drawn from the smoothed density (labelled so). With samples alone, or `source="samples"`: every sample once. Every dot is the same small, faint, unlit disc, so darkness grows only where dots crowd |
| `"contours"` | Each level's outline as the camera sees it, redrawn as the view turns |

The default mode is `"surface"` with a grid and `"cloud"` with samples alone.

## `volume_style`

| Key | Default | What it does |
|---|---|---|
| `mode` | see above | `"surface"`, `"cloud"` or `"contours"` (the panel switches between them) |
| `opacity` | `0.35` | each surface sheet's alpha; a dot is a third of it |
| `color` | `"#c2255c"` | the one hue |
| `levels` | `(0.1, 0.5)` | fractions of the peak, for the surfaces and the contour lines |
| `source` | `"grid"` with a grid | `"samples"` draws the raw samples instead |
| `density` | 100,000 from a grid; every sample | how many dots in the cell; raw samples are never up-sampled |
| `scale` | `"linear"` | `"log"`: dots per volume follow log₁₀ ρ over three decades below the peak, so rare sites show; grid only |
| `seed` | `0` | the random draw of the dots |
| `dot` | `1.5` | a dot's diameter, CSS pixels |

The panel's Structure tab has a **Density** fold: on and off, the mode, the opacity and the colour. Python's
`show_volume`, `volume_mode`, `volume_opacity` and `volume_color` are the same four settings.

Surfaces and camera-facing contours use the shared periodic field march on WebGPU. WebGL uses prepared reference triangles. Display and surface export need no scikit-image; the optional `Density.section` helper still uses `pip install 'cavitas[volume]'`.

## What it costs

The geometry goes to the card once: sliding the box or the cut plane changes uniforms only.

Surface export and display share float32 samples and absolute thresholds. The enclosed-probability readout integrates
that exact prepared field, including thresholds rounded onto a flat plateau. The original grid, `value`, `enclosed`
and grid sampling retain their full precision; raw observations are unchanged.
