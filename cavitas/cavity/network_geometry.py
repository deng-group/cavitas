"""Periodic atom-surface clearance and reduced-cell images for the cavity network."""

import itertools

import numpy as np
from ase.geometry import minkowski_reduce
from scipy.spatial import cKDTree

from .clearance import _included_sites


SHIFTS = np.array(list(itertools.product((-1, 0, 1), repeat=3)))


def lattice_images(points, cell, margin=None):
    """Wrap into a Minkowski reduced cell before constructing the image shell."""
    reduced, _ = minkowski_reduce(cell)
    fractions = np.asarray(points).reshape(-1, 3) @ np.linalg.inv(reduced)
    wrapped = (fractions % 1) @ reduced
    images = (wrapped[None] + (SHIFTS @ reduced)[:, None]).reshape(-1, 3)
    if margin is not None:
        corners = np.array(list(itertools.product((0, 1), repeat=3))) @ reduced
        images = images[((images >= corners.min(0) - margin) &
                         (images <= corners.max(0) + margin)).all(1)]
    return images, reduced


class ClearanceField:
    """Exact minimum surface distance, with the caller's radius table and exclusions."""

    def __init__(self, structure, excluded_indices=(), radii="pymatgen"):
        self.cell = np.asarray(structure.lattice.matrix, dtype=float)
        self.included, fraction, sizes = _included_sites(structure, excluded_indices, radii)
        fraction = fraction % 1
        order = np.lexsort((fraction[:, 2], fraction[:, 1], fraction[:, 0], sizes))
        self.images, self.reduced = lattice_images(fraction[order] @ self.cell, self.cell)
        self.inverse = np.linalg.inv(self.reduced)
        self.radii = np.tile(sizes[order], len(SHIFTS))
        self.tree = cKDTree(self.images)
        self.trees = [(float(r), cKDTree(self.images[self.radii == r])) for r in np.unique(self.radii)]

    def __call__(self, points):
        query = (np.asarray(points).reshape(-1, 3) @ self.inverse % 1) @ self.reduced
        result = np.full(len(query), np.inf)
        for radius, tree in self.trees:
            distances = tree.query(query, workers=1)[0] - radius
            np.minimum(result, distances, out=result)
        return result

    def neighbours(self, point, radius):
        fraction = np.asarray(point) @ self.inverse
        shift = np.floor(fraction) @ self.reduced
        ids = self.tree.query_ball_point(point - shift, radius)
        return self.images[ids] + shift, self.radii[ids]

    def grid(self, spacing, origin=.5, minimum=None):
        if spacing <= 0:
            raise ValueError("spacing must be positive")
        shape = np.maximum(np.ceil(np.linalg.norm(self.cell, axis=1) / spacing).astype(int), 4)
        if minimum is not None and spacing <= .25:
            # Clearance is 1-Lipschitz. A coarse value below minimum minus the
            # largest fine offset certifies that none of its eight samples is
            # reachable. Retain exact coarse values for the network upper bound.
            shape += shape % 2
            indices = np.indices(shape // 2).reshape(3, -1).T * 2
            coarse = self((indices + origin) / shape @ self.cell).reshape(tuple(shape // 2))
            step = self.cell / shape[:, None]
            corners = np.array(list(itertools.product((-1, 1), repeat=3))) @ step
            bound = float(np.linalg.norm(corners, axis=1).max())
            self.grid_upper_bound = float(coarse.max() + bound + 1e-8)
            potential = coarse >= minimum - bound
            potential = np.repeat(np.repeat(np.repeat(potential, 2, 0), 2, 1), 2, 2)
            potential[::2, ::2, ::2] = False
            result = np.full(tuple(shape), -np.inf)
            result[::2, ::2, ::2] = coarse
            indices = np.argwhere(potential)
            result[tuple(indices.T)] = self((indices + origin) / shape @ self.cell)
            return result
        indices = np.indices(shape).reshape(3, -1).T
        return self((indices + origin) / shape @ self.cell).reshape(shape)
