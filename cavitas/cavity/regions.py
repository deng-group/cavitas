"""One cavity, however many clearance maxima it holds: maxima grouped into cavities, and cavities as regions.

A cavity search finds every local maximum of the clearance (the distance to the
nearest atom surface) and draws each as a sphere. A cavity that is not round --
a long channel segment, a bent pocket -- holds several maxima, so it used to be
drawn as several spheres. Here maxima are grouped into cavities:

Continuous clearance maxima and window saddles define a periodic network.
Windows join their current components widest first when the smaller component's
top minus its window is at most ``narrowing`` (default 0.4 angstrom). Exact
space-group orbits are unanimous; approximate symmetry never decides merges.
A grid samples the steepest-ascent regions of that same continuous partition.

A cavity is then drawn either as its largest sphere (:func:`one_per_cavity`)
or as the region of space it owns (:func:`find_regions`): every grid point the
probe's centre can stand on, given to the cavity whose maxima it is reached
from along the highest clearance, with periodic ascents across cell faces.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np


#: How much narrower than the smaller maximum's free radius a window has to be,
#: in angstroms, before the two are two cavities.
NARROWING = 0.4

#: Grid spacing of a region map, in angstroms.
SPACING = 0.15


@dataclass(frozen=True, slots=True)
class Region:
    """One cavity drawn as the space it owns."""

    label: str
    """The label of the cavity's largest maximum."""
    members: tuple[str, ...]
    """The labels of every maximum the cavity holds, largest first."""
    free_radius: float
    volume: float
    """Volume, in cubic angstroms, the probe's centre can stand on in this cavity."""


@dataclass(frozen=True, slots=True)
class RegionMap:
    """Every cavity of one structure as a region of a periodic grid."""

    labels: np.ndarray
    """Per grid point, the index (1, 2, ...) into ``regions`` plus one, or 0 where no cavity reaches."""
    matrix: np.ndarray
    regions: tuple[Region, ...]
    probe: float

    def region_at(self, fractional: Any) -> np.ndarray:
        """Per fractional position, the region index plus one at its grid point, 0 if none."""
        return _label_at(self.labels, fractional)


def cavity_groups(structure: Any, cavities: Sequence[Any], *, narrowing: float = NARROWING,
                  excluded_indices: Iterable[int] = (), probe: float = 0.3, spacing: float = SPACING,
                  radii: str = "pymatgen") -> list[int]:
    """Per cavity sphere, the index of the cavity it belongs to (0, 1, ... by its largest member's order).

    ``cavities`` are labelled clearance maxima (:func:`find_cavities`); the label's letter is its symmetry family.
    """
    from .network_regions import partition

    # Only the upper-bound grid is needed to enumerate exact contact candidates;
    # grouping alone never allocates or samples the display's finer region map.
    prepared = partition(structure, probe, max(spacing, .6), narrowing, excluded_indices, radii, sample=False)
    return prepared.spheres(list(cavities))[1]


def one_per_cavity(structure: Any, cavities: Sequence[Any], *, narrowing: float = NARROWING,
                   excluded_indices: Iterable[int] = (), probe: float = 0.3, radii: str = "pymatgen") -> list[Any]:
    """The largest sphere of each cavity, in the order the spheres came in."""
    cavities = list(cavities)
    groups = cavity_groups(structure, cavities, narrowing=narrowing, excluded_indices=excluded_indices, probe=probe,
                           radii=radii)
    best: dict[int, int] = {}
    for index, group in enumerate(groups):
        if group not in best or cavities[index].free_radius > cavities[best[group]].free_radius:
            best[group] = index
    kept = set(best.values())
    return [cavity for index, cavity in enumerate(cavities) if index in kept]


def find_regions(structure: Any, cavities: Sequence[Any], *, probe: float = 0.0, narrowing: float = NARROWING,
                 spacing: float = SPACING, excluded_indices: Iterable[int] = (), radii: str = "pymatgen") -> RegionMap:
    """Every cavity as the grid points it owns where the probe's centre can stand; see the module."""
    if spacing <= 0 or probe < 0:
        raise ValueError("spacing must be positive and probe not negative")
    cavities = list(cavities)
    _clearance, grid, groups = _grouped(structure, cavities, narrowing, excluded_indices, probe, spacing, radii)
    return region_map(cavities, grid, groups, np.asarray(structure.lattice.matrix, dtype=float), probe)


def _grouped(structure: Any, cavities: list[Any], narrowing: float, excluded_indices: Iterable[int], probe: float,
             spacing: float, radii: str = "pymatgen") -> tuple[np.ndarray, np.ndarray, list[int]]:
    """Sample the canonical continuous partition and assign every supplied sphere to it."""
    from .network_regions import partition

    prepared = partition(structure, probe, spacing, narrowing, excluded_indices, radii)
    grid, groups = prepared.spheres(cavities)
    return prepared.clearance, grid, groups


def region_map(cavities: Sequence[Any], grid: np.ndarray, groups: Sequence[int], matrix: np.ndarray,
               probe: float) -> RegionMap:
    """The cavities as a region map: ``grid`` holds ``g + 1`` where cavity ``g`` is, and ``groups`` is each
    sphere's cavity."""
    present = sorted(set(groups))
    if not present:
        return RegionMap(np.zeros(grid.shape, dtype=np.int32), matrix, (), float(probe))
    voxel = abs(np.linalg.det(matrix)) / grid.size
    sizes = np.bincount(grid.ravel(), minlength=max(present) + 2)
    regions = []
    for group in present:
        members = sorted((c for c, g in zip(cavities, groups) if g == group), key=lambda c: -c.free_radius)
        regions.append(Region(members[0].label, tuple(c.label for c in members), float(members[0].free_radius),
                              float(sizes[group + 1] * voxel)))
    return RegionMap(grid.astype(np.int32), matrix, tuple(regions), float(probe))

def _label_at(labels: np.ndarray, fractional: Any) -> np.ndarray:
    points = np.atleast_2d(np.asarray(fractional, dtype=float))
    shape = np.array(labels.shape)
    index = np.floor(np.mod(points, 1.0) * shape).astype(int) % shape
    return labels[index[:, 0], index[:, 1], index[:, 2]]
