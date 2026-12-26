"""Native cavity geometry against the unchanged Python scientific oracle."""

from pathlib import Path

import ase.io
import numpy as np
import pytest

from cavitas.cavity.engine import Map, batch
from cavitas.cavity.engine.geometry import neighbour_triangles, shortest_in_hull
from cavitas.cavity.engine.native import kernels, worker_count


@pytest.fixture
def compiled(monkeypatch):
    monkeypatch.delenv("CAVITAS_CAVITY_BACKEND", raising=False)
    kernel = kernels(2)
    if kernel is None:
        pytest.skip("build cavitas-native with the cavity kernels first")
    return kernel


def test_native_gradient_matches_oracle_for_random_and_degenerate_hulls(compiled):
    rng = np.random.default_rng(419)
    vectors = rng.normal(size=(4096, 6, 3))
    vectors /= np.linalg.norm(vectors, axis=2, keepdims=True)
    vectors[:256, 1] = vectors[:256, 0]
    vectors[256:512, 1] = -vectors[256:512, 0]
    vectors[512:768, :, 2] = 0
    member = rng.random((len(vectors), 6)) < 0.7
    member[0] = False
    expected = shortest_in_hull(vectors, member)
    actual = compiled.shortest_in_hull(vectors, member)
    np.testing.assert_allclose(actual, expected, atol=1e-10, rtol=1e-10)


def test_native_triangles_match_oracle_including_non_face_three_cliques(compiled):
    rng = np.random.default_rng(512)
    points = rng.normal(size=(80, 3))
    from scipy.spatial import Delaunay

    simplices = Delaunay(points).simplices
    expected = neighbour_triangles(simplices, points)
    actual = neighbour_triangles(simplices, points, compiled)
    assert set(map(tuple, actual)) == set(map(tuple, expected))
    assert len(actual) == len(expected)


@pytest.mark.parametrize("scene", ["mof", "triclinic", "disordered"])
def test_native_full_map_and_regions_match_python_oracle(compiled, monkeypatch, scene):
    atoms = ase.io.read(Path(__file__).resolve().parents[1] / "sample_data/Al_0co2-1.cif")
    if scene == "triclinic":
        atoms.set_cell(atoms.cell.array @ np.array([[1, 0.2, 0.1], [0, 0.9, 0.15], [0, 0, 1.1]]), scale_atoms=True)
    elif scene == "disordered":
        atoms.positions += np.random.default_rng(77).normal(0, 0.04, atoms.positions.shape)
    frame = (atoms.cell.array, atoms.get_scaled_positions(wrap=True), atoms.numbers)
    monkeypatch.setenv("CAVITAS_CAVITY_BACKEND", "python")
    oracle = Map(*frame, workers=1).cavities(0.25, spacing=0.5)
    monkeypatch.delenv("CAVITAS_CAVITY_BACKEND")
    for mode, threads in (("cpu", 1), ("cpu", 2), ("gpu", 2)):
        monkeypatch.setenv("CAVITAS_CAVITY_BACKEND", mode)
        found = Map(*frame, workers=threads).cavities(0.25, spacing=0.5)
        assert len(found.table) == len(oracle.table)
        assert found.space_group == oracle.space_group
        assert [r["label"] for r in found.table] == [r["label"] for r in oracle.table]
        np.testing.assert_allclose([r["widest_clearance_A"] for r in found.table],
                                   [r["widest_clearance_A"] for r in oracle.table], atol=1e-8, rtol=0)
        np.testing.assert_allclose([r["widest_fractional"] for r in found.table],
                                   [r["widest_fractional"] for r in oracle.table], atol=1e-8, rtol=0)
        np.testing.assert_array_equal(found.labels, oracle.labels)
        assert found.windows == oracle.windows


