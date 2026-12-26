"""Exact frame-local queries, certified walker caching, and a shared native budget."""
import numpy as np
import pytest
from scipy.spatial import cKDTree

from cavitas.cavity.engine import geometry, native


@pytest.fixture
def kernel(monkeypatch):
    monkeypatch.delenv('CAVITAS_CAVITY_BACKEND', raising=False)
    result = native.kernels(2)
    if result is None or not hasattr(result, 'frames'):
        pytest.skip('requires the native frame API')
    return result


def test_mixed_frame_queries_and_distinct_cells(kernel):
    rng = np.random.default_rng(661)
    engine = kernel.frames()
    scenes = []
    for count, scale in [(27, 3.), (270, 10.), (777, 30.)]:
        positions = rng.uniform(-scale, scale, (count, 3))
        radii = rng.uniform(.3, 3., count)
        index = engine.add(positions, radii)
        scenes.append((index, positions, radii))
    ids = rng.integers(0, 3, 3000, dtype=np.int64)
    points = rng.uniform(-50, 50, (len(ids), 3))
    for k in (6, 24):
        distances, indices, tied = engine.query(ids, points, k)
        assert not tied.any()
        for index, positions, _ in scenes:
            rows = ids == index
            expected = cKDTree(positions).query(points[rows], k=k)
            np.testing.assert_array_equal(indices[rows], expected[1])
            np.testing.assert_allclose(distances[rows], expected[0], rtol=0, atol=1e-13)
    actual, tied = engine.clearance(ids, points)
    for index, positions, radii in scenes:
        rows = ids == index
        oracle = geometry.Clearance(positions, radii, workers=1)
        np.testing.assert_allclose(actual[rows], oracle._oracle_clearance(points[rows]), rtol=0, atol=1e-13)
    engine.remove(1)
    with pytest.raises(ValueError, match='frame'):
        engine.clearance(np.array([1], dtype=np.int64), np.zeros((1, 3)))


def test_distance_ties_and_six_to_twenty_four_rule_use_scipy(kernel):
    rng = np.random.default_rng(618)
    positions = rng.normal(size=(100, 3))
    positions[:30] = np.tile([[1., 0., 0.], [-1., 0., 0.]], (15, 1))
    radii = rng.uniform(.5, 2.5, len(positions))
    points = np.vstack([np.zeros((1, 3)), positions[:30], rng.normal(size=(100, 3))])
    clearance = geometry.Clearance(positions, radii, workers=2)
    for k in (6, 24):
        expected = clearance._oracle_query(points, k)
        actual = clearance.query(points, k)
        np.testing.assert_array_equal(actual[1], expected[1])
        np.testing.assert_allclose(actual[0], expected[0], atol=1e-14, rtol=0)
    np.testing.assert_allclose(clearance(points), clearance._oracle_clearance(points), atol=1e-14, rtol=0)
    # An enormous radius beyond the 24 nearest must NOT silently turn this into an all-atom surface search.
    positions = np.column_stack([np.arange(1., 51.), np.zeros((50, 2))])
    radii = np.ones(50)
    radii[30] = 1000.
    clearance = geometry.Clearance(positions, radii, workers=1)
    assert clearance(np.zeros((1, 3)))[0] == 0.


def test_native_walkers_match_cached_steps_and_tie_retries(kernel):
    from cavitas.cavity.engine.ascent import ascend_cached
    rng = np.random.default_rng(817)
    positions = rng.normal(size=(270, 3))*6
    radii = rng.uniform(1., 2., len(positions))
    clearance = geometry.Clearance(positions, radii, workers=2)
    points = rng.normal(size=(256, 3))*3
    for rounds in (1, 8, 80, 300):
        expected = ascend_cached(clearance, points, rounds=rounds)
        actual = geometry.ascend(clearance, points, rounds=rounds)
        np.testing.assert_allclose(actual, expected, atol=1e-12, rtol=0)


