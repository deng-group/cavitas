"""Prepare real ALF and four searched moving frames for the portable region checks/benchmark.

From the repository root: python web/scripts/prepare-region-webgpu.py [output-directory]
Uses the existing Cavitas field/search implementation and its defaults, as in the original handoff.
"""
import json
from pathlib import Path
import sys
import math
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import cavitas  # noqa: E402
from cavitas.studio.codec_blocks import _block  # noqa: E402
from pymatgen.core import Lattice, Structure  # noqa: E402

output = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "web/artifacts/region-webgpu")
output.mkdir(parents=True, exist_ok=True)
base = Structure.from_file(ROOT / "sample_data/Al_0co2-1.cif")
view = cavitas.View(str(ROOT / "sample_data/Al_0co2-1.cif"), cavity_mode="regions")
document = view.document
(output / "alf.json").write_text(json.dumps(document))
frames = []
for index in range(4):
    frame = base.copy()
    frame.translate_sites(range(len(frame)), [0.10 * index, 0.04 * index, 0], frac_coords=False)
    frames.append((frame, {"image": index, "locator": str(index)}))
view = cavitas.View(frames, query="region GPU comparison", sort="image", cavity_mode="regions")
answer = view.search_request({"track": True})
if not answer.get("ok"):
    raise RuntimeError(answer)
(output / "moving.json").write_text(json.dumps(view.document))

# Geometry variants exercise the same field engine without structure-specific constants.
matrix = base.lattice.matrix.copy()
matrix[1] += 0.15 * matrix[0]
matrix[2] += 0.10 * matrix[1] - 0.08 * matrix[0]
triclinic = Structure(Lattice(matrix), base.species, base.frac_coords)
disordered = base.copy()
noise = np.random.default_rng(20261107).normal(0, 0.18, (len(base), 3))
for index, shift in enumerate(noise):
    disordered.translate_sites([index], shift, frac_coords=False)
for name, structure in [("triclinic", triclinic), ("disordered", disordered)]:
    variant = cavitas.View(structure, cavity_mode="regions").document
    if not variant.get("cavityRegions", {}).get("grid"):
        raise RuntimeError(f"{name}: no region grid to exercise")
    (output / f"{name}.json").write_text(json.dumps(variant))

# Explicit synthetic sparse labels, not a cavity-search result: make brick skipping actually take jumps.
sparse = json.loads(json.dumps(document))
sparse["title"] = "Synthetic sparse label field"
shape = [64, 48, 40]
labels = bytearray(math.prod(shape))
centres = [(0.28, 0.30, 0.35), (0.70, 0.65, 0.60), (0.35, 0.72, 0.70)]
for x in range(shape[0]):
    for y in range(shape[1]):
        for z in range(shape[2]):
            point = [(x + 0.5) / shape[0], (y + 0.5) / shape[1], (z + 0.5) / shape[2]]
            for region, centre in enumerate(centres):
                if sum(((point[a] - centre[a]) / [0.14, 0.12, 0.10][a]) ** 2 for a in range(3)) < 1:
                    labels[(x * shape[1] + y) * shape[2] + z] = region + 1
                    break
sparse["cavityRegions"]["grid"] = {**_block(np.frombuffer(labels, dtype=np.uint8), "u8", (len(labels),)), "grid": shape}
(output / "sparse.json").write_text(json.dumps(sparse))
print(f"Prepared ALF, moving, triclinic, disordered and synthetic sparse documents in {output}")
