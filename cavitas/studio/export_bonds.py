"""Bonds as model primitives: which pairs are drawn, molecules made whole, each half in its atom's colour, and a multiple bond's lanes."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import numpy as np

from ..bonding import Bonding
from ..topology import Bond, periodic_topology
from .model_files import Primitive
from .export_primitives import _cylinder, _material_key


def _bonded_pairs(
    structure: Any,
    bonding: Bonding,
    bonds: tuple[Bond, ...] | None,
) -> list[tuple[int, int, np.ndarray]]:
    return [
        (first, second, np.asarray(image, dtype=int))
        for first, second, image in periodic_topology(structure, bonding=bonding, bonds=bonds).bonds
        if first != second
    ]


def _unwrapped_geometry(
    structure: Any,
    bonds: list[tuple[int, int, np.ndarray]],
) -> tuple[np.ndarray, list[tuple[int, int]], np.ndarray]:
    coordinates, visible_bonds, center, _shifts = _unwrapped_geometry_details(structure, bonds)
    return coordinates, visible_bonds, center


def _unwrapped_geometry_details(
    structure: Any,
    bonds: list[tuple[int, int, np.ndarray]],
) -> tuple[np.ndarray, list[tuple[int, int]], np.ndarray, np.ndarray]:
    """Place every bonded component in one contiguous periodic image.

    A periodic framework can contain winding cycles that cannot close while
    keeping only one copy of each atom. A deterministic spanning tree unwraps
    every atom once; only the incompatible closure bonds are omitted.
    """
    adjacency: list[list[tuple[int, np.ndarray]]] = [[] for _site in structure]
    for first, second, image in bonds:
        adjacency[first].append((second, image))
        adjacency[second].append((first, -image))

    assigned = np.zeros(len(structure), dtype=bool)
    shifts = np.zeros((len(structure), 3), dtype=int)
    for root in range(len(structure)):
        if assigned[root]:
            continue
        assigned[root] = True
        component = [root]
        for first in component:
            for second, image in adjacency[first]:
                if assigned[second]:
                    continue
                assigned[second] = True
                shifts[second] = shifts[first] + image
                component.append(second)
        component_array = np.asarray(component, dtype=int)
        fractional = np.asarray(structure.frac_coords)[component_array] + shifts[component_array]
        shifts[component_array] -= np.floor(fractional.mean(axis=0)).astype(int)

    coordinates = np.asarray(structure.cart_coords) + shifts @ np.asarray(structure.lattice.matrix)
    visible_bonds = [
        (first, second) for first, second, image in bonds if np.array_equal(shifts[second] - shifts[first], image)
    ]
    center = (np.asarray(structure.frac_coords) + shifts).mean(axis=0)
    return coordinates, visible_bonds, center, shifts


def _colored_bond(
    start: np.ndarray,
    end: np.ndarray,
    start_color: tuple[int, int, int],
    end_color: tuple[int, int, int],
    alpha: float,
    radius: float = 0.105,
) -> list[Primitive]:
    """Two rods meeting in the middle, each the colour of the atom it leaves."""
    midpoint = (start + end) / 2.0
    return [
        _cylinder(start, midpoint, radius, _material_key(start_color, alpha)),
        _cylinder(midpoint, end, radius, _material_key(end_color, alpha)),
    ]


def _positive_image(image: tuple[int, int, int]) -> bool:
    return next((component > 0 for component in image if component), False)


def _canonical_bond(first: int, second: int, image: np.ndarray) -> Bond:
    """One directed site/image pair in the topology's canonical orientation."""
    resolved = tuple(int(value) for value in image)
    if second < first or (first == second and not _positive_image(resolved)):
        return second, first, tuple(-value for value in resolved)
    return first, second, resolved


def _bond_adjacency(
    topology: Any,
    orders: Mapping[Bond, int],
) -> tuple[tuple[tuple[int, np.ndarray, int], ...], ...]:
    """Every neighbour in both directions, carrying its relative cell image."""
    found: list[list[tuple[int, np.ndarray, int]]] = [[] for _site in topology.shifts]
    for first, second, image in topology.bonds:
        shift = np.asarray(image, dtype=int)
        order = orders.get((first, second, image), 1)
        found[first].append((second, shift, order))
        found[second].append((first, -shift, order))
    return tuple(tuple(neighbours) for neighbours in found)


def _other_neighbours(
    adjacency: tuple[tuple[tuple[int, np.ndarray, int], ...], ...],
    site: int,
    image: np.ndarray,
    other_site: int,
    other_image: np.ndarray,
) -> list[tuple[int, np.ndarray, int]]:
    found = []
    for neighbour, relative, order in adjacency[site]:
        absolute = image + relative
        if neighbour == other_site and np.array_equal(absolute, other_image):
            continue
        found.append((neighbour, absolute, order))
    return found


