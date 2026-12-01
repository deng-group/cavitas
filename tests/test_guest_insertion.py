from __future__ import annotations

from pathlib import Path
from itertools import product

import numpy as np
import pytest
from ase.build import molecule
from ase.io import write
from pymatgen.core import Element, Lattice, Structure

from cavitas import queries
from cavitas import (
    Cavity,
    analyze_cavities,
    Guest,
    InsertionResult,
    MultiInsertionResult,
    SearchResolution,
    SIGMA_SCALE,
    euler_angles,
    insert_guest,
    rotation_from_angles,
)
from cavitas.studio import cavity_legend_html


DATA = Path(__file__).resolve().parent / "data"


@pytest.mark.heavy
def test_co2_goes_into_the_large_alf_cavity_along_a_cell_axis():
    """The reference case, end to end, at the default search resolution.

    CO2 in the large cavity of aluminium formate lies along a cell axis with
    both oxygens clear of the framework. The margin is pinned loosely enough to
    survive the last bits a different platform produces and tightly enough to
    catch a search that has stopped covering the same poses.
    """
    framework = Structure.from_file(DATA / "Al_0co2_empty.cif")
    analysis = analyze_cavities(framework, guest="CO2", top_k=None, backend="native")

    result = insert_guest(framework, "CO2", cavity="A1", cavity_analysis=analysis)

    assert result.insertable
    assert result.margin == pytest.approx(0.4923702, abs=1e-6)
    assert result.closest_contact[0] == pytest.approx(3.3610641, abs=1e-6)
    assert result.closest_contact[1:] == ("O", "C")
    # The translations searched are the large cavity's region, as the cavity component draws it (plan 021).
    assert result.resolution.translation_count == 54171
    assert result.tilt_tolerance == 90.0
    # The placed axis is a cell axis to within the angular resolution searched.
    assert max(abs(value) for value in result.axis) == pytest.approx(1.0, abs=1e-5)
    assert not result.warnings
    assert result.cavity_analysis is analysis
    assert result.cavities == analysis.cavities
    assert result.guest_indices == tuple(range(len(framework), len(result.structure)))
    assert result.inserted_guest_indices == result.guest_indices
    margin, contact = _independent_margin(framework, result.structure)
    assert margin == pytest.approx(result.margin, abs=1e-9)
    assert contact[0] == pytest.approx(result.closest_contact[0], abs=1e-9)


def _framework_and_cavity():
    lattice = Lattice.cubic(10.0)
    framework = Structure(lattice, ["C"] * 8, list(product((0.1, 0.9), repeat=3)))
    cavity = Cavity((0.5, 0.5, 0.5), (5.0, 5.0, 5.0), 2.5, 0, "A1")
    return framework, cavity


def test_insertion_requires_existing_cavity_results() -> None:
    framework, _cavity = _framework_and_cavity()

    with pytest.raises(ValueError, match="needs existing cavity results"):
        insert_guest(framework, "CO2", cavity="A1", orientation_count=8)


@pytest.mark.heavy
def test_insertion_rejects_analysis_from_a_different_framework() -> None:
    framework, _cavity = _framework_and_cavity()
    analysis = analyze_cavities(framework, top_k=1, backend="native")
    changed = framework.copy()
    changed.translate_sites([0], [0.01, 0.0, 0.0], frac_coords=False)

    with pytest.raises(ValueError, match="different framework"):
        insert_guest(changed, "CO2", cavity=analysis[0].label, cavity_analysis=analysis, orientation_count=8)


def _independent_margin(framework, assembled):
    margin = np.inf
    contact = None
    for guest_index in range(len(framework), len(assembled)):
        guest_symbol = assembled[guest_index].specie.symbol
        guest_radius = float(Element(guest_symbol).van_der_waals_radius)
        for framework_index in range(len(framework)):
            framework_symbol = assembled[framework_index].specie.symbol
            framework_radius = float(Element(framework_symbol).van_der_waals_radius)
            distance = float(assembled.get_distance(guest_index, framework_index))
            candidate = distance - SIGMA_SCALE * (guest_radius + framework_radius)
            if candidate < margin:
                margin = candidate
                contact = (distance, guest_symbol, framework_symbol)
    return margin, contact


