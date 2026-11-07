"""Clearance from the atom surfaces of a periodic framework: the sites that count, their images, and the nearest surface to a point."""

from __future__ import annotations

from collections.abc import Iterable
from itertools import product
from typing import Any

import numpy as np
from scipy.spatial import cKDTree

from ..queries import query_workers


def _dominant_element_symbol(site: Any) -> str:
    species, _occupancy = max(site.species.items(), key=lambda item: item[1])
    return species.symbol


#: The van der Waals tables a cavity search can measure clearance from. ``pymatgen`` (pymatgen's table, with its
#: atomic radius where that has none) is the default and what every search used before the choice existed;
#: ``alvarez`` (Alvarez 2013) is the table the viewer draws atoms at and guest poses are searched with, and the one
#: used by the calibrated reference cavity maps.
CLEARANCE_RADII = ("alvarez", "pymatgen")


def _van_der_waals_radius(site: Any, radii: str = "pymatgen") -> float:
    from pymatgen.core import Element

    symbol = _dominant_element_symbol(site)
    if radii == "alvarez":
        from ..radii import VAN_DER_WAALS_RADII

        if symbol not in VAN_DER_WAALS_RADII:
            raise ValueError(f"the Alvarez table has no van der Waals radius for {symbol}; pass radii='pymatgen'")
        return float(VAN_DER_WAALS_RADII[symbol])
    if radii != "pymatgen":
        raise ValueError(f"radii must be one of {', '.join(CLEARANCE_RADII)}; got {radii!r}")
    element = Element(symbol)
    radius = element.van_der_waals_radius or element.atomic_radius
    if radius is None:
        raise ValueError(f"no atomic radius is available for {element.symbol}")
    return float(radius)


def _included_sites(structure: Any, excluded_indices: Iterable[int],
                    radii: str = "pymatgen") -> tuple[list[int], np.ndarray, np.ndarray]:
    excluded = {int(index) for index in excluded_indices}
    invalid = sorted(index for index in excluded if index < 0 or index >= len(structure))
    if invalid:
        raise IndexError(f"excluded site indices out of range: {invalid}")
    included = [index for index in range(len(structure)) if index not in excluded]
    if not included:
        raise ValueError("at least one framework site is required")
    fractional = np.asarray([structure[index].frac_coords for index in included])
    sizes = np.asarray([_van_der_waals_radius(structure[index], radii) for index in included])
    return included, fractional, sizes


