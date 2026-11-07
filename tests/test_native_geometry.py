"""The native bond kernel against the Python oracle, ``periodic_topology``'s own pymatgen path.

Equality is the contract (``spec/rust/workspace.md``): the same rows, the same images, the same order.
"""

import os
from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas.topology as topology
from cavitas.bonding import Bonding
from cavitas.site_arrays import ArrayStructure

native = pytest.importorskip("cavitas_native")
pytestmark = pytest.mark.heavy

ROOT = Path(__file__).resolve().parents[1]
BENCH = Path(os.environ.get("CAVITAS_BENCH", "/nonexistent/cavitas-bench"))


def oracle_rows(structure, bonding=None):
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(topology, "native", None)
        return topology._bond_rows(structure, bonding or topology.DEFAULT)


def assert_identical(structure, bonding=None):
    rows = topology._bond_rows(structure, bonding or topology.DEFAULT)
    expected = oracle_rows(structure, bonding)
    assert rows.dtype == expected.dtype == np.int64
    assert np.array_equal(rows, expected), f"{len(rows)} native rows against {len(expected)} from the oracle"
    return rows


def random_structure(seed, *, edge=12.0, count=60, pbc=(True, True, True), spread=1.0):
    generator = np.random.default_rng(seed)
    matrix = np.diag([edge, edge * 0.9, edge * 1.1]) + generator.uniform(-0.35, 0.35, (3, 3)) * edge
    fractional = generator.uniform(-0.5 * spread, 1.0 + 0.5 * spread, (count, 3))
    symbols = generator.choice(["H", "C", "O", "N", "Zn", "Al"], count).tolist()
    lattice = Lattice(matrix, pbc=pbc)
    return Structure(lattice, symbols, fractional @ matrix, coords_are_cartesian=True)


@pytest.mark.parametrize("seed", range(12))
def test_random_triclinic_cells_match_the_oracle(seed):
    assert_identical(random_structure(seed, count=80, spread=2.0))


@pytest.mark.parametrize("seed", range(4))
def test_a_cell_smaller_than_the_cutoff_bonds_to_many_images(seed):
    rows = assert_identical(random_structure(seed, edge=0.8, count=3))
    assert (np.abs(rows[:, 2:]) > 1).any()


@pytest.mark.parametrize("pbc", [(True, True, False), (False, True, False), (False, False, False)])
def test_non_periodic_axes_match_the_oracle(pbc):
    assert_identical(random_structure(7, count=90, pbc=pbc))


def test_a_generous_rule_and_metal_pairs_match_the_oracle():
    rule = Bonding(scale=1.6, metal_metal=True, pairs={"Zn-O": 2.6})
    assert_identical(random_structure(3, count=120), rule)


def test_coincident_sites_bond_and_a_site_never_bonds_to_itself_in_place():
    lattice = Lattice.cubic(5.0)
    structure = Structure(lattice, ["C", "C", "O"], [[1, 1, 1], [1, 1, 1], [0, 0, 0]], coords_are_cartesian=True)
    rows = assert_identical(structure)
    assert [0, 1, 0, 0, 0] in rows.tolist()


def test_sites_on_cell_faces_and_far_outside_match_the_oracle():
    lattice = Lattice([[8.0, 0, 0], [2.0, 7.5, 0], [1.0, 1.5, 9.0]])
    fractional = np.array([[0, 0, 0], [1, 0, 0], [0.999999999, 0.5, 0.5], [-3.0, 2.0, 0.1], [0.1, 0.1, 0.1], [5.1, -4.0, 1.0]])
    structure = Structure(lattice, ["C", "C", "O", "H", "O", "C"], fractional)
    assert_identical(structure)


@pytest.mark.parametrize("path", [ROOT / "sample_data" / "Al_0co2-1.cif", *sorted((ROOT / "tests" / "data").glob("*.cif"))])
def test_repository_structures_match_the_oracle(path):
    rows = assert_identical(Structure.from_file(path))
    assert len(rows) == 120


@pytest.mark.skipif(not (BENCH / "cells.npz").exists(), reason="the 60_cavitas-million-atoms bench is not on this machine")
@pytest.mark.parametrize("prefix", ["", "md_"])
def test_the_alf_cell_and_its_md_frame_match_the_oracle(prefix):
    cells = np.load(BENCH / "cells.npz")
    structure = ArrayStructure.of(Lattice(cells[prefix + "matrix"]), list(cells[prefix + "symbols"]), cells[prefix + "cartesian"])
    assert len(assert_identical(structure)) == 120


@pytest.mark.slow
@pytest.mark.skipif(not (BENCH / "S2.extxyz").exists(), reason="the 60_cavitas-million-atoms bench is not on this machine")
def test_the_million_site_tiling_matches_the_oracle():
    import pandas as pd

    path = BENCH / "S2.extxyz"
    with path.open() as handle:
        count = int(handle.readline())
        lattice = np.array(handle.readline().split('Lattice="')[1].split('"')[0].split(), dtype=float).reshape(3, 3)
    table = pd.read_csv(path, skiprows=2, nrows=count, sep=r"\s+", header=None, names=["symbol", "x", "y", "z"])
    structure = ArrayStructure.of(Lattice(lattice), table["symbol"].tolist(), table[["x", "y", "z"]].to_numpy())
    assert len(assert_identical(structure)) == 1_277_760


def test_periodic_topology_reads_the_same_components_either_way():
    structure = Structure.from_file(ROOT / "sample_data" / "Al_0co2-1.cif")
    fast = topology.periodic_topology(structure)
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(topology, "native", None)
        slow = topology.periodic_topology(structure)
    assert fast.components == slow.components and fast.extended == slow.extended
    assert np.array_equal(fast.shifts, slow.shifts) and np.array_equal(fast.table, slow.table)


def test_the_kernel_refuses_a_table_without_a_row_for_every_species():
    with pytest.raises(ValueError, match="row for every species"):
        native.geometry.bonds(np.zeros((2, 3)), np.eye(3), (True, True, True), np.array([0, 3], dtype=np.uint16), np.ones((2, 2)))


def test_the_kernel_refuses_a_lattice_that_is_not_three_by_three():
    with pytest.raises(ValueError, match="3x3"):
        native.geometry.bonds(np.zeros((1, 3)), np.eye(2), (True, True, True), np.zeros(1, dtype=np.uint16), np.ones((1, 1)))
