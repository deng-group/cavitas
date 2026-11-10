"""Freeze identical density input for current WebGPU and saved WebGL baseline bundles."""
from pathlib import Path
import copy
import json
import subprocess
import sys
import types
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import cavitas
from cavitas.studio.codec_blocks import _block
from pymatgen.core import Lattice, Structure

output = ROOT / "web/artifacts/density/fixtures"
revision = (ROOT / "web/artifacts/density/baseline/revision").read_text().strip()
baseline = types.ModuleType("baseline_density")
exec(compile(subprocess.check_output(["git", "show", revision + ":cavitas/volume.py"], text=True), "baseline_density", "exec"), baseline.__dict__)
n = 48
f = np.stack(np.meshgrid(*[np.arange(n) / n] * 3, indexing="ij"), -1)
cell = np.eye(3) * 12
grid = np.exp(-np.sum(((f - .5) @ cell) ** 2, -1) / (2 * 1.5**2))
structure = Structure(Lattice(cell), ["H", "H"], [[.1, .1, .1], [.9, .9, .9]])
view = cavitas.View(structure, cavities=[], volume=cavitas.Density(grid, cell=cell), volume_style={"density": 32})
new = view.document
old = copy.deepcopy(new)
field = baseline.Density(grid, cell=cell)
old["volume"].pop("field", None)
old["volume"]["surfaces"] = [{**{k: s[k] for k in ("fraction", "value", "enclosed")},
    **{k: _block(np.asarray(s[k], np.float32), "f32", s[k].shape) for k in ("positions", "normals")}}
    for s in field.surfaces()]
for name, document in [("bench-new", new), ("bench-old", old)]:
    (output / (name + ".json")).write_text(json.dumps(document))

from cavitas.cavity.detection import Cavity
marker = cavitas.View(structure, cavities=[Cavity((.5, .5, .5), (6, 6, 6), 2., 0, "A")],
                      volume=cavitas.Density(grid, cell=cell), volume_style={"density": 32})
(output / "bench-marker.json").write_text(json.dumps(marker.document))
marker_old = copy.deepcopy(marker.document)
marker_old["volume"] = old["volume"]
(output / "bench-marker-old.json").write_text(json.dumps(marker_old))
