"""Chunks keep ordering, isolate frame errors, and cancel queued work as a unit."""
from concurrent.futures import ThreadPoolExecutor
import itertools
import threading
import pytest

from cavitas.cavity.engine.stopping import checkpoint
from cavitas.studio import frame_workers


def run_chunk(tasks, flag):
    return [frame_workers._invoke(task, flag) for task in tasks]


def make_pool(monkeypatch, chunk=None):
    pool = frame_workers.FrameWorkers.__new__(frame_workers.FrameWorkers)
    pool._pool = ThreadPoolExecutor(1)
    pool._workers = 1
    pool._stops = [0] * frame_workers.FLAGS
    pool._flags = itertools.count()
    monkeypatch.setattr(frame_workers, '_stops', pool._stops)
    monkeypatch.setattr(frame_workers, '_chunk', chunk or run_chunk)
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
    def chunk(tasks, flag):
        calls.append(tasks)
        began.set()
        assert release.wait(5)
        return run_chunk(tasks, flag)
    pool = make_pool(monkeypatch, chunk)
    try:
        futures = pool.submit_many((divmod, (index, 3)) for index in range(16))
        assert began.wait(5)
        for future in futures[4:]:
            assert future.cancel()
        release.set()
        assert [future.result(timeout=5) for future in futures[:4]] == [divmod(i, 3) for i in range(4)]
        assert all(future.cancelled() for future in futures[4:])
        assert len(calls) == 1
    finally:
        release.set()
        pool.shutdown()


began, stopped = threading.Event(), threading.Event()


def search_for_ever():
    began.set()
    try:
        while True:
            checkpoint()
    finally:
        stopped.set()


def test_a_running_chunk_nobody_waits_for_stops_at_its_next_checkpoint(monkeypatch):
    pool = make_pool(monkeypatch)
    try:
        frame, = pool.submit_many([(search_for_ever, ())])
        assert began.wait(5)
        assert frame.cancel()
        assert stopped.wait(5)
        assert pool.submit_many([(divmod, (7, 3))])[0].result(timeout=5) == (2, 1)
    finally:
        pool._stops[:] = [1] * len(pool._stops)
        pool.shutdown()


def test_unpicklable_search_requests_the_existing_thread_fallback(monkeypatch):
    from concurrent.futures.process import BrokenProcessPool
    pool = make_pool(monkeypatch)
    try:
        with pytest.raises(BrokenProcessPool):
            pool.map(lambda a: a, [1])
    finally:
        pool.shutdown()


@pytest.mark.heavy
def test_every_worker_is_used_and_a_frame_that_nobody_waits_for_stops():
    pool = frame_workers.FrameWorkers(2)
    try:
        assert len(set(pool.map(eval, ["__import__('time').sleep(0.05) or __import__('os').getpid()"] * 40))) == 2
        endless = pool.submit_many([(search_for_ever, ())] * 2)
        for frame in endless:
            frame.cancel()
        assert pool.map(divmod, [7, 8], [3, 3]) == [(2, 1), (2, 2)]
    finally:
        pool.shutdown()
