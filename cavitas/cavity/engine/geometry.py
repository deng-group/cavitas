"""Clearance, periodic copies, the radical triangulation, and spheres touching three or four atom surfaces."""

import itertools
from copy import copy

import numpy as np
from scipy.spatial import ConvexHull, cKDTree

from .native import kernels, worker_count, frame_engine, _partition_compatible
from .stopping import checkpoint

NEAREST_ATOMS = 24
FEW_ATOMS = 6
THREADED_BATCH = 256
# At 24 neighbours this holds each distance/index column table to 12 MiB, even for a million-site cell's grid.
QUERY_CHUNK = 65536
SHIFTS = np.array(list(itertools.product((-1, 0, 1), repeat=3)))


class Clearance:
    """Distance from a point to the nearest atom surface."""

    def __init__(self, positions, radii, workers=-1):
        self.tree = cKDTree(positions)
        self.radii = radii
        self.max_radius = radii.max()
        self.workers = worker_count(workers)
        self.kernels = kernels(self.workers)
        self.frames = frame_engine(self.kernels) if len(positions) >= 25 else None
        if self.frames is not None:
            import weakref

            self.frame_id = self.frames.add(np.asarray(positions, float), np.asarray(radii, float))
            if not self.frames.indexed(self.frame_id):
                # Sparse/huge copied boxes are better served by scipy's tree than a dense cell list.
                self.frames.remove(self.frame_id)
                self.frames = None
                return
            self._release_frame = weakref.finalize(self, self.frames.remove, self.frame_id)
            self.native_ascent = _partition_compatible()

    def __call__(self, points):
        """The few nearest atoms first; points where a farther atom could still be nearer by surface get all
        NEAREST_ATOMS."""
        checkpoint()
        points = np.asarray(points, float)
        flat = points.reshape(-1, 3)
        if len(flat) > QUERY_CHUNK:
            values = np.empty(len(flat))
            for start in range(0, len(flat), QUERY_CHUNK):
                values[start:start + QUERY_CHUNK] = self(flat[start:start + QUERY_CHUNK])
            return values.reshape(points.shape[:-1])
        if self.frames is not None and np.isfinite(flat).all():
            values, tied = self.frames.clearance(np.full(len(flat), self.frame_id, dtype=np.int64), flat)
            if tied.any():
                values[tied] = self._oracle_clearance(flat[tied])
            return values.reshape(points.shape[:-1])
        return self._oracle_clearance(flat).reshape(points.shape[:-1])

    def lines(self, points, counts):
        """The unchanged line samples, reusing certified candidates along each contiguous line."""
        checkpoint()
        if self.frames is None or not hasattr(self.frames, "clearance_runs"):
            return self(points)
        if len(points) > QUERY_CHUNK:
            edges = np.r_[0, np.cumsum(counts)]
            values = np.empty(len(points))
            for start in range(0, len(points), QUERY_CHUNK):
                stop = min(len(points), start + QUERY_CHUNK)
                boundaries = np.r_[start, edges[(edges > start) & (edges < stop)], stop]
                values[start:stop] = self.lines(points[start:stop], np.diff(boundaries))
            return values
        values, tied = self.frames.clearance_runs(np.full(len(points), self.frame_id, dtype=np.int64),
                                                  points, np.asarray(counts, np.int64))
        if tied.any():
            values[tied] = self._oracle_clearance(points[tied])
        return values

    def _oracle_clearance(self, flat):
        clearance, farthest = self._oracle_nearest(flat, FEW_ATOMS)
        unsure = np.flatnonzero(farthest - self.max_radius < clearance)
        if len(unsure):
            clearance[unsure] = self._oracle_nearest(flat[unsure], NEAREST_ATOMS)[0]
        return clearance

    def query(self, points, k):
        """Nearest atoms; threads only for batches large enough to pay for starting them."""
        checkpoint()
        if self.frames is not None and k in (FEW_ATOMS, NEAREST_ATOMS) and np.isfinite(points).all():
            distances, indices, tied = self.frames.query(np.full(len(points), self.frame_id, dtype=np.int64),
                                                        np.asarray(points, float), k)
            if tied.any():
                distances[tied], indices[tied] = self._oracle_query(np.asarray(points)[tied], k)
            return distances, indices
        return self._oracle_query(points, k)

    def _oracle_query(self, points, k):
        distances, indices = self.tree.query(points, k=k, workers=self.workers if len(points) > THREADED_BATCH else 1)
        # A cell with fewer atoms (periodic copies included) than `k`: scipy names each missing neighbour by the
        # atom count, one past the last atom, at an infinite distance. It is pointed at the first atom and left at
        # that infinite distance, so no clearance, tie or gradient ever takes it.
        if k > self.tree.n:
            indices = np.where(indices >= self.tree.n, 0, indices)
        return distances, indices

    def _oracle_nearest(self, points, k):
        distances, index = self._oracle_query(points, k)
        return (distances - self.radii[index]).min(axis=1), distances[:, -1]

    def nearest(self, points, k):
        distances, index = self.query(points, k)
        return (distances - self.radii[index]).min(axis=1), distances[:, -1]

    def uphill(self, points, tie):
        """Clearance and the direction it rises fastest. Clearance is the smallest of the atoms' surface distances,
        so where several atoms are within `tie` of the nearest, it rises along the shortest vector in the convex
        hull of their unit vectors (Clarke's generalized gradient); that vector's length is the rate, zero at a
        widest point."""
        if len(points) > QUERY_CHUNK:
            height, gradient = np.empty(len(points)), np.empty((len(points), 3))
            for start in range(0, len(points), QUERY_CHUNK):
                rows = slice(start, start + QUERY_CHUNK)
                height[rows], gradient[rows] = self.uphill(points[rows], tie[rows])
            return height, gradient
        surface, index = self.neighbour_surfaces(points)
        return self.gradient(points, surface, index, tie)

    def neighbour_surfaces(self, points, *, with_ties=False):
        """The same six nearest surfaces used by uphill, retained while a rejected step leaves a point in place."""
        distances, index = self.query(points, NEAREST_ATOMS)
        tied_fraction = (float(np.mean(np.any(np.diff(distances, axis=1) <=
                                             16 * np.finfo(float).eps * distances[:, 1:], axis=1)))
                         if with_ties and len(points) else 0.0)
        surface = distances - self.radii[index]
        order = np.argpartition(surface, FEW_ATOMS - 1, axis=1)[:, :FEW_ATOMS]
        rows = np.arange(len(points))[:, None]
        surface, index = surface[rows, order], index[rows, order]
        return (surface, index, tied_fraction) if with_ties else (surface, index)

    def gradient(self, points, surface, index, tie):
        """The uphill direction for already-selected neighbour surfaces."""
        if self.kernels is not None and hasattr(self.kernels, "uphill"):
            return self.kernels.uphill(points, self.tree.data, surface, index, tie)
        clearance = surface.min(1)
        away = points[:, None] - self.tree.data[index]
        away /= np.maximum(np.linalg.norm(away, axis=2, keepdims=True), 1e-12)
        near = surface <= clearance[:, None] + tie[:, None]
        gradient = (self.kernels.shortest_in_hull(np.ascontiguousarray(away), np.ascontiguousarray(near))
                    if self.kernels is not None else shortest_in_hull(away, near))
        return clearance, gradient


