"""Check whether the original 4525f1b2 engine already numbers nodes differently from its Python oracle."""
import os
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile

import ase.io
import numpy as np
from benchmarks.frame_compare import compare


def snapshot(engine, image):
    space = engine.Map(image.cell.array, image.get_scaled_positions(wrap=True), image.numbers, workers=1)
    found = space.cavities(.25, spacing=.5)
    return dict(table=found.table, labels=found.labels, nodes=space.node_frac @ space.cell,
                heights=space.node_height, windows=found.windows)


def main():
    from cavitas.cavity import engine
    image = ase.io.read(os.environ.get('CAVITAS_RUN', 'md_N10.traj'), index=0)
    root = Path(__file__).resolve().parents[1]
    target = root / 'rust/target'
    target.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='oracle-4525-', dir=target) as tmp:
        names = subprocess.check_output(['git','ls-tree','-r','--name-only','4525f1b2','cavitas/cavity/engine'],cwd=root,text=True).splitlines()
        for name in names:
            out = Path(tmp) / Path(name).name
            out.write_bytes(subprocess.check_output(['git','show',f'4525f1b2:{name}'],cwd=root))
        spec = importlib.util.spec_from_file_location('_cavity_4525',Path(tmp)/'__init__.py',submodule_search_locations=[tmp])
        old = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = old
        spec.loader.exec_module(old)
        baseline = snapshot(old,image)
        old.geometry.kernels = lambda _: None
        oracle = snapshot(old,image)
        current = snapshot(engine,image)
        print(json.dumps(dict(
            base_vs_oracle_raw_node_A=float(np.max(np.abs(baseline['nodes']-oracle['nodes']))),
            current_vs_oracle_raw_node_A=float(np.max(np.abs(current['nodes']-oracle['nodes']))),
            base_vs_current_raw_node_A=float(np.max(np.abs(baseline['nodes']-current['nodes']))),
            base_vs_oracle=compare([baseline],[oracle]),
            base_vs_current=compare([baseline],[current]),
        ),indent=2))


if __name__=='__main__':
    main()
