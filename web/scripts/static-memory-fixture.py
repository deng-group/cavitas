"""Synthetic repeated-frame byte sizes for the inline browser memory measurement."""
import base64
import copy
import json
import gzip
from pathlib import Path
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from cavitas.studio.web import View
from cavitas.studio import static_export
from cavitas.studio.records import SiteRecords


folder = Path(sys.argv[1])
base = json.loads((ROOT / "web/scripts/contacts.fixture.json").read_text())["document"]
base["style"].update(showChrome=False, panelOpen=False)
points = np.array([site["cartesian"] for site in base["sites"]], dtype="<f4")
player = static_export.PLAYER.stat().st_size
# Measurement-only bypass, never a public export argument or shipped default.
static_export.INLINE_MAX_BYTES = 2**31
for mib in ([] if len(sys.argv) > 2 else [4, 8, 16, 32, 64, 128]):
    scene = copy.deepcopy(base)
    count = max(2, int((mib * 2**20 - player) * 3 / (4 * points.nbytes)))
    positions = np.tile(points, (count, 1, 1))
    scene["frames"] = {"count": count, "sites": len(points), "fps": 12, "autoplay": False,
                       "positions": base64.b64encode(positions.tobytes()).decode(),
                       "movingFramework": True, "labels": [], "steps": []}
    target = View._from_document(scene).export(folder / f"frames-{mib}.html")
    admitted = player + len(json.dumps({"scene": scene}, separators=(",", ":")).encode())
    print(json.dumps({"name": f"frames-{mib}", "targetMiB": mib, "admissionBytes": admitted, "fileBytes": target.stat().st_size, "frames": count}), flush=True)

for mib in [4, 8, 16, 32]:
    count = max(10000, (mib * 2**20 - player) // 25)
    side = int(np.ceil(count**(1 / 3)))
    indices = np.arange(count)
    cartesian = 1.5 * np.stack([indices % side, indices // side % side, indices // (side * side)], axis=1)
    length = side * 1.5
    scene = {"version": 10, "title": "", "sites": SiteRecords(["C"], np.zeros(count, dtype=np.uint8), cartesian, cartesian / length),
             "lattice": {"matrix": (np.eye(3) * length).tolist(), "inverse": (np.eye(3) / length).tolist(),
                         "lengths": [length]*3, "angles": [90]*3, "volume": length**3},
             "guestIndices": [], "bonds": [], "crossBonds": [], "copies": [], "cavities": [], "guests": [],
             "repeat": base["repeat"], "style": {"showChrome": False, "panelOpen": False, "showPeriodicContext": False}}
    target = View._from_document(scene).export(folder / f"scene-{mib}.html")
    text = target.read_text()
    data = text.split('<script id="cavitas-static-data" type="application/json">', 1)[1].split('</script>', 1)[0]
    held = json.loads(data)
    admitted = player
    for name, value in held.items():
        if name == "manifest.json":
            continue
        raw = base64.b64decode(value)
        admitted += max(len(raw), len(gzip.decompress(raw)) if raw.startswith(b"\x1f\x8b") else 0)
    print(json.dumps({"name": f"scene-{mib}", "targetMiB": mib, "admissionBytes": admitted, "fileBytes": target.stat().st_size, "sites": count}), flush=True)
