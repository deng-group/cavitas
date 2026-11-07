import numpy as np
import pytest
from ase import Atoms
from ase.calculators.singlepoint import SinglePointCalculator
from ase.io.trajectory import Trajectory as AseTrajectory

from cavitas.studio import readers


def _written(path, calculator=True):
    rng = np.random.default_rng(3)
    base = Atoms("Al2O3", positions=rng.uniform(0, 5, (5, 3)), cell=np.diag([6.0, 7.0, 8.0]), pbc=True)
    with AseTrajectory(str(path), "w") as out:
        for frame in range(4):
            atoms = base.copy()
            atoms.positions += 0.1 * frame
            atoms.set_cell(atoms.cell * (1 + 0.01 * frame), scale_atoms=False)
            if calculator:
                atoms.calc = SinglePointCalculator(atoms, energy=-10.0 - frame, forces=rng.normal(size=(5, 3)),
                                                   stress=rng.normal(size=6))
            out.write(atoms)
    return AseTrajectory(str(path))


@pytest.mark.parametrize("native", [True, False])
def test_an_ase_trajectory_reads_as_ase_reads_it(tmp_path, monkeypatch, native):
    expected = _written(tmp_path / "md.traj")
    if not native:
        monkeypatch.setattr(readers, "_native_io", lambda: None)
    structure, frames, properties = readers.read_trajectory(tmp_path / "md.traj")
    assert frames.shape == (4, 5, 3)
    assert [site.specie.symbol for site in structure] == ["Al", "Al", "O", "O", "O"]
    for index in (3, 0, 2):
        np.testing.assert_array_equal(np.asarray(frames[index]), expected[index].positions)
    assert properties.energy == [-10.0, -11.0, -12.0, -13.0]
    np.testing.assert_array_equal(properties.forces[2], expected[2].get_forces())
    np.testing.assert_allclose(properties.stress[1], expected[1].get_stress() * 160.21766208, rtol=1e-6)


def test_a_trajectory_without_results_has_no_properties(tmp_path):
    _written(tmp_path / "plain.traj", calculator=False)
    _structure, frames, properties = readers.read_trajectory(tmp_path / "plain.traj")
    assert len(frames) == 4 and properties is None


def test_a_file_that_is_not_a_trajectory_is_refused(tmp_path):
    (tmp_path / "notes.traj").write_text("not a trajectory\n")
    with pytest.raises(Exception):
        readers.read_trajectory(tmp_path / "notes.traj")