SUBSETS = [list(c) for k in (1, 2, 3) for c in itertools.combinations(range(FEW_ATOMS), k)]


def shortest_in_hull(vectors, member):
    """Per row, the shortest vector in the convex hull of the member vectors (zero when the hull holds the origin):
    the shortest point of the affine span of one, two or three members whose weights are all positive and that no
    member undercuts."""
    best = np.zeros((len(vectors), 3))
    length = np.full(len(vectors), np.inf)
    for subset in SUBSETS:
        chosen = member[:, subset].all(1)
        if not chosen.any():
            continue
        v = vectors[chosen][:, subset]
        if len(subset) == 1:
            point, positive = v[:, 0], np.ones(len(v), bool)
        else:
            edges = v[:, 1:] - v[:, :1]
            gram = np.einsum("nij,nkj->nik", edges, edges)
            usable = np.abs(np.linalg.det(gram)) > 1e-12
            gram[~usable] = np.eye(len(subset) - 1)
            weights = np.linalg.solve(gram, -np.einsum("nij,nj->ni", edges, v[:, 0])[..., None])[..., 0]
            positive = usable & (weights > -1e-12).all(1) & (weights.sum(1) < 1 + 1e-12)
            point = v[:, 0] + np.einsum("ni,nij->nj", weights, edges)
        size = np.linalg.norm(point, axis=1)
        undercut = (np.einsum("nkj,nj->nk", vectors[chosen], point) < size[:, None] ** 2 - 1e-9) & member[chosen]
        good = positive & ~undercut.any(1)
        rows = np.flatnonzero(chosen)[good]
        better = size[good] < length[rows]
        best[rows[better]], length[rows[better]] = point[good][better], size[good][better]
    return np.where(np.isfinite(length)[:, None], best, 0.0)