def test_cohort_shares_native_collection_and_bounds_other_queries(kernel):
    import threading
    barrier = threading.Barrier(2)
    rng = np.random.default_rng(84)
    points = rng.normal(size=(100, 3))
    def task(_):
        clearance = geometry.Clearance(points, np.ones(100))
        barrier.wait(timeout=10)
        return clearance, native.worker_count(), clearance(np.zeros((1, 3)))
    with native.FrameThreads(2) as pool:
        first, second = pool.map(task, range(2))
    assert first[0].frames is second[0].frames
    assert first[0].frame_id != second[0].frame_id
    assert first[0].kernels is second[0].kernels
    assert first[1] == second[1] == 1
    np.testing.assert_array_equal(first[2], second[2])
    assert native._cohort.get() is None


def test_old_extension_and_disabled_backend_keep_oracle(monkeypatch):
    from types import SimpleNamespace
    monkeypatch.setattr(native.importlib, 'import_module', lambda _: SimpleNamespace(geometry=SimpleNamespace(CavityKernels=lambda n: object())))
    assert native.frame_engine(native.kernels(1)) is None
    assert not native.frame_threads_available()
    monkeypatch.setenv('CAVITAS_CAVITY_BACKEND', 'python')
    assert native.kernels(1) is None


def test_an_extension_without_cavity_kernels_is_named_once(monkeypatch):
    import warnings
    from types import SimpleNamespace
    monkeypatch.delenv('CAVITAS_CAVITY_BACKEND', raising=False)
    monkeypatch.setattr(native, '_told', False)
    monkeypatch.setattr(native.importlib, 'import_module', lambda _: SimpleNamespace(geometry=SimpleNamespace()))
    with pytest.warns(RuntimeWarning, match='too old to hold the cavity kernels'):
        assert native.kernels(1) is None
    with warnings.catch_warnings():
        warnings.simplefilter('error')
        assert native.kernels(1) is None


def test_invalid_native_inputs_are_exceptions(kernel):
    engine = kernel.frames()
    with pytest.raises(ValueError):
        engine.add(np.zeros((24, 3)), np.ones(24))
    with pytest.raises(ValueError):
        engine.add(np.full((30, 3), np.nan), np.ones(30))
    index = engine.add(np.zeros((30, 3)), np.ones(30))
    ids = np.full(2, index, dtype=np.int64)
    with pytest.raises(ValueError):
        engine.query(ids, np.zeros((2, 3)), 7)
    with pytest.raises(ValueError):
        engine.query(ids, np.zeros((3, 3)), 6)
    with pytest.raises(ValueError):
        engine.clearance(ids, np.full((2, 3), np.nan))


def test_completed_maps_release_native_slots(kernel):
    import gc
    from cavitas.cavity.engine.native import _cohort
    engine = kernel.frames()
    token = _cohort.set((kernel, engine))
    try:
        rng = np.random.default_rng(55)
        points = rng.normal(size=(200, 3))
        for _ in range(10):
            clearance = geometry.Clearance(points, np.ones(200), workers=1)
            assert engine.frame_count == 1
            del clearance
            gc.collect()
            assert engine.frame_count == 0
        assert engine.threads == 2
    finally:
        _cohort.reset(token)


def test_sparse_copied_box_uses_tree_without_empty_cell_scanning(kernel):
    points = np.column_stack([np.arange(100.) * 1e6, np.zeros((100, 2))])
    clearance = geometry.Clearance(points, np.ones(100), workers=1)
    assert clearance.frames is None
    np.testing.assert_array_equal(clearance(np.zeros((1, 3))), [-1.])


def test_near_ties_are_refined_even_when_squared_distances_are_not_equal(kernel):
    # Actual tangent-sphere query from md_N10. The last two neighbours differ by an ULP
    # under strict arithmetic but can tie in scipy's contracted multiply/add implementation.
    point = np.array([[17.455485037850014, 4.839729599390876, 17.488050264130234]])
    atoms = np.array([
        [19.620071494728418, 4.4603914454928635, 17.008187012923685],
        [16.706587474103383, 7.07047195769041, 18.195676978691242],
        [16.530414100692816, 2.977548974999767, 16.178729187912758],
        [16.847146209912985, 5.402240361754878, 14.925920191487448],
        [15.840159265977043, 2.680085103079783, 17.08278886052522],
        [16.361846786682833, 6.631183730192781, 19.229379060708435],
    ])
    padding = point + np.random.default_rng(741).uniform(8, 10, (30, 3))
    atoms = np.concatenate([atoms, padding])
    clearance = geometry.Clearance(atoms, np.ones(len(atoms)), workers=1)
    _, _, ambiguous = clearance.frames.query(np.array([clearance.frame_id], np.int64), point, 6)
    assert ambiguous[0]
    for k in (6, 24):
        actual = clearance.query(point, k)
        expected = clearance._oracle_query(point, k)
        np.testing.assert_array_equal(actual[1], expected[1])
        np.testing.assert_array_equal(actual[0], expected[0])


