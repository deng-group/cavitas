"""The guests a structure arrived with: naming them, and moving them by hand."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

from cavitas import Cavity, ExistingGuest, adjust_guest, find_existing_guests
from cavitas.studio.document import build_scene_document
from cavitas.studio.poses import insertion_guest_controls
from cavitas.studio.structures import posed_structure


DATA = Path(__file__).resolve().parent / "data"

#: Half a CO2 along its axis, in angstroms.
HALF_BOND = 1.17866

#: The six small ALF pores, and the cell axis the CO2 in each one lies along.
CENTERS_AND_AXES = (
    ((0.0, 0.5, 0.0), 0),
    ((0.5, 0.0, 0.0), 2),
    ((0.0, 0.0, 0.5), 1),
    ((0.5, 0.5, 0.0), 1),
    ((0.0, 0.5, 0.5), 2),
    ((0.5, 0.0, 0.5), 0),
)

#: The free radius those pores were measured at, so a cavity can be written down
#: here rather than searched for: none of what follows tests the search.
SMALL_RADIUS = 2.0343


@pytest.fixture(scope="module")
def empty():
    return Structure.from_file(DATA / "Al_0co2_empty.cif")


@pytest.fixture(scope="module")
def occupied(empty):
    """The empty ALF reference with one CO2 in each of its six small pores."""
    structure = empty.copy()
    half_length = HALF_BOND / float(empty.lattice.a)
    for center, axis in CENTERS_AND_AXES:
        offset = np.zeros(3)
        offset[axis] = half_length
        structure.append("C", center)
        structure.append("O", np.mod(np.asarray(center) + offset, 1.0))
        structure.append("O", np.mod(np.asarray(center) - offset, 1.0))
    return structure


@pytest.fixture(scope="module")
def small_cavities(empty):
    """The six pores as cavities, labelled the way a search would label them."""
    return [
        Cavity(
            fractional_coords=center,
            cartesian_coords=tuple(empty.lattice.get_cartesian_coords(center)),
            free_radius=SMALL_RADIUS,
            nearest_site_index=0,
            label=f"B{index}",
        )
        for index, (center, _axis) in enumerate(CENTERS_AND_AXES, start=1)
    ]


@pytest.fixture(scope="module")
def guests(occupied, small_cavities):
    return find_existing_guests(occupied, small_cavities)


def _periodic_drift(first, second) -> float:
    """The largest distance any site moved, measured through the lattice.

    A guest kept whole across a cell face sits in a different lattice image of
    the same site, which is the same structure and a full cell edge apart in
    plain coordinates. Only the periodic distance answers "did anything move".
    """
    return float(np.diag(first.lattice.get_all_distances(first.frac_coords, second.frac_coords)).max())


# --- finding them ------------------------------------------------------------


@pytest.mark.heavy
def test_every_carbon_dioxide_is_found_and_named_by_its_cavity(guests):
    assert len(guests) == 6
    assert {guest.label for guest in guests} == {"B1", "B2", "B3", "B4", "B5", "B6"}
    assert {guest.formula for guest in guests} == {"CO2"}
    assert all(len(guest.sites) == 3 for guest in guests)


@pytest.mark.heavy
def test_a_guest_sits_at_its_own_zero(occupied, guests):
    """The stored pose is the reference, so nothing has been turned yet."""
    for guest in guests:
        assert guest.angles == (0.0, 0.0, 0.0)
        assert guest.shift == pytest.approx((0.0, 0.0, 0.0), abs=1e-6)
        placed = guest.positions(guest.angles, guest.shift)
        stored = np.asarray([occupied[index].coords for index in guest.sites])
        assert occupied.lattice.get_all_distances(
            occupied.lattice.get_fractional_coords(placed),
            occupied.lattice.get_fractional_coords(stored),
        ).diagonal() == pytest.approx(np.zeros(3), abs=1e-7)


@pytest.mark.heavy
def test_a_guest_folded_across_a_cell_face_is_described_whole(guests):
    """Every CO2 here has one oxygen stored on the far side of a face.

    A body frame built on the stored halves would put the centre of mass most of
    a cell away from every atom in the molecule, and turning it would throw the
    guest across the structure.
    """
    for guest in guests:
        lengths = np.linalg.norm(np.asarray(guest.body_offsets), axis=1)
        assert sorted(lengths) == pytest.approx([0.0, HALF_BOND, HALF_BOND], abs=1e-4)


@pytest.mark.heavy
def test_a_guest_outside_every_cavity_is_returned_without_a_label(occupied, small_cavities):
    guests = find_existing_guests(occupied, small_cavities[:1])
    assert sum(1 for guest in guests if guest.label == "B1") == 1
    assert sum(1 for guest in guests if not guest.label) == 5


@pytest.mark.heavy
def test_two_guests_cannot_be_reported_as_the_same_cavity(occupied, small_cavities):
    """One cavity, one guest: the reach is widened until every guest is inside it."""
    guests = find_existing_guests(occupied, small_cavities[:1], cavity_distance=100.0)
    assert [guest.label for guest in guests].count("B1") == 1


@pytest.mark.heavy
def test_no_cavities_still_finds_the_molecules(occupied):
    guests = find_existing_guests(occupied)
    assert len(guests) == 6
    assert {guest.label for guest in guests} == {""}


def test_a_structure_without_a_framework_holds_no_guests():
    molecule = Structure(
        Lattice.cubic(12.0),
        ["C", "O", "O"],
        [[0.5, 0.5, 0.5], [0.6, 0.5, 0.5], [0.4, 0.5, 0.5]],
    )
    assert find_existing_guests(molecule) == ()


@pytest.mark.heavy
def test_an_empty_framework_holds_no_guests(empty):
    assert find_existing_guests(empty) == ()


@pytest.mark.heavy
def test_a_negative_reach_is_refused(occupied, small_cavities):
    with pytest.raises(ValueError, match="cavity_distance"):
        find_existing_guests(occupied, small_cavities, cavity_distance=-1.0)


# --- moving them -------------------------------------------------------------


@pytest.mark.heavy
def test_the_reference_pose_returns_the_structure_it_was_read_from(occupied, guests):
    assert _periodic_drift(adjust_guest(occupied, "B1", guests=guests), occupied) == pytest.approx(0, abs=1e-6)


@pytest.mark.heavy
def test_typing_an_angle_twice_gives_what_typing_it_once_gives(occupied, guests):
    once = adjust_guest(occupied, "B1", angles=(0.0, 90.0, 0.0), guests=guests)
    twice = adjust_guest(once, "B1", angles=(0.0, 90.0, 0.0), cavities=(), guests=guests)
    assert _periodic_drift(once, twice) == pytest.approx(0, abs=1e-6)


@pytest.mark.heavy
def test_a_turned_guest_keeps_its_bond_lengths_and_moves_only_itself(occupied, guests):
    # B1 lies along a, so a quarter turn about c is a turn it can be seen to
    # take: the same turn about its own axis would move nothing at all.
    guest = next(entry for entry in guests if entry.label == "B1")
    turned = adjust_guest(occupied, "B1", angles=(0.0, 0.0, 90.0), guests=guests)

    moved = [
        index
        for index in range(len(occupied))
        if occupied.lattice.get_all_distances(
            [turned[index].frac_coords], [occupied[index].frac_coords]
        )[0][0]
        > 1e-6
    ]
    assert moved == [index for index in guest.sites if occupied[index].specie.symbol == "O"]
    carbon = next(index for index in guest.sites if occupied[index].specie.symbol == "C")
    for index in moved:
        assert turned.get_distance(carbon, index) == pytest.approx(HALF_BOND, abs=1e-4)


@pytest.mark.heavy
def test_an_offset_moves_the_whole_body(occupied, guests):
    shifted = adjust_guest(occupied, "B2", shift=(0.5, 0.0, 0.0), guests=guests)
    guest = next(entry for entry in guests if entry.label == "B2")
    for index in guest.sites:
        assert shifted.lattice.get_all_distances(
            [shifted[index].frac_coords], [occupied[index].frac_coords]
        )[0][0] == pytest.approx(0.5, abs=1e-6)


@pytest.mark.heavy
def test_naming_a_cavity_with_no_guest_says_which_ones_have_one(occupied, guests):
    with pytest.raises(KeyError, match="B1, B2"):
        adjust_guest(occupied, "A1", guests=guests)


@pytest.mark.heavy
def test_a_guest_can_be_moved_without_holding_its_description(occupied, small_cavities):
    direct = adjust_guest(occupied, "B3", angles=(10.0, 20.0, 30.0), cavities=small_cavities)
    guests = find_existing_guests(occupied, small_cavities)
    same = adjust_guest(occupied, "B3", angles=(10.0, 20.0, 30.0), guests=guests)
    assert _periodic_drift(direct, same) == pytest.approx(0, abs=1e-9)


# --- and in the scene document ----------------------------------------------


@pytest.mark.heavy
def test_the_document_names_the_guests_it_found(occupied, small_cavities):
    document = build_scene_document(occupied, cavities=small_cavities)

    detected = {index for guest in document["guests"] for index in guest["sites"]}
    assert set(document["guestIndices"]) == detected
    assert len(detected) == 18
    assert [guest["source"] for guest in document["guests"]] == ["structure"] * 6
    assert [guest["label"] for guest in document["guests"]] == ["B1", "B2", "B3", "B4", "B5", "B6"]
    assert all(cavity["occupied"] for cavity in document["cavities"])


@pytest.mark.heavy
def test_the_documented_pose_reproduces_the_structure_it_came_from(occupied, small_cavities):
    document = build_scene_document(occupied, cavities=small_cavities)
    poses = {
        guest["label"]: {"angles": guest["angles"], "shift": guest["shift"]}
        for guest in document["guests"]
    }
    assert _periodic_drift(posed_structure(document, poses, occupied), occupied) == pytest.approx(0, abs=1e-6)


@pytest.mark.heavy
def test_detection_can_be_turned_off(occupied, small_cavities):
    document = build_scene_document(occupied, cavities=small_cavities, detect_guests=False)

    assert document["guestIndices"] == []
    assert document["guests"] == []
    assert not any(cavity["occupied"] for cavity in document["cavities"])


@pytest.mark.heavy
def test_a_placed_guest_is_not_detected_a_second_time(occupied, small_cavities):
    """An insertion's own control keeps the cavity; nothing is added beside it."""
    guest = find_existing_guests(occupied, small_cavities)[0]
    control = {
        "label": guest.label,
        "sites": list(guest.sites),
        "center": list(guest.center),
        "angles": list(guest.angles),
        "shift": list(guest.shift),
        "bodyOffsets": [list(offset) for offset in guest.body_offsets],
    }
    document = build_scene_document(
        occupied, cavities=small_cavities, guest_indices=guest.sites, guest_controls=[control]
    )

    entries = [entry for entry in document["guests"] if entry["label"] == guest.label]
    assert len(entries) == 1
    assert entries[0]["source"] == "insertion"
    assert len(document["guests"]) == 6


