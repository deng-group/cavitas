"""Cavities of many frames at once: concurrent frame pipelines sharing a native pool and frame collection.

A frame is `(cell, frac, numbers)` or `(cell, frac, numbers, excluded)`. A frame that fails gives its exception in
its place, so one bad frame does not lose the others.
"""

from concurrent.futures import ProcessPoolExecutor
from functools import partial
from multiprocessing import get_context

from .map import Map, Policy
from .view import cavities
from .native import worker_count, FrameThreads, frame_threads_available


def frame_cavities(frame, probe, depth, separation, spacing, policy):
    cell, frac, numbers, *excluded = frame
    try:
        space = Map(cell, frac, numbers, excluded[0] if excluded else (), policy, workers=1)
        return cavities(space, probe, depth, separation, spacing)
    except Exception as error:
        return error


def batch(frames, probe, depth=None, separation=None, spacing=0.3, policy=Policy(), processes=None):
    """The cavities of every frame, in frame order: a `Cavities` per frame, or the exception that frame raised.
    `processes` is the CPU budget (available cores, capped at sixteen by default). With the new native API,
    frames share a Rayon pool in this process. Without it, spawned workers each use one geometry thread."""
    run = partial(frame_cavities, probe=probe, depth=depth, separation=separation, spacing=spacing, policy=policy)
    workers = worker_count(-1) if processes is None else processes
    if frame_threads_available():
        with FrameThreads(workers) as pool:
            return list(pool.map(run, frames))
    with ProcessPoolExecutor(workers,
                             mp_context=get_context("spawn")) as pool:
        return list(pool.map(run, frames))


def ase_frames(images, excluded=()):
    """Frames from ASE Atoms objects, with the same guest atoms left out of every one."""
    return [(atoms.cell.array, atoms.get_scaled_positions(wrap=True), atoms.numbers, tuple(excluded))
            for atoms in images]
