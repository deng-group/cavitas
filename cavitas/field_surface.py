"""Engine-neutral periodic six-tetrahedron reference geometry for model export.

Inputs are prepared fields, never feature records. Lattice vectors are rows.
See spec/engine/field-surface-reference.md for placement, votes and ordering.
"""
from __future__ import annotations

from itertools import permutations
import numpy as np

_EPS = 1e-12
_AXES = tuple(permutations(range(3)))


def _key(p):
    # JS Math.round, including negative half ties. Used for ordering only.
    return tuple(np.floor(np.asarray(p).ravel() * 1e12 + 0.5).astype(np.int64))


def _unique(points):
    result = []
    for p in points:
        if not any(np.max(np.abs(p - q)) < _EPS for q in result):
            result.append(p)
    return result


def _clip(polygon, plane):
    result = []
    for a, b in zip(polygon, polygon[1:] + polygon[:1]):
        da, db = float(a @ plane), float(b @ plane)
        da = 0.0 if abs(da) < _EPS else da
        db = 0.0 if abs(db) < _EPS else db
        if da >= 0:
            result.append(a)
        if (da < 0 < db) or (db < 0 < da):
            result.append(a + da / (da - db) * (b - a))
    return _unique(result)


def _normal(positions, values):
    edges = positions[1:] - positions[0]
    gradient = -np.linalg.solve(edges, values[1:] - values[0])
    length = np.linalg.norm(gradient)
    return gradient / length if length else np.zeros(3)


def _order(polygon, positions, normal):
    points = np.asarray(polygon) @ positions
    centre = points.mean(axis=0)
    u = points[0] - centre
    v = np.cross(normal, u)
    angles = np.arctan2((points - centre) @ v, (points - centre) @ u)
    return [polygon[i] for i in np.argsort(angles, kind="stable")]


def _conform(polygons):
    vertices = _unique([p for polygon in polygons for p in polygon])
    result = []
    for polygon in polygons:
        part = []
        for a, b in zip(polygon, polygon[1:] + polygon[:1]):
            d = b - a
            length = d @ d
            between = []
            for p in vertices:
                t = (p - a) @ d / length
                if _EPS < t < 1 - _EPS and np.max(np.abs(p - (a + t * d))) < _EPS:
                    between.append((t, p))
            part.extend([a] + [p for _, p in sorted(between, key=lambda pair: pair[0])])
        result.append(part)
    return result


def _triangulate(polygon, fractional, positions, normal):
    if len(polygon) < 3:
        return []
    least = min(range(len(polygon)), key=lambda i: _key(polygon[i] @ fractional))
    remaining = polygon[least:] + polygon[:least]
    result = []
    while len(remaining) >= 3:
        found = False
        for step in range(len(remaining)):
            i = (step + 1) % len(remaining)
            before, after = (i - 1) % len(remaining), (i + 1) % len(remaining)
            a, b, c = np.asarray([remaining[j] for j in (before, i, after)]) @ positions
            if np.cross(b - a, c - a) @ normal <= 0:
                continue
            d = remaining[after] - remaining[before]
            blocked = False
            for j, w in enumerate(remaining):
                if j in (before, i, after):
                    continue
                t = (w - remaining[before]) @ d / (d @ d)
                if _EPS < t < 1 - _EPS and np.max(np.abs(w - (remaining[before] + t * d))) < _EPS:
                    blocked = True
                    break
            if blocked:
                continue
            result.append([remaining[before], remaining[i], remaining[after]])
            remaining.pop(i)
            found = True
            break
        if not found:
            break
    return result


def vote(weights, labels, strengths=None):
    """The march's weighted categorical vote, with first-corner ties."""
    strengths = np.ones(4) if strengths is None else np.asarray(strengths)
    scores = {}
    for w, label, strength in zip(weights, labels, strengths):
        if label:
            scores[label] = scores.get(label, 0.0) + w * max(strength, 1 / 255)
    best, winner = -1.0, 0
    for label, score in scores.items():
        if score > best:
            best, winner = score, int(label)
    return winner


def _tetra(fractional, cell, values, level, labels, strengths):
    inside = values >= level
    if inside.all() or not inside.any():
        return []
    positions = fractional @ cell
    normal = _normal(positions, values)
    intersections = []
    basis = np.eye(4)
    for i in range(4):
        for j in range(i + 1, 4):
            if inside[i] != inside[j]:
                t = (level - values[i]) / (values[j] - values[i])
                intersections.append(basis[i] + t * (basis[j] - basis[i]))
    polygon = _unique(intersections)
    if len(polygon) < 3:
        return []
    polygon = _order(polygon, positions, normal)
    ids = list(dict.fromkeys(int(x) for x in labels if x)) if labels is not None else []
    scores = [(labels == label) * np.maximum(strengths, 1 / 255) for label in ids]
    patches = [(polygon, 0)] if not ids else []
    for k, label in enumerate(ids):
        part = polygon
        for j in range(len(ids)):
            if j == k:
                continue
            plane = scores[k] - scores[j]
            if all(abs(w @ plane) < _EPS for w in polygon):
                if j < k:
                    part = []
            else:
                part = _clip(part, plane)
            if len(part) < 3:
                break
        if len(part) >= 3:
            patches.append((part, label))
    polygons = _conform([p for p, _ in patches])
    result = []
    for (part, label), polygon in zip(patches, polygons):
        for weights in _triangulate(polygon, fractional, positions, normal):
            weights = np.asarray(weights)
            result.append((weights @ fractional, weights @ positions, normal, label))
    return result