@pytest.mark.heavy
def test_the_reach_a_guest_is_matched_within_can_be_set(occupied, small_cavities):
    """A cavity centre half an angstrom off the guest, with a radius under that.

    The free sphere is what decides by default, so this cavity claims nothing;
    saying the reach explicitly is what brings the guest back under it.
    """
    displaced = [
        Cavity(
            fractional_coords=(0.0, 0.55, 0.0),
            cartesian_coords=tuple(occupied.lattice.get_cartesian_coords((0.0, 0.55, 0.0))),
            free_radius=0.3,
            nearest_site_index=0,
            label="B1",
        )
    ]
    narrow = build_scene_document(occupied, cavities=displaced)
    wide = build_scene_document(occupied, cavities=displaced, guest_cavity_distance=1.0)

    assert narrow["guests"] == []
    assert [guest["label"] for guest in wide["guests"]] == ["B1"]
    assert wide["guests"][0]["shift"] == pytest.approx([0.0, -0.5724, 0.0], abs=1e-3)
    # Named or not, every molecule is still a guest and drawn as one.
    assert len(narrow["guestIndices"]) == len(wide["guestIndices"]) == 18


def test_an_insertion_control_says_where_its_pose_came_from():
    from types import SimpleNamespace

    cavity = Cavity((0.5, 0.5, 0.5), (5.0, 5.0, 5.0), 2.5, 0, "A1")
    structure = Structure(
        Lattice.cubic(10.0),
        ["O", "C", "O"],
        [[0.38, 0.5, 0.5], [0.5, 0.5, 0.5], [0.62, 0.5, 0.5]],
    )
    result = SimpleNamespace(
        structure=structure,
        inserted_guest_indices=(0, 1, 2),
        cavity=cavity,
        rotation=np.eye(3),
        translation=(5.0, 5.0, 5.0),
        angles=(0.0, 0.0, 0.0),
        shift=(0.0, 0.0, 0.0),
        guest_body_offsets=np.array([[-1.2, 0.0, 0.0], [0.0, 0.0, 0.0], [1.2, 0.0, 0.0]]),
    )
    assert insertion_guest_controls(result)[0]["source"] == "insertion"


