"""The map of a frame's empty space: its widest points, the exact windows between them, symmetry, grid owners."""

import time
from dataclasses import dataclass

import numpy as np
import spglib
from ase.data.vdw_alvarez import vdw_radii
from scipy.spatial import cKDTree

from .fields import Spheres, grid_fields, grid_positions, grid_shape
from .geometry import SHIFTS
from .native import kernels, worker_count
from .skeleton import Crystal, basins, settle, skeleton
from .stopping import checkpoint

RADII = {"alvarez": vdw_radii}

VERSION = 2
"""Raised whenever the same structure and settings give a different map, so nothing stored under an older engine is read as this one's. 1 was the map walked uphill from sampled points (cavitas 0.4.3 and before); 2 is read off the exact network of empty spheres."""


@dataclass(frozen=True)
class Policy:
    """The constants that decide what the map is. Change one and the map is a different map."""

    radii: str = "alvarez"
    same_top_A: float = 1e-5
    """A rise smaller than this between two widest points is rounding: they are one."""
    symprec: float = 0.1
    noise_depth_A: float = 0.05
    """Behind a window narrower than the probe, a space this little above it is part of the space beyond."""
    depth_fraction: float = 1 / 3
    """The default depth threshold: a space whose way out lies below its widest point by less than this fraction of
    how far that point rises above the probe is part of the space beyond it."""
    close_call_fraction: float = 0.03
    """A relative depth within this of the threshold is reported as a close call."""
    close_call_A: float = 0.02
    """A distance within this of the two-probe limit is reported as a close call."""


GRID_CHUNK = 262144
"""Grid points handled at once, so a fine grid needs memory for its answer and not for its working."""


def first_nonzero_negative(offsets):
    return offsets[np.arange(len(offsets)), (offsets != 0).argmax(1)] < 0


class Clearance:
    """Distance from a point to the nearest atom surface, exact for any mixture of radii."""

    def __init__(self, crystal, workers):
        self.crystal = crystal
        self.kernels = kernels(workers)

    @property
    def tree(self):
        return self.crystal.tree

    def __call__(self, points):
        points = np.asarray(points, float)
        flat = points.reshape(-1, 3)
        height = np.empty(len(flat))
        for start in range(0, len(flat), GRID_CHUNK):
            checkpoint()
            height[start:start + GRID_CHUNK] = self.crystal.nearest(flat[start:start + GRID_CHUNK])[0]
        return height.reshape(points.shape[:-1])


