"""A script's frame searches run in a helper interpreter's process pool."""

import time
from concurrent.futures.process import BrokenProcessPool

import pytest

from cavitas.agent.cli import _alive
from cavitas.studio import cavity_track
from cavitas.studio.frame_pool import FramePool

pytestmark = pytest.mark.heavy


@pytest.fixture
def pool():
    started = FramePool(2)
    yield started
    started.shutdown()


def test_the_pool_maps_in_order(pool):
    assert pool.map(divmod, [7, 9], [2, 4]) == [(3, 1), (2, 1)]
    assert pool.map(divmod, [], []) == []


def test_a_search_error_is_raised_and_the_pool_keeps_serving(pool):
    with pytest.raises(ZeroDivisionError):
        pool.map(divmod, [1], [0])
    assert pool.map(divmod, [5], [3]) == [(1, 2)]


def test_work_the_helper_cannot_load_is_a_broken_pool(pool):
    with pytest.raises(BrokenProcessPool):
        pool.map(lambda x: x, [1])
    assert pool.map(divmod, [5], [3]) == [(1, 2)]


def test_search_frames_falls_back_to_threads(monkeypatch):
    def only_here(x, y):
        return x + y

    monkeypatch.setattr(cavity_track, "_pool", FramePool(2))
    with pytest.warns(RuntimeWarning, match="fell back to threads"):
        assert cavity_track.search_frames(only_here, [8], [3]) == [11]
    assert type(cavity_track._pool).__name__ == "ThreadPoolExecutor"


def test_no_worker_outlives_a_killed_helper(pool):
    workers = set(pool.map(eval, ["__import__('os').getpid()"] * 8))
    assert workers
    pool._helper.kill()
    pool._helper.wait()
    deadline = time.monotonic() + 10
    while any(_alive(worker) for worker in workers) and time.monotonic() < deadline:
        time.sleep(0.2)
    assert not any(_alive(worker) for worker in workers)
    with pytest.raises(BrokenProcessPool):
        pool.map(divmod, [1], [1])
