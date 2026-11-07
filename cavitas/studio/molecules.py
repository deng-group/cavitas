"""Which lattice image of each atom the viewer draws.

A CIF keeps every atom inside the cell, so a molecule lying across a face is
stored with the atoms past that face folded back to the opposite one. Drawing
the stored coordinates then tears the molecule in two: one atom stands alone
against the far wall, bonded to nothing beside it, and its bond crosses the
whole cell. Reassembling the molecule around one of its own atoms puts that
atom back where it belongs, and drawing the molecule again one cell over keeps
it visible on both sides of the face it crosses, which is what the folded copy
was there for in the first place.

Only finite molecules are moved. A framework bonded to its own periodic image
has no image that holds it whole, and its stored coordinates are the ones that
fill the cell, so it is drawn exactly as it is stored.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from itertools import product
from typing import Any

import numpy as np

from ..bonding import DEFAULT, Bonding
from ..native import native
from ..site_arrays import held_coordinates
from ..topology import Bond, PeriodicTopology, assembled_coordinates, periodic_topology


@dataclass(frozen=True, slots=True)
class MoleculeGeometry:
    """Where the viewer puts each atom, and which copies it repeats."""

    coordinates: np.ndarray
    """(N, 3) cartesian positions to draw, with every finite molecule whole."""

    shifts: np.ndarray
    """(N, 3) integer lattice images applied to reach those positions."""

    molecules: tuple[tuple[int, ...], ...]
    """The finite bonded components, as site indices."""

    bond_rows: np.ndarray
    """(B, 2) bonds whose two ends are drawn side by side, so a plain stick joins them."""

    cross_rows: np.ndarray
    """(C, 5) bonds still needing a cell hop, as first, second and the image on the drawn images."""

    copies: tuple[tuple[tuple[int, ...], tuple[int, int, int]], ...]
    """Extra molecule copies, as ``(site indices, lattice image)``."""

    @property
    def bonds(self) -> tuple[tuple[int, int], ...]:
        """``bond_rows`` as ``(first, second)``, made when asked: at ten million sites the tuples are a gigabyte."""
        return tuple(map(tuple, self.bond_rows.tolist()))

    @property
    def cross_bonds(self) -> tuple[tuple[int, int, tuple[int, int, int]], ...]:
        """``cross_rows`` as ``(first, second, image)``, made when asked."""
        return tuple((first, second, (a, b, c)) for first, second, a, b, c in self.cross_rows.tolist())


def _boundary_images(
    fractional: np.ndarray,
    lattice: Any,
    tolerance: float,
) -> list[tuple[int, int, int]]:
    """The neighbouring cells needed to complete a molecule on every face.

    Atom centres need not extend outside ``[0, 1]`` for a molecule to belong
    to both sides of a face: a molecule can lie exactly along that face. The
    tolerance is measured in angstroms, independently for each face spacing,
    so small coordinate noise cannot make one of the two periodic images
    disappear.
    """
    if tolerance < 0:
        raise ValueError("boundary tolerance must not be negative")
    axis_images = []
    reciprocal = lattice.reciprocal_lattice_crystallographic.matrix
    for axis in range(3):
        images = [0]
        spacing = 1.0 / np.linalg.norm(reciprocal[axis])
        if float(fractional[:, axis].min()) * spacing <= tolerance:
            images.append(1)
        if (1.0 - float(fractional[:, axis].max())) * spacing <= tolerance:
            images.append(-1)
        axis_images.append(images)
    return [image for image in product(*axis_images) if any(image)]


def molecule_geometry(
    structure: Any,
    tolerance: float | None = None,
    max_length: float | None = None,
    guest_indices: Iterable[int] = (),
    boundary_tolerance: float = 1.0,
    topology: PeriodicTopology | None = None,
    *,
    bonding: Bonding | None = None,
    bonds: Iterable[Bond] | None = None,
) -> MoleculeGeometry:
    """Reassemble every finite molecule, and repeat the ones crossing a face.

    Each molecule is grown outwards from its lowest-numbered atom, which stays
    where the structure puts it, so nothing moves that was already whole.

    A guest is a molecule whoever it sits against: a guest atom close enough to
    a wall to read as bonded to it must not drag the guest into the framework's
    component, where nothing is ever moved. Naming the guest atoms keeps the
    two apart, and the contact between them is still drawn.

    ``topology`` is that bond perception already done. A caller who found the
    guests by perceiving the bonds hands the same pass back rather than paying
    for a second one; see :func:`cavitas.topology.periodic_topology`.
    """
    # Private compatibility for callers of the old geometry helper. Public
    # APIs expose only bonding=; old positional floats are translated to the
    # exact historical rule here.
    if bonding is None:
        bonding = (
            Bonding.legacy_pymatgen(
                tolerance=0.2 if tolerance is None else tolerance,
                max_length=3.0 if max_length is None else max_length,
            )
            if tolerance is not None or max_length is not None
            else DEFAULT
        )
    guests = set(int(index) for index in guest_indices)
    if topology is None:
        topology = periodic_topology(structure, bonding=bonding, bonds=bonds, separate_indices=guests)
    shifts = topology.assembly_shifts
    molecules = list(topology.finite)

    coordinates = assembled_coordinates(structure, topology, shifts)
    _cartesian, stored_fractional = held_coordinates(structure)
    copies = [
        (indices, image)
        for indices in molecules
        if len(indices) > 1 or any(index in guests for index in indices)
        for image in _boundary_images(
            stored_fractional[np.asarray(indices, dtype=int)] + shifts[np.asarray(indices, dtype=int)],
            structure.lattice,
            boundary_tolerance,
        )
    ]
    bond_rows, cross_rows = _drawn_rows(topology.table, shifts)
    return MoleculeGeometry(
        coordinates=coordinates,
        shifts=shifts,
        molecules=tuple(molecules),
        bond_rows=bond_rows,
        cross_rows=cross_rows,
        copies=tuple(copies),
    )


def _drawn_rows(table: np.ndarray, shifts: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The bonds drawn side by side, as (first, second), and those still hopping a cell, as (first, second, hop on
    the drawn images)."""
    if native is not None:
        return native.geometry.drawn_rows(
            np.ascontiguousarray(table, dtype=np.int32).reshape(-1, 5), np.ascontiguousarray(shifts, dtype=np.int32).reshape(-1, 3)
        )
    first, second = table[:, 0], table[:, 1]
    hops = table[:, 2:] - (shifts[second] - shifts[first])
    hopping = hops.any(axis=1)
    side_by_side = ~hopping & (first != second)
    return (
        np.column_stack([first[side_by_side], second[side_by_side]]).astype(np.int64),
        np.column_stack([first[hopping], second[hopping], hops[hopping]]).astype(np.int64),
    )


def stored_geometry(
    structure: Any,
    tolerance: float | None = None,
    max_length: float | None = None,
    guest_indices: Iterable[int] = (),
    topology: PeriodicTopology | None = None,
    *,
    bonding: Bonding | None = None,
    bonds: Iterable[Bond] | None = None,
) -> MoleculeGeometry:
    """The structure exactly as stored: no molecule reassembled, no copy added."""
    if bonding is None:
        bonding = (
            Bonding.legacy_pymatgen(
                tolerance=0.2 if tolerance is None else tolerance,
                max_length=3.0 if max_length is None else max_length,
            )
            if tolerance is not None or max_length is not None
            else DEFAULT
        )
    table = (
        topology if topology is not None else periodic_topology(structure, bonding=bonding, bonds=bonds, separate_indices=guest_indices)
    ).table
    hopping = table[:, 2:].any(axis=1)
    side_by_side = ~hopping & (table[:, 0] != table[:, 1])
    return MoleculeGeometry(
        coordinates=held_coordinates(structure)[0],
        shifts=np.zeros((len(structure), 3), dtype=int),
        molecules=(),
        bond_rows=table[side_by_side, :2].astype(np.int64),
        cross_rows=table[hopping].astype(np.int64),
        copies=(),
    )