def _ascend_python(clearance, points, step=0.1, smallest=0.002, flat=0.02, rounds=300):
    """Follow each point uphill in clearance to the widest point of the space it lies in. A step that does not raise
    the clearance is halved; a walker stops when its step falls below `smallest` where the rise rate is below `flat`,
    when the step is a hundredth of that anywhere, or after `rounds` (a walker still creeping along a ridge is then
    within a few hundredths of an angstrom of its widest point)."""
    points = np.array(points, float)
    steps = np.full(len(points), step)
    moving = np.arange(len(points))
    for _ in range(rounds):
        if not len(moving):
            break
        here, rise = clearance.uphill(points[moving], steps[moving])
        rate = np.linalg.norm(rise, axis=1)
        direction = rise / np.maximum(rate, 1e-12)[:, None]
        trial = points[moving] + steps[moving, None] * direction
        rises = clearance(trial) > here + 1e-7
        points[moving[rises]] = trial[rises]
        steps[moving] = np.where(rises, np.minimum(steps[moving] * 1.5, 4 * step), steps[moving] / 2)
        done = (steps[moving] < smallest) & (rate < flat) | (steps[moving] < smallest / 100)
        moving = moving[~done]
    return points


def ascend(clearance, points, step=0.1, smallest=0.002, flat=0.02, rounds=300):
    """The original ascent, reusing nearest neighbours after rejected steps when native kernels are present."""
    if getattr(clearance, "kernels", None) is None:
        return _ascend_python(clearance, points, step, smallest, flat, rounds)
    from .ascent import ascend_cached

    if getattr(clearance, "native_ascent", False):
        points = np.asarray(points, float)
        seed_ties = 0.0
        if hasattr(clearance.frames, "ascend_seeded"):
            if len(points) > QUERY_CHUNK:
                return np.concatenate([ascend(clearance, points[start:start + QUERY_CHUNK], step, smallest, flat, rounds)
                                       for start in range(0, len(points), QUERY_CHUNK)])
            # The original seeds often sit exactly on several atom surfaces. One scipy batch
            # supplies their exact cache, avoiding native retries solely because the START is tied.
            seed_query = copy(clearance)
            seed_query.frames = None
            surface, index, seed_ties = seed_query.neighbour_surfaces(points, with_ties=True)
            ends, retry = clearance.frames.ascend_seeded(np.full(len(points), clearance.frame_id, dtype=np.int64),
                                                         points, surface, index, step, smallest, flat, rounds)
        else:
            ends, retry = clearance.frames.ascend(np.full(len(points), clearance.frame_id, dtype=np.int64),
                                                   points, step, smallest, flat, rounds)
        if retry.any():
            # A highly symmetric seed set keeps hitting ambiguous neighbours. Above 75% seed ties
            # or retries, scipy alone is cheaper; mixed sets still benefit from native queries.
            # This chooses the query implementation, never a different walker step or stopping rule.
            oracle = clearance
            if seed_ties >= 0.75 or np.count_nonzero(retry) >= 0.75 * len(points):
                oracle = copy(clearance)
                oracle.frames = None
            ends[retry] = ascend_cached(oracle, points[retry], step, smallest, flat, rounds)
        return ends
    return ascend_cached(clearance, points, step, smallest, flat, rounds)


def plane_spacings(cell):
    return 1.0 / np.linalg.norm(np.linalg.inv(cell), axis=0)


def grid_points(cell, spacing):
    counts = np.ceil(np.linalg.norm(cell, axis=1) / spacing).astype(int)
    axes = [(np.arange(k) + 0.5) / k for k in counts]
    return np.stack(np.meshgrid(*axes, indexing="ij"), -1) @ cell


def periodic_copies(frac, cell, margin):
    """Atoms of the cell and every lattice copy within `margin` angstrom of it, and which atom each copy is."""
    reach = margin / plane_spacings(cell)
    span = [range(-int(np.ceil(r)), int(np.ceil(r)) + 1) for r in reach]
    shifts = np.array(list(itertools.product(*span)))
    shifted = frac[None] + shifts[:, None]
    copy_shift, atom = np.nonzero(np.all((shifted >= -reach) & (shifted < 1 + reach), axis=2))
    return shifted[copy_shift, atom] @ cell, atom


def weighted_delaunay(positions, radii):
    """Tetrahedra of the radical (power) triangulation, their power vertices, and their neighbours across faces
    (neighbour k faces vertex k; -1 at the boundary)."""
    hull = ConvexHull(np.column_stack([positions, (positions ** 2).sum(1) - radii ** 2]), qhull_options="Qt")
    lower = np.flatnonzero(hull.equations[:, 3] < 0)
    renumber = np.full(len(hull.equations), -1)
    renumber[lower] = np.arange(len(lower))
    equations = hull.equations[lower]
    return hull.simplices[lower], -equations[:, :3] / (2 * equations[:, 3:4]), renumber[hull.neighbors[lower]]


