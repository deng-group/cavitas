"""The map of a frame's empty space: its widest points, the exact windows between them, symmetry, grid owners."""

import time
from dataclasses import dataclass

import numpy as np
import spglib
from ase.data.vdw_alvarez import vdw_radii
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

from .geometry import (SHIFTS, Clearance, ascend, grid_points, neighbour_triangles, periodic_copies, plane_spacings,
                       tangent_spheres, weighted_delaunay, window_points)
from .native import worker_count
from .stopping import checkpoint

RADII = {"alvarez": vdw_radii}


@dataclass(frozen=True)
class Policy:
    """The constants that decide what the map is. Change one and the map is a different map."""

    radii: str = "alvarez"
    core_A: float = 4.0
    """How far outside the cell a node may sit and still be kept, so every window of a home node is found."""
    margin_A: float = 10.0
    """How far outside the cell atoms are copied in, so every kept node's tetrahedron is complete."""
    same_point_A: float = 0.05
    """Walkers that stop closer than this have reached one widest point."""
    snap_A: float = 0.1
    """A widest point takes the exact position and clearance of an empty sphere touching four atoms this close."""
    gate_step_A: float = 0.02
    """How far to either side of a window its two walkers start uphill."""
    seed_reach_A: float = 1.0
    """Tetrahedra whose centroid lies within this of the cell walk uphill, so grid points in the cell find a space."""
    line_step_A: float = 0.02
    """Sampling step along the straight line between two close widest points."""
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


def first_nonzero_negative(offsets):
    return offsets[np.arange(len(offsets)), (offsets != 0).argmax(1)] < 0


