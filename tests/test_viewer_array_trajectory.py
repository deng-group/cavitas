"""A sequence handed over as coordinates, and a sequence whose frames barely move."""

from __future__ import annotations

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas
from cavitas.studio import trajectory
from cavitas.studio.trajectory import build_trajectory, trajectory_frames


def _host_and_guest() -> Structure:
    """An endless Ni-O chain along x, and one CO2 lying across the cell face at x = 0."""
    lattice = Lattice.cubic(9.0)
    species = ["Ni", "O", "Ni", "O", "Ni", "O", "C", "O", "O"]
    cartesian = [
        [0.0, 2.0, 2.0],
        [1.5, 2.0, 2.0],
        [3.0, 2.0, 2.0],
        [4.5, 2.0, 2.0],
        [6.0, 2.0, 2.0],
        [7.5, 2.0, 2.0],
        [0.2, 6.0, 6.0],
        [1.36, 6.0, 6.0],
        [8.04, 6.0, 6.0],
    ]
    return Structure(lattice, species, cartesian, coords_are_cartesian=True)


def _walk(structure: Structure, count: int) -> np.ndarray:
    """The guest drifting along x, a frame at a time, written back into the cell."""
    frames = []
    for index in range(count):
        moved = structure.copy()
        moved.translate_sites([6, 7, 8], [0.3 * index, 0.05 * index, 0.0], frac_coords=False, to_unit_cell=True)
        frames.append(moved.cart_coords)
    return np.stack(frames)


def _same(first, second) -> None:
    assert np.abs(first.positions - second.positions).max() < 1e-9
    assert [(step.rung, step.matched) for step in first.steps] == [(step.rung, step.matched) for step in second.steps]
    assert [step.worst for step in first.steps] == pytest.approx([step.worst for step in second.steps])
    assert first.rigid_units == second.rigid_units
    assert first.symbols == second.symbols


def test_coordinates_are_drawn_as_the_same_frames_their_structures_would_be() -> None:
    structure = _host_and_guest()
    coordinates = _walk(structure, 6)
    structures = [
        Structure(structure.lattice, structure.species, frame, coords_are_cartesian=True)
        for frame in coordinates
    ]
    _same(build_trajectory(structures), trajectory_frames(cavitas.Trajectory(structure, coordinates)))


def test_a_guest_written_across_the_face_is_carried_whole_rather_than_torn() -> None:
    frames = trajectory_frames(cavitas.Trajectory(_host_and_guest(), _walk(_host_and_guest(), 6)))
    for frame in frames.positions:
        carbon, first, second = frame[6], frame[7], frame[8]
        assert np.linalg.norm(first - carbon) == pytest.approx(1.16, abs=1e-6)
        assert np.linalg.norm(second - carbon) == pytest.approx(1.16, abs=1e-6)


def test_frames_nothing_moved_far_between_match_without_perceiving_bonds(monkeypatch) -> None:
    structure = _host_and_guest()
    structures = [
        Structure(structure.lattice, structure.species, frame, coords_are_cartesian=True)
        for frame in _walk(structure, 5)
    ]
    held = build_trajectory(structures)
    monkeypatch.setattr(trajectory, "_held", lambda *_: None)
    perceived = build_trajectory(structures)
    _same(held, perceived)
    assert [step.rms for step in held.steps] == pytest.approx([step.rms for step in perceived.steps])


def test_a_framework_that_jumps_is_a_cut_in_coordinates_as_in_structures() -> None:
    structure = _host_and_guest()
    coordinates = _walk(structure, 3)
    coordinates[2, 0] += [3.0, 0.0, 0.0]
    frames = trajectory_frames(cavitas.Trajectory(structure, coordinates))
    assert [step.rung for step in frames.steps] == ["identical", "none"]


def test_coordinates_of_the_wrong_shape_are_refused_with_the_shape_wanted() -> None:
    with pytest.raises(ValueError, match=r"\(frames, 9, 3\)"):
        trajectory_frames(cavitas.Trajectory(_host_and_guest(), np.zeros((4, 6, 3))))


def test_a_trajectory_is_shown_as_packed_frames() -> None:
    view = cavitas.View(cavitas.Trajectory(_host_and_guest(), _walk(_host_and_guest(), 4)))
    assert "storage=packed" in repr(view)
    assert view.document["frames"]["count"] == 4