def _replicated_framework(
    lattice: Any,
    fractional_coords: np.ndarray,
    radii: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    shifts = np.asarray(list(product((-1, 0, 1), repeat=3)), dtype=float)
    replicated_fractional = (fractional_coords[None, :, :] + shifts[:, None, :]).reshape(-1, 3)
    atom_coords = np.asarray(lattice.get_cartesian_coords(replicated_fractional), dtype=float)
    return atom_coords, np.tile(radii, len(shifts))


def _image_trees(atom_coords: np.ndarray, atom_radii: np.ndarray) -> tuple[tuple[float, cKDTree, np.ndarray], ...]:
    """One k-d tree per distinct radius, over the periodic images already built, with each tree's image indices.

    Grouping by radius rather than searching one tree is what makes the answer
    exact: the nearest surface is not the nearest centre when radii differ, so a
    single tree would have to be asked for enough neighbours to cover the radius
    spread and hope. Asked per radius, the first neighbour of each tree is the
    one that matters, and the smallest ``distance - radius`` over the groups is
    the clearance with nothing guessed. This is the arrangement
    :func:`cavitas.guest.pose_search.framework_index` already uses.
    """
    return tuple(
        (float(radius), cKDTree(atom_coords[atom_radii == radius]), np.flatnonzero(atom_radii == radius))
        for radius in np.unique(atom_radii)
    )


#: How far past the nearest surface a neighbour query reaches, so rounding in the
#: tree's distances never leaves out an atom the exact arithmetic would pick.
_NEAR_SLACK = 1e-6


def _near_surfaces(
    trees: tuple[tuple[float, cKDTree, np.ndarray], ...],
    cartesian: np.ndarray,
    margin: float,
) -> list[np.ndarray] | None:
    """For every point, the image indices whose surface is within ``margin`` of its nearest surface, ascending.

    These are the only atoms the exact tests below can pick, so handing them
    those atoms alone gives the answer the whole image shell gives. None when a
    point sits on an atom centre, where those tests set the atom aside and the
    nearest surface the trees report is not theirs.
    """
    best = np.full(len(cartesian), np.inf)
    for radius, tree, _indices in trees:
        distances, _neighbors = tree.query(cartesian)
        if np.any(distances <= 1e-9):
            return None
        np.minimum(best, distances - radius, out=best)
    found: list[list[np.ndarray]] = [[] for _ in range(len(cartesian))]
    for radius, tree, indices in trees:
        for point, near in enumerate(tree.query_ball_point(cartesian, best + margin + radius + _NEAR_SLACK)):
            if near:
                found[point].append(indices[near])
    return [np.unique(np.concatenate(parts)) if parts else np.empty(0, dtype=int) for parts in found]


def _lattice_widths(lattice: Any) -> np.ndarray:
    """Perpendicular spacing of the lattice planes, one per direction."""
    return 1.0 / np.linalg.norm(np.linalg.inv(np.asarray(lattice.matrix, dtype=float)), axis=0)


def _image_clearances(
    lattice: Any,
    trees: tuple[tuple[float, cKDTree, np.ndarray], ...],
    widest_radius: float,
    narrowest_width: float,
    fractional_points: np.ndarray,
) -> np.ndarray | None:
    """Clearance for every point from the one-cell image shell, or None if it cannot answer.

    The shell holds every image within one cell, so an image it leaves out sits
    at least one plane spacing away from any point inside the cell. Such an
    image can still be the nearest *surface* if it is large enough, so the
    answer stands only while ``clearance + widest_radius <= narrowest_width``.
    A cell thin or skewed enough to break that gets None and the caller falls
    back to the minimum-image convention, which is exact for any cell; refusing
    is not an option here, because the shell is an optimisation and a cavity
    search that quietly skipped a wall would report a pore that is not there.
    """
    points = np.mod(np.atleast_2d(fractional_points), 1.0)
    if len(points) == 0:
        return np.empty(0, dtype=float)
    cartesian = np.asarray(lattice.get_cartesian_coords(points), dtype=float)
    workers = query_workers(len(cartesian))
    clearances = np.full(len(cartesian), np.inf)
    for radius, tree, _indices in trees:
        distances, _neighbors = tree.query(cartesian, workers=workers)
        np.minimum(clearances, distances - radius, out=clearances)
    if clearances.max(initial=-np.inf) + widest_radius > narrowest_width:
        return None
    return clearances


def _surface_clearances(
    lattice: Any,
    fractional_points: np.ndarray,
    framework_coords: np.ndarray,
    framework_radii: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Clearance and nearest framework site for every point in one call.

    One periodic distance call answers the whole batch. Splitting it per point
    costs the same arithmetic and several hundred times the call overhead, and
    the refiner asks the same question of every candidate at once.
    """
    points = np.mod(np.atleast_2d(fractional_points), 1.0)
    if len(points) == 0:
        return np.empty(0, dtype=float), np.empty(0, dtype=int)
    surface_distances = lattice.get_all_distances(points, framework_coords) - framework_radii
    indices = np.argmin(surface_distances, axis=1)
    return surface_distances[np.arange(len(points)), indices], indices


def _nearest_surfaces(
    lattice: Any,
    fractional_points: np.ndarray,
    framework_coords: np.ndarray,
    framework_radii: np.ndarray,
    trees: tuple[tuple[float, cKDTree, np.ndarray], ...],
    widest_radius: float,
    narrowest_width: float,
) -> tuple[np.ndarray, np.ndarray]:
    """``_surface_clearances``, asked of the few sites near each point instead of every site.

    The trees name the sites whose surface could be nearest; the minimum-image
    distance is then computed exactly as before for those sites alone, in
    ascending order, so the clearance and the site it names -- the lowest index
    among equals -- are the ones the whole framework gives. Every point against
    every site was the one step of a search that grew with the square of the
    cell. Where the image shell cannot vouch for an answer the whole call is
    made, as ``_image_clearances`` falls back.
    """
    points = np.mod(np.atleast_2d(fractional_points), 1.0)
    if len(points) == 0:
        return np.empty(0, dtype=float), np.empty(0, dtype=int)
    cartesian = np.asarray(lattice.get_cartesian_coords(points), dtype=float)
    near = _near_surfaces(trees, cartesian, 0.0)
    if near is None:
        return _surface_clearances(lattice, points, framework_coords, framework_radii)
    sites = len(framework_coords)
    clearances = np.empty(len(points))
    nearest = np.empty(len(points), dtype=int)
    for point, images in enumerate(near):
        local = np.unique(images % sites)
        surface = lattice.get_all_distances(points[point : point + 1], framework_coords[local])[0] - framework_radii[local]
        best = int(np.argmin(surface))
        clearances[point], nearest[point] = surface[best], local[best]
    if clearances.max(initial=-np.inf) + widest_radius > narrowest_width:
        return _surface_clearances(lattice, points, framework_coords, framework_radii)
    return clearances, nearest
