"""Clearance and ownership on the grid of a cell, a small block at a time.

Inside a block of radius R around its centre, an atom can only set the clearance somewhere if its surface is at most 2 R farther from the centre than the nearest one; an empty sphere can only be the one a point lies deepest in under the matching bound. So each block meets a short list of atoms and spheres, not a search tree per point, and only the answers are kept: no grid point is ever stored.
"""

from concurrent.futures import ThreadPoolExecutor

import numpy as np
from scipy.spatial import cKDTree

from .stopping import checkpoint

BLOCK = 12
"""Grid points along each side of a block."""


def grid_shape(cell, spacing):
    return np.ceil(np.linalg.norm(cell, axis=1) / spacing).astype(int)


def grid_positions(cell, shape, index):
    """Cartesian positions of grid points given by their (n, 3) indices."""
    return (np.asarray(index) + 0.5) / shape @ cell


class Spheres:
    """Empty spheres and their lattice copies that reach into the cell, with the node each belongs to."""

    def __init__(self, cell, centres, radii, node):
        inverse = np.linalg.inv(cell)
        reach = radii[:, None] * np.linalg.norm(inverse, axis=0)
        frac = centres @ inverse
        steps = [np.arange(-int(np.ceil(r)) - 1, int(np.ceil(r)) + 2) for r in reach.max(0, initial=0)]
        positions, rows = [np.empty((0, 3))], [np.empty(0, int)]
        for shift in np.stack(np.meshgrid(*steps, indexing="ij"), -1).reshape(-1, 3):
            near = np.flatnonzero(np.all((frac + shift >= -reach) & (frac + shift <= 1 + reach), axis=1))
            positions.append((frac[near] + shift) @ cell)
            rows.append(near)
        rows = np.concatenate(rows)
        self.positions, self.radii, self.node = np.concatenate(positions), radii[rows], node[rows]


def grid_fields(crystal, spheres, shape, floor, workers, kernels=None):
    """Clearance (float32) at every grid point, and the node (int32) of the sphere each point with clearance of at least `floor` lies deepest in; -1 elsewhere."""
    cell = crystal.cell
    if hasattr(kernels, "grid_fields"):
        return kernels.grid_fields(cell, [int(n) for n in shape], crystal.positions, crystal.radii[crystal.atom],
                                   spheres.positions, spheres.radii, spheres.node.astype(np.int64), float(floor))
    height = np.empty(tuple(shape), np.float32)
    owner = np.full(tuple(shape), -1, np.int32)
    starts = [np.arange(0, n, BLOCK) for n in shape]
    blocks = np.stack(np.meshgrid(*starts, indexing="ij"), -1).reshape(-1, 3)
    ends = np.minimum(blocks + BLOCK, shape)
    middles = (blocks + ends) / 2 / shape @ cell
    corners = np.array(np.meshgrid([-0.5, 0.5], [-0.5, 0.5], [-0.5, 0.5])).reshape(3, -1).T
    radius = np.linalg.norm(corners * (BLOCK / shape) @ cell, axis=1).max()
    nearest = crystal.nearest(middles)[0]
    reachable = [tree.query_ball_point(middles, np.maximum(nearest + 2 * radius + size, 0), workers=workers, return_sorted=False)
                 for (size, _, tree) in crystal.groups]
    lifted = 0.5 * (spheres.radii ** 2 - (spheres.positions ** 2).sum(1))

    def run(b):
        first, last = blocks[b], ends[b]
        part = tuple(slice(i, j) for i, j in zip(first, last))
        axes = [(np.arange(i, j) + 0.5) / n for i, j, n in zip(first, last, shape)]
        local = (axes[0][:, None, None, None] * cell[0] + axes[1][:, None, None] * cell[1] + axes[2][:, None] * cell[2]).reshape(-1, 3) - middles[b]
        own = (local * local).sum(1)
        clear = np.full(len(local), np.inf)
        for (size, members, tree), found in zip(crystal.groups, reachable):
            near = found[b]
            if len(near):
                atoms = tree.data[near] - middles[b]
                square = (local @ (-2 * atoms.T) + (atoms * atoms).sum(1)).min(1) + own
                np.minimum(clear, np.sqrt(np.maximum(square, 0)) - size, out=clear)
        height[part] = clear.reshape(last - first)
        inside = np.flatnonzero(clear >= floor)
        if not len(inside) or not len(spheres.radii):
            return
        # The power of a point is linear in the point once its own square is dropped, and so changes across the block by at most R times how far apart two centres are.
        value = spheres.positions @ middles[b] + lifted
        best = value.argmax()
        away = np.linalg.norm(spheres.positions - spheres.positions[best], axis=1)
        near = np.flatnonzero(value + radius * away >= value[best])
        deepest = (local[inside] @ spheres.positions[near].T + value[near]).argmax(1)
        part_owner = np.full(len(local), -1, np.int32)
        part_owner[inside] = spheres.node[near[deepest]]
        owner[part] = part_owner.reshape(last - first)

    def run_many(rows):
        for b in rows:
            run(b)

    chunks = np.array_split(np.arange(len(blocks)), max(1, min(len(blocks), 8 * workers)))
    if workers == 1 or len(blocks) < 8:
        for rows in chunks:
            checkpoint()
            run_many(rows)
    else:
        with ThreadPoolExecutor(workers) as pool:
            for _ in pool.map(run_many, chunks):
                checkpoint()
    return height, owner
