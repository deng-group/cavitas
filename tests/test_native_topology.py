"""The native contact search, component walk and bond-angle test against their Python oracles.

Equality is the contract (``spec/rust/workspace.md``): the same rows in the same order, the same distances to the
bit, the same components and shifts.
"""

from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas.topology as topology
import cavitas.studio.declined as declined
from cavitas.bonding import DEFAULT, Bonding
from cavitas.site_arrays import neighbour_list, site_symbols

pytest.importorskip("cavitas_native")
pytestmark = pytest.mark.heavy

ROOT = Path(__file__).resolve().parents[1]
ENVELOPE = 1.25


def random_structure(seed, *, edge=12.0, count=60, pbc=(True, True, True), spread=1.0):
    generator = np.random.default_rng(seed)
    matrix = np.diag([edge, edge * 0.9, edge * 1.1]) + generator.uniform(-0.35, 0.35, (3, 3)) * edge
    fractional = generator.uniform(-0.5 * spread, 1.0 + 0.5 * spread, (count, 3))
    symbols = generator.choice(["H", "C", "O", "N", "Zn", "Al"], count).tolist()
    return Structure(Lattice(matrix, pbc=pbc), symbols, fractional @ matrix, coords_are_cartesian=True)


def near_misses_from_pymatgen(structure, bonding):
    """The pairs past their cutoff but inside the envelope, once each, from pymatgen's own neighbour search at the
    coordinates the scene holds."""
    symbols = site_symbols(structure)
    centres, others, images, distances = neighbour_list(structure, bonding.max_cutoff(set(symbols)) * ENVELOPE)
    once = topology._once_each(centres, others, images)
    centres, others, images, distances = centres[once], others[once], np.rint(images[once]).astype(np.int64), distances[once]
    cutoffs = topology._pair_cutoffs(bonding, symbols, centres, others)
    keep = (cutoffs > 0) & (cutoffs <= distances) & (distances < cutoffs * ENVELOPE)
    rows = np.column_stack([centres[keep], others[keep], images[keep]])
    order = np.lexsort(rows.T[::-1])
    return rows[order], distances[keep][order]


@pytest.mark.parametrize("seed", range(10))
@pytest.mark.parametrize("bonding", [DEFAULT, Bonding(scale=1.6, metal_metal=True, pairs={"Zn-O": 2.6})], ids=["default", "generous"])
def test_one_search_gives_the_bonds_and_pymatgen_s_near_misses(seed, bonding):
    structure = random_structure(seed, count=90, spread=2.0)
    bonds, (centres, others, images, distances) = topology.native_contacts(structure, bonding, site_symbols(structure), ENVELOPE)
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(topology, "native", None)
        assert np.array_equal(bonds, topology._bond_rows(structure, bonding))
    rows, expected = near_misses_from_pymatgen(structure, bonding)
    assert np.array_equal(np.column_stack([centres, others, images.astype(np.int64)]), rows)
    assert distances.tobytes() == expected.tobytes()
    assert len(rows)


def random_rows(seed, count=40, bonds=70):
    generator = np.random.default_rng(seed)
    first = generator.integers(0, count, bonds)
    second = np.where(generator.random(bonds) < 0.1, first, generator.integers(0, count, bonds))
    images = generator.integers(-1, 2, (bonds, 3)) * (generator.random((bonds, 1)) < 0.4)
    return np.column_stack([first, second, images]).astype(np.int64)


@pytest.mark.parametrize("seed", range(20))
def test_components_and_shifts_are_the_walk_s(seed):
    rows = random_rows(seed)
    owner, shifts, extended = topology._components(40, rows)
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(topology, "native", None)
        expected = topology._components(40, rows)
    assert np.array_equal(owner, expected[0]) and np.array_equal(shifts, expected[1])
    assert np.array_equal(extended, expected[2])


@pytest.mark.parametrize("seed", range(20))
def test_a_pair_joined_through_a_neighbour_is_explained_either_way(seed):
    rows = random_rows(seed)
    generator = np.random.default_rng(seed + 100)
    firsts, seconds = generator.integers(0, 40, 200), generator.integers(0, 40, 200)
    seconds[:20] = firsts[:20]
    held = topology.PeriodicTopology(owner=np.zeros(40, np.int64), shifts=np.zeros((40, 3), np.int64), reopened=np.ones(1, bool), table=rows)
    found = declined._explained(held, 40, firsts, seconds)
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(declined, "native", None)
        assert np.array_equal(found, declined._explained(held, 40, firsts, seconds))
    assert found.any() and not found.all()


def with_co2():
    structure = Structure.from_file(ROOT / "tests" / "data" / "Al_0co2_empty.cif")
    for centre, axis in (((0.5, 0.5, 0.5), (0.6, 0.64, 0.48)), ((0.0, 0.0, 0.0), (1.0, 0.0, 0.0))):
        middle = structure.lattice.get_cartesian_coords(centre)
        along = np.asarray(axis) / np.linalg.norm(axis) * 1.16
        for symbol, at in (("C", middle), ("O", middle + along), ("O", middle - along)):
            structure.append(symbol, at, coords_are_cartesian=True)
    return structure


def test_a_framework_with_guests_reads_the_same_topology_either_way():
    structure = with_co2()
    fast = topology.periodic_topology(structure, separate_indices=[104, 105, 106])
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(topology, "native", None)
        slow = topology.periodic_topology(structure, separate_indices=[104, 105, 106])
    assert fast.components == slow.components and fast.extended == slow.extended and fast.finite == slow.finite
    assert len(fast.finite) == 2 and any(fast.extended)
    assert np.array_equal(fast.assembly_shifts, slow.assembly_shifts)
    assert all(isinstance(site, int) for component in fast.components for site in component)
