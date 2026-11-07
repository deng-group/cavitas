"""Where a rigid guest fits inside one cavity, and how the search stays cheap.

Measuring every pose is out of reach. A cavity of ordinary size sampled at the
default resolution offers tens of thousands of translations, and a thousand
orientations are tried at each, so the pose count runs into the tens of
millions and each pose has to be measured against the framework.

The search here measures a small fraction of them and still returns exactly
what measuring all of them returns. Clearance is one-Lipschitz in position: it
cannot change faster than the point moves. Sampling it once on a grid therefore
bounds every pose near each node, and a pose whose bound falls below a margin
already achieved cannot be the answer and is dropped without being measured.
See :class:`ClearanceGrid`.

Not public API. ``guest.insertion`` is the only intended caller.
"""

from __future__ import annotations

from dataclasses import dataclass
from itertools import product
from math import ceil, sqrt
from typing import Any

import numpy as np
from scipy.spatial import cKDTree

from ..queries import query_workers
from .geometry import Guest, _element_radius


# Margins are compared after rounding to twelve decimals, so a pose within this
# of the best one may still win on the tie-break and has to be measured.
MARGIN_TOLERANCE = 1e-9



@dataclass(slots=True)
class FrameworkIndex:
    trees: tuple[tuple[float, str, cKDTree], ...]


def framework_index(framework: Any) -> FrameworkIndex:
    shifts = np.asarray(list(product((-1, 0, 1), repeat=3)), dtype=float)
    fractional = np.asarray([site.frac_coords for site in framework])
    replicated = (fractional[None, :, :] + shifts[:, None, :]).reshape(-1, 3)
    coords = np.asarray(framework.lattice.get_cartesian_coords(replicated))
    base_symbols = [_site_symbol(site) for site in framework]
    symbols = np.tile(np.asarray(base_symbols), len(shifts))
    trees = []
    for symbol in sorted(set(base_symbols)):
        mask = symbols == symbol
        trees.append((_element_radius(symbol), symbol, cKDTree(coords[mask])))
    return FrameworkIndex(tuple(trees))


def _site_symbol(site: Any) -> str:
    species, _occupancy = max(site.species.items(), key=lambda item: item[1])
    return species.symbol


