"""Measuring the pose a structure already had, rather than choosing a new one."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas

DATA = Path(__file__).resolve().parent / "data"


@pytest.fixture(scope="module")
def framework():
    return Structure.from_file(DATA / "Al_0co2_empty.cif")


@pytest.fixture(scope="module")
def searched(framework):
    """Three CO2 placed by a search, and the result that reported them."""
    analysis = cavitas.analyze_cavities(framework, guest="CO2", top_k=3, check_hydrogens=False)
    return cavitas.insert_guest(
        framework, "CO2", cavity=[cavity.label for cavity in analysis], cavity_analysis=analysis
    )


@pytest.fixture(scope="module")
def loaded(searched):
    """The filled cell, read as though it had arrived that way in a file."""
    return searched.structure.copy()


@pytest.fixture(scope="module")
def measured(loaded):
    """Every stored guest, measured where it sits."""
    analysis = cavitas.analyze_cavities(
        loaded, guest="CO2", top_k=None, auto_exclude_guests=True, check_hydrogens=False
    )
    cavities = {cavity.label: cavity for cavity in analysis}
    return [
        cavitas.measure_guest(loaded, guest, cavity=cavities.get(guest.label))
        for guest in cavitas.find_existing_guests(loaded, list(analysis))
    ]


@pytest.mark.heavy
def test_measuring_a_pose_a_search_placed_gives_back_what_the_search_reported(searched, measured):
    """The test that says this is a measurement and not a second opinion.

    An insertion reported a margin, a contact and a tilt tolerance for each
    pose. Reading the filled structure back as though it had come from a file,
    finding the guests in it, and measuring them has to return those same
    numbers -- otherwise one of the two is measuring something else.
    """
    by_label = {item.cavity.label: item for item in measured}
    assert set(by_label) == {item.cavity.label for item in searched.results}
    for placed in searched.results:
        again = by_label[placed.cavity.label]
        assert again.margin == pytest.approx(placed.margin, abs=1e-9)
        assert again.closest_contact[0] == pytest.approx(placed.closest_contact[0], abs=1e-9)
        assert set(again.closest_contact[1:]) == set(placed.closest_contact[1:])
        assert again.tilt_tolerance == pytest.approx(placed.tilt_tolerance, abs=1e-9)


@pytest.mark.heavy
def test_a_stored_pose_is_its_own_reference(measured):
    """No search reported an orientation for it, so its zero is where it is."""
    for item in measured:
        assert item.pose_kind == "existing"
        assert item.angles == (0.0, 0.0, 0.0)
        assert np.allclose(np.asarray(item.rotation), np.eye(3))
        # Nothing was searched, and the record says so rather than reporting a
        # grid nobody walked.
        assert item.translation_spacing == 0.0
        assert item.orientation_count == 0


@pytest.mark.heavy
def test_the_body_frame_rebuilds_the_coordinates_the_structure_holds(loaded, measured):
    for item in measured:
        rebuilt = np.asarray(item.translation) + item.guest_body_offsets @ np.asarray(item.rotation).T
        held = np.asarray([loaded[index].coords for index in item.inserted_guest_indices])
        # Through the lattice, because a guest reassembled across a cell face is
        # drawn in a different image of the same site.
        distances = loaded.lattice.get_all_distances(
            loaded.lattice.get_fractional_coords(rebuilt),
            loaded.lattice.get_fractional_coords(held),
        ).diagonal()
        assert distances == pytest.approx(np.zeros(len(held)), abs=1e-6)


@pytest.mark.heavy
def test_a_guest_is_measured_against_its_neighbours_as_well_as_the_walls(loaded):
    """Every other guest stays in: a molecule is as much of an obstacle as a wall."""
    analysis = cavitas.analyze_cavities(
        loaded, guest="CO2", top_k=None, auto_exclude_guests=True, check_hydrogens=False
    )
    guests = cavitas.find_existing_guests(loaded, list(analysis))
    alone = loaded.copy()
    others = sorted(
        site for guest in guests[1:] for site in guest.sites
    )
    alone.remove_sites(others)
    lonely = cavitas.find_existing_guests(alone, list(analysis))
    with_neighbours = cavitas.measure_guest(loaded, guests[0])
    without = cavitas.measure_guest(alone, lonely[0])
    assert without.margin >= with_neighbours.margin - 1e-9


def test_a_guest_in_no_reported_cavity_is_still_measured_and_says_so():
    """A guest that has wandered out of every void is a fact, not a gap."""
    # A carbon wire bonded to its own image, so the structure has an
    # extended component and its CO2 reads as a guest, with one CO2 beside it
    # and no cavity list to name that guest by.
    lattice = Lattice.from_parameters(3.0, 12.0, 12.0, 90.0, 90.0, 90.0)
    wire = Structure(
        lattice,
        ["C", "C", "C", "O", "O"],
        [
            [0.0, 0.0, 0.0],
            [0.5, 0.0, 0.0],
            [0.0, 0.5, 0.5],
            [0.0, 0.5, 0.598],
            [0.0, 0.5, 0.402],
        ],
    )
    guests = cavitas.find_existing_guests(wire)
    assert len(guests) == 1 and guests[0].label == ""
    measured = cavitas.measure_guest(wire, guests[0])
    assert measured.cavity.label == ""
    assert measured.cavity.free_radius == 0.0
    assert measured.cavity.nearest_site_index == -1
    assert measured.pose_kind == "existing"


@pytest.mark.heavy
def test_a_guest_with_no_sites_is_refused(loaded):
    from cavitas import ExistingGuest

    empty = ExistingGuest(sites=(), symbols=(), label="", center=(0.0, 0.0, 0.0),
                          angles=(0.0, 0.0, 0.0), shift=(0.0, 0.0, 0.0), body_offsets=())
    with pytest.raises(ValueError, match="nothing to measure"):
        cavitas.measure_guest(loaded, empty)


# --- and through the export --------------------------------------------------


@pytest.mark.heavy
def test_an_export_of_existing_poses_reports_what_the_frame_already_held(loaded, tmp_path, searched):
    from cavitas.export import export, plan_for
    from cavitas.export.sources import StructureBytes
    from cavitas.export.store import read_jsonl
    from cavitas.optimade import field

    source = StructureBytes(
        locator="loaded.vasp", content=loaded.to(fmt="poscar").encode("utf-8"), format="poscar"
    )
    report = export(
        [source],
        plan=plan_for("CO2", top_k=None, pose_kind="existing"),
        directory=tmp_path / "store",
        cache=tmp_path / "cache",
        workers=1,
    )
    assert report.failed == 0 and report.poses == len(searched.results)

    poses = read_jsonl(tmp_path / "store" / "poses.jsonl")[0]["attributes"][field("guest_poses")]
    assert {pose["pose_kind"] for pose in poses} == {"existing"}
    placed = {item.cavity.label: item.margin for item in searched.results}
    for pose in poses:
        assert pose["margin"] == pytest.approx(placed[pose["cavity_label"]], abs=1e-9)


@pytest.mark.heavy
def test_the_two_questions_are_different_records(loaded, tmp_path):
    """A searched pose and a measured one cannot share a cache entry."""
    from cavitas.export import plan_for

    searched = plan_for("CO2", top_k=1).identity()
    existing = plan_for("CO2", top_k=1, pose_kind="existing").identity()
    assert searched.key("deadbeef") != existing.key("deadbeef")


def test_an_unknown_pose_kind_is_refused_with_the_two_that_exist():
    from cavitas.export import plan_for

    with pytest.raises(ValueError, match="'searched' or 'existing'"):
        plan_for("CO2", pose_kind="measured")
