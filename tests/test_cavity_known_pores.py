"""Cavities, windows and volumes of known frameworks against values from other programs and from first principles.

Cavity diameters are twice the largest clearance found by a grid search refined at its best points, with Alvarez radii. Windows are Zeo++ 0.3's largest free sphere with the same radii, whose approximation of unequal radii is good to about 0.06 angstrom. Volumes at a 1.2 angstrom probe are Zeo++'s probe-centre volume and PLATON's void volume. Structures: `tests/data/pores.json`, each with its source.
"""

import json
from pathlib import Path

import numpy as np
import pytest

from cavitas.cavity.engine import Map
from cavitas.cavity.engine.skeleton import skeleton

FRAMES = json.loads((Path(__file__).parent / "data" / "pores.json").read_text())
#        cavity   window  centre volume  filled volume  families (count, diameter) at 1.2 A
KNOWN = {
    "SOD": (5.643, 1.999, 47.9, 245, [(2, 5.64)]),
    "LTA": (10.086, 3.831, 330.3, 787, [(1, 10.09), (1, 5.42)]),
    "CHA": (6.651, 3.359, 345.8, 1023, [(3, 6.65), (3, 2.55)]),
    "AFI": (7.381, 6.946, None, None, [(1, 7.38)]),
    "Mg-MOF-74": (10.664, 10.125, 430.4, 717, [(1, 10.66)]),
    "ZIF-8": (11.365, 3.223, 592.0, 1203, [(1, 11.37)]),
    "HKUST-1": (11.238, 6.506, 1623.2, 2985, [(1, 11.24), (1, 10.98), (2, 5.45)]),
    "ALF": (4.686, 2.163, None, 457, [(2, 4.69), (6, 4.11)]),
}


def build(name, shift=0.0, workers=2):
    frame = FRAMES[name]
    return Map(np.array(frame["cell"]), np.array(frame["frac"]) + shift, np.array(frame["numbers"]), workers=workers)


def widest_way_through(space):
    """Twice the largest probe that crosses the whole crystal."""
    low, high = 0.0, float(space.node_height.max())
    while high - low > 1e-4:
        probe = (low + high) / 2
        kinds = {row["kind"] for row in space.cavities(probe, separation=probe, spacing=2.0).table}
        low, high = (probe, high) if "channel" in kinds else (low, probe)
    return 2 * low


@pytest.mark.parametrize("backend", ["python", "cpu"])
@pytest.mark.parametrize("name", KNOWN)
def test_pores_of_known_frameworks(name, backend, monkeypatch):
    monkeypatch.setenv("CAVITAS_CAVITY_BACKEND", backend)
    cavity, window, centre, filled, families = KNOWN[name]
    space = build(name)
    assert space.edges_given_up == 0
    assert 2 * space.node_height.max() == pytest.approx(cavity, abs=0.002)
    assert widest_way_through(space) == pytest.approx(window, abs=0.06)
    found = space.cavities(1.2, spacing=0.2)
    sizes = {row["class"]: (row["multiplicity"], round(2 * row["widest_clearance_A"], 2)) for row in found.table}
    assert sorted(sizes.values(), key=lambda x: -x[1]) == families
    if centre is not None:
        assert sum(row["centre_volume_A3"] for row in found.table) == pytest.approx(centre, rel=0.03)
    if filled is not None:
        assert space.filled_volumes(found).sum() == pytest.approx(filled, rel=0.05)


@pytest.mark.parametrize("name", ["LTA", "Mg-MOF-74", "ALF"])
def test_where_the_cell_begins_changes_nothing(name):
    here, there = build(name), build(name, np.array([0.1234567, 0.2345671, 0.3456712]))
    one, other = here.cavities(1.2, spacing=0.5), there.cavities(1.2, spacing=0.5)
    assert np.sort(here.node_height)[::-1][:8] == pytest.approx(np.sort(there.node_height)[::-1][:8], abs=1e-4)
    assert sorted((r["label"], r["kind"]) for r in one.table) == sorted((r["label"], r["kind"]) for r in other.table)


def test_every_node_is_an_empty_sphere_and_no_nearby_point_is_wider():
    space = build("HKUST-1")
    centres = space.node_frac @ space.cell
    assert space.clearance(centres) == pytest.approx(space.node_height, abs=2e-5)
    steps = np.random.default_rng(4).normal(size=(200, 3))
    steps *= 0.01 / np.linalg.norm(steps, axis=1)[:, None]
    wide = space.node_height > 0.5
    around = space.clearance((centres[wide][:, None] + steps).reshape(-1, 3)).reshape(-1, 200).max(1)
    assert np.all(around <= space.node_height[wide] + 1e-5)


def test_a_window_as_wide_as_the_separation_always_joins():
    space = build("SOD")
    ring = np.sort(space.edge_window)[::-1][0]
    joined = space.cavities(ring - 0.01, separation=ring - 0.01, spacing=1.0)
    assert {row["kind"] for row in joined.table} == {"channel"}


