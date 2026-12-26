"""Cavities grouped into symmetry families and lettered: which maxima are one cavity, which are images of one another, and their labels."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import replace
from itertools import product
from typing import TYPE_CHECKING, Any

import numpy as np
from scipy.spatial import cKDTree

from .clearance import _NEAR_SLACK, _included_sites, _lattice_widths
from .engine.stopping import checkpoint

if TYPE_CHECKING:
    from .detection import Cavity


class _SymmetryOperations(list):
    """List-compatible operations retaining whether they came from an exact space group."""

    def __init__(self, operations, *, exact: bool):
        super().__init__(operations)
        self.exact = exact


def _family_name(index: int) -> str:
    name = ""
    while True:
        index, remainder = divmod(index, 26)
        name = chr(65 + remainder) + name
        if index == 0:
            return name
        index -= 1


def labels_for_families(families: Sequence[Sequence[int]], count: int) -> list[str]:
    """The labels a grouping writes, in the order the search reports cavities.

    A label is the family's letter and the member's place in it, so the whole of
    what a label says is which family the grouping put the cavity in. Anything
    that recomputes a grouping -- a tolerance ladder, a panel moving along one --
    has to write the same string for the same partition as the search does, and
    that is why this is one function rather than the same two loops twice.
    """
    labels = [""] * count
    for family_index, family in enumerate(families):
        for member_index, cavity_index in enumerate(family, start=1):
            labels[cavity_index] = f"{_family_name(family_index)}{member_index}"
    return labels


def symmetry_of(structure: Any, excluded_indices: Iterable[int] = (), symprec: float = 0.01,
                angle_symprec: float = 5.0) -> tuple[list[tuple[np.ndarray, np.ndarray]], float]:
    """The operations cavities are grouped by, and how far, in angstroms, an operation may put one cavity from another
    and still call them images: the framework's space group at ``symprec``, or where that is P1 -- every frame of a
    run at temperature -- the operations it almost has (:func:`cavitas.cavity.symmetry.approximate_operations`)."""
    from pymatgen.core import Structure

    from .symmetry import APPROXIMATE_REACH, approximate_operations, framework_operations

    excluded = {int(index) for index in excluded_indices}
    kept = [index for index in range(len(structure)) if index not in excluded]
    framework = Structure(structure.lattice, [structure[i].species for i in kept], [structure[i].frac_coords for i in kept])
    operations = framework_operations(framework, symprec=symprec, angle_symprec=angle_symprec)
    if len(operations) > 1:
        return _SymmetryOperations(operations, exact=True), symprec
    return _SymmetryOperations(approximate_operations(structure, excluded), exact=False), APPROXIMATE_REACH


def _assign_labels(
    structure: Any,
    cavities: list[Cavity],
    excluded_indices: Iterable[int],
    symprec: float,
    position_tolerance: float,
    angle_symprec: float,
) -> list[Cavity]:
    operations, reach = symmetry_of(structure, excluded_indices, symprec, angle_symprec)
    families = group_cavities_by_symmetry(
        structure,
        cavities,
        excluded_indices=excluded_indices,
        position_tolerance=max(position_tolerance, reach),
        operations=operations,
    )
    labels = labels_for_families(families, len(cavities))
    return [replace(cavity, label=labels[index]) for index, cavity in enumerate(cavities)]


def _close_pairs(lattice: Any, fractional: np.ndarray, reach: float) -> list[tuple[np.ndarray, np.ndarray]]:
    """For every point, the points within ``reach`` of it, ascending, and the minimum-image distance to each.

    The distances are the lattice's own, pair for pair, as one call over every
    pair gives them; a tree over the one-cell image shell only says which pairs
    to ask about, which holds while ``reach`` is less than the narrowest plane
    spacing. Past that every pair is asked.
    """
    count = len(fractional)
    if count == 0:
        return []
    if reach + _NEAR_SLACK >= float(np.min(_lattice_widths(lattice))):
        every = lattice.get_all_distances(fractional, fractional)
        return [(np.arange(count), every[point]) for point in range(count)]
    shifts = np.asarray(list(product((-1, 0, 1), repeat=3)), dtype=float)
    wrapped = np.mod(fractional, 1.0)
    images = np.asarray(lattice.get_cartesian_coords((wrapped[None, :, :] + shifts[:, None, :]).reshape(-1, 3)), dtype=float)
    tree = cKDTree(images)
    pairs = []
    for point, found in enumerate(tree.query_ball_point(np.asarray(lattice.get_cartesian_coords(wrapped), dtype=float), reach + _NEAR_SLACK)):
        near = np.unique(np.asarray(found, dtype=int) % count)
        pairs.append((near, lattice.get_all_distances(fractional[point : point + 1], fractional[near])[0]))
    return pairs

def group_cavities_by_symmetry(
    structure: Any,
    cavities: Iterable[Cavity],
    *,
    excluded_indices: Iterable[int] = (),
    symprec: float = 0.01,
    position_tolerance: float = 0.1,
    angle_symprec: float = 5.0,
    operations: Sequence[tuple[np.ndarray, np.ndarray]] | None = None,
) -> list[list[int]]:
    """Group cavity indices related by framework symmetry.

    ``operations``, as ``(rotation, translation)`` in fractional coordinates, replaces the space group spglib reads
    at ``symprec``: the approximate operations of a disordered framework
    (:func:`cavitas.cavity.symmetry.approximate_operations`).

    ``symprec`` is a distance in angstroms and ``angle_symprec`` is in degrees,
    the two tolerances spglib takes, with the same defaults the rest of this
    package hands it. Both matter and both are here: a cell whose angles have
    relaxed a tenth of a degree is not P1, and a grouping that could only be
    tuned in one of the two directions could not say so.
    """
    from pymatgen.core import Structure
    from pymatgen.symmetry.analyzer import SpacegroupAnalyzer

    cavities = list(cavities)
    if symprec <= 0:
        raise ValueError("symprec must be positive")
    if position_tolerance < 0:
        raise ValueError("position_tolerance must not be negative")
    if operations is None:
        included, _fractional, _radii = _included_sites(structure, excluded_indices)
        framework = Structure(
            structure.lattice,
            [structure[index].species for index in included],
            [structure[index].frac_coords for index in included],
        )
        operations = [(operation.rotation_matrix, operation.translation_vector) for operation in SpacegroupAnalyzer(
            framework, symprec=symprec, angle_tolerance=angle_symprec
        ).get_symmetry_operations(cartesian=False)]
    if not cavities:
        return []
    # A cavity joins the first family whose first member one of its images
    # lands on, so its images are measured against those members only: every
    # cavity against every cavity was a (cavities x operations x cavities x 27)
    # array, 24 GB for a 4x4x4 supercell's 512 cavities.
    positions = np.asarray([cavity.fractional_coords for cavity in cavities])
    rotations = np.asarray([rotation for rotation, _translation in operations], dtype=float)
    translations = np.asarray([translation for _rotation, translation in operations], dtype=float)
    families: list[list[int]] = []
    for cavity_index, position in enumerate(positions):
        checkpoint()
        images = rotations @ position + translations
        if families:
            firsts = positions[[family[0] for family in families]]
            nearest = _image_distances(structure.lattice, images, firsts, position_tolerance).min(axis=0)
            joined = np.flatnonzero(nearest <= position_tolerance)
            if len(joined):
                families[joined[0]].append(cavity_index)
                continue
        families.append([cavity_index])
    return families


def _image_distances(lattice: Any, points: np.ndarray, others: np.ndarray, reach: float) -> np.ndarray:
    """Periodic distance from every point to every other, exact wherever it is within ``reach``.

    A separation shorter than half the narrowest plane spacing has every
    fractional component under a half, so the nearest integer shift is its
    minimum image and no neighbouring cell needs trying.
    """
    if 2 * reach >= float(np.min(_lattice_widths(lattice))):
        return lattice.get_all_distances(points, others)
    difference = points[:, None, :] - others[None, :, :]
    difference -= np.round(difference)
    return np.linalg.norm(difference @ np.asarray(lattice.matrix, dtype=float), axis=-1)
