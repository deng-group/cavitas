"""Sampled steepest ascent to continuous clearance maxima; no sampled merge decisions."""
import itertools

import numpy as np

from .network import trace_peaks


def ascent_basins(field, free, origin, peaks, minimum):
    """Periodic steepest-ascent watershed with refined maxima identifying plateaus."""
    values = np.round(free, 9)
    best = values.copy()
    indices = np.arange(free.size, dtype=np.int32).reshape(free.shape)
    parent = indices.copy()
    for shift in itertools.product((-1, 0, 1), repeat=3):
        if shift == (0, 0, 0):
            continue
        other = np.roll(values, shift, axis=(0, 1, 2))
        better = other > best
        best[better] = other[better]
        parent[better] = np.roll(indices, shift, axis=(0, 1, 2))[better]
    parent = parent.ravel()
    while True:
        next_parent = parent[parent]
        if np.array_equal(parent, next_parent):
            break
        parent = next_parent
    active = free.ravel() >= minimum
    roots, inverse = np.unique(parent[active], return_inverse=True)
    coordinates = np.column_stack(np.unravel_index(roots, free.shape))
    starts = (coordinates + origin) / np.array(free.shape) @ field.cell
    nodes, _ = trace_peaks(field, starts, peaks)
    basins = np.zeros(free.size, dtype=np.int32)
    basins[active] = nodes[inverse] + 1
    return basins.reshape(free.shape)

