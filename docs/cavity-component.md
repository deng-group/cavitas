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
centre can cross between them, are one cavity: two guest centres cannot both sit there. And every window is a
measured passage: the point in the plane of three neighbouring atoms equally far from their three surfaces, joining
the two widest points reached by walking uphill in clearance from either side of it. A relative depth within 0.03 of its
threshold, or a distance within 0.02 A of two probe radii, is listed in `close_calls`.

Cavities are named by symmetry: a family letter per class of cavities related by a space-group operation and of equal
widest clearance, then a number. A cavity's `kind` is `channel` when it connects to its own copy in a neighbouring
cell through windows that would join the two (with `periodic_dimensions` 1-3), else `pocket`, so a unit cell and its
supercells agree. Later cuts with other radii reuse the map. Grid points are placed in their tetrahedra
only where a probe reaches them.

Many frames at once, one process each:

```python
every = cavity.batch(cavity.ase_frames(images), probe=1.26)   # or frames as (cell, frac, numbers[, excluded])
```

returns a `Cavities` per frame in frame order, or the exception a frame raised in its place. A frame whose symmetry
is broken (an MD snapshot) names every cavity as its own class, since names come from the space group.

The automatic thread/process budget is available CPUs (including affinity and `NCPUS`), capped at 16.
Use `cavity.from_ase(atoms, workers=4)` for four threads inside a map, or
`cavity.batch(frames, probe=1.26, processes=4)` for four frames at once. Batch workers each use one geometry
thread and are spawned safely even after a native pool has run. Call a batch from a script under
`if __name__ == "__main__":` so spawned processes do not run that script again.

An installed `cavitas_native.geometry.CavityKernels` automatically accelerates the map's gradient and triangle
calculations with Rust. The viewer's Find cavities search uses this same map; it needs no extra argument.
An absent or older extension keeps the Python implementation; an older one is named in a warning, once. To compare against that oracle, start Python
with `CAVITAS_CAVITY_BACKEND=python`. This changes implementation only, not cavity policy or accuracy.

Build the extension in a checkout with Python 3.12 and rustup (on Mac, activate the clone's `.venv`):

```bash
source .venv/bin/activate
python -m pip install 'maturin>=1.15,<2'
maturin develop --release --manifest-path rust/cavitas-py/Cargo.toml
python -c 'import cavitas_native; print(cavitas_native.geometry.CavityKernels)'
```

Restart any running Python search helper after rebuilding. A direct check of the engine is
`python -c 'from cavitas.cavity.engine.native import kernels; print(type(kernels(1)))'`;
it prints the native `CavityKernels` type when available and `NoneType` on the fallback.

For portable GPU triangle enumeration, build with
`maturin develop --release --manifest-path rust/cavitas-py/Cargo.toml --features cavity-gpu`
(Rust 1.87 or newer). This uses wgpu's Metal backend on Mac and Vulkan on Linux. The GPU intersects integer
neighbour lists; triangle areas and all cavity decisions remain double precision on the CPU. Large meshes
automatically try a hardware adapter. An unavailable adapter or unsupported buffer size falls back to the
parallel CPU kernels. `CAVITAS_CAVITY_BACKEND=cpu` forces CPU, while `gpu` also tries small meshes and software
adapters for verification. After triangle enumeration, `space.clearance.kernels.triangle_backend` reports the
selected adapter or the CPU fallback reason. GPU acceleration on a given machine needs measurement; enabling
the feature does not establish a speed gain.

From a shell, every frame of every file:

```
python -m cavitas.cavity host.extxyz traj.extxyz --probe 1.26 [--depth 0.2] [--separation 1.8]
    [--frames :] [--processes N] [--out folder]
```

prints each frame's table and windows and, with `--out`, writes `cavities.jsonl` (one line per frame) and
`labels.npz` (the grid labels of line i under key "i").
