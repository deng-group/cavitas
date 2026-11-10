"""Build fixed live/split/offline extraction pictures using the existing document adapters.

Run the existing prepare-region-webgpu.py first, then this script from each checkout:
python web/scripts/engine-picture-fixtures.py DOCUMENTS OUTPUT
"""
import copy
import json
from pathlib import Path
import sys

root = Path.cwd()
sys.path.insert(0, str(root))
sys.path.insert(0, str(root / "tests"))
import cavitas
from cavitas.studio.web import View
from test_viewer_frame_memory import Moving

documents, output = map(Path, sys.argv[1:])
output.mkdir(parents=True, exist_ok=True)
bundle = (root / "cavitas/studio/assets/cavitas-ui.html").read_text()
scenes = {}
for name in ["alf", "moving", "triclinic", "disordered"]:
    scenes[name] = json.loads((documents / f"{name}.json").read_text())
for disordered in [False, True]:
    scenes["dense-disordered" if disordered else "dense-triclinic"] = cavitas.View(Moving(disordered).structure, cavities=()).document
cases = []
for name, document in scenes.items():
    for mode in (["spheres", "regions", "channels"] if name in ["alf", "moving"] else ["spheres"]):
        scene = copy.deepcopy(document)
        scene["style"].update(panelOpen=False, showChrome=False, cavityMode=mode, showCavities=True,
                              labelCavities=True, cavityProbeRadius=0, transitionDuration=0)
        scene["camera"] = {"angles": [17, 23, 0], "zoom": 1.1}
        key = f"{name}-{mode}"
        page = View._from_document(scene)
        (output / f"{key}.html").write_text(page.page_html())
        page.export(output / f"{key}-offline.html")
        cases.extend([dict(name=key, split=False, offline=False, moving=name == "moving"),
                      dict(name=key + "-offline", split=False, offline=True, moving=name == "moving")])
        page.stop()
views = [View._from_document(copy.deepcopy(scenes[name])) for name in ["alf", "moving"]]
for view in views:
    view.document["style"].update(panelOpen=False, showChrome=False, cavityMode="spheres", showCavities=True)
split = cavitas.Split(*views)
(output / "split.html").write_text(split.page_html())
split.export(output / "split-offline.html")
cases.extend([dict(name="split", split=True, offline=False), dict(name="split-offline", split=True, offline=True)])
(output / "cases.json").write_text(json.dumps(cases, indent=2))
for page in [split, *views]:
    page.stop()
print(f"Prepared {len(cases)} fixed pages")
