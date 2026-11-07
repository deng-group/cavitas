"""Infer the one guest species that can size an occupied-structure search."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from typing import Any

from ..bonding import Bonding
from ..formula import hill_formula
from ..radii import KINETIC_DIAMETERS
from ..topology import Bond, find_guest_molecules


def _symbol(site: Any) -> str:
    species, _occupancy = max(site.species.items(), key=lambda item: item[1])
    return str(species.symbol)


def infer_probe_guest(
    structure: Any,
    *,
    molecules: Iterable[Sequence[int]] | None = None,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
) -> str | None:
    """Return the unique detected guest formula when its probe size is known.

    Repeated molecules of one species are one unambiguous identity. Mixed
    guests, an empty host, a molecular crystal, and a molecule with no
    tabulated kinetic diameter return ``None`` rather than choosing a probe.
    """
    found = (
        find_guest_molecules(structure, bonding=bonding, bonds=bonds)
        if molecules is None
        else tuple(tuple(int(index) for index in molecule) for molecule in molecules)
    )
    formulas = {
        hill_formula(_symbol(structure[index]) for index in molecule)
        for molecule in found
    }
    if len(formulas) != 1:
        return None
    formula = next(iter(formulas))
    return formula if formula in KINETIC_DIAMETERS else None
