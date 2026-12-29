"""Cavities of many frames at once, one process a frame at a time.

A frame is `(cell, frac, numbers)` or `(cell, frac, numbers, excluded)`. A frame that fails gives its exception in
its place, so one bad frame does not lose the others. Processes and not threads: a frame is many short numpy steps,
which hold Python's lock between them.
"""

from concurrent.futures import ProcessPoolExecutor
from functools import partial
from multiprocessing import get_context

from .map import Map, Policy
from .native import worker_count
from .view import cavities


def frame_cavities(frame, probe, depth, separation, spacing, policy):
    cell, frac, numbers, *excluded = frame
    try:
        space = Map(cell, frac, numbers, excluded[0] if excluded else (), policy, workers=1)
        return cavities(space, probe, depth, separation, spacing)
    except Exception as error:
        return error


def batch(frames, probe, depth=None, separation=None, spacing=0.3, policy=Policy(), processes=None):
    """The cavities of every frame, in frame order: a `Cavities` per frame, or the exception that frame raised.
    `processes` is how many frames are searched at once (available cores, capped at sixteen by default), each on one
    thread; one frame, or one process, is searched here."""
    frames = list(frames)
    run = partial(frame_cavities, probe=probe, depth=depth, separation=separation, spacing=spacing, policy=policy)
    workers = min(worker_count(-1 if processes is None else processes), len(frames))
    if workers <= 1:
        return [run(frame) for frame in frames]
    with ProcessPoolExecutor(workers, mp_context=get_context("spawn")) as pool:
        return list(pool.map(run, frames, chunksize=max(1, len(frames) // (8 * workers))))


def ase_frames(images, excluded=()):
    """Frames from ASE Atoms objects, with the same guest atoms left out of every one."""
    return [(atoms.cell.array, atoms.get_scaled_positions(wrap=True), atoms.numbers, tuple(excluded))
            for atoms in images]