@pytest.mark.parametrize("backend", ["python", "cpu"])
@pytest.mark.parametrize("scene", ["ordered", "triclinic"])
def test_the_last_bit_of_the_coordinates_chooses_neither_a_centre_nor_a_name(compiled, monkeypatch, backend, scene):
    """A symmetric cavity is widest at several points alike; rounding may not pick between them."""
    monkeypatch.setenv("CAVITAS_CAVITY_BACKEND", backend)
    atoms = ase.io.read(Path(__file__).resolve().parents[1] / "sample_data/Al_0co2-1.cif")
    if scene == "triclinic":
        atoms.set_cell(atoms.cell.array @ np.array([[1, 0.2, 0.1], [0, 0.9, 0.15], [0, 0, 1.1]]), scale_atoms=True)
    places = atoms.get_scaled_positions(wrap=True)
    rows = []
    for seed in (None, 0, 1, 2):
        noise = 0 if seed is None else np.random.default_rng(seed).uniform(-1e-13, 1e-13, places.shape)
        table = Map(atoms.cell.array, (places + noise) % 1, atoms.numbers, workers=1).cavities(0.25, spacing=0.5).table
        rows.append(sorted((row["label"], row["id"], *row["widest_fractional"]) for row in table))
    for again in rows[1:]:
        assert [row[:2] for row in again] == [row[:2] for row in rows[0]]
        apart = np.array([row[2:] for row in again]) - np.array([row[2:] for row in rows[0]])
        assert np.abs((apart + 0.5) % 1 - 0.5).max() < 2e-3


def test_gpu_triangles_are_exact_or_fall_back_with_a_reason(compiled, monkeypatch):
    from scipy.spatial import Delaunay

    points = np.random.default_rng(718).normal(size=(200, 3))
    simplices = Delaunay(points).simplices
    monkeypatch.setenv("CAVITAS_CAVITY_BACKEND", "cpu")
    cpu = compiled.neighbour_triangles(np.asarray(simplices, np.int64), points)
    monkeypatch.setenv("CAVITAS_CAVITY_BACKEND", "gpu")
    gpu = compiled.neighbour_triangles(np.asarray(simplices, np.int64), points)
    np.testing.assert_array_equal(cpu, gpu)
    assert compiled.triangle_backend.startswith(("gpu:", "cpu:"))
    print("triangle backend:", compiled.triangle_backend)


def test_batch_matches_serial_and_keeps_frame_errors_in_place(compiled):
    atoms = ase.io.read(Path(__file__).resolve().parents[1] / "sample_data/Al_0co2-1.cif")
    frame = (atoms.cell.array, atoms.get_scaled_positions(wrap=True), atoms.numbers)
    bad = (atoms.cell.array, frame[1], np.full(len(atoms), 0))
    serial = Map(*frame, workers=1).cavities(0.25, spacing=0.5)
    results = batch([frame, bad, frame], 0.25, spacing=0.5, processes=2)
    assert isinstance(results[1], Exception)
    for index in (0, 2):
        assert results[index].table == serial.table
        np.testing.assert_array_equal(results[index].labels, serial.labels)


def test_missing_and_disabled_native_kernel_use_the_python_path(monkeypatch):
    from cavitas.cavity.engine import native

    def missing(_name):
        raise ImportError("not installed")

    monkeypatch.setattr(native.importlib, "import_module", missing)
    assert kernels(1) is None
    monkeypatch.setenv("CAVITAS_CAVITY_BACKEND", "python")
    assert kernels(1) is None


def test_worker_budget_respects_scheduler_and_automatic_cap(monkeypatch):
    monkeypatch.setenv("NCPUS", "2")
    assert worker_count() <= 2
    assert worker_count(3) == 3
    with pytest.raises(ValueError, match="workers"):
        worker_count(0)


def test_contracted_walker_graph_preserves_original_component_order():
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    from scipy.spatial import cKDTree
    from cavitas.cavity.engine.geometry import SHIFTS
    from cavitas.cavity.engine.widest import walker_components

    cell = np.array([[10., 0, 0], [2., 9., 0], [1., 0.5, 8.]])
    rng = np.random.default_rng(812)
    points = np.vstack([rng.random((80, 3)), [[0.001, 0.5, 0.5], [0.999, 0.5, 0.5]]]) @ cell
    points = points[rng.integers(0, len(points), size=1000)]
    copies = (points[None] + SHIFTS[:, None] @ cell).reshape(-1, 3)
    pairs = cKDTree(copies).query_ball_point(points, 0.05)
    source = np.repeat(np.arange(len(points)), [len(p) for p in pairs])
    target = np.concatenate(pairs).astype(int) % len(points)
    graph = coo_matrix((np.ones(len(source)), (source, target)), shape=(len(points), len(points)))
    oracle = connected_components(graph, directed=False)[1]
    np.testing.assert_array_equal(walker_components(points, cell, 0.05, 2), oracle)


