from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

from cavitas.cavity import detection
from cavitas import (
    active_directions,
    ascent_score,
    find_cavities,
    find_guest_molecules,
    group_cavities_by_symmetry,
    guest_probe_radius,
)


DATA = Path(__file__).resolve().parent / "data"
REFERENCE = DATA / "Al_0co2_empty.cif"
RELAXED = DATA / "Al_0co2_optimized.cif"


# A find_cavities call on these cells costs a second or two, most of it
# refining ~460 tessellation vertices. Each distinct parameter set is computed
# once here and shared.


@pytest.fixture(scope="module")
def empty():
    return Structure.from_file(REFERENCE)


@pytest.fixture(scope="module")
def relaxed():
    return Structure.from_file(RELAXED)


@pytest.fixture(scope="module")
def empty_top6(empty):
    return find_cavities(empty, top_k=6, min_radius=0.3, backend="native")


@pytest.fixture(scope="module")
def empty_gated(empty):
    return find_cavities(empty, top_k=None, backend="native")


@pytest.fixture(scope="module")
def empty_ungated(empty):
    return find_cavities(empty, top_k=None, require_maximum=False, backend="native")


@pytest.fixture(scope="module")
def empty_co2(empty):
    return find_cavities(empty, top_k=None, guest="CO2", backend="native")


@pytest.fixture(scope="module")
def relaxed_gated(relaxed):
    return find_cavities(relaxed, top_k=None, backend="native")


@pytest.fixture(scope="module")
def relaxed_co2(relaxed):
    return find_cavities(relaxed, top_k=None, guest="CO2", backend="native")


@pytest.fixture(scope="module")
def occupied_small_cavities(empty):
    """The empty ALF reference with one CO2 in each of its six small pores."""
    occupied = empty.copy()
    centers_and_axes = (
        ((0.0, 0.5, 0.0), 0),
        ((0.5, 0.0, 0.0), 2),
        ((0.0, 0.0, 0.5), 1),
        ((0.5, 0.5, 0.0), 1),
        ((0.0, 0.5, 0.5), 2),
        ((0.5, 0.0, 0.5), 0),
    )
    half_length = 1.17866 / float(empty.lattice.a)
    for center, axis in centers_and_axes:
        offset = np.zeros(3)
        offset[axis] = half_length
        occupied.append("C", center)
        occupied.append("O", np.mod(np.asarray(center) + offset, 1.0))
        occupied.append("O", np.mod(np.asarray(center) - offset, 1.0))
    return occupied


@pytest.mark.heavy
def test_radical_tessellation_matches_reference(empty_top6):
    assert [cavity.label for cavity in empty_top6[:2]] == ["A1", "A2"]
    assert [cavity.free_radius for cavity in empty_top6[:2]] == pytest.approx([2.4132, 2.4132], abs=5e-4)
    assert empty_top6[0].fractional_coords == pytest.approx((0.0, 0.0, 0.0), abs=2e-5)
    assert empty_top6[1].fractional_coords == pytest.approx((0.5, 0.5, 0.5), abs=2e-5)


@pytest.mark.heavy
def test_labels_are_symmetry_consistent(empty, empty_top6):
    families = group_cavities_by_symmetry(empty, empty_top6)
    for family in families:
        assert len({empty_top6[index].label.rstrip("0123456789") for index in family}) == 1


@pytest.mark.heavy
def test_grid_parameter_was_removed(empty):
    with pytest.raises(TypeError):
        find_cavities(empty, grid_size=24)


# --- stationarity gate -------------------------------------------------------


@pytest.mark.heavy
def test_stationarity_gate_removes_the_spurious_third_family(empty_ungated, empty_gated):
    """The refiner stalls on a ridge 2.218 A from the small cavity.

    Disabling the gate reproduces the artefact: three sites at a free radius of
    1.005 A whose active set holds only three atoms. Regression guard for
    reports/05_cavity-stationarity-and-guest-gating.md.
    """
    spurious = [cavity for cavity in empty_ungated if cavity.free_radius < 1.5]
    assert len(spurious) == 3
    assert [cavity.free_radius for cavity in spurious] == pytest.approx([1.005] * 3, abs=1e-3)

    assert len(empty_gated) == 8
    assert {cavity.label[0] for cavity in empty_gated} == {"A", "B"}


@pytest.mark.heavy
def test_alf_families_are_exactly_two_large_and_six_small(empty_gated):
    large = [cavity for cavity in empty_gated if cavity.label.startswith("A")]
    small = [cavity for cavity in empty_gated if cavity.label.startswith("B")]
    assert len(large) == 2 and len(small) == 6
    assert [cavity.free_radius for cavity in large] == pytest.approx([2.4132] * 2, abs=5e-4)
    assert [cavity.free_radius for cavity in small] == pytest.approx([2.0343] * 6, abs=5e-4)