@pytest.mark.heavy
def test_three_guest_inputs_give_same_pose(tmp_path: Path):
    framework, cavity = _framework_and_cavity()
    atoms = molecule("CO2")
    xyz = tmp_path / "co2.xyz"
    write(xyz, atoms, format="xyz")
    results = [
        insert_guest(
            framework,
            value,
            cavity="A1",
            cavities=[cavity],
            translation_spacing=1.0,
            orientation_count=8,
        )
        for value in ("CO2", xyz, atoms)
    ]
    assert all(result.insertable for result in results)
    assert [result.margin for result in results] == pytest.approx([results[0].margin] * 3, abs=1e-7)
    for result in results:
        assert result.axis == pytest.approx(results[0].axis, abs=1e-7)


def test_returned_structure_passes_independent_contact_check():
    framework, cavity = _framework_and_cavity()
    result = insert_guest(
        framework,
        "CO2",
        cavity="A1",
        cavities=[cavity],
        translation_spacing=1.0,
        orientation_count=8,
    )
    margin, contact = _independent_margin(framework, result.structure)
    assert margin >= 0.0
    assert margin == pytest.approx(result.margin, abs=1e-10)
    assert contact[0] == pytest.approx(result.closest_contact[0], abs=1e-10)
    assert contact[1:] == result.closest_contact[1:]


def test_a_clean_placement_carries_no_warning_and_the_legend_names_it():
    framework, cavity = _framework_and_cavity()
    result = insert_guest(
        framework,
        "CO2",
        cavity="A1",
        cavities=[cavity],
        translation_spacing=1.0,
        orientation_count=4,
    )
    assert not result.warnings
    assert "A1" in cavity_legend_html([cavity])
    assert Guest.from_value("C2H6").flexible


def _two_close_cavities():
    """A wide empty cell with two cavities nearer to each other than one guest is wide."""
    lattice = Lattice.cubic(20.0)
    framework = Structure(lattice, ["C"] * 8, list(product((0.05, 0.95), repeat=3)))
    cavities = [
        Cavity((0.5, 0.5, 0.5), (10.0, 10.0, 10.0), 1.5, 0, "A1"),
        Cavity((0.6, 0.5, 0.5), (12.0, 10.0, 10.0), 1.5, 0, "A2"),
    ]
    return framework, cavities


@pytest.mark.heavy
def test_a_single_label_still_returns_one_result():
    framework, cavity = _framework_and_cavity()

    result = insert_guest(framework, "CO2", cavity="A1", cavities=[cavity], orientation_count=8)

    assert isinstance(result, InsertionResult)
    assert result.insertable
    assert len(result.structure) == len(framework) + 3


def test_a_list_of_labels_fills_every_cavity_named():
    framework, cavities = _two_close_cavities()

    result = insert_guest(
        framework,
        "H2",
        cavity=["A1", "A2"],
        cavities=cavities,
        translation_spacing=0.25,
        orientation_count=8,
    )

    assert isinstance(result, MultiInsertionResult)
    assert result.insertable
    assert [item.cavity.label for item in result.results] == ["A1", "A2"]
    assert len(result.structure) == len(framework) + 4


@pytest.mark.heavy
def test_a_later_guest_avoids_the_one_already_placed():
    """Cavities are filled in order, and each search sees the guests already in."""
    framework, cavities = _two_close_cavities()
    options = dict(cavities=cavities, translation_spacing=0.25, orientation_count=8)

    result = insert_guest(framework, "H2", cavity=["A1", "A2"], **options)
    alone = insert_guest(framework, "H2", cavity="A2", **options)

    # Searched on its own, the second guest settles where the first one is
    # standing; searched after it, it has to move out of the way.
    first, second = (np.asarray(item.translation) for item in result.results)
    assert np.linalg.norm(np.asarray(alone.translation) - first) < 2.0
    assert not np.allclose(alone.translation, second)

    touching = SIGMA_SCALE * 2 * float(Element("H").van_der_waals_radius)
    guests = range(len(framework), len(result.structure))
    contacts = [
        float(result.structure.get_distance(i, j))
        for i in list(guests)[:2]
        for j in list(guests)[2:]
    ]
    assert min(contacts) > touching


