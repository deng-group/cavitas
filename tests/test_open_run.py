"""A file that holds a run opens as the run, by its path alone."""

import warnings

import numpy as np
import pytest
from ase import Atoms
from ase.io import write

import cavitas
from cavitas.bondcheck import BondingWarning
from cavitas.studio import SequenceCutWarning
from cavitas.studio.run_files import run_in


def frames(count, grow=0.0):
    made = []
    for index in range(count):
        edge = 6 + grow * index
        made.append(Atoms("CuO", scaled_positions=[[0.1, 0.1, 0.1], [0.5, 0.5, 0.4 + 0.01 * index]], cell=[edge, 6, 7], pbc=True))
    return made


@pytest.mark.parametrize("name", ["run.extxyz", "run.xyz", "run.traj", "XDATCAR"])
def test_every_frame_of_a_run_file_opens(tmp_path, name):
    path = tmp_path / name
    write(path, frames(5), **({"format": "extxyz"} if name.endswith("xyz") else {"format": "vasp-xdatcar"} if name == "XDATCAR" else {}))
    view = cavitas.View(path, cavities=())
    assert view.document["frames"]["count"] == 5 and view.document["title"] == name
    assert cavitas.View(str(path), kind="structure", cavities=()).document.get("frames") is None


@pytest.mark.parametrize("name", ["growing.extxyz", "growing.traj"])
@pytest.mark.parametrize("compiled", [True, False])
def test_a_run_whose_cell_changes_opens_with_each_frames_cell(tmp_path, monkeypatch, name, compiled):
    if not compiled:
        monkeypatch.setattr("cavitas.studio.readers._native_io", lambda: None)
    path = tmp_path / name
    write(path, frames(4, grow=0.5))
    with pytest.raises(ValueError, match="another cell in .*variable-cell run.*cavitas.View.path."):
        cavitas.Trajectory.read(path)
    view = cavitas.View(path, cavities=())
    cells = [document["lattice"]["matrix"][0][0] for document in view.selection["documents"]]
    np.testing.assert_allclose(cells, [6, 6.5, 7, 7.5])


def test_one_frame_or_another_kind_of_file_is_the_structure_it_was(tmp_path):
    single = tmp_path / "one.extxyz"
    write(single, frames(1))
    assert run_in(single) is None and run_in("sample_data/Al_0co2-1.cif") is None and run_in(tmp_path / "none.extxyz") is None
    assert cavitas.View(single, cavities=()).document.get("frames") is None


def test_a_run_whose_cell_changes_is_said_to_be_one_run_and_warns_once(tmp_path):
    path = tmp_path / "growing.extxyz"
    write(path, frames(6, grow=0.5))
    with warnings.catch_warnings(record=True) as told:
        warnings.simplefilter("always")
        view = cavitas.View(path, cavities=())
    assert not [each for each in told if issubclass(each.category, SequenceCutWarning)]
    assert len([each for each in told if issubclass(each.category, BondingWarning)]) <= 1
    assert [(row["title"], row["formula"]) for row in view.selection["items"]] == [(str(at), "") for at in range(6)]
