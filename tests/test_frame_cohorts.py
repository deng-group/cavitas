"""Native chunks keep ordering, isolate frame errors, and cancel queued work as a unit."""
from concurrent.futures import ThreadPoolExecutor
import threading
import pytest

from cavitas.studio import frame_cohorts


def make_pool(monkeypatch, chunk=None):
    pool = frame_cohorts.FrameCohorts.__new__(frame_cohorts.FrameCohorts)
    pool._pool = ThreadPoolExecutor(1)
    monkeypatch.setattr(frame_cohorts, '_chunk', chunk or (lambda tasks: [frame_cohorts._invoke(t) for t in tasks]))
    return pool


def test_chunks_keep_errors_at_their_frame_and_results_in_order(monkeypatch):
    pool = make_pool(monkeypatch)
    try:
        futures = pool.submit_many((divmod, (index, 0 if index == 9 else 3)) for index in range(19))
        for index, future in enumerate(futures):
            if index == 9:
                with pytest.raises(ZeroDivisionError):
                    future.result(timeout=5)
            else:
                assert future.result(timeout=5) == divmod(index, 3)
    finally:
        pool.shutdown()


def test_cancelled_chunk_never_runs_and_running_chunk_can_finish(monkeypatch):
    began, release = threading.Event(), threading.Event()
    calls = []
    def chunk(tasks):
        calls.append(tasks)
        began.set()
        assert release.wait(5)
        return [frame_cohorts._invoke(t) for t in tasks]
    pool = make_pool(monkeypatch, chunk)
    try:
        futures = pool.submit_many((divmod, (index, 3)) for index in range(16))
        assert began.wait(5)
        for future in futures[8:]:
            assert future.cancel()
        release.set()
        assert [future.result(timeout=5) for future in futures[:8]] == [divmod(i, 3) for i in range(8)]
        assert all(future.cancelled() for future in futures[8:])
        assert len(calls) == 1
    finally:
        release.set()
        pool.shutdown()


def test_unpicklable_search_requests_the_existing_thread_fallback(monkeypatch):
    from concurrent.futures.process import BrokenProcessPool
    pool = make_pool(monkeypatch)
    try:
        with pytest.raises(BrokenProcessPool):
            pool.map(lambda a: a, [1])
    finally:
        pool.shutdown()
