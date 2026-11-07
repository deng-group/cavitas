"""Connected walker groups after collapsing identical coordinates, preserving the original component order."""

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

from .geometry import SHIFTS, plane_spacings


def walker_components(home, cell, tolerance, workers):
    """The original periodic distance graph with exact duplicate vertices contracted.

    Identical points have identical neighbours and are directly connected. Contracting them preserves the
    components exactly, without materializing the quadratic number of edges between duplicate walkers.
    Components are numbered by their first original walker, as scipy's original graph traversal does.
    """
    unique, inverse = np.unique(home, axis=0, return_inverse=True)
    fractional = unique @ np.linalg.inv(cell)
    reach = tolerance / plane_spacings(cell)
    # A point farther than tolerance beyond a cell face cannot neighbour any point inside the home cell.
    # Keep a conservative numerical guard; badly conditioned cells retain more images, never fewer.
    guard = 1e-10 * (1 + np.linalg.cond(cell))
    positions, owners = [], []
    offsets = (SHIFTS[:, None] @ cell)[:, 0]
    for shift, offset in zip(SHIFTS, offsets):
        rows = np.flatnonzero(np.all((fractional + shift >= -reach - guard)
                                    & (fractional + shift <= 1 + reach + guard), axis=1))
        positions.append(unique[rows] + offset)
        owners.append(rows)
    copies, owner = np.concatenate(positions), np.concatenate(owners)
    pairs = cKDTree(copies).query_ball_point(unique, tolerance, workers=workers)
    source = np.repeat(np.arange(len(unique)), [len(p) for p in pairs])
    target = owner[np.concatenate(pairs).astype(int)]
    graph = coo_matrix((np.ones(len(source)), (source, target)), shape=(len(unique), len(unique)))
    count, groups = connected_components(graph, directed=False)
    original = groups[inverse]
    first = np.full(count, len(home))
    np.minimum.at(first, original, np.arange(len(home)))
    renumber = np.empty(count, int)
    renumber[np.argsort(first)] = np.arange(count)
    return renumber[original]
