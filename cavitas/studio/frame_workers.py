"""Spawned interpreters that search a run's frames, one frame at a time each, for a session or the app.

A frame's search is many short numpy steps, which hold Python's lock between them, so frames share processes and not
threads. Work is handed over a few frames at a time, each frame with a future of its own, and a piece of work nobody
waits for any more is not started, or stops at its searches' next checkpoint.
"""
from __future__ import annotations

import itertools
import multiprocessing
import os
import pickle
from concurrent.futures import Future, ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from typing import Any

#: One flag a chunk, shared with the session's process, which raises it to stop a chunk already running.
_stops: Any = None
#: How many chunks have a flag of their own: far more than are ever in flight at once.
FLAGS = 4096


class Stopped(Exception):
    """Nobody waits for this chunk any more."""


def _start(parent: int, stops: Any) -> None:
    from .frame_pool import frame_worker

    frame_worker(parent)
    global _stops
    _stops = stops


def _invoke(task: tuple[Any, tuple[Any, ...]], flag: int) -> tuple[bool, Any]:
    from ..cavity.engine.stopping import stoppable

    def check() -> None:
        if _stops[flag]:
            raise Stopped

    function, arguments = task
    try:
        with stoppable(check):
            check()
            return True, function(*arguments)
    except Exception as error:  # a failed frame must not discard the other frames in its chunk
        return False, error


def _chunk(tasks: list[tuple[Any, tuple[Any, ...]]], flag: int) -> list[tuple[bool, Any]]:
    return [_invoke(task, flag) for task in tasks]


class FrameWorkers:
    """Session pool with per-frame futures and explicit chunks, never timer-based coalescing.

    ``submit_many`` receives all of a run's ready work, and hands it over in chunks of at most eight frames, fewer
    where eight would leave workers idle at the end.
    A chunk whose frames are all cancelled is not started, or stops at its searches' next checkpoint.
    """
    def __init__(self, workers: int):
        spawn = multiprocessing.get_context('spawn')
        self._workers = workers
        self._stops = spawn.RawArray('b', FLAGS)
        self._flags = itertools.count()
        self._pool = ProcessPoolExecutor(
            workers, mp_context=spawn, initializer=_start, initargs=(os.getpid(), self._stops),
        )

    def submit(self, function, /, *arguments, **keywords):
        # Used by the resident process to warm its workers. Frame work uses submit_many.
        return self._pool.submit(function, *arguments, **keywords)

    def submit_many(self, tasks):
        tasks = list(tasks)
        try:
            pickle.dumps(tasks)
        except Exception as error:
            raise BrokenProcessPool(f'the frame workers cannot load this search ({error!r})') from error
        results = []
        size = min(8, max(1, len(tasks) // (4 * self._workers)))
        for start in range(0, len(tasks), size):
            chunk = tasks[start:start + size]
            frames = [Future() for _ in chunk]
            flag = next(self._flags) % FLAGS
            self._stops[flag] = 0
            submitted = self._pool.submit(_chunk, chunk, flag)
            results.extend(frames)

            def distribute(result, frames=frames):
                try:
                    answers = result.result()
                except Exception as error:
                    answers = [(False, error)] * len(frames)
                for frame, (ok, answer) in zip(frames, answers):
                    # Atomically claim the future before setting it; cancellation may run concurrently.
                    if frame.set_running_or_notify_cancel():
                        if ok:
                            frame.set_result(answer)
                        else:
                            frame.set_exception(answer)

            def cancel_chunk(_result, frames=frames, submitted=submitted, flag=flag):
                if all(frame.cancelled() for frame in frames) and not submitted.cancel():
                    self._stops[flag] = 1

            for frame in frames:
                frame.add_done_callback(cancel_chunk)
            submitted.add_done_callback(distribute)
        return results

    def map(self, function, *iterables):
        futures = self.submit_many((function, arguments) for arguments in zip(*iterables))
        return [future.result() for future in futures]

    def shutdown(self, wait=True, **kwargs):
        self._pool.shutdown(wait=wait, **kwargs)