class Map:
    """Nodes (the widest points of the empty space, one per lattice orbit) and the windows between them.

    Both are read off the skeleton of the empty space (`skeleton.py`): every empty sphere touching four atoms, and the
    paths between them that touch three, each with its narrowest place. A node is a sphere no path leads up from; a
    window is the widest way between two nodes, with the clearance and the position of its narrowest place.

    cell: 3x3 lattice vectors as rows, angstrom. frac: (n, 3) fractional coordinates. numbers: (n,) atomic numbers.
    excluded: indices of atoms that are not framework (guests), left out of the map. workers: threads for the
    geometry queries (-1 automatic, at most 16; 1 when frames are already built in parallel). radii: a radius per atom, angstrom,
    in place of the policy's table."""

    def __init__(self, cell, frac, numbers, excluded=(), policy=Policy(), workers=-1, radii=None):
        start = time.perf_counter()
        if policy.radii not in RADII:
            raise ValueError(f"radii must be one of {', '.join(RADII)}; got {policy.radii!r}")
        keep = np.setdiff1d(np.arange(len(numbers)), np.asarray(excluded, int))
        if not len(keep):
            raise ValueError("no atoms are left to map: every one of them is excluded")
        self.policy = policy
        self.cell = np.asarray(cell, float)
        self.frac = np.mod(np.asarray(frac, float)[keep], 1.0)
        self.numbers = np.asarray(numbers)[keep]
        self.radii = RADII[policy.radii][self.numbers] if radii is None else np.asarray(radii, float)[keep]
        if np.isnan(self.radii).any():
            missing = sorted(set(self.numbers[np.isnan(self.radii)].tolist()))
            raise ValueError(f"no {policy.radii} radius for atomic numbers {missing}")
        self.workers = worker_count(workers)
        (centres, heights, edges, self.edges_given_up), margin = skeleton(self.cell, self.frac, self.radii, self.workers)
        crystal = Crystal(self.cell, self.frac, self.radii, margin, self.workers)
        self.copy_atom = crystal.atom
        self.clearance = Clearance(crystal, self.workers)
        self._read(centres, heights, edges)
        self.seconds = time.perf_counter() - start
        self._grids = {}
        self._spheres = None
        self._symmetry = None

    def _read(self, centres, heights, edges):
        """Nodes and windows from the skeleton's vertices and edges."""
        if not len(edges):
            edges = [np.empty(0, int), np.empty(0, int), np.empty((0, 3), int), np.empty(0), np.empty((0, 3))]
        a, b, offset, window, where = edges
        top, shift = np.arange(len(heights)), np.zeros((len(heights), 3), int)
        while True:
            up, step = basins(heights, (top[a], top[b], offset + shift[b] - shift[a], window), self.policy.same_top_A)
            if np.array_equal(up[top], top):
                break
            shift, top = shift + step[top], up[top]
        nodes = np.unique(top[heights > 0])
        number = np.full(len(heights), -1)
        number[nodes] = np.arange(len(nodes))
        self._vertices = (centres, heights, number[top])
        point, height = self._undisplaced(centres[nodes], heights[nodes])
        self.node_height = settle(height, self.policy.same_top_A)
        self.node_frac = np.mod(np.round(np.mod(point @ np.linalg.inv(self.cell), 1.0), 9), 1.0)
        home = np.round((centres[nodes] @ np.linalg.inv(self.cell)) - self.node_frac).astype(int)
        across = window > 0
        a, b, offset, window, where = a[across], b[across], offset[across], window[across], where[across]
        first, second = number[top[a]], number[top[b]]
        place = where @ np.linalg.inv(self.cell) - shift[a] - home[first]
        offset = offset + shift[b] + home[second] - shift[a] - home[first]
        flip = (first > second) | ((first == second) & first_nonzero_negative(offset))
        first, second = np.where(flip, second, first), np.where(flip, first, second)
        place = np.where(flip[:, None], place - offset, place)
        offset = np.where(flip[:, None], -offset, offset)
        window = settle(window, self.policy.same_top_A)
        order = np.lexsort((-window, *offset.T[::-1], second, first))
        order = order[((first != second) | np.any(offset != 0, 1))[order]]
        rows = np.column_stack([first, second, offset])[order]
        distinct = np.ones(len(order), bool)
        distinct[1:] = np.any(rows[1:] != rows[:-1], 1)
        kept = order[distinct]
        self.edge_a, self.edge_b, self.edge_offset = first[kept], second[kept], offset[kept]
        self.edge_window, self.edge_point = window[kept], place[kept]

    def _undisplaced(self, points, heights, near=1e-4):
        """The same widest points for the atoms where they really are: equally far from every surface that touched."""
        crystal, points = self.clearance.crystal, points.copy()
        touching = [[] for _ in points]
        for radius, members, tree in crystal.groups:
            for row, found in enumerate(tree.query_ball_point(points, heights + radius + near)):
                touching[row].extend(members[found])
        for row, copies in enumerate(touching):
            position, radius = crystal.positions[copies], crystal.radii[crystal.atom[copies]]
            point, height = points[row], heights[row]
            for _ in range(4):
                away = point - position
                distance = np.linalg.norm(away, axis=1)
                step = np.linalg.lstsq(np.column_stack([away / distance[:, None], -np.ones(len(away))]),
                                       height + radius - distance, rcond=1e-9)[0]
                point, height = point + step[:3], height + step[3]
            if np.linalg.norm(point - points[row]) < 0.01:
                points[row] = point
        return points, self.clearance(points) if len(points) else heights

    def symmetry(self):
        """Space-group rotations, translations and the symbol, from spglib at the policy's tolerance."""
        if self._symmetry is None:
            data = self.standard()
            self._symmetry = (data.rotations, data.translations, f"{data.international} ({data.number})")
        return self._symmetry

    def standard(self):
        """spglib's dataset for this cell (standardization included), at the policy's tolerance."""
        if getattr(self, "_standard", None) is None:
            if self.clearance.kernels is not None:
                from .spacegroup import p1_dataset
                from .repetition import repeated_dataset

                self._standard = repeated_dataset(self.cell, self.frac, self.numbers, self.policy.symprec)
                self._symmetry_mode = "exact-repeat" if self._standard is not None else "spglib"
                if self._standard is None:
                    self._standard = p1_dataset(self.cell, self.frac, self.numbers, self.policy.symprec, self.workers)
                    if self._standard is not None:
                        self._symmetry_mode = "certified-P1"
            if getattr(self, "_standard", None) is None:
                self._standard = spglib.get_symmetry_dataset((self.cell, self.frac, self.numbers),
                                                             symprec=self.policy.symprec)
            if self._standard is None:
                raise ValueError(f"spglib cannot read this structure's symmetry at {self.policy.symprec} A: "
                                 "are two atoms at one place?")
        return self._standard

    def operations(self):
        """The crystal's whole space group, from spglib's standardized cell, as (A, b) acting on this cell's
        fractional coordinates (x -> A x + b): a supercell keeps every operation of its crystal, including those
        that do not map its own cell edges onto each other, and the standardized cell's lattice translations, which
        in a supercell move one copy of a pore onto another."""
        if getattr(self, "_operations", None) is None:
            data = self.standard()
            P = np.asarray(data.transformation_matrix, float)
            p = np.asarray(data.origin_shift, float)
            inverse = np.linalg.inv(P)
            group = (spglib.get_symmetry_from_database(data.hall_number)
                     if self.clearance.kernels is not None else None)
            if group is None:
                group = spglib.get_symmetry((data.std_lattice, data.std_positions, data.std_types),
                                            symprec=self.policy.symprec)
            reach = int(np.ceil(np.abs(P).sum(1).max()))
            steps = np.array(np.meshgrid(*[np.arange(reach + 1)] * 3, indexing="ij")).reshape(3, -1).T
            lattice = np.unique(np.round((steps @ inverse.T) % 1, 6) % 1, axis=0)
            self._operations = [(inverse @ W @ P, inverse @ (W @ p + w - p) + t)
                                for W, w in zip(group["rotations"], group["translations"]) for t in lattice]
        return self._operations

    def node_images(self, nodes):
        """A KD-tree over the given nodes and their 26 neighbouring lattice copies, and which node each point is."""
        copies = (self.node_frac[nodes][None] + SHIFTS[:, None]).reshape(-1, 3) @ self.cell
        return cKDTree(copies), np.tile(nodes, len(SHIFTS))

    def grid(self, spacing, floor):
        """Clearance at each grid point of the stored cell, and the node each point with clearance of at least `floor`
        belongs to: that of the empty sphere it lies deepest in, by the power of a point. Kept, and measured again
        only when a lower floor is asked for. `place` gives the points' positions."""
        kept = self._grids.get(spacing)
        if kept is None or kept[0] > floor:
            if self._spheres is None:
                centres, heights, node = self._vertices
                used = (heights > 0) & (node >= 0)
                self._spheres = Spheres(self.cell, centres[used], heights[used], node[used])
            kept = (floor, *grid_fields(self.clearance.crystal, self._spheres, grid_shape(self.cell, spacing), floor, self.workers, self.clearance.kernels))
            self._grids[spacing] = kept
        return kept[1:]

    def place(self, shape, index):
        """Cartesian positions of the grid points with the given (n, 3) indices."""
        return grid_positions(self.cell, np.asarray(shape), index)