@pytest.mark.heavy
def test_occupied_cif_can_recover_the_empty_framework_cavities(occupied_small_cavities, empty_co2):
    molecules = find_guest_molecules(occupied_small_cavities)
    assert len(molecules) == 6
    assert all(len(molecule) == 3 for molecule in molecules)
    assert all(
        sorted(occupied_small_cavities[index].specie.symbol for index in molecule) == ["C", "O", "O"]
        for molecule in molecules
    )

    recovered = find_cavities(
        occupied_small_cavities,
        top_k=None,
        guest="CO2",
        auto_exclude_guests=True,
        backend="native",
    )

    assert [cavity.label for cavity in recovered] == [cavity.label for cavity in empty_co2]
    assert [cavity.free_radius for cavity in recovered] == pytest.approx(
        [cavity.free_radius for cavity in empty_co2], abs=1e-7
    )
    separations = occupied_small_cavities.lattice.get_all_distances(
        [cavity.fractional_coords for cavity in recovered],
        [cavity.fractional_coords for cavity in empty_co2],
    )
    assert np.diag(separations) == pytest.approx(np.zeros(len(recovered)), abs=1e-6)


@pytest.mark.heavy
def test_guest_detection_does_not_empty_a_structure_without_a_periodic_framework(empty):
    molecule = Structure(
        empty.lattice,
        ["C", "O", "O"],
        [[0.5, 0.5, 0.5], [0.6, 0.5, 0.5], [0.4, 0.5, 0.5]],
    )
    assert find_guest_molecules(molecule) == ()


@pytest.mark.heavy
def test_cavity_centres_are_degenerate_tangencies(empty, empty_gated):
    """Twelve tangent atoms at the large cavity, eight at the small one.

    This is why a four-atom Voronoi vertex cannot be trusted here, and why the
    active-set test needs a tolerance band rather than exact equality.
    """
    from cavitas.cavity.detection import _included_sites, _regular_tessellation

    included, fractional, radii = _included_sites(empty, ())
    tessellation = _regular_tessellation(empty, included, fractional, radii)
    by_label = {cavity.label: cavity for cavity in empty_gated}

    for label, count in {"A1": 12, "B1": 8}.items():
        point = empty.lattice.get_cartesian_coords(by_label[label].fractional_coords)
        clearance, directions = active_directions(point, tessellation.atom_coords, tessellation.atom_radii, 1e-3)
        assert len(directions) == count
        assert clearance == pytest.approx(by_label[label].free_radius, abs=1e-3)
        assert ascent_score(directions) <= 1e-6


@pytest.mark.heavy
@pytest.mark.parametrize("tolerance", [1e-3, 5e-2])
def test_verdict_is_insensitive_to_the_active_set_tolerance(empty, empty_gated, tolerance):
    # empty_gated is the same query at the 1e-2 default.
    assert len(empty_gated) == 8
    assert (
        len(
            find_cavities(
                empty,
                top_k=None,
                stationarity_tolerance=tolerance,
                backend="native",
            )
        )
        == 8
    )


def test_ascent_score_rejects_an_underdetermined_active_set():
    # Fewer than four directions can never enclose the origin.
    assert ascent_score(np.eye(3)) > 0.0
    # A tetrahedron of directions does enclose it.
    tetrahedron = np.array([[1.0, 1.0, 1.0], [1.0, -1.0, -1.0], [-1.0, 1.0, -1.0], [-1.0, -1.0, 1.0]])
    tetrahedron /= np.linalg.norm(tetrahedron, axis=1, keepdims=True)
    assert ascent_score(tetrahedron) <= 1e-6


@pytest.mark.heavy
def test_relaxed_cell_keeps_its_genuine_small_maxima(relaxed, relaxed_gated):
    """The gate removes artefacts, not small cavities.

    In the relaxed cell every candidate is a true maximum, so the gate is a
    no-op there and the sub-guest families survive until a guest is declared.
    """
    ungated = find_cavities(relaxed, top_k=None, require_maximum=False, backend="native")
    assert len(relaxed_gated) == len(ungated) == 20
    assert min(cavity.free_radius for cavity in relaxed_gated) < 1.2


# --- guest gate --------------------------------------------------------------


def test_guest_sizes_both_the_floor_and_the_probe():
    assert guest_probe_radius("CO2") == pytest.approx(1.65)
    assert guest_probe_radius("N2") == pytest.approx(1.82)
    with pytest.raises(KeyError, match="no kinetic diameter"):
        guest_probe_radius("SF6")


@pytest.mark.heavy
@pytest.mark.parametrize("fixture_name", ["empty_co2", "relaxed_co2"])
def test_co2_gate_returns_the_experimentally_occupied_sites(request, fixture_name):
    """Both ALF cells give two large and six small cavities for CO2.

    These are the sites occupied in Al_3CO2.cif (six CO2 on the small cavities)
    and Al4H12(CO2)13_1co2_2.cif (two CO2 on the large ones).
    """
    cavities = request.getfixturevalue(fixture_name)
    assert len(cavities) == 8
    assert sum(cavity.label.startswith("A") for cavity in cavities) == 2
    assert sum(cavity.label.startswith("B") for cavity in cavities) == 6


