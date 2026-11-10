"""Periodic six-tetrahedron density evaluation and exact superlevel integrals.

The density origin names sample zero. Engine half-grid placement is handled
by the adapter, never by moving the scientific samples.
"""
from itertools import permutations

import numpy as np

AXES = tuple(permutations(range(3)))
CORNERS = tuple((0, 1 << a, (1 << a) | (1 << b), 7) for a, b, _ in AXES)


def weights(t):
    """Four cube-corner indices and barycentric weights at points in a voxel."""
    order = np.argsort(-t, axis=-1, kind="stable")
    sorted_t = np.take_along_axis(t, order, axis=-1)
    a, b = 1 << order[..., 0], 1 << order[..., 1]
    indices = np.stack([np.zeros_like(a), a, a | b, np.full_like(a, 7)], -1)
    bary = np.concatenate([1 - sorted_t[..., :1], sorted_t[..., :-1] - sorted_t[..., 1:], sorted_t[..., -1:]], -1)
    return indices, bary


def interpolate(corners, t):
    """Evaluate many voxels, with corner bit axis for +1."""
    indices, bary = weights(t)
    return (np.take_along_axis(corners, indices, axis=-1) * bary).sum(-1)


def voxel_mass(corners):
    """Integral per unit voxel: six equal-volume linear tetrahedra."""
    return sum(corners[..., ids].mean(-1) for ids in CORNERS) / 6


def _tetra_mass(points, values):
    """Integral relative to the full reference simplex volume, for batched tetrahedra."""
    edges = points[:, 1:] - points[:, :1]
    return np.abs(np.linalg.det(edges)) * values.mean(-1)


def superlevel(values, level):
    """Exact integral of a linear field above level, per unit simplex volume.

    Clip in barycentric space. One/three retained corners are a tetrahedron
    or its complement; two retained corners form a wedge of three tetrahedra.
    This also handles equal-valued vertices without divided differences.
    """
    order = np.argsort(-values, axis=-1, kind="stable")
    v = np.take_along_axis(values, order, axis=-1)
    count = (v >= level).sum(-1)
    result = np.where(count == 4, v.mean(-1), 0.0)
    basis = np.array([[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]])
    for n in (1, 2, 3):
        mask = count == n
        q = v[mask]
        if not len(q):
            continue
        p = np.broadcast_to(basis, (len(q), 4, 3))

        def cross(i, j):
            t = (level - q[:, i]) / (q[:, j] - q[:, i])
            return p[:, i] + t[:, None] * (p[:, j] - p[:, i])

        def mass(vertices, densities):
            return _tetra_mass(np.stack(vertices, 1), np.stack(densities, 1))

        threshold = np.full(len(q), level)
        if n == 1:
            total = mass([p[:, 0], cross(0, 1), cross(0, 2), cross(0, 3)], [q[:, 0], threshold, threshold, threshold])
        elif n == 3:
            total = q.mean(-1) - mass([p[:, 3], cross(3, 0), cross(3, 1), cross(3, 2)], [q[:, 3], threshold, threshold, threshold])
        else:
            ac, ad, bc, bd = cross(0, 2), cross(0, 3), cross(1, 2), cross(1, 3)
            total = mass([p[:, 0], p[:, 1], ac, ad], [q[:, 0], q[:, 1], threshold, threshold])
            total += mass([p[:, 1], ac, ad, bd], [q[:, 1], threshold, threshold, threshold])
            total += mass([p[:, 1], ac, bc, bd], [q[:, 1], threshold, threshold, threshold])
        result[mask] = total
    return result


def enclosed(corners, levels, volume):
    """Probability integrals of the same six linear pieces used for extraction."""
    corners = np.asarray(corners, dtype=float)
    return [float(sum(superlevel(corners[:, ids], level).sum() for ids in CORNERS) * volume / (6 * len(corners)))
            for level in levels]
