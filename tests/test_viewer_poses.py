"""The rigid-body frame a placed guest is handed to the viewer in."""

from __future__ import annotations

import numpy as np
from pymatgen.core import Lattice, Structure

from cavitas import Cavity, InsertionResult, MultiInsertionResult, SearchResolution
from cavitas.guest.geometry import rotation_from_angles
from cavitas.studio.poses import insertion_guest_controls


def _result(
    angles: tuple[float, float, float] = (0.0, 0.0, 0.0),
    label: str = "A1",
    inserted: tuple[int, ...] = (1, 2, 3),
) -> InsertionResult:
    cavity = Cavity((0.5, 0.5, 0.5), (5.0, 5.0, 5.0), 2.5, 0, label)
    rotation = rotation_from_angles(angles)
    translation = np.asarray((5.0, 5.0, 5.0))
    body = np.asarray([[-1.2, 0.0, 0.0], [0.0, 0.0, 0.0], [1.2, 0.0, 0.0]])
    placed = body @ rotation.T + translation
    structure = Structure(
        Lattice.cubic(10.0),
        ["Al", "O", "C", "O"],
        np.vstack([[0.0, 0.0, 0.0], placed / 10.0]),
    )
    return InsertionResult(
        insertable=True,
        margin=0.5,
        closest_contact=(3.0, "O", "Al"),
        axis=(1.0, 0.0, 0.0),
        angles=angles,
        shift=(0.0, 0.0, 0.0),
        tilt_tolerance=90.0,
        translation_spacing=0.1,
        orientation_count=1000,
        resolution=SearchResolution(0.1, 10.0, 8, 8),
        warnings=[],
        structure=structure,
        cavity=cavity,
        rotation=rotation,
        translation=tuple(translation),
        cavities=(cavity,),
        guest_indices=(1, 2, 3),
        inserted_guest_indices=inserted,
    )


def test_controls_carry_the_label_sites_and_pose_of_each_guest() -> None:
    controls = insertion_guest_controls(_result())

    assert len(controls) == 1
    control = controls[0]
    assert control["label"] == "A1"
    assert control["sites"] == [1, 2, 3]
    assert control["center"] == [5.0, 5.0, 5.0]
    assert control["angles"] == [0.0, 0.0, 0.0]
    assert control["shift"] == [0.0, 0.0, 0.0]


def test_the_body_frame_is_the_placed_guest_with_its_turn_undone() -> None:
    """Re-applying the reported angles must reproduce the placed coordinates.

    This is what lets the panel treat a typed angle as a fresh rotation of the
    body rather than another turn composed onto the last one, so typing an angle
    twice gives what typing it once gives.
    """
    for angles in [(0.0, 0.0, 0.0), (0.0, 90.0, 0.0), (30.0, -45.0, 120.0)]:
        result = _result(angles)
        control = insertion_guest_controls(result)[0]

        rebuilt = np.asarray(control["bodyOffsets"]) @ rotation_from_angles(angles).T + np.asarray(
            control["center"]
        )
        placed = np.asarray([result.structure[index].coords for index in result.inserted_guest_indices])
        np.testing.assert_allclose(rebuilt, placed, atol=1e-9)


def test_a_multi_insertion_reports_one_control_per_filled_cavity() -> None:
    first, second = _result(label="A1"), _result(label="A2")
    loading = MultiInsertionResult(
        insertable=True,
        results=(first, second),
        structure=first.structure,
        warnings=[],
        cavities=first.cavities + second.cavities,
        guest_indices=(1, 2, 3),
    )

    assert [control["label"] for control in insertion_guest_controls(loading)] == ["A1", "A2"]


def test_a_cavity_that_took_no_guest_contributes_no_control() -> None:
    assert insertion_guest_controls(_result(inserted=())) == []
