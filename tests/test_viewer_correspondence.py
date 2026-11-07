"""The ladder that decides which atom of one frame is which atom of the next."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

from cavitas.studio.correspondence import (
    RIGID_MIN_ANGLE,
    correspond,
    fit_rigid,
)

SAMPLE = Path(__file__).resolve().parent.parent / "sample_data" / "Al_0co2-1.cif"


def _framework() -> Structure:
    return Structure.from_file(SAMPLE)


def _shuffled(structure: Structure, *, noise: float = 0.002, seed: int = 0) -> tuple[Structure, np.ndarray]:
    """The same structure, sites permuted and jogged, with the permutation."""
    generator = np.random.default_rng(seed)
    order = generator.permutation(len(structure))
    fractional = np.asarray([site.frac_coords for site in structure])[order]
    fractional = fractional + generator.normal(0.0, noise, fractional.shape)
    species = [structure[index].specie for index in order]
    return Structure(structure.lattice, species, fractional), order


@pytest.mark.heavy
def test_a_structure_against_itself_is_matched_site_for_site() -> None:
    structure = _framework()
    match = correspond(structure, structure)
    assert match.rung == "identical"
    assert match.mapping == tuple(range(len(structure)))
    assert match.worst == pytest.approx(0.0)
    assert not match.cut


@pytest.mark.heavy
def test_a_shorter_frame_is_a_prefix_and_its_tail_arrives() -> None:
    structure = _framework()
    shorter = Structure(structure.lattice, [s.specie for s in structure][:-3],
                        [s.frac_coords for s in structure][:-3])
    match = correspond(shorter, structure)
    assert match.rung == "prefix"
    assert match.mapping[: len(shorter)] == tuple(range(len(shorter)))
    assert match.mapping[len(shorter) :] == (None, None, None)
    assert match.matched == len(shorter)


def test_a_reordered_frame_cuts_instead_of_guessing_atom_identities() -> None:
    structure = _framework()
    shuffled, _order = _shuffled(structure)
    match = correspond(structure, shuffled)
    assert match.cut
    assert "indexed atoms" in match.note


@pytest.mark.heavy
def test_a_framework_translated_by_half_a_cell_cuts_rather_than_flowing() -> None:
    """There is no telling a translation from a re-indexing, so neither is drawn."""
    structure = _framework()
    moved = structure.copy()
    moved.translate_sites(range(len(moved)), [0.5, 0.0, 0.0], frac_coords=True)
    match = correspond(structure, moved)
    assert match.cut
    assert "indexed atoms" in match.note


def test_a_different_lattice_cuts_and_says_so() -> None:
    structure = _framework()
    stretched = Structure(
        Lattice(np.asarray(structure.lattice.matrix) * 1.05),
        [site.specie for site in structure],
        [site.frac_coords for site in structure],
    )
    match = correspond(structure, stretched)
    assert match.cut
    assert match.note == "lattice differs"


def test_a_whole_guest_can_translate_further_than_half_a_bond() -> None:
    lattice = Lattice.cubic(12.0)
    here = Structure(lattice, ["C", "O", "O"], [[0.1, 0.1, 0.1], [0.2, 0.1, 0.1], [0.0, 0.1, 0.1]])
    there = Structure(lattice, ["C", "O", "O"], [[0.7, 0.7, 0.7], [0.8, 0.7, 0.7], [0.6, 0.7, 0.7]])
    match = correspond(here, there)
    assert not match.cut
    assert match.mapping == (0, 1, 2)


def _turned(angle: float, axis: np.ndarray, coords: np.ndarray, shift: np.ndarray) -> np.ndarray:
    axis = axis / np.linalg.norm(axis)
    cross = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
    rotation = np.eye(3) + np.sin(angle) * cross + (1 - np.cos(angle)) * (cross @ cross)
    center = coords.mean(axis=0)
    return (coords - center) @ rotation.T + center + shift


def test_a_rigid_turn_is_recovered_to_the_angle_it_was_made_with() -> None:
    coords = np.array([[0.0, 0.0, 0.0], [1.16, 0.0, 0.0], [-1.16, 0.0, 0.0], [0.0, 1.0, 0.3]])
    angle = np.deg2rad(75.0)
    shift = np.array([0.4, -0.2, 0.1])
    move = fit_rigid(coords, _turned(angle, np.array([0.0, 0.0, 1.0]), coords, shift), [0, 1, 2, 3])
    assert move is not None
    assert move.angle == pytest.approx(angle, abs=1e-9)
    assert move.residual == pytest.approx(0.0, abs=1e-9)
    assert move.quaternion[0] >= 0.0
    assert np.allclose(np.asarray(move.end_center) - np.asarray(move.start_center), shift)


def test_a_linear_molecule_reports_the_turn_it_made_and_not_its_free_spin() -> None:
    """CO2 is linear, so spinning it about its own axis moves no atom.

    Left to the bare SVD the fit returns some of that unobservable spin and a
    thirty-degree turn is reported as ninety-four. The angle is what the panel
    shows and what decides whether a rotation is shipped at all, so it has to be
    the turn rather than an artefact of a degenerate fit.
    """
    carbon_dioxide = np.array([[0.0, 0.0, 0.0], [1.16, 0.0, 0.0], [-1.16, 0.0, 0.0]])
    for degrees in (30.0, 60.0, 90.0, 150.0):
        turned = _turned(np.deg2rad(degrees), np.array([0.0, 0.0, 1.0]), carbon_dioxide, np.zeros(3))
        move = fit_rigid(carbon_dioxide, turned, [0, 1, 2])
        assert move is not None, f"{degrees} deg is a turn worth drawing"
        assert np.rad2deg(move.angle) == pytest.approx(degrees, abs=1e-6)
        assert move.residual == pytest.approx(0.0, abs=1e-9)


def test_nearly_linear_molecule_does_not_acquire_an_axial_half_turn() -> None:
    coords = np.array([[-1.7, .002, 0], [-.6, -.002, 0], [.6, -.002, 0], [1.7, .002, 0]])
    # A tiny transverse distortion flips sign while the molecular axis turns
    # 30 degrees. Exact least squares can explain it with a spurious half turn.
    distorted = coords.copy()
    distorted[:, 1] *= -1
    target = _turned(np.deg2rad(30), np.array([0., 0., 1.]), distorted, np.zeros(3))
    move = fit_rigid(coords, target, range(4))
    assert move is not None
    assert np.degrees(move.angle) == pytest.approx(30, abs=.01)
    assert move.residual < .005


def test_linear_molecule_can_reverse_exactly() -> None:
    coords = np.array([[-1., 0., 0.], [0., 0., 0.], [1., 0., 0.]])
    move = fit_rigid(coords, -coords, range(3))
    assert move is not None
    assert np.degrees(move.angle) == pytest.approx(180)
    assert move.residual < 1e-12


def test_a_unit_that_deformed_is_not_shipped_as_a_rigid_one() -> None:
    coords = np.array([[0.0, 0.0, 0.0], [1.16, 0.0, 0.0], [-1.16, 0.0, 0.0]])
    stretched = coords.copy()
    stretched[1, 0] += 0.3
    assert fit_rigid(coords, stretched, [0, 1, 2]) is None


def test_a_turn_under_a_pixel_is_not_shipped_at_all() -> None:
    coords = np.array([[0.0, 0.0, 0.0], [1.16, 0.0, 0.0], [-1.16, 0.0, 0.0], [0.0, 1.0, 0.3]])
    barely = _turned(RIGID_MIN_ANGLE * 0.5, np.array([0.0, 0.0, 1.0]), coords, np.zeros(3))
    assert fit_rigid(coords, barely, [0, 1, 2, 3]) is None


def test_every_intra_unit_distance_survives_the_fit() -> None:
    """The property a chord interpolation violates and a rigid rotation preserves."""
    coords = np.array([[0.0, 0.0, 0.0], [1.16, 0.0, 0.0], [-1.16, 0.0, 0.0], [0.0, 1.0, 0.3]])
    turned = _turned(np.deg2rad(180.0), np.array([0.0, 1.0, 0.0]), coords, np.array([1.0, 0.0, 0.0]))
    move = fit_rigid(coords, turned, [0, 1, 2, 3])
    assert move is not None
    before = np.linalg.norm(coords[:, None, :] - coords[None, :, :], axis=-1)
    after = np.linalg.norm(turned[:, None, :] - turned[None, :, :], axis=-1)
    assert np.allclose(before, after, atol=1e-9)