def test_chunked_clearance_and_gradient_are_identical(compiled, monkeypatch):
    from cavitas.cavity.engine import geometry

    rng = np.random.default_rng(92)
    atoms = rng.normal(size=(100, 3))
    points = rng.normal(size=(128, 3))
    sizes = rng.uniform(1, 2, size=100)
    clearance = geometry.Clearance(atoms, sizes, workers=1)
    tie = np.full(len(points), 0.05)
    expected = clearance(points)
    expected_height, expected_gradient = clearance.uphill(points, tie)
    monkeypatch.setattr(geometry, "QUERY_CHUNK", 17)
    np.testing.assert_array_equal(clearance(points), expected)
    height, gradient = clearance.uphill(points, tie)
    np.testing.assert_array_equal(height, expected_height)
    np.testing.assert_array_equal(gradient, expected_gradient)


def test_cached_ascent_is_bit_identical_and_queries_fewer_neighbours(compiled):
    from cavitas.cavity.engine.ascent import ascend_cached
    from cavitas.cavity.engine.geometry import Clearance, _ascend_python, periodic_copies

    atoms = ase.io.read(Path(__file__).resolve().parents[1] / "sample_data/Al_0co2-1.cif")
    from ase.data.vdw_alvarez import vdw_radii

    positions, owner = periodic_copies(atoms.get_scaled_positions(), atoms.cell.array, 10)
    clearance = Clearance(positions, vdw_radii[atoms.numbers][owner], workers=1)
    points = np.random.default_rng(181).random((128, 3)) @ atoms.cell.array
    counts = []
    query = clearance.query

    def counted(points, k):
        counts.append(len(points))
        return query(points, k)

    clearance.query = counted
    expected = _ascend_python(clearance, points, rounds=80)
    previous = sum(counts)
    counts.clear()
    found = ascend_cached(clearance, points, rounds=80)
    np.testing.assert_array_equal(found, expected)
    assert sum(counts) < previous


def test_p1_certificate_matches_full_spglib_and_never_rejects_a_crystal():
    import spglib
    from cavitas.cavity.engine.spacegroup import p1_dataset

    rng = np.random.default_rng(414)
    certified = 0
    for _ in range(20):
        cell = np.diag(rng.uniform(8, 30, 3)) + rng.uniform(-1, 1, (3, 3))
        frac, numbers = rng.random((50, 3)), rng.integers(1, 5, 50)
        found = p1_dataset(cell, frac, numbers, 0.1, 1)
        oracle = spglib.get_symmetry_dataset((cell, frac, numbers), symprec=0.1)
        if found is not None:
            certified += 1
            assert found.number == oracle.number == 1
            np.testing.assert_allclose(found.transformation_matrix, oracle.transformation_matrix, atol=1e-12)
            np.testing.assert_allclose(found.origin_shift, oracle.origin_shift, atol=1e-12)
            np.testing.assert_allclose(found.std_positions, oracle.std_positions, atol=1e-12)
    assert certified > 0
    atoms = ase.io.read(Path(__file__).resolve().parents[1] / "sample_data/Al_0co2-1.cif")
    for amount in (0, 0.001, 0.01, 0.03, 0.08):
        moved = atoms.copy()
        moved.positions += rng.normal(0, amount, moved.positions.shape)
        frame = (moved.cell.array, moved.get_scaled_positions(wrap=True), moved.numbers)
        found = p1_dataset(*frame, 0.1, 1)
        oracle = spglib.get_symmetry_dataset(frame, symprec=0.1)
        if found is not None:
            assert oracle.number == 1
        if oracle.number != 1:
            assert found is None


def test_hall_database_has_the_same_standard_operations():
    import spglib
    from ase.build import bulk

    atoms = ase.io.read(Path(__file__).resolve().parents[1] / "sample_data/Al_0co2-1.cif")
    for scene in (atoms, bulk("Cu", "fcc", a=3.6), bulk("C", "diamond", a=3.57)):
        data = spglib.get_symmetry_dataset((scene.cell.array, scene.get_scaled_positions(), scene.numbers), symprec=0.1)
        oracle = spglib.get_symmetry((data.std_lattice, data.std_positions, data.std_types), symprec=0.1)
        found = spglib.get_symmetry_from_database(data.hall_number)

        def keys(group):
            return sorted((tuple(r.ravel()), tuple(np.round(t % 1, 8) % 1))
                          for r, t in zip(group["rotations"], group["translations"]))

        assert keys(found) == keys(oracle)