def spheres_on_line(x0, r0, matrix, rhs, slope):
    """Centres u + v r solving matrix @ c = rhs + slope r and tangent to the sphere (x0, r0), for both roots r."""
    solution = np.linalg.solve(matrix, np.stack([rhs, slope], -1))
    u, v = solution[..., 0], solution[..., 1]
    w = u - x0
    a = (v * v).sum(-1) - 1
    b = 2 * ((w * v).sum(-1) - r0)
    c = (w * w).sum(-1) - r0 ** 2
    root = np.sqrt(np.clip(b * b - 4 * a * c, 0, None))
    with np.errstate(divide="ignore", invalid="ignore"):
        radii = np.stack([(-b - root) / (2 * a), (-b + root) / (2 * a)], -1)
    return u[:, None] + v[:, None] * radii[..., None], radii


def tangent_spheres(points, radii, power_vertex, clearance):
    """Centre and clearance of the empty sphere touching each tetrahedron's four atoms; the power vertex where none
    is found."""
    x0, r0 = points[:, 0], radii[:, 0]
    matrix = 2 * (points[:, 1:] - x0[:, None])
    rhs = (points[:, 1:] ** 2).sum(-1) - (x0 ** 2).sum(-1)[:, None] - (radii[:, 1:] ** 2 - r0[:, None] ** 2)
    slope = -2 * (radii[:, 1:] - r0[:, None])
    solvable = np.abs(np.linalg.det(matrix)) > 1e-8
    centres, roots = spheres_on_line(x0[solvable], r0[solvable], matrix[solvable], rhs[solvable], slope[solvable])
    valid = np.isfinite(roots) & (roots > 0) & np.all(np.isfinite(centres), -1)
    heights = np.full(roots.shape, -np.inf)
    heights[valid] = clearance(centres[valid])
    error = np.where(valid, np.abs(heights - roots), np.inf)
    best = error.argmin(1)
    rows = np.arange(len(best))
    found = error[rows, best] < 0.05
    out_centres, out_heights = power_vertex.copy(), np.full(len(power_vertex), np.nan)
    target = np.flatnonzero(solvable)[found]
    out_centres[target], out_heights[target] = centres[rows, best][found], heights[rows, best][found]
    missing = np.isnan(out_heights)
    out_heights[missing] = clearance(out_centres[missing])
    return out_centres, out_heights


def window_points(corners, radii):
    """The point in the plane of three atoms equally far from their three surfaces, and the plane's normal.

    Along the line of spheres touching three atoms, clearance is lowest where the line crosses the plane of their
    centres, so this is the narrowest point of the passage between the two tetrahedra sharing the face."""
    x0, r0 = corners[:, 0], radii[:, 0]
    e1, e2 = corners[:, 1] - x0, corners[:, 2] - x0
    normal = np.cross(e1, e2)
    matrix = np.stack([2 * e1, 2 * e2, normal], 1)
    rhs = np.stack([(corners[:, 1] ** 2).sum(-1) - (x0 ** 2).sum(-1) - (radii[:, 1] ** 2 - r0 ** 2),
                    (corners[:, 2] ** 2).sum(-1) - (x0 ** 2).sum(-1) - (radii[:, 2] ** 2 - r0 ** 2),
                    (normal * x0).sum(-1)], 1)
    slope = np.stack([-2 * (radii[:, 1] - r0), -2 * (radii[:, 2] - r0), np.zeros(len(r0))], 1)
    centres, roots = spheres_on_line(x0, r0, matrix, rhs, slope)
    pick = np.where(roots > 0, roots, np.inf).argmin(1)
    return centres[np.arange(len(pick)), pick], normal


def neighbour_triangles(simplices, positions, native=None):
    """Every non-degenerate triangle of three atoms that are pairwise neighbours in the triangulation: the faces,
    and the few triples the radical triangulation does not make a face although their passage is real."""
    if native is not None:
        return native.neighbour_triangles(np.asarray(simplices, dtype=np.int64), positions)
    pairs = np.unique(np.sort(simplices[:, list(itertools.combinations(range(4), 2))].reshape(-1, 2), 1), axis=0)
    neighbours = [set() for _ in range(len(positions))]
    for a, b in pairs:
        neighbours[a].add(b)
        neighbours[b].add(a)
    triangles = np.array([(a, b, c) for a, b in pairs for c in neighbours[a] & neighbours[b] if c > b], int)
    area = np.linalg.norm(np.cross(positions[triangles[:, 1]] - positions[triangles[:, 0]],
                                   positions[triangles[:, 2]] - positions[triangles[:, 0]]), axis=1)
    return triangles[area > 1e-6]