@pytest.mark.heavy
def test_the_bounded_search_finds_what_measuring_every_pose_finds():
    """The clearance bound is a shortcut, not an approximation.

    Poses it rejects are ones that provably cannot beat a pose already
    measured, so the orientation, the translation and the contact it reports
    must be the ones an exhaustive scan reports.
    """
    from cavitas.guest.pose_search import (
        best_pose,
        exhaustive_best_pose,
        framework_index,
        self_overlap_mask,
    )
    from cavitas.guest.geometry import Guest, _orientations
    from cavitas.guest.insertion import _translations

    framework, cavity = _framework_and_cavity()
    guest = Guest.from_value("CO2")
    rotations, _spacing = _orientations(guest, 40)
    searchable = np.flatnonzero(~self_overlap_mask(guest, np.asarray(rotations), framework.lattice))
    index = framework_index(framework)
    center = np.asarray(cavity.cartesian_coords)
    translations = _translations(framework, cavity, [cavity], 0.25)

    arguments = (index, guest, center, translations, rotations, searchable)
    bounded = best_pose(*arguments, 0.25, SIGMA_SCALE)
    exhaustive = exhaustive_best_pose(*arguments, SIGMA_SCALE)

    assert bounded == exhaustive


def test_a_repeated_label_is_rejected():
    framework, cavity = _framework_and_cavity()

    with pytest.raises(ValueError, match="one cavity takes one guest"):
        insert_guest(framework, "CO2", cavity=["A1", "A1"], cavities=[cavity])


def test_an_unknown_label_in_a_list_is_reported_with_the_available_ones():
    framework, cavity = _framework_and_cavity()

    with pytest.raises(ValueError, match="available labels: A1"):
        insert_guest(framework, "CO2", cavity=["A1", "Z9"], cavities=[cavity])


def test_an_empty_list_is_rejected():
    framework, cavity = _framework_and_cavity()

    with pytest.raises(ValueError, match="at least one cavity"):
        insert_guest(framework, "CO2", cavity=[], cavities=[cavity])


@pytest.mark.parametrize(
    "angles",
    [(0.0, 0.0, 0.0), (10.0, 20.0, 30.0), (-170.0, -89.9, 44.0), (12.0, 90.0, 3.0)],
)
def test_euler_angles_round_trip_through_a_rotation_matrix(angles):
    """The reported triple rebuilds the rotation it was read from.

    The last case is a gimbal lock, where only the difference of the x and z
    angles is determined: the triple that comes back differs from the one that
    went in, and still names the same rotation.
    """
    matrix = rotation_from_angles(angles)

    assert np.allclose(rotation_from_angles(euler_angles(matrix)), matrix, atol=1e-12)


def test_a_reported_pose_can_be_asked_for_again():
    """``angles`` and ``shift`` name a pose in the form a result reports it."""
    framework, cavity = _framework_and_cavity()
    found = insert_guest(
        framework,
        "CO2",
        cavity="A1",
        cavities=[cavity],
        translation_spacing=1.0,
        orientation_count=8,
    )

    repeated = insert_guest(
        framework,
        "CO2",
        cavity="A1",
        cavities=[cavity],
        angles=found.angles,
        shift=found.shift,
    )

    # The pose is rebuilt from angles in degrees rather than from the stored
    # matrix, so it is the same pose to within that round trip, not bit for bit.
    assert repeated.margin == pytest.approx(found.margin, abs=1e-12)
    assert repeated.closest_contact[0] == pytest.approx(found.closest_contact[0], abs=1e-12)
    assert repeated.closest_contact[1:] == found.closest_contact[1:]
    assert repeated.angles == pytest.approx(found.angles, abs=1e-9)
    assert repeated.shift == found.shift
    assert np.allclose(repeated.rotation, found.rotation, atol=1e-12)
    # Nothing was sampled, and the resolution says so rather than quoting a
    # spacing the search never used.
    assert repeated.resolution == SearchResolution(0.0, 0.0, 1, 1)


