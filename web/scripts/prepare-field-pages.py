"""Freeze existing prepared fields for offline march picture comparisons."""
from __future__ import annotations

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from cavitas.studio.web import View  # noqa: E402

source = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "web/artifacts/region-webgpu")
target = Path(sys.argv[2] if len(sys.argv) > 2 else ROOT / "web/artifacts/field-pages")
target.mkdir(parents=True, exist_ok=True)
for name, mode in [("alf", "regions"), ("moving", "channels")]:
    document = json.loads((source / f"{name}.json").read_text())
    document["style"].update(cavityMode=mode, regionOutline="edges", showCavities=True,
                             panelOpen=False, showChrome=False, showPanelToggle=False)
    destination = target / f"{name}.html"
    if destination.exists():
        raise FileExistsError(f"Keep previous exports; choose a new output directory: {destination}")
    View._from_document(document).export(destination)
    print(destination)
