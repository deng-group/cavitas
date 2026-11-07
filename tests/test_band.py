"""The band recipe's steps: which molecule, which poses, which camera, which settings."""

from __future__ import annotations

import json

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas
from cavitas.studio.band import remembered, trace_band, turned


def _band(centres, angles):
    """A CO2 in an empty box, at each centre (fractional) and turned by each angle about z (degrees)."""
    lattice = Lattice.cubic(20.0)
    frames = []
    for centre, angle in zip(centres, angles):
        turn = np.radians(angle)
        arm = 1.16 * np.array([np.cos(turn), np.sin(turn), 0.0]) / 20.0
        centre = np.asarray(centre, dtype=float)
        frames.append(Structure(lattice, ["C", "O", "O", "Ne"], [centre, centre + arm, centre - arm, [0.05, 0.05, 0.05]]))
    return cavitas.read_band(frames)


def test_the_body_is_the_molecule_that_travels_not_the_still_atom():
    frames = _band([[0.3 + 0.02 * step, 0.5, 0.5] for step in range(6)], [0] * 6)
    assert cavitas.band_body(frames) == (0, 1, 2)


def test_a_slide_is_drawn_again_every_shift():
    frames = _band([[0.3 + 0.01 * step, 0.5, 0.5] for step in range(11)], [0] * 11)
    assert cavitas.band_poses(frames, (0, 1, 2), shift=0.5, turn=35) == (0, 3, 6, 10), "the last frame replaces a pose too close to it"


def test_a_turn_on_the_spot_is_drawn_again_every_turn():
    frames = _band([[0.5, 0.5, 0.5]] * 7, [15 * step for step in range(7)])
    assert cavitas.band_poses(frames, (0, 1, 2), shift=1.2, turn=40) == (0, 3, 6)


def test_a_small_turn_is_measured_not_declined():
    here = np.array([[0, 0, 0], [1.16, 0, 0], [-1.16, 0, 0]], dtype=float)
    turn = np.radians(4.0)
    there = np.array([[0, 0, 0], [1.16 * np.cos(turn), 1.16 * np.sin(turn), 0], [-1.16 * np.cos(turn), -1.16 * np.sin(turn), 0]])
    assert turned(here, there) == pytest.approx(4.0, abs=1e-6)


def test_the_camera_snaps_to_the_nearest_look_down_an_axis():
    assert cavitas.snap_camera((86.359, 1.4197, 91.3579)) == (90.0, 0.0, 90.0)
    assert cavitas.snap_camera((10, 88, 3)) == (0.0, 90.0, 0.0)
    assert cavitas.snap_camera((0, 0, 0)) == (0.0, 0.0, 0.0)


def test_remembered_settings_stack_default_under_the_figure_under_the_call(tmp_path):
    store = tmp_path / "settings.json"
    store.write_text(json.dumps({"default": {"shift": 2.0, "theme": "dark"}, "band": {"turn": 20}}))
    settings = remembered(store, "band", {"theme": "print"})
    assert settings == {"shift": 2.0, "turn": 20, "theme": "print"}
    assert json.loads(store.read_text())["band"] == settings, "written back, so a rerun draws the same"


def test_too_many_outlined_poses_are_refused_before_anything_is_drawn(tmp_path):
    frames = _band([[0.2 + 0.03 * step, 0.5, 0.5] for step in range(12)], [0] * 12)
    with pytest.raises(ValueError, match="Raise shift= or turn= to draw fewer, or pass outline='merged'"):
        trace_band(frames, tmp_path / "band.png", shift=0.5)
