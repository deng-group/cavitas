# The cavity component

`cavitas.cavity` is the cavity component. Its engine imports nothing from the rest of cavitas. It maps the
empty space of a periodic structure once, from atom contact spheres with Alvarez van der Waals radii, and cuts that
map into cavities on demand (`spec/rendering/cavities.md`). `cavitas.components.cavity` is its retired
spelling: it still imports, and warns once.

```python
from ase.io import read
from cavitas import cavity

space = cavity.from_ase(read("host.extxyz"))      # the map
found = space.cavities(probe=1.26)                # depth threshold 1/3 of the rise, separation off
found.close_calls                                 # decisions close to their threshold
found.table                                       # one row per cavity: label, class, kind, volume, widest point
found.windows                                     # the windows between cavities, with clearance and position
found.labels                                      # cavity number per grid point on the stored cell, -1 outside
found.spheres                                     # one sphere per cavity, at its widest point
space.filled_volumes(found)                       # what the probe fills in each cavity, cubic angstrom

space.cavities(probe=1.26, depth=0.2)             # shallower spaces count as cavities too (a fraction)
space.cavities(probe=1.26, separation=1.8)        # windows of 1.8 A or wider join spaces
```

The three radii:

- **probe**: the smallest clearance (distance to the nearest atom surface) a guest's centre needs. Space narrower
  than this does not exist for the guest.
- **depth**: a space is its own cavity when its widest clearance exceeds the window leading out of it by at least
  this fraction of how far the widest clearance rises above the probe. Left out, it is the policy's 1/3, so the
  same rule holds for any probe and any size of space.
  Behind a window narrower than the probe, which the guest cannot cross, a space stays with its neighbour unless
  it stands at least the policy's noise depth (0.05 A) above that window: a bulge whose neck is a hair narrower than
  the probe is not a cavity of its own.
- **separation**: windows at least this wide always join the spaces on either side. Left out, nothing is joined this
  way.

Two more rules need no setting. Cavities whose widest points are nearer than two probe radii, with a window a guest
centre can cross between them, are one cavity: two guest centres cannot both sit there. And a bulge tied between two
equally wide spaces belongs to neither alone: where all three join, as in a straight channel with mirrors across it,
they are one, else its points go to the nearer side. A relative depth within 0.03 of its threshold, or a distance
within 0.02 A of two probe radii, is listed in `close_calls`.

## What is measured

The map is the network of the empty space: every empty sphere that touches four atoms, and the paths between them on
which a sphere goes on touching three. Every widest point is one of those spheres and every window is the narrowest
place of one of those paths, both worked out in closed form (the Voronoi diagram for spheres of different sizes, also
called the Apollonius diagram). There is no sampling step and no limit on how many atoms are looked at. Atoms are
shaken by a millionth of an angstrom to settle ties, and the widest points are then taken from the atoms where they are.

| Number | What it is | Comparable with |
| --- | --- | --- |
| `widest_clearance_A` | Radius of the largest sphere that fits in the cavity | Half of Zeo++'s largest included sphere |
| a window's `clearance_A` | Radius of the largest sphere that passes | Half of Zeo++'s largest free sphere, for the widest way through |
| `centre_volume_A3` | Where the probe's centre can be | Zeo++ `-vol` |
| `filled_volumes(found)` | What the probe covers from there | PLATON's void volume, Zeo++ `-volpo`, a pore volume from an isotherm |
| `volume_A3` | The region that is drawn: the centre volume grown to half the probe's clearance | Nothing: for the picture only |

The radii are Alvarez's unless `radii=` gives one an atom (`cavity.Map(cell, frac, numbers, radii=...)`); every length
above moves with them, so compare with another program at the same radii.

Cavities are named by symmetry: a family letter per class of cavities related by a space-group operation and of equal
widest clearance, then a number. A cavity's `kind` is `channel` when it connects to its own copy in a neighbouring
cell through windows that would join the two (with `periodic_dimensions` 1-3), else `pocket`, so a unit cell and its
supercells agree. Later cuts at another probe reuse the map.

Many frames at once, one process each:

```python
every = cavity.batch(cavity.ase_frames(images), probe=1.26)   # or frames as (cell, frac, numbers[, excluded])
```

returns a `Cavities` per frame in frame order, or the exception a frame raised in its place. A frame whose symmetry
is broken (an MD snapshot) names every cavity as its own class, since names come from the space group.

The automatic thread or process budget is the available CPUs (including affinity and `NCPUS`), capped at 16.
Use `cavity.from_ase(atoms, workers=4)` for four threads inside a map, or
`cavity.batch(frames, probe=1.26, processes=4)` for four frames at once, each on one thread. The processes are
spawned: call a batch from a script under `if __name__ == "__main__":`, so they do not run that script again.

An installed `cavitas_native` fills the grid (labels and volumes) in Rust, several times faster on a large cell and with
the same answer. The viewer's Find cavities search uses this same map; it needs no extra argument. Without the extension
the grid is filled in Python; one too old to hold the grid is named in a warning, once. Start Python with
`CAVITAS_CAVITY_BACKEND=python` to leave the extension out.

Build the extension in a checkout with Python 3.12 and rustup (on Mac, activate the clone's `.venv`):

```bash
source .venv/bin/activate
python -m pip install 'maturin>=1.15,<2'
maturin develop --release --manifest-path rust/cavitas-py/Cargo.toml
python -c 'from cavitas.cavity.engine.native import kernels; print(kernels(1))'
```

The last line prints a `CavityKernels` object when the extension is used and `None` when it is not. Restart any running
Python search helper after rebuilding.

## Coming from 0.4.3 or before

| Before | Now | What to do |
| --- | --- | --- |
| The largest cavity could come out up to 0.8 A too wide in frameworks with wide pores (Mg-MOF-74: 11.49 A for 10.66 A) | Exact | Search again; do not mix the two in one table |
| Some windows were missed or too narrow (zeolite LTA was given as sealed; its window is 3.8 A) | Exact | Search again; a pocket may now be a channel |
| `radii=` on `analyze_cavities` was ignored; its default read `"pymatgen"` | Honoured; the default `None` is Alvarez, the radii every search really used | Leave it out for the radii of old results |
| `volume_A3` was the only volume | The same number, beside `centre_volume_A3` and `filled_volumes` | Quote one of the new two |
| A site partly occupied stopped the search | Searched as if full, with a warning that names the sites | Leave solvent out with `excluded_indices=` |
| `Policy` took `core_A`, `margin_A`, `same_point_A`, `snap_A`, `gate_step_A`, `seed_reach_A` and `line_step_A` | Gone with the sampling they steered; `same_top_A` is new | Remove them; they are refused |
| `Map.containing_nodes`; the points `Map.grid` returned | Gone; `Map.grid` returns clearance and node, `Map.place` gives positions | Use `Map.place(shape, index)` |
| `CAVITAS_CAVITY_BACKEND` took `cpu`, `gpu` and `legacy`; the extension had a `cavity-gpu` feature | Only `python` means anything; the feature is gone | Remove them |

Names, positions and radii of aluminium formate's cavities, supercells included, are the same as before. Records in an
export's cache are not reused from an older engine: `cavitas.export` computes them again.

From a shell, every frame of every file:

```
python -m cavitas.cavity host.extxyz traj.extxyz --probe 1.26 [--depth 0.2] [--separation 1.8]
    [--frames :] [--processes N] [--out folder]
```

prints each frame's table and windows and, with `--out`, writes `cavities.jsonl` (one line per frame) and
`labels.npz` (the grid labels of line i under key "i").