def test_a_straight_channel_with_mirrors_across_it_is_one_channel():
    table = build("AFI").cavities(1.2, spacing=0.5).table
    assert [(row["kind"], row["periodic_dimensions"]) for row in table] == [("channel", 1)]


def test_given_radii_replace_the_table():
    frame = FRAMES["SOD"]
    numbers = np.array(frame["numbers"])
    space = Map(np.array(frame["cell"]), np.array(frame["frac"]), numbers, radii=np.where(numbers == 8, 1.35, 0.5), workers=1)
    assert 2 * space.node_height.max() == pytest.approx(6.26, abs=0.01)


def test_the_compiled_grid_is_the_python_grid(monkeypatch):
    monkeypatch.setenv("CAVITAS_CAVITY_BACKEND", "cpu")
    space = build("ZIF-8")
    if not hasattr(space.clearance.kernels, "grid_fields"):
        pytest.skip("build cavitas-native with grid_fields first")
    height, owner = space.grid(0.3, 1.2)
    space.clearance.kernels = None
    space._grids.clear()
    again, whose = space.grid(0.3, 1.2)
    np.testing.assert_allclose(height, again, atol=1e-6)
    np.testing.assert_array_equal(owner, whose)


def crowded(seed):
    """A cell with three clusters of small atoms beside open space, so an atom can touch a path between two empty spheres and leave again."""
    rng = np.random.default_rng(1000 + seed)
    size = rng.uniform(9, 13)
    clusters = [rng.normal(rng.random(3), 0.045, (int(rng.integers(20, 40)), 3)) for _ in range(3)]
    small = sum(map(len, clusters))
    frac = np.concatenate([*clusters, rng.random((10, 3))])
    radii = np.r_[rng.choice([0.1, 0.3], small), rng.choice([0.5, 1.2, 2.2], 10)]
    return np.eye(3) * size + rng.uniform(-2, 2, (3, 3)) * (seed % 2), frac, radii


SPHERES = {0: 488, 26: 423, 31: 586, 42: 428, 55: 548, 59: 542, 76: 397}
"""How many empty spheres touch four atoms, counted alike by this engine and by the page's own (`web/src/features/cavity/engine/network.ts`)."""


@pytest.mark.parametrize("seed", SPHERES)
def test_no_atom_beside_a_path_is_missed(seed):
    (_, radii, (start, end, _, narrow, _), given_up), _ = skeleton(*crowded(seed))
    assert given_up == 0
    assert np.count_nonzero(radii > 0) == SPHERES[seed]
    assert np.all(narrow <= np.minimum(radii[start], radii[end]) + 1e-9)


def boxed(name, side):
    from ase.build import molecule

    atoms = molecule(name, cell=[side] * 3, pbc=True)
    atoms.center()
    return atoms


def extremes():
    from ase import Atoms
    from ase.build import bulk, fcc111, graphene

    yield "no empty space", bulk("Cu", "fcc", a=3.6), []
    yield "no empty space, two elements", bulk("NaCl", "rocksalt", a=5.64), []
    yield "one atom", Atoms("H", cell=[5] * 3, pbc=True), [(3.130, 3)]
    yield "one atom in a skewed cell", Atoms("Ar", cell=[[4, 0, 0], [3.5, 3, 0], [3.5, 1.5, 3]], pbc=True), [(0.830, 0)]
    yield "a slab under vacuum", fcc111("Cu", (2, 2, 4), vacuum=10, periodic=True), [(7.728, 2)]
    yield "a flat layer", graphene(vacuum=10), [(8.330, 2)]
    yield "a molecule in a box", boxed("H2O", 12), [(8.661, 3)]


@pytest.mark.parametrize("name, atoms, expected", extremes(), ids=[case[0] for case in extremes()])
def test_structures_at_the_extremes(name, atoms, expected):
    atoms.pbc = True
    space = Map(atoms.cell.array, atoms.get_scaled_positions(), atoms.numbers, workers=1)
    found = space.cavities(0.25, spacing=0.6)
    assert space.edges_given_up == 0
    assert [row["periodic_dimensions"] for row in found.table] == [dimensions for _, dimensions in expected]
    assert [row["widest_clearance_A"] for row in found.table] == pytest.approx([radius for radius, _ in expected], abs=0.002)
    assert space.filled_volumes(found).sum() <= atoms.cell.volume


def test_what_cannot_be_mapped_is_said():
    cell = np.eye(3) * 8.0
    with pytest.raises(ValueError, match="no atoms are left"):
        Map(cell, np.zeros((1, 3)), [6], excluded=[0])
    with pytest.raises(ValueError, match="two atoms at one place"):
        Map(cell, np.zeros((2, 3)), [6, 6], workers=1).cavities(0.25, spacing=1.0)
