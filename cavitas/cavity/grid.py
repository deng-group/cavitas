"""Sampled regions and spheres from the canonical continuous cavity network.

Accuracy controls region sampling, with the same exact peaks, windows and
unanimous orbit merge at every spacing.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import replace
from typing import Any

import numpy as np

from ..bonding import Bonding
from ..radii import guest_probe_radius
from ..topology import Bond, find_guest_molecules
from .clearance import _included_sites
from .detection import Cavity
from .families import group_cavities_by_symmetry, labels_for_families
from .regions import NARROWING, RegionMap, region_map

#: Grid spacing, in angstroms, of each accuracy below the exact search.
ACCURACIES = {"low": 0.6, "medium": 0.35}

#: A cavity's region is where a guest's centre goes, closer to the wall than its
#: kinetic radius: calibration gave CO2 centre clearances of 0.55-1.2 A (5th
#: percentile, twelve hosts) against a 1.65 A
#: kinetic radius. So a region is the space whose clearance is at least this share of the search's floor, and at
#: least the package's 0.3 A guard.
REGION_FLOOR_SHARE = 0.5


def region_floor(min_radius: float) -> float:
    """The clearance a region is drawn down to, for a search run at ``min_radius``."""
    return max(REGION_FLOOR_SHARE * min_radius, 0.3)


def host_exclusions(structure: Any, excluded_indices: Iterable[int], auto_exclude_guests: bool,
                    bonding: Bonding | str | None, bonds: Iterable[Bond] | None) -> tuple[int, ...]:
    """The sites a search leaves out: those named, and with ``auto_exclude_guests`` every guest molecule."""
    excluded = tuple(dict.fromkeys(int(index) for index in excluded_indices))
    if auto_exclude_guests:
        found = find_guest_molecules(structure, bonding=bonding, bonds=bonds)
        excluded = tuple(dict.fromkeys((*excluded, *(index for molecule in found for index in molecule))))
    return excluded


def grid_cavities(
    structure: Any,
    *,
    spacing: float,
    top_k: int | None = None,
    excluded_indices: Iterable[int] = (),
    auto_exclude_guests: bool = False,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    guest: str | None = None,
    min_radius: float | None = None,
    min_separation: float = 2.0,
    narrowing: float = NARROWING,
    region_probe: float | None = None,
    radii: str = "pymatgen",
    label_symprec: float = 0.01,
    label_angle_symprec: float = 5.0,
) -> tuple[list[Cavity], list[int], RegionMap]:
    """The labelled spheres, largest first; per sphere the cavity it belongs to (0, 1, ... by size); and the region
    map, whose region ``g + 1`` is cavity ``g``. See the module."""
    if spacing <= 0:
        raise ValueError("spacing must be positive")
    if min_separation <= 0:
        raise ValueError("min_separation must be positive")
    if top_k is not None and top_k < 1:
        raise ValueError("top_k must be at least 1")
    if guest is not None and min_radius is None:
        min_radius = guest_probe_radius(guest)
    min_radius = 0.3 if min_radius is None else float(min_radius)
    excluded = host_exclusions(structure, excluded_indices, auto_exclude_guests, bonding, bonds)
    from .network_regions import partition
    from .clearance import _surface_clearances

    floor = region_floor(min_radius) if region_probe is None else float(region_probe)
    prepared = partition(structure, floor, spacing, narrowing, excluded, radii,
                         label_symprec, label_angle_symprec)
    matrix = prepared.field.cell
    network = prepared.network
    positions = network.peaks @ np.linalg.inv(matrix) % 1
    tops = network.tops
    order = np.lexsort((*np.round(positions.T[::-1], 8), -np.round(tops, 8)))
    accepted = []
    for at in order:
        if tops[at] < min_radius:
            continue
        if accepted:
            distances = structure.lattice.get_all_distances(positions[at:at + 1], positions[accepted])[0]
            if np.any(distances < min_separation):
                continue
        accepted.append(at)
        if top_k is not None and len(accepted) >= top_k:
            break
    positions, tops = positions[accepted], tops[accepted]
    included, fractional, sizes = _included_sites(structure, excluded, radii)
    _, nearest = _surface_clearances(structure.lattice, positions, fractional, sizes)
    cavities = [Cavity(tuple(map(float, p)), tuple(map(float, p @ matrix)), float(r), int(included[s]))
                for p, r, s in zip(positions, tops, nearest)]
    families = group_cavities_by_symmetry(structure, cavities, operations=prepared.operations,
                                          position_tolerance=max(prepared.reach, spacing))
    names = labels_for_families(families, len(cavities))
    cavities = [replace(cavity, label=names[at]) for at, cavity in enumerate(cavities)]
    grid, groups = prepared.spheres(cavities)
    return cavities, groups, region_map(cavities, grid, groups, matrix, floor)
