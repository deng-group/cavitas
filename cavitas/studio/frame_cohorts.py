"""A few spawned interpreters, each pipelining frames through a shared native pool.

On the eight-core M1, two four-thread native pools avoid serialising every frame's Python graph and
region work under one GIL. Each submitted chunk contains independent frames, with two maps in flight
per interpreter. This is also bounded in memory: completed maps release their native frame slots.
"""
from __future__ import annotations

import multiprocessing
import os
import pickle
from concurrent.futures import Future, ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from typing import Any

_frames: Any = None


def _start(parent: int, workers: int) -> None:
    from .frame_pool import frame_worker
    from ..cavity.engine.native import FrameThreads

    frame_worker(parent)
    os.environ['NCPUS'] = str(workers)
    global _frames
    _frames = FrameThreads(workers, pipelines=2)


def _invoke(task: tuple[Any, tuple[Any, ...]]) -> tuple[bool, Any]:
    function, arguments = task
    try:
        return True, function(*arguments)
    except Exception as error:  # a failed frame must not discard the other frames in its chunk
        return False, error


def _chunk(tasks: list[tuple[Any, tuple[Any, ...]]]) -> list[tuple[bool, Any]]:
    return list(_frames.map(_invoke, tasks))


class FrameCohorts:
    """Session pool with per-frame futures and explicit chunks, never timer-based coalescing.

    ``submit_many`` receives all of a run's ready work, so its last, short chunk starts immediately too.
    Pending chunks can be cancelled when the run closes. A running chunk completes independently.
    """
    def __init__(self, workers: int):
        self._pool = ProcessPoolExecutor(
            2, mp_context=multiprocessing.get_context('spawn'), initializer=_start,
            initargs=(os.getpid(), max(1, workers // 2)),
        )

    def submit(self, function, /, *arguments, **keywords):
        # Used by the resident process to warm its workers. Frame work uses submit_many.
        return self._pool.submit(function, *arguments, **keywords)

    def submit_many(self, tasks):
        tasks = list(tasks)
        try:
            pickle.dumps(tasks)
        except Exception as error:
            raise BrokenProcessPool(f'the native frame cohort cannot load this search ({error!r})') from error
        results = []
        for start in range(0, len(tasks), 8):
            chunk = tasks[start:start + 8]
            frames = [Future() for _ in chunk]
            submitted = self._pool.submit(_chunk, chunk)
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

            def cancel_chunk(_result, frames=frames, submitted=submitted):
                if all(frame.cancelled() for frame in frames):
                    submitted.cancel()

            for frame in frames:
                frame.add_done_callback(cancel_chunk)
            submitted.add_done_callback(distribute)
        return results

    def map(self, function, *iterables):
        futures = self.submit_many((function, arguments) for arguments in zip(*iterables))
        return [future.result() for future in futures]

    def shutdown(self, wait=True, **kwargs):
        self._pool.shutdown(wait=wait, **kwargs)