def test_pinning_one_half_of_the_pose_still_searches_the_other():
    framework, cavity = _framework_and_cavity()
    found = insert_guest(
        framework,
        "CO2",
        cavity="A1",
        cavities=[cavity],
        translation_spacing=1.0,
        orientation_count=8,
    )

    fixed_angles = insert_guest(
        framework,
        "CO2",
        cavity="A1",
        cavities=[cavity],
        translation_spacing=1.0,
        angles=found.angles,
    )
    fixed_shift = insert_guest(
        framework,
        "CO2",
        cavity="A1",
        cavities=[cavity],
        orientation_count=8,
        shift=found.shift,
    )

    assert fixed_angles.resolution.orientation_count == 1
    assert fixed_angles.resolution.translation_count > 1
    assert fixed_angles.angles == pytest.approx(found.angles, abs=1e-9)
    assert fixed_shift.resolution.translation_count == 1
    assert fixed_shift.resolution.orientation_count > 1
    assert fixed_shift.shift == found.shift
    # Both saw the pose the free search accepted, so neither can do worse.
    assert fixed_angles.margin >= found.margin - 1e-12
    assert fixed_shift.margin >= found.margin - 1e-12


def test_a_pinned_pose_that_clashes_is_measured_and_reported():
    """The answer to "does this pose fit?" is a margin, not an exception."""
    framework, cavity = _framework_and_cavity()

    result = insert_guest(
        framework,
        "CO2",
        cavity="A1",
        cavities=[cavity],
        angles=(0.0, 0.0, 0.0),
        shift=(2.4, 2.4, 2.4),
    )

    assert not result.insertable
    assert result.margin < 0.0
    assert result.structure is None
    assert result.closest_contact[1:] == ("O", "C")
    assert any("outside" in warning for warning in result.warnings)


def test_a_shift_belonging_to_another_cavity_is_reported_not_refused():
    framework, cavities = _two_close_cavities()

    result = insert_guest(
        framework,
        "CO2",
        cavity="A1",
        cavities=cavities,
        angles=(0.0, 0.0, 0.0),
        shift=(2.0, 0.0, 0.0),
    )

    assert result.shift == (2.0, 0.0, 0.0)
    assert any("nearer cavity A2" in warning for warning in result.warnings)


@pytest.mark.heavy
def test_a_malformed_angle_or_shift_is_rejected():
    framework, cavity = _framework_and_cavity()

    with pytest.raises(ValueError, match="triple in degrees"):
        insert_guest(framework, "CO2", cavity="A1", cavities=[cavity], angles=(0.0, 0.0))
    with pytest.raises(ValueError, match="triple in angstroms"):
        insert_guest(framework, "CO2", cavity="A1", cavities=[cavity], shift=(0.0, 0.0))


@pytest.mark.heavy
def test_how_many_threads_query_the_trees_never_changes_the_answer():
    """The parallel-query threshold is a speed choice and nothing else.

    `PARALLEL_QUERY_POINTS` decides whether a k-d tree query runs on one thread
    or on all of them, which is why it is deliberately absent from every
    recorded setting: a search that reports the same provenance has to report
    the same numbers, and these are the same numbers. Pinned here because the
    threshold is a performance figure and performance figures get retuned.
    """
    framework = Structure.from_file(DATA / "Al_0co2_empty.cif")
    analysis = analyze_cavities(framework, guest="CO2", top_k=None)
    label = next(iter(analysis)).label

    answers = []
    for threshold in (0, 16384, 10**12):
        monkey = queries.PARALLEL_QUERY_POINTS
        queries.PARALLEL_QUERY_POINTS = threshold
        try:
            result = insert_guest(framework, "CO2", cavity=label, cavity_analysis=analysis)
        finally:
            queries.PARALLEL_QUERY_POINTS = monkey
        answers.append(result)

    everything, *rest = answers
    for other in rest:
        assert other.margin == everything.margin
        assert other.closest_contact == everything.closest_contact
        assert other.angles == everything.angles
        assert other.shift == everything.shift
        assert other.tilt_tolerance == everything.tilt_tolerance
        assert other.insertable == everything.insertable
        assert np.array_equal(
            [site.coords for site in other.structure],
            [site.coords for site in everything.structure],
        )