class Map:
    """Nodes (the widest points of the empty space, one per lattice orbit) and the windows between them.

    A window is where the passage between two spaces is narrowest: the point in the plane of three atoms equally far
    from their three surfaces, taken for every three neighbouring atoms. From just either side of it clearance rises
    to a widest point, so the window joins the two widest points reached by walking uphill from it, with its own
    clearance. Every empty sphere touching four atoms walks uphill too, which places each tetrahedron in a space.

    cell: 3x3 lattice vectors as rows, angstrom. frac: (n, 3) fractional coordinates. numbers: (n,) atomic numbers.
    excluded: indices of atoms that are not framework (guests), left out of the map. workers: processes for the
    geometry queries (-1 automatic, at most 16; 1 when frames are already built in parallel)."""

    def __init__(self, cell, frac, numbers, excluded=(), policy=Policy(), workers=-1):
        start = time.perf_counter()
        if policy.radii not in RADII:
            raise ValueError(f"radii must be one of {', '.join(RADII)}; got {policy.radii!r}")
        keep = np.setdiff1d(np.arange(len(numbers)), np.asarray(excluded, int))
        self.policy = policy
        self.cell = np.asarray(cell, float)
        self.frac = np.mod(np.asarray(frac, float)[keep], 1.0)
        self.numbers = np.asarray(numbers)[keep]
        self.radii = np.array([RADII[policy.radii][z] for z in self.numbers])
        if np.isnan(self.radii).any():
            missing = sorted(set(self.numbers[np.isnan(self.radii)].tolist()))
            raise ValueError(f"no {policy.radii} radius for atomic numbers {missing}")
        inverse = np.linalg.inv(self.cell)
        positions, atom = periodic_copies(self.frac, self.cell, policy.margin_A)
        self.copy_atom = atom
        atom_radii = self.radii[atom]
        self.workers = worker_count(workers)
        self.clearance = Clearance(positions, atom_radii, self.workers)

        checkpoint()
        simplices, power_vertex, _ = weighted_delaunay(positions, atom_radii)
        checkpoint()
        core = policy.core_A / plane_spacings(self.cell)
        power_frac = power_vertex @ inverse
        near = np.all((power_frac >= -core - 0.1) & (power_frac < 1 + core + 0.1), 1)
        centres, heights = power_vertex.copy(), np.full(len(power_vertex), -np.inf)
        centres[near], heights[near] = tangent_spheres(positions[simplices[near]], atom_radii[simplices[near]],
                                                       power_vertex[near], self.clearance)
        kept = near & np.all((centres @ inverse >= -core) & (centres @ inverse < 1 + core), 1)

        triangles = neighbour_triangles(simplices, positions, self.clearance.kernels)
        checkpoint()
        gate, normal = window_points(positions[triangles], atom_radii[triangles])
        home_gate = np.all(np.isfinite(gate), 1)
        home_gate[home_gate] = np.all(np.floor(gate[home_gate] @ inverse) == 0, 1)
        triangles, gate, normal = triangles[home_gate], gate[home_gate], normal[home_gate]
        own = (np.linalg.norm(gate[:, None] - positions[triangles], axis=2) - atom_radii[triangles]).mean(1)
        open_gate = (own > 0) & (np.abs(self.clearance(gate) - own) < 1e-6)
        gate, normal, window = gate[open_gate], normal[open_gate], own[open_gate]
        aside = policy.gate_step_A * normal / np.linalg.norm(normal, axis=1, keepdims=True)

        seeds = np.flatnonzero(kept & np.all(np.abs(positions[simplices].mean(1) @ inverse - 0.5) < 0.5 + self.policy.seed_reach_A / plane_spacings(self.cell), 1))
        ends = ascend(self.clearance, np.concatenate([gate + aside, gate - aside, centres[seeds]]))
        node_of_end, end_shift = self._widest_points(ends, centres[near], heights[near])

        a, b = node_of_end[:len(gate)], node_of_end[len(gate):2 * len(gate)]
        shift_a, shift_b = end_shift[:len(gate)], end_shift[len(gate):2 * len(gate)]
        offset, point = shift_b - shift_a, gate @ inverse - shift_a
        close = self._overlapping_widest_points()
        a, b, offset = np.r_[a, close[0]], np.r_[b, close[1]], np.r_[offset, close[2]]
        window, point = np.r_[window, close[3]], np.r_[point, close[4]]
        flip = (a > b) | ((a == b) & first_nonzero_negative(offset))
        a, b = np.where(flip, b, a), np.where(flip, a, b)
        point = np.where(flip[:, None], point + offset, point)
        offset = np.where(flip[:, None], -offset, offset)
        order = np.lexsort((-window, *offset.T[::-1], b, a))
        order = order[(((a != b) | np.any(offset != 0, 1)) & (a >= 0) & (b >= 0))[order]]
        rows = np.column_stack([a, b, offset])[order]
        distinct = np.ones(len(order), bool)
        distinct[1:] = np.any(rows[1:] != rows[:-1], 1)
        keep_edges = order[distinct]
        self.edge_a, self.edge_b, self.edge_offset = a[keep_edges], b[keep_edges], offset[keep_edges]
        self.edge_window, self.edge_point = window[keep_edges], point[keep_edges]

        self.tet_points = positions[simplices[seeds]]
        self.tet_node = node_of_end[2 * len(gate):]
        self.seconds = time.perf_counter() - start
        self._grids = {}
        self._symmetry = None

    def _widest_points(self, ends, sphere_centres, sphere_heights):
        """The widest point each walker reached, as a node. A walker that stopped within `snap_A` of an empty sphere
        touching four atoms at least as wide takes that sphere's exact centre and clearance; walkers then within
        `same_point_A` of each other, across cell edges, share a node at the highest of them. A walker that left
        the core region gets node -1. Returns each walker's node and the lattice shift of its copy."""
        inverse = np.linalg.inv(self.cell)
        height = self.clearance(ends)
        if len(sphere_centres) and self.clearance.kernels is not None and hasattr(self.clearance.kernels, "highest_spheres"):
            top = self.clearance.kernels.highest_spheres(ends, np.ascontiguousarray(sphere_centres),
                                                        np.ascontiguousarray(sphere_heights), self.policy.snap_A)
            snap = (top >= 0) & (sphere_heights[np.maximum(top, 0)] >= height - 1e-9)
            ends[snap], height[snap] = sphere_centres[top[snap]], sphere_heights[top[snap]]
        else:
            close = cKDTree(sphere_centres).query_ball_point(ends, self.policy.snap_A, workers=self.workers)
            for walker, spheres in enumerate(close):
                if spheres:
                    top = spheres[int(np.argmax(sphere_heights[spheres]))]
                    if sphere_heights[top] >= height[walker] - 1e-9:
                        ends[walker], height[walker] = sphere_centres[top], sphere_heights[top]
        frac = ends @ inverse
        inside = np.all((frac >= -self.policy.core_A / plane_spacings(self.cell)) &
                        (frac < 1 + self.policy.core_A / plane_spacings(self.cell)), 1)
        home = np.mod(frac, 1.0) @ self.cell
        if self.clearance.kernels is not None:
            from .widest import walker_components

            group = walker_components(home, self.cell, self.policy.same_point_A, self.workers)
        else:
            copies = (home[None] + SHIFTS[:, None] @ self.cell).reshape(-1, 3)
            pairs = cKDTree(copies).query_ball_point(home, self.policy.same_point_A, workers=self.workers)
            source = np.repeat(np.arange(len(home)), [len(p) for p in pairs])
            target = np.concatenate(pairs).astype(int) % len(home)
            graph = coo_matrix((np.ones(len(source)), (source, target)), shape=(len(home), len(home)))
            group = connected_components(graph, directed=False)[1]
        group = np.where(inside, group, -1)
        names, group = np.unique(group, return_inverse=True)
        group = np.where(names[group] >= 0, group - (names[0] < 0), -1)
        best = np.full(group.max() + 1, -1)
        for walker in np.argsort(height, kind="stable"):
            if group[walker] >= 0:
                best[group[walker]] = walker
        self.node_frac = np.mod(np.round(np.mod(frac[best], 1.0), 9), 1.0)
        self.node_height = height[best]
        shift = np.round(frac - self.node_frac[np.maximum(group, 0)]).astype(int)
        return group, shift

    def _overlapping_widest_points(self):
        """Windows between nodes whose empty spheres overlap, measured along the straight line between them: clearance
        sampled every `line_step_A`, less half a step, a passage that certainly exists. It catches the few saddles
        between two close widest points that no three neighbouring atoms make."""
        step = self.policy.line_step_A
        home = self.node_frac @ self.cell
        copies = (self.node_frac[None] + SHIFTS[:, None]).reshape(-1, 3) @ self.cell
        owner, shift = np.tile(np.arange(len(home)), len(SHIFTS)), np.repeat(SHIFTS, len(home), 0)
        reach = cKDTree(copies).query_ball_point(home, 2 * self.node_height.max(), workers=self.workers)
        first = np.repeat(np.arange(len(home)), [len(r) for r in reach])
        second = np.concatenate(reach).astype(int)
        length = np.linalg.norm(copies[second] - home[first], axis=1)
        pair = (length < self.node_height[first] + self.node_height[owner[second]]) & (
            (first < owner[second]) | ((first == owner[second]) & first_nonzero_negative(shift[second])
                                       & np.any(shift[second] != 0, 1)))
        first, second, length = first[pair], second[pair], length[pair]
        counts = np.ceil(length / step).astype(int) + 1
        line = np.repeat(np.arange(len(first)), counts)
        along = np.concatenate([np.linspace(0, 1, k) for k in counts]) if len(counts) else np.empty(0)
        points = home[first][line] + along[:, None] * (copies[second] - home[first])[line]
        if self.clearance.frames is None:
            # Keep the original oracle, including its stable tie selection, independently testable.
            clearance = self.clearance(points)
            lowest = np.full(len(first), np.inf)
            np.minimum.at(lowest, line, clearance)
            at = np.full(len(first), -1)
            for k in np.argsort(-clearance, kind="stable"):
                at[line[k]] = k
        else:
            clearance = self.clearance.lines(points, counts)
            starts = np.r_[0, np.cumsum(counts[:-1])] if len(counts) else np.empty(0, int)
            lowest = np.minimum.reduceat(clearance, starts)
            # Stable descending argsort followed by overwrite selected the LAST equal minimum.
            at = np.maximum.reduceat(np.where(clearance == lowest[line], np.arange(len(clearance)), -1), starts)
        return first, owner[second], shift[second], lowest - step / 2, points[at] @ np.linalg.inv(self.cell)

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

    def containing_nodes(self, points, chunk=20000):
        """The node of the tetrahedron containing each point: the 8 nearest tetrahedra first, then 32 for the rest."""
        if not hasattr(self, "_locate"):
            corner = self.tet_points[:, 0]
            spans = np.transpose(self.tet_points[:, 1:] - corner[:, None], (0, 2, 1))
            flat_tet = np.abs(np.linalg.det(spans)) < 1e-9
            spans[flat_tet] = np.eye(3)
            to_local = np.linalg.inv(spans)
            to_local[flat_tet] = np.nan
            self._locate = (cKDTree(self.tet_points.mean(1)), corner, to_local)
        tree, corner, to_local = self._locate
        node = np.full(len(points), -1)
        # A small cell has fewer tetrahedra than 32, or than 8: only the ones there are are asked for, since a
        # missing neighbour comes back as an index one past the last.
        for k in sorted({min(8, tree.n), min(32, tree.n)}):
            todo = np.flatnonzero(node < 0)
            for start in range(0, len(todo), chunk):
                checkpoint()
                rows = todo[start:start + chunk]
                _, candidates = tree.query(points[rows], k=k, workers=self.workers)
                candidates = np.asarray(candidates).reshape(len(rows), k)
                # The first candidate that holds the point is its tetrahedron, and most points are in one of the
                # first two, so each is tried only on the points still without one.
                for place in range(k):
                    tetrahedra = candidates[:, place]
                    local = np.einsum("pij,pj->pi", to_local[tetrahedra], points[rows] - corner[tetrahedra])
                    inside = np.all(local >= -1e-9, -1) & (local.sum(-1) <= 1 + 1e-9)
                    node[rows[inside]] = self.tet_node[tetrahedra[inside]]
                    rows, candidates = rows[~inside], candidates[~inside]
                    if not len(rows):
                        break
        return node

    def grid(self, spacing, floor=-np.inf):
        """Grid points on the stored cell, their clearance, and the node of the tetrahedron containing each point
        with clearance at least `floor` (-1 outside every tetrahedron, -2 for points below every floor asked so
        far). Points are located once, the first time a floor reaches them."""
        if spacing not in self._grids:
            points = grid_points(self.cell, spacing)
            self._grids[spacing] = (points, self.clearance(points), np.full(points.shape[:-1], -2))
        points, height, node = self._grids[spacing]
        todo = (node == -2) & (height >= floor)
        if todo.any():
            node[todo] = self.containing_nodes(points[todo])
        return self._grids[spacing]
