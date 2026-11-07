"""Where each cavity marker is drawn, and how opaque it is.

This module holds the decisions the cavity layer makes before anything is
handed to 3Dmol: which cavities the requested groups admit, which lattice image
of a cavity to draw, which copies of a marker reach past a cell face and so have
to be repeated on the other side of it, and what opacity each marker carries.
Keeping them here leaves ``viewer.scene`` to assemble the scene.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from itertools import product
from typing import Any

import numpy as np

from .legend import cavity_group_name
from ..cavity.detection import Cavity


PLANE_AXES = {
    "xy": (0, 1),
    "ab": (0, 1),
    "xz": (0, 2),
    "ac": (0, 2),
    "yz": (1, 2),
    "bc": (1, 2),
}


def plane_axes(plane: str, name: str) -> tuple[int, int]:
    """Return the two lattice axes spanning ``plane``, or report the valid names."""
    try:
        return PLANE_AXES[plane.lower()]
    except (AttributeError, KeyError) as exc:
        raise ValueError(f"{name} must be one of: {', '.join(sorted(PLANE_AXES))}") from exc


def plane_offset(lattice: Any, cavity: Cavity, plane: str | None, position: float) -> np.ndarray:
    """Shift a cavity by whole cells so it lands on the plane under study."""
    if plane is None:
        return np.zeros(3)
    axes = plane_axes(plane, "cavity_plane")
    normal = next(axis for axis in range(3) if axis not in axes)
    return round(position - cavity.fractional_coords[normal]) * lattice.matrix[normal]


def boundary_images(
    lattice: Any,
    cavity: Cavity,
    tolerance: float,
    offset: Any = None,
) -> list[tuple[tuple[int, int, int], np.ndarray]]:
    """Return cell indices and offsets for the copies of a cavity reaching a face.

    A cavity is a body, not a point: the marker drawn for it reaches its free
    radius past its centre, so a cavity sitting against a face belongs to both
    sides of that face exactly as a molecule crossing it does. The reach is
    measured along each face normal in angstroms, with ``tolerance`` added to it
    so a marker stopping just short of a face is still repeated.

    A centre that has already passed over a face measures as a negative distance
    from it, which brings the copy back into the cell rather than leaving the
    marker stranded outside the picture its structure is drawn in.

    Every axis is measured, the normal of a cavity plane included: a marker is
    only ever repeated along an axis it actually reaches the end of, so a cavity
    a plane has settled in the middle of stays the single marker it was.

    ``offset`` is the cartesian shift the marker is drawn at, so a cavity a
    plane has already moved by whole cells is measured where it ends up rather
    than where it was solved.
    """
    if tolerance < 0:
        raise ValueError("boundary cavity tolerance must not be negative")
    reach = float(cavity.free_radius) + tolerance
    drawn = np.asarray(cavity.fractional_coords, dtype=float)
    if offset is not None:
        drawn = drawn + lattice.get_fractional_coords(np.asarray(offset, dtype=float))
    choices = []
    reciprocal = lattice.reciprocal_lattice_crystallographic.matrix
    for coordinate in drawn:
        spacing = 1.0 / np.linalg.norm(reciprocal[len(choices)])
        shifts = [0]
        if coordinate * spacing <= reach:
            shifts.append(1)
        if (1.0 - coordinate) * spacing <= reach:
            shifts.append(-1)
        choices.append(tuple(shifts))
    return [
        (tuple(step), np.asarray(step) @ lattice.matrix)
        for step in product(*choices)
        if any(step)
    ]


def boundary_offsets(
    lattice: Any,
    cavity: Cavity,
    tolerance: float,
    offset: Any = None,
) -> list[np.ndarray]:
    """Return only the cartesian offsets of cavity copies close to a face."""
    return [
        image_offset for _image, image_offset in boundary_images(lattice, cavity, tolerance, offset)
    ]


def selected_indices(cavities: list[Cavity], groups: Iterable[str] | None) -> set[int]:
    """Return the cavities the requested groups admit, or all of them for ``None``.

    A group is a label with its number dropped, so ``"A"`` selects A1, A2 and
    every other cavity symmetry put in that family. Colors and opacities are
    resolved over the whole list before this narrows it, so a group keeps the
    color it carries when the rest of the scene is drawn alongside it.
    """
    if groups is None:
        return set(range(len(cavities)))
    unlabelled = [index for index, cavity in enumerate(cavities) if not cavity.label]
    if unlabelled:
        raise ValueError(
            "cavity_groups needs labelled cavities; pass the list find_cavities returned "
            f"(cavities without a label: {unlabelled})"
        )
    wanted = {str(name) for name in groups}
    available = {cavity_group_name(cavity) for cavity in cavities}
    unknown = sorted(wanted - available)
    if unknown:
        raise ValueError(
            f"unknown cavity group(s) {', '.join(repr(name) for name in unknown)}; "
            f"available groups: {', '.join(sorted(available)) or 'none'}"
        )
    return {index for index, cavity in enumerate(cavities) if cavity_group_name(cavity) in wanted}


def regrouped(groups: list[list[int]], places: Mapping[int, int]) -> list[list[int]]:
    """Renumber index groups onto the cavities that survived the group filter."""
    kept = [[places[index] for index in group if index in places] for group in groups]
    return [group for group in kept if group]


def cavity_alphas(
    cavities: list[Cavity],
    cavity_alpha: float,
    overrides: Mapping[str, float] | None,
    occupied: set[int],
    occupied_cavity_alpha: float | None,
) -> list[float]:
    """Resolve the opacity of every cavity marker in the cell under study.

    Each cavity carries its own opacity, so a single cavity can be brought
    forward or pushed back without touching the rest of the scene. A label
    given in ``overrides`` is the most specific instruction available and wins
    over the shared occupied-cavity opacity, which in turn wins over the
    default that the remaining cavities share.
    """
    table = {str(label): float(value) for label, value in (overrides or {}).items()}
    for label, value in table.items():
        if not 0.0 <= value <= 1.0:
            raise ValueError(f"cavity_alpha_by_label[{label!r}] must be between 0 and 1")
    unknown = sorted(table.keys() - {cavity.label for cavity in cavities if cavity.label})
    if unknown:
        available = ", ".join(cavity.label for cavity in cavities if cavity.label) or "none"
        raise ValueError(
            f"unknown cavity label(s) {', '.join(repr(label) for label in unknown)}; "
            f"available labels: {available}"
        )
    alphas = []
    for index, cavity in enumerate(cavities):
        if cavity.label in table:
            alphas.append(table[cavity.label])
        elif index in occupied and occupied_cavity_alpha is not None:
            alphas.append(float(occupied_cavity_alpha))
        else:
            alphas.append(float(cavity_alpha))
    return alphas


def occupied_indices(
    structure: Any,
    cavities: list[Cavity],
    guest_indices: tuple[int, ...],
    distance: float,
) -> set[int]:
    """Return the cavities holding a guest atom within ``distance`` of their centre."""
    if not guest_indices or not cavities:
        return set()
    guest = [structure[index].frac_coords for index in guest_indices]
    return {
        index
        for index, cavity in enumerate(cavities)
        if float(structure.lattice.get_all_distances([cavity.fractional_coords], guest).min()) <= distance
    }
