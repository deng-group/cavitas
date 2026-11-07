"""What a molecule is missing, read as the order of its bonds."""

from __future__ import annotations

import pytest
from pymatgen.core import Lattice, Structure

from cavitas.valence import perceive_bond_orders
from cavitas.studio.document import build_scene_document


def _cell(*bonds: tuple[int, int]) -> list[tuple[int, int, tuple[int, int, int]]]:
    return [(first, second, (0, 0, 0)) for first, second in bonds]


def test_a_molecule_spends_every_missing_bond_on_its_own_pairs() -> None:
    acetylene = perceive_bond_orders(
        ["C", "C", "H", "H"], _cell((0, 1), (0, 2), (1, 3)), [(0, 1, 2, 3)]
    )
    assert acetylene == {(0, 1, (0, 0, 0)): 3}

    carbon_dioxide = perceive_bond_orders(["C", "O", "O"], _cell((0, 1), (0, 2)), [(0, 1, 2)])
    assert carbon_dioxide == {(0, 1, (0, 0, 0)): 2, (0, 2, (0, 0, 0)): 2}

    ethene = perceive_bond_orders(
        ["C", "C", "H", "H", "H", "H"],
        _cell((0, 1), (0, 2), (0, 3), (1, 4), (1, 5)),
        [(0, 1, 2, 3, 4, 5)],
    )
    assert ethene == {(0, 1, (0, 0, 0)): 2}


def test_a_saturated_molecule_has_nothing_to_spend() -> None:
    assert perceive_bond_orders(["O", "H", "H"], _cell((0, 1), (0, 2)), [(0, 1, 2)]) == {}


def test_a_ring_that_is_one_short_all_round_is_delocalised_rather_than_alternating() -> None:
    ring = [(index, (index + 1) % 6) for index in range(6)]
    benzene = perceive_bond_orders(
        ["C"] * 6 + ["H"] * 6,
        _cell(*ring, *[(index, index + 6) for index in range(6)]),
        [tuple(range(12))],
    )
    assert sorted(benzene.values()) == [4] * 6


@pytest.mark.parametrize(
    ("symbols", "bonds"),
    (
        (["C", "O"], ((0, 1),)),
        (["C", "C"], ((0, 1),)),
        (["C", "H"], ((0, 1),)),
    ),
)
def test_a_molecule_whose_count_does_not_balance_keeps_single_bonds(symbols, bonds) -> None:
    """A structure read without its hydrogens must not sprout double bonds."""
    assert perceive_bond_orders(symbols, _cell(*bonds), [tuple(range(len(symbols)))]) == {}


def test_an_element_the_table_does_not_know_is_left_alone() -> None:
    assert perceive_bond_orders(["Al", "O"], _cell((0, 1)), [(0, 1)]) == {}


def test_a_guest_is_read_and_the_framework_it_sits_in_is_not() -> None:
    """A metal's coordination number is not a valence, so a framework is skipped."""
    lattice = Lattice.cubic(12.0)
    structure = Structure(
        lattice,
        ["Al", "O", "O", "C", "O", "O"],
        [
            [0.0, 0.0, 0.0],
            [0.16, 0.0, 0.0],
            [0.0, 0.16, 0.0],
            [0.5, 0.5, 0.5],
            [0.5, 0.5, 0.5 + 1.16 / 12],
            [0.5, 0.5, 0.5 - 1.16 / 12],
        ],
    )

    document = build_scene_document(structure, cavities=[], detect_guests=False)

    orders = {(bond["start"], bond["end"]): bond["order"] for bond in document["bonds"]}
    assert orders[(3, 4)] == 2 and orders[(3, 5)] == 2
    assert all(order == 1 for pair, order in orders.items() if 3 not in pair)


def test_a_stated_list_replaces_perception_and_none_switches_it_off() -> None:
    structure = Structure(
        Lattice.cubic(10.0),
        ["C", "O", "O"],
        [[0.5, 0.5, 0.5], [0.5, 0.5, 0.616], [0.5, 0.5, 0.384]],
    )

    stated = build_scene_document(
        structure, cavities=[], detect_guests=False, bond_orders=[(0, 1, 3)]
    )
    assert {(bond["start"], bond["end"]): bond["order"] for bond in stated["bonds"]} == {
        (0, 1): 3,
        (0, 2): 1,
    }

    silent = build_scene_document(structure, cavities=[], detect_guests=False, bond_orders=None)
    assert all(bond["order"] == 1 for bond in silent["bonds"])
