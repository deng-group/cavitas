"""Small closed, periodic, triclinic and coarse density fixtures for the march checks."""
from pathlib import Path
import json
import sys
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import cavitas
from pymatgen.core import Structure, Lattice

output = ROOT / "web/artifacts/density/fixtures"
output.mkdir(parents=True, exist_ok=True)
for name, shape, cell, centre, origin in [
    ("closed", (12, 11, 10), [[8, 0, 0], [0, 8, 0], [0, 0, 8]], [.5, .5, .5], [0, 0, 0]),
    ("triclinic", (13, 11, 9), [[8, 0, 0], [2, 7, 0], [-1, 1, 8]], [.5, .5, .5], [.1, -.2, .15]),
    ("periodic", (12, 11, 10), [[8, 0, 0], [2, 7, 0], [-1, 1, 8]], [0, .5, .5], [0, 0, 0]),
    ("disordered", (7, 6, 5), [[8, 0, 0], [2, 7, 0], [-1, 1, 8]], [.5, .5, .5], [0, 0, 0]),
    ("plateau", (4, 4, 4), [[8, 0, 0], [0, 8, 0], [0, 0, 8]], [.5, .5, .5], [0, 0, 0]),
    ("thin", (5, 6, 7), [[8, 0, 0], [0, 8, 0], [0, 0, 8]], [.4, .5, .5], [0, 0, 0]),
]:
    cell = np.array(cell, float)
    points = np.stack(np.meshgrid(*[np.arange(n) / n for n in shape], indexing="ij"), -1)
    delta = points - centre; delta -= np.round(delta)
    grid = np.exp(-np.sum((delta @ cell) ** 2, -1) / (2 * .85**2))
    if name == "disordered":
        grid = np.random.default_rng(45).random(shape)
    if name == "plateau":
        grid = np.broadcast_to(np.array([3., 3., 1., 1.])[:, None, None], shape).copy()
    levels = [(1 / 3) * (1 + 1e-10), .5, .87] if name == "plateau" else [.1, .5, .87]
    density = cavitas.Density(grid, cell=cell, origin=origin)
    structure = Structure(Lattice(cell), ["He"], [[.95, .95, .95]])
    view = cavitas.View(structure, cavities=[], volume=density, volume_style={"levels": levels, "density": 32})
    (output / (name + ".json")).write_text(json.dumps(view.document))

# Analytic central-ray OIT fixture: two nested shells, with/without a translucent cavity mask.
from cavitas.cavity.detection import Cavity
n = 32
f = np.stack(np.meshgrid(*[np.arange(n) / n] * 3, indexing="ij"), -1)
cell = np.eye(3) * 12
grid = np.exp(-np.sum(((f - .5) @ cell) ** 2, -1) / (2 * 1.5**2))
host = Structure(Lattice(cell), ["H", "H"], [[.1, .1, .1], [.9, .9, .9]])
for name, cavities in [("nested", []), ("nested-marker", [Cavity((.5, .5, .5), (6, 6, 6), 2., 0, "A")])]:
    view = cavitas.View(host, cavities=cavities, volume=cavitas.Density(grid, cell=cell), volume_style={"density": 32})
    (output / (name + ".json")).write_text(json.dumps(view.document))