def _bond_guide(
    structure: Any,
    adjacency: tuple[tuple[tuple[int, np.ndarray, int], ...], ...],
    first: int,
    second: int,
    first_image: np.ndarray,
    second_image: np.ndarray,
) -> tuple[np.ndarray | None, bool]:
    """Choose the same molecular-plane guide and aromatic continuation as the page."""
    at_first = _other_neighbours(adjacency, first, first_image, second, second_image)
    at_second = _other_neighbours(adjacency, second, second_image, first, first_image)
    candidates = sorted(
        (*at_first, *at_second),
        key=lambda item: (
            -(100 if item[2] == 4 else item[2] * 10),
            item[0],
            tuple(int(value) for value in item[1]),
        ),
    )
    guide = None
    if candidates:
        site, image, _order = candidates[0]
        guide = np.asarray(structure.cart_coords[site]) + image @ np.asarray(structure.lattice.matrix)
    aromatic_both = any(order == 4 for _site, _image, order in at_first) and any(
        order == 4 for _site, _image, order in at_second
    )
    return guide, aromatic_both


#: How far off the bond axis a neighbour must sit, as the sine of the angle
#: between them, before it says which plane the bond lies in. An acetylene's own
#: hydrogen is a tenth of a degree off its triple bond: it clears any absolute
#: threshold while the plane it names is made of rounding error.
GUIDE_OFF_AXIS = 0.1


def _off_axis(axis: np.ndarray, toward: np.ndarray) -> bool:
    reach = float(np.linalg.norm(axis) * np.linalg.norm(toward))
    return reach > 1e-12 and float(np.linalg.norm(np.cross(axis, toward))) / reach > GUIDE_OFF_AXIS


def _side_vector(start: np.ndarray, end: np.ndarray, guide: np.ndarray | None) -> np.ndarray:
    """A stable in-plane direction perpendicular to a bond axis."""
    axis = end - start
    if np.linalg.norm(axis) < 1e-12:
        return np.zeros(3)
    toward = guide - start if guide is not None and _off_axis(axis, guide - start) else None
    if toward is None:
        toward = np.asarray((axis[0], axis[1], -axis[2]))
    normal = np.cross(axis, toward)
    if np.linalg.norm(normal) < 1e-12:
        toward = np.asarray((axis[1], axis[2], axis[0]))
        normal = np.cross(axis, toward)
    side = np.cross(axis, normal)
    length = np.linalg.norm(side)
    return np.zeros(3) if length < 1e-12 else side / length


def _ordered_colored_bond(
    start: np.ndarray,
    end: np.ndarray,
    guide: np.ndarray | None,
    start_color: tuple[int, int, int],
    end_color: tuple[int, int, int],
    alpha: float,
    radius: float,
    order: int,
    aromatic_both: bool,
) -> list[Primitive]:
    """Expand one bond into PyMOL-style parallel or delocalized sticks."""
    side = _side_vector(start, end, guide)

    def lane(lateral: float, lane_radius: float) -> list[Primitive]:
        displacement = lateral * side
        return _colored_bond(
            start + displacement,
            end + displacement,
            start_color,
            end_color,
            alpha,
            lane_radius,
        )

    if order == 2:
        lane_radius = radius / 2.5
        separation = 1.5 * lane_radius
        return [*lane(-separation, lane_radius), *lane(separation, lane_radius)]
    if order == 3:
        lane_radius = radius / 3.5
        separation = 2.5 * lane_radius
        return [
            *lane(-separation, lane_radius),
            *lane(0.0, lane_radius),
            *lane(separation, lane_radius),
        ]
    if order == 4:
        lane_radius = radius / 2.5
        separation = 1.5 * lane_radius
        delta = end - start
        primitives = lane(0.0, lane_radius)
        for lateral in (-separation, separation) if aromatic_both else (-separation,):
            displacement = lateral * side
            primitives.extend(
                (
                    _cylinder(
                        start + 0.24 * delta + displacement,
                        start + 0.44 * delta + displacement,
                        lane_radius,
                        _material_key(start_color, alpha),
                    ),
                    _cylinder(
                        start + 0.56 * delta + displacement,
                        start + 0.76 * delta + displacement,
                        lane_radius,
                        _material_key(end_color, alpha),
                    ),
                )
            )
        return primitives
    return lane(0.0, radius)


def _display_bond_primitives(
    structure: Any,
    adjacency: tuple[tuple[tuple[int, np.ndarray, int], ...], ...],
    orders: Mapping[Bond, int],
    first: int,
    second: int,
    first_image: np.ndarray,
    second_image: np.ndarray,
    start: np.ndarray,
    end: np.ndarray,
    start_color: tuple[int, int, int],
    end_color: tuple[int, int, int],
    alpha: float,
    radius: float,
) -> list[Primitive]:
    bond = _canonical_bond(first, second, second_image - first_image)
    order = orders.get(bond, 1)
    guide, aromatic_both = _bond_guide(
        structure,
        adjacency,
        first,
        second,
        first_image,
        second_image,
    )
    return _ordered_colored_bond(
        start,
        end,
        guide,
        start_color,
        end_color,
        alpha,
        radius,
        order,
        aromatic_both,
    )