def pose_contacts(
    index: FrameworkIndex, positions: np.ndarray, guest: Guest, scale: float
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """The tightest contact of every pose: its margin, distance and atom pair."""
    best_margin = np.full(len(positions), np.inf)
    best_distance = np.full(len(positions), np.inf)
    best_framework = np.full(len(positions), "", dtype=object)
    best_guest = np.full(len(positions), "", dtype=object)
    workers = query_workers(len(positions))
    for atom, (symbol, radius) in enumerate(zip(guest.symbols, guest.radii)):
        for framework_radius, framework_symbol, tree in index.trees:
            distances, _neighbors = tree.query(positions[:, atom, :], workers=workers)
            margins = distances - scale * (radius + framework_radius)
            update = margins < best_margin
            best_margin[update] = margins[update]
            best_distance[update] = distances[update]
            best_framework[update] = framework_symbol
            best_guest[update] = symbol
    return best_margin, best_distance, best_guest, best_framework


def pose_metrics(
    index: FrameworkIndex, positions: np.ndarray, guest: Guest, scale: float
) -> tuple[float, float, str, str, int]:
    best_margin, best_distance, best_guest, best_framework = pose_contacts(index, positions, guest, scale)
    pose = max(
        range(len(positions)),
        key=lambda item: (round(float(best_margin[item]), 12), -item),
    )
    return (
        float(best_margin[pose]),
        float(best_distance[pose]),
        str(best_guest[pose]),
        str(best_framework[pose]),
        pose,
    )


def wall_clearances(index: FrameworkIndex, points: np.ndarray, scale: float) -> np.ndarray:
    """Room left at each point before a guest atom of zero radius would touch.

    A guest atom of radius ``r`` has margin ``wall_clearance(point) - scale * r``
    there, so one field answers for every element in the guest.
    """
    best = np.full(len(points), np.inf)
    workers = query_workers(len(points))
    for framework_radius, _symbol, tree in index.trees:
        distances, _neighbors = tree.query(points, workers=workers)
        best = np.minimum(best, distances - scale * framework_radius)
    return best


def _periodic_steps(lattice: Any) -> np.ndarray:
    """Lattice translations that could carry a guest onto its own image."""
    reduced = lattice.get_lll_reduced_lattice().matrix
    steps = np.asarray([step for step in product(range(-2, 3), repeat=3) if step != (0, 0, 0)], dtype=float)
    return steps @ reduced


def self_overlap_mask(guest: Guest, rotations: np.ndarray, lattice: Any, block: int = 64) -> np.ndarray:
    """Which orientations put the guest into contact with its periodic image.

    The lattice reduction and the translation list depend only on the cell, so
    they are built once for the whole orientation set rather than rebuilt for
    each orientation, and the contact test runs a block of orientations at a
    time.
    """
    translations = _periodic_steps(lattice)
    contact = guest.radii[:, None] + guest.radii[None, :] - 1e-10
    overlaps = np.zeros(len(rotations), dtype=bool)
    for begin in range(0, len(rotations), block):
        stop = min(begin + block, len(rotations))
        rotated = np.einsum("aj,rkj->rak", guest.offsets, rotations[begin:stop])
        separations = rotated[:, :, None, :] - rotated[:, None, :, :]
        distances = np.linalg.norm(separations[:, None, :, :, :] + translations[None, :, None, None, :], axis=-1)
        overlaps[begin:stop] = np.any(distances < contact, axis=(1, 2, 3))
    return overlaps


# Nodes of the clearance grid the bounded search precomputes. Above this the
# grid would cost more than the scan it saves, and the search falls back to
# testing every pose.


_GRID_NODE_BUDGET = 2 * 10**7


@dataclass(slots=True)
class _ClearanceGrid:
    """Wall clearance sampled on the translation grid, extended by the guest.

    The translations are multiples of the search spacing, so the position of
    every guest atom in every pose sits within half a grid diagonal of a node of
    this grid. Clearance moves no faster than the point does, which turns a
    sampled node into a bound on the poses around it:

        |clearance(p) - clearance(node)| <= |p - node|

    That is what lets the search reject the great majority of poses without
    measuring them, and it is exact: a rejected pose is one that provably
    cannot beat a pose already measured.
    """

    values: np.ndarray
    reach: int
    extent: np.ndarray
    vacant: np.ndarray
    bound: np.ndarray
    scratch: np.ndarray

    def window(self, shift: np.ndarray) -> tuple[slice, slice, slice]:
        """The block of nodes a guest atom displaced by ``shift`` samples."""
        return tuple(
            slice(self.reach + shift[axis], self.reach + shift[axis] + self.extent[axis]) for axis in range(3)
        )


def _clearance_grid(
    index: FrameworkIndex,
    guest: Guest,
    center: np.ndarray,
    steps: np.ndarray,
    vacant: np.ndarray,
    spacing: float,
    scale: float,
) -> _ClearanceGrid | None:
    """Sample wall clearance over every point any pose can reach."""
    low = steps.min(axis=0)
    extent = steps.max(axis=0) - low + 1
    reach = int(ceil(float(np.max(np.linalg.norm(guest.offsets, axis=1))) / spacing)) + 1
    shape = extent + 2 * reach
    if int(np.prod(shape)) > _GRID_NODE_BUDGET:
        return None

    origin = low - reach
    axes = [(origin[axis] + np.arange(shape[axis])) * spacing for axis in range(3)]
    squared = axes[0][:, None, None] ** 2 + axes[1][None, :, None] ** 2 + axes[2][None, None, :] ** 2
    limit = (
        float(np.max(np.linalg.norm(steps * spacing, axis=1)))
        + float(np.max(np.linalg.norm(guest.offsets, axis=1)))
        + spacing * sqrt(3.0)
    )
    # Nodes no pose can reach stay at infinity: an unreachable node never sets
    # the bound, and leaving it out keeps the clearance query proportional to
    # the volume actually searched.
    reachable = squared <= limit * limit
    values = np.full(shape, np.inf)
    grid = np.stack(np.meshgrid(*axes, indexing="ij"), axis=-1)
    values[reachable] = wall_clearances(index, center + grid[reachable], scale)
    return _ClearanceGrid(
        values=values,
        reach=reach,
        extent=extent,
        vacant=vacant,
        # The bound is rebuilt once per orientation, so its working arrays are
        # allocated with the grid rather than on every rebuild.
        bound=np.empty(tuple(extent)),
        scratch=np.empty(tuple(extent)),
    )


def _pose_bounds(
    grid: _ClearanceGrid, guest: Guest, rotation: np.ndarray, spacing: float, scale: float
) -> np.ndarray:
    """Upper bound on the margin of every translation at one orientation.

    Writes into the grid's own working array, so the result is only valid until
    the next call.
    """
    rotated = guest.offsets @ rotation.T
    shifts = np.rint(rotated / spacing).astype(int)
    residuals = np.linalg.norm(rotated - spacing * shifts, axis=1)
    for atom in range(len(guest.offsets)):
        offset = residuals[atom] - scale * guest.radii[atom]
        if atom == 0:
            np.add(grid.values[grid.window(shifts[atom])], offset, out=grid.bound)
            continue
        np.add(grid.values[grid.window(shifts[atom])], offset, out=grid.scratch)
        np.minimum(grid.bound, grid.scratch, out=grid.bound)
    grid.bound[grid.vacant] = -np.inf
    return grid.bound


def best_pose(
    index: FrameworkIndex,
    guest: Guest,
    center: np.ndarray,
    translations: np.ndarray,
    rotations: list[np.ndarray],
    orientations: np.ndarray,
    spacing: float,
    scale: float,
) -> tuple[float, float, str, str, int, int]:
    """The best pose over every orientation and translation offered.

    ``orientations`` lists the orientations worth searching, in the order they
    were generated. Ties go to the largest margin, then the earliest
    orientation, then the earliest translation, which is the order the pose
    lists themselves are built in.

    Every pose is still accounted for. Most are dismissed by the bound in
    :class:`_ClearanceGrid` rather than measured, because a pose whose bound
    falls below a margin already achieved cannot be the answer.
    """
    steps = np.rint(translations / spacing).astype(int)
    # Where each translation sits in the box the grid windows cover, and where it
    # sits in the caller's ordering. A cell of the box with no translation in it
    # is one the cavity did not claim, and no pose may be placed there.
    extent = steps.max(axis=0) - steps.min(axis=0) + 1
    box = np.full(tuple(extent), -1, dtype=np.int64)
    box[tuple((steps - steps.min(axis=0)).T)] = np.arange(len(translations))
    grid = _clearance_grid(index, guest, center, steps, box < 0, spacing, scale)
    if grid is None:
        return exhaustive_best_pose(index, guest, center, translations, rotations, orientations, scale)

    bounds = np.empty(len(orientations))
    peaks = np.empty(len(orientations), dtype=np.int64)
    for position, orientation in enumerate(orientations):
        bound = _pose_bounds(grid, guest, rotations[orientation], spacing, scale)
        peaks[position] = int(np.argmax(bound))
        bounds[position] = bound.flat[peaks[position]]

    # Measuring the best-bounded pose of every orientation costs one batch and
    # gives a margin no search can beat by more than half a grid diagonal.
    peak_translations = box.flat[peaks]
    rotated = np.asarray([guest.offsets @ rotations[orientation].T for orientation in orientations])
    peak_positions = center + translations[peak_translations][:, None, :] + rotated
    margins, _distances, _guests, _frameworks = pose_contacts(index, peak_positions, guest, scale)

    # Every measured pose raises the floor, and an orientation whose bound sits
    # under the floor holds nothing that can win. Taking the orientations in
    # order of their bounds therefore settles the answer in a few of them.
    floor = float(np.max(margins))
    best: tuple[float, float, str, str, int, int] | None = None
    for position in np.argsort(-bounds, kind="stable"):
        if bounds[position] < floor - MARGIN_TOLERANCE:
            break
        orientation = int(orientations[position])
        bound = _pose_bounds(grid, guest, rotations[orientation], spacing, scale)
        selected = np.sort(box[bound >= floor - MARGIN_TOLERANCE])
        if len(selected) == 0:
            continue
        positions = center + translations[selected][:, None, :] + rotated[position][None, :, :]
        margin, distance, guest_symbol, framework_symbol, pose = pose_metrics(index, positions, guest, scale)
        candidate = (margin, distance, guest_symbol, framework_symbol, orientation, int(selected[pose]))
        if best is None or _pose_order(candidate) > _pose_order(best):
            best = candidate
        floor = max(floor, best[0])
    if best is None:
        raise ValueError("every orientation overlaps a periodic image of the guest")
    return best


def _pose_order(candidate: tuple[float, float, str, str, int, int]) -> tuple[float, int, int]:
    """Ranking key: largest margin, then earliest orientation and translation."""
    return (round(candidate[0], 12), -candidate[4], -candidate[5])


def exhaustive_best_pose(
    index: FrameworkIndex,
    guest: Guest,
    center: np.ndarray,
    translations: np.ndarray,
    rotations: list[np.ndarray],
    orientations: np.ndarray,
    scale: float,
) -> tuple[float, float, str, str, int, int]:
    """Measure every pose. Used when the bounding grid would not fit in memory."""
    best: tuple[float, float, str, str, int, int] | None = None
    for orientation in orientations:
        orientation = int(orientation)
        rotated = guest.offsets @ rotations[orientation].T
        positions = center[None, None, :] + translations[:, None, :] + rotated[None, :, :]
        margin, distance, guest_symbol, framework_symbol, pose = pose_metrics(index, positions, guest, scale)
        candidate = (margin, distance, guest_symbol, framework_symbol, orientation, pose)
        if best is None or _pose_order(candidate) > _pose_order(best):
            best = candidate
    if best is None:
        raise ValueError("every orientation overlaps a periodic image of the guest")
    return best
