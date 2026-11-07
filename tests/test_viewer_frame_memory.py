"""Packed representations stay bounded on general streamed structures through the actual browser lifecycle."""
from pathlib import Path
import shutil
import subprocess

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas


class Moving:
    def __init__(self, disordered: bool):
        rng = np.random.default_rng(419)
        grid = np.stack(np.meshgrid(*[np.arange(8)] * 3, indexing="ij"), -1).reshape(-1, 3)
        lattice = Lattice([[17, 0, 0], [5, 18, 0], [3, 4, 19]])
        self.reference = lattice.get_cartesian_coords(grid / 8)
        if disordered:
            self.reference += rng.normal(0, 0.3, self.reference.shape)
            species = rng.choice(["Si", "Ge"], len(grid))
        else:
            species = np.where(grid.sum(axis=1) % 2, "Mg", "O")
        self.structure = Structure(lattice, species, self.reference, coords_are_cartesian=True)
        self.phase = np.arange(len(grid))[:, None] * np.array([0.1, 0.3, 0.7])
        self.shape = (16, len(grid), 3)

    def __getitem__(self, key):
        if isinstance(key, slice):
            return np.stack([self[index] for index in range(*key.indices(self.shape[0]))])
        return self.reference + 0.05 * np.sin(int(key) * 0.4 + self.phase)


@pytest.mark.slow
@pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")
@pytest.mark.parametrize("disordered", [False, True], ids=["dense-triclinic", "disordered"])
def test_packed_frames_have_no_full_cpu_mirror_across_browser_lifecycle(disordered, chromium, monkeypatch):
    from cavitas.studio import stream_serving, stream_whole, streams

    for module in (stream_serving, stream_whole, streams):
        monkeypatch.setattr(module, "WHOLE_FROM_SITES", 0)
    run = Moving(disordered)
    view = cavitas.View(cavitas.Trajectory(run.structure, run, stream=True), cavities=[])
    view.document["frames"]["fps"] = 30
    view.serve()
    try:
        web = Path(cavitas.__file__).resolve().parents[1] / "web"
        result = subprocess.run(["node", "scripts/position-memory.test.mjs", view.url], cwd=web,
                                capture_output=True, text=True, timeout=600)
        print(result.stdout)
        assert result.returncode == 0, result.stdout + result.stderr
    finally:
        view.stop()