def test_range_maximum_snap_matches_sorted_ball_query_including_ties(compiled):
    from scipy.spatial import cKDTree

    rng = np.random.default_rng(885)
    centres = rng.normal(size=(1000, 3))
    centres[:6] = np.vstack([np.eye(3), -np.eye(3)]) * 0.1
    centres[6:20] = centres[0]
    heights = rng.integers(0, 10, len(centres)).astype(float)
    points = np.vstack([np.zeros((1, 3)), rng.normal(size=(1000, 3))])
    close = cKDTree(centres).query_ball_point(points, 0.1)
    expected = [row[int(np.argmax(heights[row]))] if row else -1 for row in close]
    np.testing.assert_array_equal(compiled.highest_spheres(points, centres, heights, 0.1), expected)
    np.testing.assert_array_equal(compiled.highest_spheres(points, np.empty((0, 3)), np.empty(0), 0.1), -1)


def test_marker_nearest_sites_match_full_minimum_image_search_with_ties_and_fallback():
    from types import SimpleNamespace
    from pymatgen.core import Lattice
    from scipy.spatial import cKDTree
    from cavitas.cavity.engine.geometry import periodic_copies
    from cavitas.cavity.nearest import nearest_sites

    rng = np.random.default_rng(771)
    cases = [(Lattice([[10., 0, 0], [2., 9., 0], [1., 0.5, 8.]]), rng.random((200, 3)),
              rng.random((100, 3))),
             (Lattice.cubic(1000), np.array([[0., 0, 0], [0.5, 0, 0]]),
              np.array([[0.25, 0, 0], [0.001, 0, 0], [0.99, 0, 0]]))]
    for lattice, frac, centres in cases:
        positions, owner = periodic_copies(frac, lattice.matrix, 10)
        kept = np.arange(len(frac)) * 2 + 3
        space = SimpleNamespace(copy_atom=owner, workers=1, policy=SimpleNamespace(margin_A=10),
                                clearance=SimpleNamespace(kernels=object(), tree=cKDTree(positions)))
        expected = [int(kept[np.argmin(lattice.get_all_distances(c[None], frac)[0])]) for c in centres]
        assert nearest_sites(lattice, frac, centres, kept, space) == expected
        assert nearest_sites(lattice, frac, [], kept, space) == []


@pytest.mark.heavy
@pytest.mark.parametrize("repeat", [2, 3])
def test_exact_repeat_gives_spglibs_dataset_and_the_same_cavities(compiled, repeat):
    import spglib
    from cavitas.cavity.engine.repetition import repeated_dataset

    atoms = ase.io.read(Path(__file__).resolve().parents[1] / "sample_data/Al_0co2-1.cif").repeat((repeat,) * 3)
    frame = (atoms.cell.array, atoms.get_scaled_positions(wrap=True), atoms.numbers)
    full = spglib.get_symmetry_dataset(frame, symprec=0.1)
    reduced = repeated_dataset(*frame, 0.1)
    assert reduced is not None
    assert reduced.number == full.number
    np.testing.assert_allclose(reduced.transformation_matrix, full.transformation_matrix, atol=1e-12)
    np.testing.assert_allclose(reduced.origin_shift, full.origin_shift, atol=1e-12)
    space = Map(*frame, workers=2)
    native = space.clearance.kernels
    space.clearance.kernels = None
    oracle = space.cavities(0.25, spacing=0.5)
    space.clearance.kernels = native
    for key in ("_standard", "_operations", "_symmetry"):
        setattr(space, key, None)
    found = space.cavities(0.25, spacing=0.5)
    assert found.table == oracle.table
    assert found.windows == oracle.windows
    assert found.symmetry_conflicts == oracle.symmetry_conflicts
    np.testing.assert_array_equal(found.labels, oracle.labels)
    assert space._symmetry_mode == "exact-repeat"


def test_exact_repeat_certificate_rejects_inexact_replicas():
    from cavitas.cavity.engine.repetition import repeated_dataset

    atoms = ase.io.read(Path(__file__).resolve().parents[1] / "sample_data/Al_0co2-1.cif").repeat((2, 2, 2))
    atoms.positions[0, 0] += 1e-5
    assert repeated_dataset(atoms.cell.array, atoms.get_scaled_positions(wrap=True), atoms.numbers, 0.1) is None


@pytest.mark.parametrize("shape", [(4, 5, 3), (4, 6, 2)])
def test_native_gradient_rejects_invalid_shapes(compiled, shape):
    with pytest.raises(ValueError, match="vectors"):
        compiled.shortest_in_hull(np.zeros(shape), np.ones(shape[:2], bool))