@pytest.mark.heavy
def test_explicit_radii_override_the_guest(empty):
    cavities = find_cavities(
        empty,
        top_k=None,
        guest="CO2",
        min_radius=0.3,
        backend="native",
    )
    assert len(cavities) == 8  # floor lowered, but no artefact returns
    assert min(cavity.free_radius for cavity in cavities) == pytest.approx(2.0343, abs=5e-4)


@pytest.mark.heavy
def test_a_larger_guest_keeps_only_the_cavities_that_can_hold_it(relaxed, relaxed_co2):
    """The guest sets the inclusion floor, so N2 at 3.64 A keeps fewer cavities.

    ALF's small cavity has a free diameter of about 4.07 A, which clears CO2 at
    3.30 A and N2 at 3.64 A; its ridge artefacts at 2.01 A clear neither. The
    floor is the only thing a guest name changes now — whether the molecule can
    reach a cavity from outside is a question about a framework in motion, and
    one static structure cannot answer it.
    """
    nitrogen = find_cavities(relaxed, top_k=None, guest="N2", backend="native")
    small_co2 = [cavity for cavity in relaxed_co2 if cavity.label.startswith("B")]
    small_n2 = [cavity for cavity in nitrogen if cavity.label.startswith("B")]
    assert len(small_co2) == 6
    assert len(small_n2) == 6
    assert min(cavity.free_diameter for cavity in small_n2) > 3.64


@pytest.mark.heavy
def test_the_image_shell_answers_exactly_what_the_minimum_image_convention_does():
    """The k-d trees over the image shell are a speed change, not an approximation.

    `_image_clearances` answers the refiner's four hundred-odd questions from
    trees over the one-cell image shell, where `get_all_distances` answers by
    the minimum-image convention. They are two routes to one number and the
    refiner's result is only reproducible if they agree, so they are compared
    directly here rather than through the cavities they produce.
    """
    framework = Structure.from_file(REFERENCE)
    lattice = framework.lattice
    _included, fractional, radii = detection._included_sites(framework, ())
    atom_coords, atom_radii = detection._replicated_framework(lattice, fractional, radii)

    trees = detection._image_trees(atom_coords, atom_radii)
    widest = float(np.max(atom_radii))
    narrowest = float(np.min(detection._lattice_widths(lattice)))

    points = np.random.default_rng(0).random((4000, 3))
    from_shell = detection._image_clearances(lattice, trees, widest, narrowest, points)
    by_convention, _nearest = detection._surface_clearances(lattice, points, fractional, radii)

    assert from_shell is not None
    assert np.allclose(from_shell, by_convention, rtol=0, atol=1e-12)


@pytest.mark.heavy
def test_a_cell_too_thin_for_the_image_shell_falls_back_instead_of_guessing():
    """A shell one cell deep cannot answer for a cell thinner than its reach.

    An image the shell leaves out is at least one plane spacing from anything
    inside the cell, so it can still own the nearest surface once the cell is
    thin enough. `_image_clearances` says so by returning None rather than a
    number, and the refiner then asks the minimum-image convention, which is
    exact for any cell. The failure this guards against is silent: a wall left
    out of the search is a pore reported where the structure has none.
    """
    thin = Structure(
        Lattice.from_parameters(18.0, 18.0, 2.4, 90.0, 90.0, 71.0),
        ["Si", "O", "O"],
        [[0.0, 0.0, 0.0], [0.4, 0.1, 0.5], [0.1, 0.45, 0.0]],
    )
    assert np.min(detection._lattice_widths(thin.lattice)) < 3.0

    asked = []
    answered = detection._image_clearances

    def watched(*arguments):
        clearances = answered(*arguments)
        asked.append(clearances is None)
        return clearances

    detection._image_clearances = watched
    try:
        guarded = find_cavities(thin, top_k=None, min_radius=0.5)
        detection._image_clearances = lambda *arguments: None
        by_convention = find_cavities(thin, top_k=None, min_radius=0.5)
    finally:
        detection._image_clearances = answered

    assert asked and all(asked), "the guard never tripped on a cell this thin"
    assert [cavity.label for cavity in guarded] == [cavity.label for cavity in by_convention]
    for guard, plain in zip(guarded, by_convention):
        assert guard.free_radius == plain.free_radius
        assert guard.nearest_site_index == plain.nearest_site_index


@pytest.mark.heavy
def test_a_supercell_s_cavities_group_as_its_cell_s_do(empty):
    """Each cell family is one family of the supercell, its eight copies in it.

    The grouping measured every cavity against every other under every
    operation.
    """
    from cavitas import Cavity

    cell = find_cavities(empty, top_k=None)
    supercell = empty * (2, 2, 2)
    copies = []
    for cavity in cell:
        for shift in np.ndindex(2, 2, 2):
            fractional = (np.asarray(cavity.fractional_coords) + shift) / 2
            copies.append(Cavity(tuple(fractional), tuple(supercell.lattice.get_cartesian_coords(fractional)), cavity.free_radius, 0, cavity.label))
    families = group_cavities_by_symmetry(supercell, copies)
    assert sorted(len(family) for family in families) == sorted(8 * len(family) for family in group_cavities_by_symmetry(empty, cell))
