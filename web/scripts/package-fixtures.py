"""Exports used by the installed-package examples and disposal check; no server."""
import copy
import json
from pathlib import Path
import shutil
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import cavitas
from cavitas.studio import stream_serving
from cavitas.studio.web import View
from cavitas.studio.records import SiteRecords
from pymatgen.core import Lattice, Structure

folder = ROOT / "web/artifacts/fixtures"
shutil.rmtree(folder, ignore_errors=True)
folder.mkdir(parents=True)
base = json.loads((ROOT / "web/scripts/contacts.fixture.json").read_text())["document"]
base["style"].update(showChrome=False, panelOpen=False)
View._from_document(copy.deepcopy(base)).export(folder / "scene")
count = 1_100_000
side = int(np.ceil(count**(1 / 3)))
indices = np.arange(count)
points = 1.5 * np.stack([indices % side, indices // side % side, indices // (side * side)], axis=1)
length = side * 1.5
scene = {"version": 10, "title": "", "sites": SiteRecords(["C"], np.zeros(count, dtype=np.uint8), points, points / length),
         "lattice": {"matrix": (np.eye(3) * length).tolist(), "inverse": (np.eye(3) / length).tolist(),
                     "lengths": [length]*3, "angles": [90]*3, "volume": length**3},
         "guestIndices": [], "bonds": [], "crossBonds": [], "copies": [], "cavities": [], "guests": [],
         "repeat": base["repeat"], "style": {"showChrome": False, "panelOpen": False, "showPeriodicContext": False}}
View._from_document(scene).export(folder / "large")
stream_serving.standalone_url = lambda: "/frames"
worker_count = 65_536
indices = np.arange(worker_count)
worker_points = 1.5 * np.stack([indices % 41, indices // 41 % 41, indices // (41 * 41)], axis=1)
structure = Structure(Lattice.cubic(64), ["He"] * worker_count, worker_points, coords_are_cartesian=True)
coordinates = np.stack([worker_points + [at * .1, 0, 0] for at in range(3)])
run = cavitas.View(cavitas.Trajectory(structure, coordinates, stream=True), cavities=(), bonds=(), panel_open=False, show_chrome=False, show_periodic_context=False)
run.export(folder / "run")
run.stop()
for name in ["element", "react18", "react19"]:
    public = ROOT / "examples/npm" / name / "public"
    shutil.rmtree(public, ignore_errors=True)
    public.mkdir()
    shutil.copytree(folder / "scene", public / "scene")
    if name == "element":
        shutil.copytree(folder / "large", public / "large")
        shutil.copytree(folder / "run", public / "run")
print(json.dumps({"sites": count, "fixtures": str(folder)}))
