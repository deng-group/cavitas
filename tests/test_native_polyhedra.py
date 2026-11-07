"""Native coordination polyhedra against the Python oracle: scipy's ``ConvexHull`` and ``coordination_polyhedra``'s
own corner lists.

Equality is the contract (``spec/rust/workspace.md``): the same solids, vertices, corners and wound faces, in the
same order.
"""

import json
from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Structure

import cavitas.studio.polyhedra as polyhedra
from cavitas.site_arrays import ArrayStructure
from cavitas.studio.document import build_scene_document
from cavitas.studio.document_codec import packed

pytest.importorskip("cavitas_native")
pytestmark = pytest.mark.heavy

DATA = Path(__file__).parent / "data"


def solids_both_ways(points: np.ndarray, starts: list[int], min_vertices: int = 4):
    starts = np.asarray(starts, dtype=np.int64)
    site = np.arange(len(points), dtype=np.int64)
    hop = np.zeros((len(points), 3), dtype=np.int64)
    lattice = np.eye(3) * 50.0
    return (
        polyhedra._native_solids(points, lattice, starts, site, hop, min_vertices),
        polyhedra._solids(points, lattice, starts, site, hop, min_vertices),
    )


def assert_same(found, expected):
    if not len(expected[0]):
        assert not len(found[0])
        return
    for column, (mine, theirs) in enumerate(zip(found, expected)):
        assert np.array_equal(np.asarray(mine), np.asarray(theirs)), f"column {column} differs"


def point_sets(seed: int) -> list[np.ndarray]:
    generator = np.random.default_rng(seed)
    cube = np.array([[x, y, z] for x in (0.0, 1.0) for y in (0.0, 1.0) for z in (0.0, 1.0)])
    octahedron = np.vstack([np.eye(3), -np.eye(3)]) * 2.1
    return [
        generator.normal(size=(generator.integers(4, 14), 3)),
        octahedron + generator.normal(0, 0.05, octahedron.shape),
        octahedron,
        cube,
        np.vstack([cube, [[0.5, 0.5, 0.5]]]),
        np.column_stack([generator.normal(size=(6, 2)), np.zeros(6)]),
        generator.normal(size=(3, 3)),
        np.vstack([octahedron, octahedron[:2]]),
    ]


@pytest.mark.parametrize("seed", range(20))
def test_hulls_are_scipy_s_simplex_for_simplex(seed):
    sets = point_sets(seed)
    points = np.vstack(sets)
    starts = np.cumsum([0, *map(len, sets)]).tolist()
    found, expected = solids_both_ways(points, starts, min_vertices=1)
    assert_same(found, expected)
    assert len(expected[0]) >= 5


def jittered(cells: int, jitter: float) -> ArrayStructure:
    structure = Structure.from_file(DATA / "Al_0co2_empty.cif") * (cells, cells, cells)
    moved = structure.cart_coords + np.random.default_rng(3).normal(0, jitter, structure.cart_coords.shape)
    return ArrayStructure.of(structure.lattice, [site.specie.symbol for site in structure], moved)


@pytest.mark.filterwarnings("ignore")
@pytest.mark.parametrize("rule", ["contacts", "bonds", "nearest"])
def test_a_distorted_framework_s_solids_are_the_oracle_s(rule, monkeypatch):
    structure = jittered(2, 0.15)

    def built() -> str:
        document = build_scene_document(structure, polyhedra_from=rule)
        return json.dumps(packed(document), separators=(",", ":"), sort_keys=True)

    native = built()
    monkeypatch.setattr(polyhedra, "native", None)
    assert native == built()
    assert json.loads(native)["polyhedra"]
