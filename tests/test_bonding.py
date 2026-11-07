"""Bonding is data with a stable identity, not a dependency's hidden guess."""

from __future__ import annotations

import json
import copy
import pickle

import numpy as np
import pytest

from cavitas import Bonding, DEFAULT_BONDING


@pytest.mark.parametrize("protocol", range(pickle.HIGHEST_PROTOCOL + 1))
def test_custom_pairs_survive_worker_serialization_and_stay_frozen(protocol):
    original = Bonding(pairs={"Cu-F": 3.2})
    for restored in [pickle.loads(pickle.dumps(original, protocol=protocol)), copy.deepcopy(original)]:
        assert restored.to_dict() == original.to_dict()
        assert restored.sha256 == original.sha256
        assert restored.cutoff("Cu", "F") == 3.2
        with pytest.raises(TypeError, match="frozen"):
            restored.pairs["Cu-F"] = 9.0


def test_default_cordero_cutoffs_are_the_documented_rule():
    assert DEFAULT_BONDING.cutoff("Ni", "O") == pytest.approx(2.47)
    assert DEFAULT_BONDING.cutoff("Al", "O") == pytest.approx(2.431)
    assert DEFAULT_BONDING.cutoff("V", "O") == pytest.approx(2.847)
    assert DEFAULT_BONDING.cutoff("Zr", "O") == pytest.approx(3.133)
    assert DEFAULT_BONDING.cutoff("C", "O") == pytest.approx(1.846)
    assert DEFAULT_BONDING.cutoff("C", "H") == pytest.approx(1.391)
    assert DEFAULT_BONDING.cutoff("O", "H") == pytest.approx(1.261)


def test_an_absolute_pair_override_wins_over_the_generated_cutoff():
    assert Bonding(pairs={"O-Ni": 2.5}).cutoff("Ni", "O") == 2.5


def test_metal_pairs_are_excluded_unless_the_rule_or_pair_says_otherwise():
    assert DEFAULT_BONDING.cutoff("Cu", "Cu") == 0.0
    assert Bonding(metal_metal=True).cutoff("Cu", "Cu") == pytest.approx(3.432)
    assert Bonding(pairs={"Cu-Cu": 2.7}).cutoff("Cu", "Cu") == 2.7


def test_digest_is_canonical_across_pair_key_and_json_order():
    first = Bonding(pairs={"Ni-O": 2.5, "Al-O": 2.4})
    payload = first.to_dict()
    payload["pairs"] = {"O-Al": 2.4, "O-Ni": 2.5}
    text = json.dumps({key: payload[key] for key in reversed(payload)})
    second = Bonding.from_json(text)

    assert second == first
    assert second.sha256 == first.sha256
    assert DEFAULT_BONDING.sha256 == "b0e24d6afd6871079e9ec81bee01d38b8a6276a2c65f954d1143735e7bf2bfcf"


def test_json_round_trip_and_vesta_preset_are_stable():
    rule = Bonding.vesta_2019()
    again = Bonding.from_json(rule.to_json())

    assert again == rule
    assert again.sha256 == rule.sha256
    assert rule.cutoff("Al", "O") == pytest.approx(2.1074)
    assert rule.cutoff("V", "O") == pytest.approx(2.84939)
    assert rule.cutoff("Zr", "O") == pytest.approx(3.09651)


def test_minimum_cutoff_and_unknown_table_are_refused_by_name():
    assert Bonding(scale=0, min_length=0.4).cutoff("H", "H") == 0.4
    with pytest.raises(ValueError, match="unknown radii table"):
        Bonding(radii="some-table")


def _bonds_one_site_at_a_time(structure, bonding):
    from cavitas.topology import _dominant_element_symbol, _positive_image

    symbols = [_dominant_element_symbol(site) for site in structure]
    found = set()
    for site_index, site in enumerate(structure):
        for neighbor in structure.get_neighbors(site, bonding.max_cutoff(symbols)):
            other, image = int(neighbor.index), tuple(int(value) for value in neighbor.image)
            if other < site_index or (other == site_index and not _positive_image(image)):
                continue
            cutoff = bonding.cutoff(symbols[site_index], symbols[other])
            if cutoff > 0 and float(neighbor.nn_distance) < cutoff:
                found.add((site_index, other, image))
    return found


def test_a_pair_one_tick_short_of_its_cutoff_bonds_and_exactly_at_it_does_not():
    """The vectorized mask compares `distance < cutoff`, same as the old loop.

    `np.nextafter` places the second atom the smallest possible float step
    below the cutoff, so a `<=` slipping in instead of `<` would only show up
    exactly here, not at any separation a test could pick by hand.
    """
    from pymatgen.core import Lattice, Structure

    from cavitas.topology import _bonded_images

    cutoff = DEFAULT_BONDING.cutoff("Ni", "O")
    lattice = Lattice.cubic(14.0)

    def pair(separation):
        return Structure(lattice, ["Ni", "O"], [[0.0, 0.0, 0.0], [separation, 0.0, 0.0]], coords_are_cartesian=True)

    assert _bonded_images(pair(np.nextafter(cutoff, 0.0)), DEFAULT_BONDING) == ((0, 1, (0, 0, 0)),)
    assert _bonded_images(pair(cutoff), DEFAULT_BONDING) == ()


@pytest.mark.heavy
@pytest.mark.parametrize("name", ["Al_0co2_empty.cif", "Al_0co2_optimized.cif"])
def test_one_neighbour_list_perceives_what_a_query_per_site_did(name):
    from pathlib import Path

    from pymatgen.core import Structure

    from cavitas.topology import _bonded_images

    structure = Structure.from_file(Path(__file__).parent / "data" / name)
    for bonding in (DEFAULT_BONDING, Bonding(scale=1.6)):
        bonds = _bonded_images(structure, bonding)
        assert list(bonds) == sorted(bonds)
        assert set(bonds) == _bonds_one_site_at_a_time(structure, bonding)


def test_a_dummy_atom_never_bonds_and_is_drawn_small():
    from cavitas.radii import DUMMY_RADIUS, covalent_radius, element_radius

    assert DEFAULT_BONDING.cutoff("O", "X") == 0.0 and DEFAULT_BONDING.cutoff("X", "X") == 0.0
    assert element_radius("X") == covalent_radius("X") == DUMMY_RADIUS