def test_legacy_backend_disables_frame_api_but_keeps_existing_kernels(kernel, monkeypatch):
    monkeypatch.setenv('CAVITAS_CAVITY_BACKEND', 'legacy')
    assert native.kernels(1) is not None
    assert native.frame_engine(kernel) is None
    assert not native.frame_threads_available()


def test_coherent_query_runs_keep_exact_samples_and_bounded_chunks(kernel, monkeypatch):
    rng = np.random.default_rng(191)
    atoms = rng.uniform(-10, 10, (270, 3))
    clearance = geometry.Clearance(atoms, rng.uniform(1, 2, len(atoms)), workers=2)
    counts = np.array([1, 501, 3, 90, 1201], dtype=np.int64)
    starts = rng.normal(size=(len(counts), 3))
    ends = rng.normal(size=(len(counts), 3)) * 5
    points = np.concatenate([np.linspace(a, b, n) for a, b, n in zip(starts, ends, counts)])
    expected = clearance._oracle_clearance(points)
    actual = clearance.lines(points, counts)
    np.testing.assert_allclose(actual, expected, rtol=0, atol=1e-13)
    monkeypatch.setattr(geometry, 'QUERY_CHUNK', 91)
    np.testing.assert_allclose(clearance.lines(points, counts), expected, rtol=0, atol=1e-13)
    assert clearance.lines(np.empty((0, 3)), np.empty(0, dtype=np.int64)).shape == (0,)
    ids = np.full(len(points), clearance.frame_id, np.int64)
    with pytest.raises(ValueError, match='sum'):
        clearance.frames.clearance_runs(ids, points, counts[:-1])
    with pytest.raises(ValueError, match='positive'):
        clearance.frames.clearance_runs(ids, points, np.array([0], np.int64))


def test_line_minimum_reduction_keeps_last_equal_minimum():
    values = np.array([3., 1., 1., 2., 7., -2., 4., -2., 9.])
    counts = np.array([4, 1, 4])
    line = np.repeat(np.arange(len(counts)), counts)
    expected = np.full(len(counts), -1)
    for k in np.argsort(-values, kind='stable'):
        expected[line[k]] = k
    starts = np.r_[0, np.cumsum(counts[:-1])]
    low = np.minimum.reduceat(values, starts)
    actual = np.maximum.reduceat(np.where(values == low[line], np.arange(len(values)), -1), starts)
    np.testing.assert_array_equal(actual, expected)


def test_seeded_ascent_uses_original_neighbours_without_moving_the_start(kernel):
    from cavitas.cavity.engine.ascent import ascend_cached
    from copy import copy
    rng = np.random.default_rng(887)
    positions = rng.uniform(-8, 8, (300, 3))
    # Coincident atoms force ambiguity in the raw native nearest-neighbour order.
    positions[1:6] = positions[0]
    clearance = geometry.Clearance(positions, np.ones(len(positions)), workers=2)
    oracle = copy(clearance)
    oracle.frames = None
    points = rng.uniform(-4, 4, (100, 3))
    for rounds in (0, 1, 30, 100):
        expected = ascend_cached(oracle, points, rounds=rounds)
        actual = geometry.ascend(clearance, points, rounds=rounds)
        np.testing.assert_allclose(actual, expected, atol=1e-11, rtol=0)
    surface, index = oracle.neighbour_surfaces(points)
    ids = np.full(len(points), clearance.frame_id, np.int64)
    with pytest.raises(ValueError, match='seed'):
        clearance.frames.ascend_seeded(ids, points, surface[:, :5], index, .1, .002, .02, 300)
    bad = index.copy()
    bad[0, 0] = len(positions)
    with pytest.raises(ValueError, match='seed'):
        clearance.frames.ascend_seeded(ids, points, surface, bad, .1, .002, .02, 300)
