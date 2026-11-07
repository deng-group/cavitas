"""Write the Python page used only as the Linux headless picture oracle."""
from pathlib import Path
import sys
import json
root=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(root))
from cavitas.studio.web import scene_page
out=Path(sys.argv[1])
for name in ["alf-3x3x3","triclinic","disordered"]:
    document=json.loads((root/f"desktop/fixtures/{name}.expected.json").read_text())
    (out/f"kernel-{name}.html").write_text(scene_page(document))

# A streamed reference page using exactly the kernel's encoder/resources.
import numpy as np
import ase.io
import cavitas
from pymatgen.io.ase import AseAtomsAdaptor
from cavitas.studio import stream_serving
stream_serving.standalone_url=lambda:"/kernel-stream"
stream_serving.register=lambda stream:None
run=cavitas.View(cavitas.Trajectory.read(root/"desktop/fixtures/stream.extxyz",stream=True),cavities=[])
run.document["frames"]["stream"]["urls"]=["/kernel-stream"]
parent=out/"kernel-stream";parent.mkdir()
run.export(parent/run.stream.token)
(out/"kernel-stream.html").write_text(scene_page(run.document))

# Exceeds the record/column threshold and forces actual scene-page protocol reads.
from pymatgen.core import Structure
packed_path=out/"packed.vasp"
(Structure.from_file(root/"desktop/fixtures/alf-3x3x3.vasp")*(2,1,2)).to(filename=packed_path,fmt="poscar")
packed=cavitas.View(Structure.from_file(packed_path),cavities=[])
packed.export(out/"kernel-packed")
# Same fixed player handles page resources for the kernel-built packed document.
