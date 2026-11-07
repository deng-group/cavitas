"""A scene's bond columns natively against their Python oracles: the drawn rows, the lengths, the pair strains and
the assembled coordinates, value for value and bit for bit (``spec/rust/workspace.md``)."""

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas.topology as topology
import cavitas.studio.scene_bonds as document
import cavitas.studio.molecules as molecules
from cavitas.site_arrays import held_coordinates

native = pytest.importorskip("cavitas_native")
pytestmark = pytest.mark.heavy


def random_rows(seed, count=60, bonds=200):
    generator = np.random.default_rng(seed)
    first = generator.integers(0, count, bonds)
    second = np.where(generator.random(bonds) < 0.1, first, generator.integers(0, count, bonds))
    images = generator.integers(-1, 2, (bonds, 3)) * (generator.random((bonds, 1)) < 0.4)
    shifts = generator.integers(-1, 2, (count, 3)) * (generator.random((count, 1)) < 0.3)
    return np.column_stack([first, second, images]).astype(np.int64), shifts.astype(np.int64)


def without_native(module, function, *arguments):
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(module, "native", None)
        return function(*arguments)


@pytest.mark.parametrize("seed", range(10))
def test_drawn_rows_are_the_oracle_s(seed):
    table, shifts = random_rows(seed)
    found = molecules._drawn_rows(table, shifts)
    expected = without_native(molecules, molecules._drawn_rows, table, shifts)
    for mine, theirs in zip(found, expected):
        assert np.array_equal(mine, theirs)


@pytest.mark.parametrize("seed", range(10))
def test_lengths_and_strains_are_numpy_s_to_the_bit(seed):
    generator = np.random.default_rng(seed)
    coordinates = generator.normal(0, 30, (500, 3))
    coordinates[:5] = coordinates[5:10]
    ends = generator.integers(0, 500, (2000, 2)).astype(np.int64)
    ends[:5] = np.column_stack([np.arange(5), np.arange(5, 10)])
    lengths = document._plain_lengths(coordinates, ends)
    assert lengths.tobytes() == without_native(document, document._plain_lengths, coordinates, ends).tobytes()
    codes = generator.integers(0, 4, 500).astype(np.uint16)
    cross = np.column_stack([ends[:300], generator.integers(-1, 2, (300, 3))]).astype(np.int32)
    every = np.concatenate([lengths, lengths[:300] * 1.5])
    strains = native.geometry.bond_strains(every, ends.astype(np.int32), cross, codes, 4)
    first, second = np.concatenate([ends[:, 0], cross[:, 0]]), np.concatenate([ends[:, 1], cross[:, 1]])
    of_site = codes.astype(np.int64)
    pairs = np.minimum(of_site[first], of_site[second]) * 4 + np.maximum(of_site[first], of_site[second])
    assert strains.tobytes() == document._pair_strains(every, pairs).tobytes()
    zero = np.zeros(4)
    assert native.geometry.bond_strains(zero, ends[:4].astype(np.int32), cross[:0], codes, 4).tobytes() == document._pair_strains(zero, pairs[:4]).tobytes()


def test_assembled_coordinates_are_the_matrix_product_s_even_for_negative_zero():
    lattice = Lattice([[9.0, 0.0, 0.0], [-3.0, 8.0, 0.0], [-1.0, -2.0, 7.5]])
    cartesian = np.random.default_rng(1).normal(0, 4, (40, 3))
    cartesian[0] = [-0.0, -0.0, 0.0]
    structure = Structure(lattice, ["C"] * 40, cartesian, coords_are_cartesian=True)
    shifts = np.zeros((40, 3), dtype=np.int64)
    shifts[5:9] = [[1, 0, 0], [0, -1, 1], [1, 1, -1], [-2, 0, 2]]
    held = topology.PeriodicTopology(owner=np.arange(40), shifts=shifts, reopened=np.zeros(40, bool), table=np.zeros((0, 5), np.int64))
    expected = held_coordinates(structure)[0] + shifts @ lattice.matrix
    assert topology.assembled_coordinates(structure, held).tobytes() == expected.tobytes()


MODULES = ("cavitas.topology", "cavitas.studio.declined", "cavitas.studio.molecules", "cavitas.studio.scene_bonds", "cavitas.studio.polyhedra")


@pytest.mark.filterwarnings("ignore")
@pytest.mark.parametrize("jitter", [0.0, 0.15])
def test_a_large_scene_is_the_python_oracle_s_byte_for_byte(jitter):
    import importlib
    import json

    from cavitas.site_arrays import ArrayStructure
    from cavitas.studio.document import build_scene_document
    from cavitas.studio.document_codec import packed

    data = Structure.from_file(__import__("pathlib").Path(__file__).parent / "data" / "Al_0co2_empty.cif") * (5, 5, 5)
    moved = data.cart_coords + np.random.default_rng(3).normal(0, jitter, data.cart_coords.shape)
    structure = ArrayStructure.of(data.lattice, [site.specie.symbol for site in data], moved)

    def built() -> str:
        return json.dumps(packed(build_scene_document(structure)), separators=(",", ":"), sort_keys=True)

    found = built()
    with pytest.MonkeyPatch.context() as patch:
        for name in MODULES:
            patch.setattr(importlib.import_module(name), "native", None)
        assert found == built()
