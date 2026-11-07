"""The original independent walkers, caching only inputs that a rejected step leaves unchanged."""

import numpy as np

from .geometry import FEW_ATOMS, QUERY_CHUNK


def ascend_cached(clearance, points, step=0.1, smallest=0.002, flat=0.02, rounds=300):
    """Same points, step sequence and stopping rules as the Python oracle.

    A rejected trial does not move its walker. Its nearest 24 atoms, selected six surfaces and unit vectors
    therefore stay the same: only the active tie radius changes. Each row's cache is invalidated on a move.
    A trial identical to its starting point cannot clear the oracle's strictly positive rise threshold.
    """
    points = np.array(points, float)
    steps = np.full(len(points), step)
    moving = np.arange(len(points))
    known = np.zeros(len(points), bool)
    surfaces = np.empty((len(points), FEW_ATOMS))
    indices = np.empty((len(points), FEW_ATOMS), dtype=np.int64)
    for _ in range(rounds):
        if not len(moving):
            break
        fresh = moving[~known[moving]]
        for start in range(0, len(fresh), QUERY_CHUNK):
            rows = fresh[start:start + QUERY_CHUNK]
            surfaces[rows], indices[rows] = clearance.neighbour_surfaces(points[rows])
        known[fresh] = True
        here, rise = np.empty(len(moving)), np.empty((len(moving), 3))
        for start in range(0, len(moving), QUERY_CHUNK):
            at = slice(start, start + QUERY_CHUNK)
            rows = moving[at]
            here[at], rise[at] = clearance.gradient(points[rows], surfaces[rows], indices[rows], steps[rows])
        rate = np.linalg.norm(rise, axis=1)
        direction = rise / np.maximum(rate, 1e-12)[:, None]
        trial = points[moving] + steps[moving, None] * direction
        changed = np.any(trial != points[moving], axis=1)
        rises = np.zeros(len(moving), bool)
        rises[changed] = clearance(trial[changed]) > here[changed] + 1e-7
        points[moving[rises]] = trial[rises]
        known[moving[rises]] = False
        steps[moving] = np.where(rises, np.minimum(steps[moving] * 1.5, 4 * step), steps[moving] / 2)
        done = (steps[moving] < smallest) & (rate < flat) | (steps[moving] < smallest / 100)
        moving = moving[~done]
    return points
