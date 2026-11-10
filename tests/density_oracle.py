"""Independent clipped-simplex probability oracle shared by density checks."""
from itertools import permutations

import numpy as np
from scipy.spatial import ConvexHull


def hull_integral(points, values, level):
    """Independent convex-hull clipping and pyramid integration, not the production wedge split."""
    if np.all(values < level):
        return 0.0
    if np.all(values >= level):
        return abs(np.linalg.det(points[1:] - points[0])) * values.mean() / 6
    kept = [p for p, v in zip(points, values) if v >= level]
    for i in range(4):
        for j in range(i):
            if (values[i] >= level) != (values[j] >= level):
                kept.append(points[i] + (points[j] - points[i]) * (level - values[i]) / (values[j] - values[i]))
    if len(kept) < 4:
        return 0.0
    p = np.unique(np.round(kept, 14), axis=0)
    if len(p) < 4 or np.linalg.matrix_rank(p[1:] - p[0]) < 3:
        return 0.0
    hull = ConvexHull(p)
    centre = p.mean(0)
    gradient = np.linalg.solve(points[1:] - points[0], values[1:] - values[0])
    density = lambda q: values[0] + (q - points[0]) @ gradient
    total = 0.0
    for face in hull.simplices:
        tetra = np.vstack([centre, p[face]])
        volume = abs(np.linalg.det(tetra[1:] - tetra[0])) / 6
        total += volume * density(tetra).mean()
    return total


def reference_integral(grid, cell, level, origin):
    """Independent convex-hull integration of each prepared linear simplex."""
    grid = np.asarray(grid, dtype=float)
    shape = np.asarray(grid.shape)
    integral = 0.0
    for base in np.ndindex(*shape):
        for first, second, _ in permutations(range(3)):
            a = np.array(base)
            b, c = a.copy(), a.copy()
            b[first] += 1
            c[first] += 1
            c[second] += 1
            indices = np.array([a, b, c, a + 1])
            values = grid[tuple((indices % shape).T)]
            positions = (indices / shape + origin) @ cell
            integral += hull_integral(positions, values, level)
    return integral


