"""Write the small embed's pages for the browser check: a still and a run, each with its features as auto takes them, a run with every feature, and a run as page and state apart."""
from __future__ import annotations

import json
import sys
import warnings
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import cavitas
from pymatgen.core import Structure

warnings.simplefilter("ignore")
folder = Path(sys.argv[1])
sample = str(ROOT / "sample_data" / "Al_0co2-1.cif")
still = cavitas.View(sample, cavities=(), parts={"node": {"sites": [0], "with_bonded": True, "edge_color": "#1f77ff"}})
first = np.asarray([site["cartesian"] for site in cavitas.View(sample, cavities=()).document["sites"]])
rng = np.random.default_rng(0)
frames = [first]
for _ in range(5):
    frames.append(first + rng.normal(0.0, 0.05, first.shape))
labels = []
for index in range(6):
    labels.append(f"{index * 0.025:.3f} ps")
run = cavitas.View(cavitas.Trajectory(Structure.from_file(sample), np.asarray(frames), labels=labels), cavities=())
everything = [row["name"] for row in cavitas.embed_features()[1:]]
pages = {
    "still": still.embed(folder / "still.html"),
    "run": run.embed(folder / "run.html", limit=None),
    "everything": run.embed(folder / "everything.html", features=everything, limit=None),
}
page, state = run.embed_parts()
(folder / "parts.html").write_text(page, encoding="utf-8")
(folder / "parts.state.json").write_text(state, encoding="utf-8")
counts = {
    "still": {"atoms": 128, "bonds": None},
    "features": everything,
}
print(json.dumps(counts))
