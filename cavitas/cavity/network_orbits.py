"""Space-group orbits of refined windows, with atomic symmetry's position tolerance.

Both endpoint peak classes and the mapped saddle must agree. Clearance agreement
uses 0.001 A; position tolerance is supplied by the exact space-group search.
Approximate operations are never passed here by the partition builder.
"""
import numpy as np
from scipy.optimize import linear_sum_assignment
from scipy.spatial import cKDTree

from .network_geometry import lattice_images


def window_orbits(network, cell, operations, position_tolerance=.1, clearance_tolerance=.001):
    count = len(network.windows)
    if not count:
        return np.empty(0, dtype=int)
    parent = np.arange(count)
    nodes = np.arange(len(network.peaks))

    def find(array, i):
        while array[i] != i:
            array[i] = array[array[i]]
            i = array[i]
        return int(i)

    def join(array, a, b):
        a, b = find(array, a), find(array, b)
        array[max(a, b)] = min(a, b)

    inverse = np.linalg.inv(cell)
    peaks, reduced = lattice_images(network.peaks, cell)
    peak_tree = cKDTree(peaks)
    saddles, _ = lattice_images(network.saddles, cell)
    saddle_tree = cKDTree(saddles)
    reduced_inverse = np.linalg.inv(reduced)
    mapped_saddles = []
    n = len(nodes)
    for rotation, translation in operations:
        query = ((network.peaks @ inverse @ rotation.T + translation) % 1) @ cell
        query = (query @ reduced_inverse % 1) @ reduced
        distance, indices = peak_tree.query(query, k=min(8, n))
        distance, indices = distance.reshape(n, -1), indices.reshape(n, -1) % n
        valid = ((distance <= position_tolerance) &
                 (abs(network.tops[:, None] - network.tops[indices]) <= clearance_tolerance))
        costs = np.full((n, n), 1e6)
        rows = np.broadcast_to(np.arange(n)[:, None], indices.shape)
        np.minimum.at(costs, (rows[valid], indices[valid]), distance[valid])
        source, target = linear_sum_assignment(costs)
        valid = costs[source, target] <= position_tolerance
        for a, b in zip(source[valid], target[valid]):
            join(nodes, a, b)
        query = ((network.saddles @ inverse @ rotation.T + translation) % 1) @ cell
        mapped_saddles.append((query @ reduced_inverse % 1) @ reduced)
    classes = np.array([find(nodes, i) for i in range(n)])
    endpoints = np.sort(classes[network.pairs], axis=1)
    for query in mapped_saddles:
        distance, indices = saddle_tree.query(query, k=min(16, count))
        distance, indices = distance.reshape(count, -1), indices.reshape(count, -1) % count
        valid = ((distance <= position_tolerance) &
                 (abs(network.windows[:, None] - network.windows[indices]) <= clearance_tolerance) &
                 (endpoints[:, None] == endpoints[indices]).all(axis=2))
        cost = np.where(valid, distance, np.inf)
        nearest = cost.argmin(axis=1)
        source = np.flatnonzero(np.isfinite(cost[np.arange(count), nearest]))
        for a, b in zip(source, indices[source, nearest[source]]):
            join(parent, a, b)
    roots = np.array([find(parent, i) for i in range(count)])
    return np.unique(roots, return_inverse=True)[1]
