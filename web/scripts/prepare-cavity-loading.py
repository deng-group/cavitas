"""Build a real searched MD reference for the held-batch browser regression, on a compute node."""
from pathlib import Path
import json
import sys

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root))

import numpy as np
from pymatgen.core import Structure
import cavitas

structure = Structure.from_file(root / "tests/data/Al_0co2_empty.cif")
coordinates = np.stack([structure.cart_coords + [0.1 * np.sin(frame / 5), 0, 0] for frame in range(48)])
view = cavitas.View(cavitas.Trajectory(structure, coordinates, stream=False), cavity_accuracy="low")
answer = view.search_request({"id": "reference", "opening": True, "accuracy": "low"})
if not answer.get("ok"):
    raise RuntimeError(answer)
scene = answer["document"]
assert scene["frames"]["movingFramework"]
out = root / ".scratch/cavity-loading-scene.json"
out.parent.mkdir(exist_ok=True)
out.write_text(json.dumps(scene))
print(f"prepared {out}: {len(scene['sites'])} sites, {len(scene['cavities'])} cavities", flush=True)