def _mesh(triangles):
    rotated = []
    for fractional, positions, normal, label in triangles:
        least = min(range(3), key=lambda i: _key(fractional[i]))
        rotated.append((np.roll(fractional, -least, axis=0), np.roll(positions, -least, axis=0), normal, label))
    rotated.sort(key=lambda t: (_key(t[0]), t[3]))
    return {
        "fractional": np.asarray([t[0] for t in rotated], dtype=float).reshape(-1, 3, 3),
        "positions": np.asarray([t[1] for t in rotated], dtype=float).reshape(-1, 3, 3),
        "normals": np.asarray([[t[2]] * 3 for t in rotated], dtype=float).reshape(-1, 3, 3),
        "regions": np.asarray([t[3] for t in rotated], dtype=np.int64),
    }


def _validate(values, cell, level, count, labels, strengths):
    values, cell = np.asarray(values, dtype=float), np.asarray(cell, dtype=float)
    if not np.isfinite(level):
        raise ValueError("finite level required")
    if cell.shape != (3, 3) or not np.isfinite(cell).all() or np.linalg.det(cell) == 0:
        raise ValueError("finite nonsingular 3 by 3 cell required")
    if values.size != count or not np.isfinite(values).all():
        raise ValueError("finite values with grid size required")
    if labels is not None:
        labels = np.asarray(labels, dtype=float)
        if labels.size != count or not np.isfinite(labels).all() or (labels < 0).any() or (labels > 2**53 - 1).any() or (labels != np.floor(labels)).any():
            raise ValueError("nonnegative integer labels with grid size required")
        labels = labels.ravel().astype(np.int64)
    if strengths is None:
        strengths = np.ones(count)
    strengths = np.asarray(strengths, dtype=float)
    if strengths.size != count or not np.isfinite(strengths).all() or (strengths < 0).any() or (strengths > 1).any():
        raise ValueError("normalized strengths with grid size required")
    return values.ravel(), cell, labels, strengths.ravel()


def extract_tetrahedron(values, fractional, cell, level, *, labels=None, strengths=None):
    """Extract one simplex, for shared vectors and callers with a simplex field."""
    values, cell, labels, strengths = _validate(values, cell, level, 4, labels, strengths)
    fractional = np.asarray(fractional, dtype=float)
    if fractional.shape != (4, 3) or not np.isfinite(fractional).all():
        raise ValueError("four finite fractional positions required")
    return _mesh(_tetra(fractional, cell, values, level, labels, strengths))


def extract_surface(values, shape, cell, level, *, labels=None, strengths=None):
    """Extract a prepared periodic scalar/labelled field as canonical triangle soup.

    Returns fractional and Cartesian positions, outward flat normals (T,3,3),
    and one integer region per triangle (T,). Scalar-only regions are zero.
    Wrapped reads and unwrapped half-grid geometry describe one whole period.
    """
    shape = np.asarray(shape)
    if shape.shape != (3,) or not np.isfinite(shape).all() or (shape < 1).any() or (shape != np.floor(shape)).any():
        raise ValueError("three positive integer grid dimensions required")
    shape = shape.astype(np.int64)
    values, cell, labels, strengths = _validate(values, cell, level, int(np.prod(shape)), labels, strengths)
    triangles = []
    # Skip cubes with no crossing before the per-simplex reference work.
    grid = values.reshape(tuple(shape))
    neighbours = [np.roll(grid, tuple(-((bits >> axis) & 1) for axis in range(3)), axis=(0, 1, 2)) for bits in range(8)]
    low, high = np.minimum.reduce(neighbours), np.maximum.reduce(neighbours)
    for base in np.argwhere((low <= level) & (high >= level) & (low < high)):
        a = np.asarray(base)
        for first, second, _ in _AXES:
            b, c = a.copy(), a.copy()
            b[first] += 1
            c[first] += 1
            c[second] += 1
            corners = np.asarray([a, b, c, a + 1])
            indices = np.ravel_multi_index((corners % shape).T, shape)
            triangles.extend(_tetra((corners + 0.5) / shape, cell, values[indices], level,
                                    labels[indices] if labels is not None else None, strengths[indices]))
    return _mesh(triangles)
