"""Whether a structure's hydrogens are where an X-ray refinement put them.

X-rays scatter from electron density, and a hydrogen's density sits displaced
along the bond towards its heavier partner, so a refined X–H distance is short by
0.1 to 0.2 A. Neutrons scatter from nuclei and are not affected. A riding-model
refinement produces the short values by design rather than by error: they are the
correct X-ray-apparent distances, and they become wrong only when read as
internuclear ones — which is exactly what a clearance calculation does.

A hydrogen pointing into a channel that is 0.15 A too short leaves the aperture
0.15 A too wide, and every margin in the structure is wrong in the same
direction. In aluminium formate that difference was measured to be the whole
cause of a pore-volume overshoot.

This module names the problem and does not fix it. :func:`normalise_hydrogens`
is here for a caller who wants the standard correction — the one the Cambridge
Structural Database's own normalisation performs — but the structure is never
altered behind anyone's back. Which hydrogen positions to trust is a
crystallographic judgement, and it belongs to whoever supplied the file.

Reference distances: Allen & Bruno, *Acta Cryst.* B66 (2010) 380, from neutron
diffraction; the X-ray column is the riding-model value SHELXL applies by
default.
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass
from statistics import median
from typing import Any

import numpy as np

#: Bond kinds this recognises, with their neutron and typical X-ray distances in
#: angstroms. Carbon is split by hybridisation because the two differ by more
#: than the tolerance that decides the warning; nitrogen and oxygen are not.
REFERENCE_DISTANCES: dict[str, tuple[float, float]] = {
    "C(sp2)-H": (1.08, 0.93),
    "C(sp3)-H": (1.10, 0.97),
    "N-H": (1.01, 0.88),
    "O-H": (0.97, 0.82),
}

#: Elements a parent atom's own coordination is counted over. A metal in the
#: first coordination sphere of an oxygen says nothing about that oxygen's
#: hybridisation, and counting it would move an O–H into the wrong row.
_COVALENT_PARTNERS = frozenset("H B C N O F Si P S Cl Se Br I".split())


class HydrogenPlacementWarning(UserWarning):
    """Raised when X–H distances look like they came from an X-ray refinement."""


@dataclass(frozen=True, slots=True)
class HydrogenBond:
    """One X–H bond as the structure has it."""

    hydrogen: int
    parent: int
    kind: str
    distance: float


@dataclass(frozen=True, slots=True)
class HydrogenGroup:
    """One kind of X–H bond, and how its distances sit against the two references."""

    kind: str
    count: int
    observed: float
    neutron: float
    xray: float

    @property
    def shortfall(self) -> float:
        """How far short of the neutron distance these bonds fall, in angstroms."""
        return self.neutron - self.observed


@dataclass(frozen=True, slots=True)
class HydrogenReport:
    """What the X–H distances in one structure say about how they were placed."""

    bonds: tuple[HydrogenBond, ...]
    groups: tuple[HydrogenGroup, ...]
    riding: tuple[HydrogenGroup, ...]

    @property
    def riding_model(self) -> bool:
        """Whether any group's distances cluster on the X-ray value."""
        return bool(self.riding)

    @property
    def message(self) -> str:
        """The warning text, naming the distances that triggered it. Empty if none."""
        if not self.riding:
            return ""
        parts = ", ".join(
            f"{group.count} {group.kind} at {group.observed:.3f} A "
            f"(X-ray {group.xray:.2f}, neutron {group.neutron:.2f}, short by {group.shortfall:.3f})"
            for group in self.riding
        )
        return (
            f"hydrogen positions look like a riding-model X-ray refinement: {parts}. "
            "Short X-H distances leave every clearance and free radius in this structure "
            "too large by roughly the shortfall. Use cavitas.normalise_hydrogens to extend "
            "them to the neutron distances, or supply neutron-derived positions."
        )


