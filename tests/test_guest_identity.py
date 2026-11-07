"""Choosing a cavity probe from the molecules already inside a framework."""

from __future__ import annotations

from pymatgen.core import Lattice, Structure

from cavitas.guest.identity import infer_probe_guest
from cavitas.guest.occupancy import ExistingGuest


def _structure(symbols: list[str]) -> Structure:
    return Structure(
        Lattice.cubic(20.0),
        symbols,
        [[index / 20, 0, 0] for index in range(len(symbols))],
    )


def test_repeated_guests_of_one_species_have_one_identity():
    structure = _structure(["C", "O", "O", "C", "O", "O"])

    assert infer_probe_guest(structure, molecules=((0, 1, 2), (3, 4, 5))) == "CO2"


def test_hill_order_identifies_acetylene_independent_of_site_order():
    structure = _structure(["H", "C", "C", "H"])

    assert infer_probe_guest(structure, molecules=((0, 1, 2, 3),)) == "C2H2"


def test_mixed_guests_do_not_choose_one_probe():
    structure = _structure(["C", "O", "O", "N", "N"])

    assert infer_probe_guest(structure, molecules=((0, 1, 2), (3, 4))) is None


def test_unknown_guest_keeps_the_search_unsized():
    structure = _structure(["O", "H", "H"])

    assert infer_probe_guest(structure, molecules=((0, 1, 2),)) is None


def test_existing_guest_identity_is_hill_ordered():
    guest = ExistingGuest(
        sites=(0, 1, 2),
        symbols=("O", "H", "H"),
        label="A1",
        center=(0.0, 0.0, 0.0),
        angles=(0.0, 0.0, 0.0),
        shift=(0.0, 0.0, 0.0),
        body_offsets=((0.0, 0.0, 0.0),) * 3,
    )

    assert guest.formula == "H2O"