@pytest.mark.heavy
def test_an_existing_guest_is_the_dataclass_it_says_it_is(guests):
    assert all(isinstance(guest, ExistingGuest) for guest in guests)


# --- and in the picture ------------------------------------------------------


def _chain_with_a_guest() -> Structure:
    """A carbon wire bonded to its own image, with one CO2 beside it."""
    lattice = Lattice.from_parameters(3.0, 12.0, 12.0, 90.0, 90.0, 90.0)
    return Structure(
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


def _drawn(structure, **options) -> tuple[list[str], list[str]]:
    """Which atoms the picture treats as framework and which as guest.

    This used to stand a fake py3Dmol view up and read back the XYZ blocks it
    was handed, because "drawn in its own model" was how that renderer said an
    atom was a guest. The scene document says it outright, in `guestIndices`,
    and both renderers read it from there -- so the claim is checked where it is
    decided rather than in one drawing of it.
    """
    from cavitas.studio.document import build_scene_document

    document = build_scene_document(
        structure,
        cavities=(),
        show_boundary_molecule_images=False,
        **options,
    )
    guests = set(document["guestIndices"])
    symbols = [site["symbol"] for site in document["sites"]]
    return (
        [symbol for index, symbol in enumerate(symbols) if index not in guests],
        [symbol for index, symbol in enumerate(symbols) if index in guests],
    )


def test_the_picture_draws_a_stored_guest_apart_from_its_framework() -> None:
    """A guest is styled apart from the framework, which needs it named first."""
    framework, guest = _drawn(_chain_with_a_guest())

    assert len(framework) == 2
    assert guest == ["C", "O", "O"]


def test_the_picture_can_be_told_not_to_look() -> None:
    framework, guest = _drawn(_chain_with_a_guest(), detect_guests=False)

    assert guest == []
    assert len(framework) == 5