def check_hydrogen_positions(
    structure: Any,
    *,
    tolerance: float = 0.05,
    max_bond_length: float = 1.4,
    warn: bool = True,
) -> HydrogenReport:
    """Report whether the X–H distances cluster on their X-ray values.

    A kind of bond is flagged when its median distance sits within ``tolerance``
    of the X-ray value *and* falls short of the neutron value by more than the
    same tolerance. Both halves matter: the first says the distances came from a
    riding model, and the second says the difference is large enough to change a
    clearance.

    ``warn`` emits the report as a :class:`HydrogenPlacementWarning`, which is
    the default because a structure whose clearances are all wrong in one
    direction should say so without being asked.
    """
    bonds = hydrogen_bonds(structure, max_bond_length=max_bond_length)
    groups = []
    for kind, (neutron, xray) in REFERENCE_DISTANCES.items():
        distances = [bond.distance for bond in bonds if bond.kind == kind]
        if distances:
            groups.append(
                HydrogenGroup(kind, len(distances), float(median(distances)), neutron, xray)
            )
    riding = tuple(
        group
        for group in groups
        if abs(group.observed - group.xray) <= tolerance and group.shortfall > tolerance
    )
    report = HydrogenReport(tuple(bonds), tuple(groups), riding)
    if warn and report.riding_model:
        warnings.warn(report.message, HydrogenPlacementWarning, stacklevel=2)
    return report


def hydrogen_bonds(structure: Any, *, max_bond_length: float = 1.4) -> list[HydrogenBond]:
    """Every hydrogen with the heavier atom it rides on, classified by kind.

    A hydrogen's parent is the nearest non-hydrogen atom within
    ``max_bond_length``, taken across cell faces, so a hydrogen on the boundary
    is not orphaned. Hydrogens with no parent — a bare proton, or a cutoff set
    too short — are left out rather than guessed at.
    """
    bonds = []
    for index, site in enumerate(structure):
        if _symbol(site) != "H":
            continue
        neighbours = [
            neighbour
            for neighbour in structure.get_neighbors(site, max_bond_length)
            if _symbol(neighbour) != "H"
        ]
        if not neighbours:
            continue
        parent = min(neighbours, key=lambda neighbour: neighbour.nn_distance)
        kind = _bond_kind(structure, int(parent.index), max_bond_length)
        if kind is not None:
            bonds.append(HydrogenBond(index, int(parent.index), kind, float(parent.nn_distance)))
    return bonds


def _bond_kind(structure: Any, parent: int, max_bond_length: float) -> str | None:
    """Which row of the reference table a hydrogen on this atom belongs to."""
    element = _symbol(structure[parent])
    if element in ("N", "O"):
        return f"{element}-H"
    if element != "C":
        return None
    # Carbon's two rows differ by 0.02 A in the neutron column and 0.04 in the
    # X-ray one, which is the width of the tolerance, so the count has to be
    # made rather than assumed. Four sigma bonds is sp3; anything fewer is sp2.
    neighbours = structure.get_neighbors(structure[parent], 1.75)
    bonded = sum(1 for neighbour in neighbours if _symbol(neighbour) in _COVALENT_PARTNERS)
    return "C(sp3)-H" if bonded >= 4 else "C(sp2)-H"


def _symbol(site: Any) -> str:
    species, _occupancy = max(site.species.items(), key=lambda item: item[1])
    return str(species.symbol)


def normalise_hydrogens(structure: Any, *, max_bond_length: float = 1.4) -> Any:
    """Extend every X–H bond to its neutron distance, keeping its direction.

    This is the standard correction, and it is one line of geometry:

        r_H' = r_X + d_neutron * (r_H - r_X) / |r_H - r_X|

    Only the scalar distance changes. Applying it to a riding-model structure
    moves the reported free radii down, because a hydrogen that reaches further
    into a channel narrows it.

    A structure with no recognised X–H bonds is returned as a copy, unchanged.
    """
    result = structure.copy()
    for bond in hydrogen_bonds(structure, max_bond_length=max_bond_length):
        neutron, _xray = REFERENCE_DISTANCES[bond.kind]
        parent = _nearest_image(structure, bond)
        vector = np.asarray(structure[bond.hydrogen].coords) - parent
        length = float(np.linalg.norm(vector))
        if length < 1e-9:
            continue
        target = parent + neutron * vector / length
        result.translate_sites(
            [bond.hydrogen],
            target - np.asarray(result[bond.hydrogen].coords),
            frac_coords=False,
            to_unit_cell=False,
        )
    return result


def _nearest_image(structure: Any, bond: HydrogenBond) -> np.ndarray:
    """Where the parent atom sits in the image the hydrogen actually rides on."""
    for neighbour in structure.get_neighbors(structure[bond.hydrogen], bond.distance + 1e-6):
        if int(neighbour.index) == bond.parent and abs(neighbour.nn_distance - bond.distance) < 1e-9:
            return np.asarray(neighbour.coords)
    return np.asarray(structure[bond.parent].coords)
