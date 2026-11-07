"""The contacts the bonding rule turned down, as the scene reports them."""

from __future__ import annotations

import pytest
from pymatgen.core import Lattice, Structure

from cavitas import Bonding
from cavitas.studio.declined import DECLINED_ENVELOPE, declined_contacts
from cavitas.studio.document import build_scene_document


def _contacts(structure: Structure, bonding: Bonding, **options: object) -> list[dict]:
    from cavitas.topology import periodic_topology

    guests = options.pop("guest_indices", ())
    topology = periodic_topology(structure, bonding=bonding, separate_indices=guests)
    return declined_contacts(
        structure,
        topology=topology,
        shifts=topology.assembly_shifts,
        symbols=[site.specie.symbol for site in structure],
        bonding=bonding,
        guest_indices=guests,
        **options,
    )


def _pair(separation: float, symbols: tuple[str, str] = ("Ni", "O")) -> Structure:
    return Structure(
        Lattice.cubic(14.0),
        list(symbols),
        [[0.0, 0.0, 0.0], [separation / 14.0, 0.0, 0.0]],
        coords_are_cartesian=False,
    )


def test_a_pair_just_past_its_cutoff_is_declined_with_the_cutoff_it_missed() -> None:
    bonding = Bonding()
    cutoff = bonding.cutoff("Ni", "O")
    [contact] = _contacts(_pair(cutoff + 0.01), bonding)
    assert (contact["start"], contact["end"]) == (0, 1)
    assert contact["cutoff"] == pytest.approx(cutoff)
    assert contact["length"] == pytest.approx(cutoff + 0.01)
    assert "image" not in contact


def test_a_pair_inside_its_cutoff_is_a_bond_and_not_a_declined_contact() -> None:
    bonding = Bonding()
    assert _contacts(_pair(bonding.cutoff("Ni", "O") - 0.01), bonding) == []


def test_a_pair_past_the_whole_band_is_not_carried_at_all() -> None:
    bonding = Bonding()
    beyond = bonding.cutoff("Ni", "O") * (DECLINED_ENVELOPE + 0.01)
    assert _contacts(_pair(beyond), bonding) == []


def test_the_band_is_measured_from_each_pair_and_not_from_one_global_length() -> None:
    bonding = Bonding()
    # Longer than the Ni-O cutoff and well inside the Ni-O band, but far past
    # the C-H one, which is the pair actually being asked about.
    assert _contacts(_pair(2.6, ("C", "H")), bonding) == []


def test_a_pair_the_rule_excludes_outright_is_not_declined_but_absent() -> None:
    """A metal-metal pair has no cutoff, so there is no near miss to report."""
    allowed = Bonding(metal_metal=True)
    separation = allowed.cutoff("Ni", "Ni") + 0.01
    assert Bonding().cutoff("Ni", "Ni") == 0.0
    assert _contacts(_pair(separation, ("Ni", "Ni")), Bonding()) == []
    assert _contacts(_pair(separation, ("Ni", "Ni")), allowed) != []


def test_the_far_corner_of_a_bond_angle_is_not_reported_as_a_declined_contact() -> None:
    """A metal and the carbon behind its own oxygen are two bonds apart."""
    bonding = Bonding()
    bridged = Structure(
        Lattice.cubic(16.0),
        ["Al", "O", "C"],
        [[0.0, 0.0, 0.0], [1.85, 0.0, 0.0], [2.75, 0.9, 0.0]],
        coords_are_cartesian=True,
    )
    assert bridged.get_distance(0, 2) < bonding.cutoff("Al", "C") * DECLINED_ENVELOPE
    assert _contacts(bridged, bonding) == []


def test_a_guest_framework_pair_is_a_contact_by_statement_and_never_declined() -> None:
    bonding = Bonding()
    structure = _pair(bonding.cutoff("Ni", "O") + 0.01)
    assert _contacts(structure, bonding) != []
    assert _contacts(structure, bonding, guest_indices=(1,)) == []


def test_a_contact_across_a_cell_face_carries_the_hop_to_the_drawn_cell() -> None:
    bonding = Bonding()
    cutoff = bonding.cutoff("Ni", "O")
    # Too far apart inside the cell to be anything to each other; in the band
    # only around the face, which is where the picture has to draw the dash.
    across = Structure(
        Lattice.cubic(6.0),
        ["Ni", "O"],
        [[0.0, 0.0, 0.0], [6.0 - cutoff - 0.01, 0.0, 0.0]],
        coords_are_cartesian=True,
    )
    images = {tuple(contact["image"]) for contact in _contacts(across, bonding)}
    assert images and all(any(image) for image in images)


def test_the_scene_carries_the_declined_contacts_and_the_band_they_came_from() -> None:
    bonding = Bonding()
    document = build_scene_document(_pair(bonding.cutoff("Ni", "O") + 0.01), bonding=bonding)
    assert document["version"] >= 5
    assert document["declinedEnvelope"] == pytest.approx(DECLINED_ENVELOPE - 1.0)
    [contact] = document["declined"]
    assert (contact["start"], contact["end"]) == (0, 1)
    assert document["bonds"] == [] and document["crossBonds"] == []


def test_pairs_tied_on_distance_over_cutoff_break_the_tie_by_site_order() -> None:
    """Two independent pairs at the exact same over-cutoff ratio are still
    ordered deterministically, by (start, end), rather than by whichever the
    vectorized search happened to return first."""
    bonding = Bonding()
    cutoff = bonding.cutoff("Ni", "O")
    offset = cutoff * 1.05
    structure = Structure(
        Lattice.cubic(30.0),
        ["Ni", "O", "Ni", "O"],
        [[0.0, 0.0, 0.0], [offset, 0.0, 0.0], [0.0, 10.0, 0.0], [offset, 10.0, 0.0]],
        coords_are_cartesian=True,
    )
    contacts = _contacts(structure, bonding)
    assert [(c["start"], c["end"]) for c in contacts] == [(0, 1), (2, 3)]
    assert contacts[0]["length"] == pytest.approx(contacts[1]["length"])


def test_the_nearest_miss_is_reported_first() -> None:
    bonding = Bonding()
    cutoff = bonding.cutoff("Ni", "O")
    structure = Structure(
        Lattice.cubic(20.0),
        ["Ni", "O", "Ni", "O"],
        [
            [0.0, 0.0, 0.0],
            [cutoff * 1.10, 0.0, 0.0],
            [0.0, 9.0, 0.0],
            [cutoff * 1.01, 9.0, 0.0],
        ],
        coords_are_cartesian=True,
    )
    assert [contact["start"] for contact in _contacts(structure, bonding)] == [2, 0]
