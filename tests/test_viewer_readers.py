"""Trajectory files read where they lie, a frame at a time."""

from __future__ import annotations

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas


def _walk() -> tuple[Structure, np.ndarray]:
    structure = Structure(
        Lattice.cubic(9.0),
        ["Ni", "O", "Ni", "O", "Ni", "O", "C", "O", "O"],
        [[0.0, 2.0, 2.0], [1.5, 2.0, 2.0], [3.0, 2.0, 2.0], [4.5, 2.0, 2.0], [6.0, 2.0, 2.0],
         [7.5, 2.0, 2.0], [4.2, 6.0, 6.0], [5.36, 6.0, 6.0], [3.04, 6.0, 6.0]],
        coords_are_cartesian=True,
    )
    frames = np.stack([structure.cart_coords + [0.02 * index, 0.0, 0.0] for index in range(7)])
    return structure, frames


def _xdatcar(path, structure, frames) -> None:
    lines = ["walk", "1.0"] + [" ".join(f"{value:.10f}" for value in row) for row in structure.lattice.matrix]
    lines += ["Ni O C O", "3 3 1 2"]
    order = [0, 2, 4, 1, 3, 5, 6, 7, 8]
    for index, frame in enumerate(frames, start=1):
        lines.append(f"Direct configuration=     {index}")
        fractional = frame[order] @ structure.lattice.inv_matrix
        lines += [" ".join(f"{value:.8f}" for value in row) for row in fractional]
    path.write_text("\n".join(lines) + "\n")


def test_an_xdatcar_is_its_frames_in_its_own_site_order(tmp_path) -> None:
    structure, frames = _walk()
    path = tmp_path / "XDATCAR"
    _xdatcar(path, structure, frames)
    trajectory = cavitas.Trajectory.read(path)
    order = [0, 2, 4, 1, 3, 5, 6, 7, 8]
    assert trajectory.coordinates.shape == (7, 9, 3)
    assert np.abs(trajectory.coordinates[5] - frames[5][order]).max() < 1e-6
    assert np.abs(trajectory.coordinates[1:3] - frames[1:3][:, order]).max() < 1e-6
    assert [site.specie.symbol for site in trajectory.structure] == ["Ni"] * 3 + ["O"] * 3 + ["C", "O", "O"]


def test_a_variable_cell_xdatcar_is_refused_by_name(tmp_path) -> None:
    structure, frames = _walk()
    path = tmp_path / "XDATCAR"
    _xdatcar(path, structure, frames)
    text = path.read_text().splitlines()
    path.write_text("\n".join(text[:7 + 10] + text[:7] + text[7 + 10:]) + "\n")
    with pytest.raises(ValueError, match="variable-cell"):
        cavitas.Trajectory.read(path)


@pytest.mark.heavy
def test_an_extended_xyz_is_read_frame_by_frame(tmp_path) -> None:
    from ase.io import write
    from pymatgen.io.ase import AseAtomsAdaptor

    structure, frames = _walk()
    images = []
    for frame in frames:
        atoms = AseAtomsAdaptor.get_atoms(Structure(structure.lattice, structure.species, frame, coords_are_cartesian=True))
        atoms.info["energy"] = 1.0
        images.append(atoms)
    path = tmp_path / "walk.extxyz"
    write(str(path), images, format="extxyz")
    trajectory = cavitas.Trajectory.read(path)
    assert trajectory.coordinates.shape == (7, 9, 3)
    assert np.abs(trajectory.coordinates[6] - frames[6]).max() < 1e-6
    view = cavitas.View(trajectory)
    assert view.document["frames"]["count"] == 7


def test_a_file_of_no_known_kind_says_what_to_do_instead(tmp_path) -> None:
    path = tmp_path / "run.trr"
    path.write_bytes(b"\0" * 16)
    with pytest.raises(ValueError, match="memmap"):
        cavitas.Trajectory.read(path)


def _md_run(tmp_path, suffix: str):
    """The walk written by MDAnalysis itself: a PDB naming the elements, and the frames beside it."""
    mda = pytest.importorskip("MDAnalysis")
    structure, frames = _walk()
    symbols = [site.specie.symbol for site in structure]
    universe = mda.Universe.empty(len(symbols), trajectory=True)
    for name, values in (("names", symbols), ("elements", symbols), ("resnames", ["RUN"])):
        universe.add_TopologyAttr(name, values)
    universe.dimensions = [9.0, 9.0, 9.0, 90.0, 90.0, 90.0]
    universe.atoms.positions = frames[0]
    topology = tmp_path / "walk.pdb"
    universe.atoms.write(str(topology))
    path = tmp_path / f"walk{suffix}"
    with mda.Writer(str(path), len(symbols)) as writer:
        for frame in frames:
            universe.atoms.positions = frame
            writer.write(universe.atoms)
    return mda, topology, path, structure


@pytest.mark.parametrize("suffix", [".xtc", ".dcd"])
def test_an_md_run_is_read_as_mdanalysis_reads_it(tmp_path, suffix) -> None:
    mda, topology, path, structure = _md_run(tmp_path, suffix)
    trajectory = cavitas.Trajectory.read(path, topology=topology)
    own = mda.Universe(str(topology), str(path)).trajectory
    assert trajectory.coordinates.shape == (7, 9, 3)
    for index in (0, 3, 6):
        assert np.array_equal(trajectory.coordinates[index], own[index].positions.astype(float))
    assert [site.specie.symbol for site in trajectory.structure] == [site.specie.symbol for site in structure]
    assert trajectory.structure.lattice.abc == pytest.approx((9.0, 9.0, 9.0))
    assert cavitas.View(trajectory).document["frames"]["count"] == 7


def test_an_md_run_without_its_topology_is_refused_by_name(tmp_path) -> None:
    _mda, _topology, path, _structure = _md_run(tmp_path, ".xtc")
    with pytest.raises(ValueError, match="topology="):
        cavitas.Trajectory.read(path)


def test_an_md_run_without_mdanalysis_names_the_install(tmp_path, monkeypatch) -> None:
    path = tmp_path / "run.xtc"
    path.write_bytes(b"\0" * 16)
    monkeypatch.setitem(__import__("sys").modules, "MDAnalysis", None)
    with pytest.raises(ImportError, match=r"pip install 'cavitas\[md\]'"):
        cavitas.Trajectory.read(path, topology=tmp_path / "run.gro")
