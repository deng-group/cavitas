"""cavitas's cavities from the cavity engine (`cavitas.cavity.engine`): one sphere per cavity at its widest
point, and the component's grid labels as the region map (spec/rendering/cavities.md, plan 021).

The component knows nothing of guests, pymatgen or cavitas's settings; this module translates both ways.
"""

from __future__ import annotations

import warnings
from typing import Any

import numpy as np

from . import engine as component
from ..radii import guest_probe_radius
from .clearance import _dominant_element_symbol, _van_der_waals_radius
from .detection import Cavity
from .grid import host_exclusions, region_floor
from .regions import region_map
from .nearest import nearest_sites

#: How much less clearance than the guest's own probe a guest centre is allowed, so a space it only just fits is
#: kept (user, 2026-10-31: "with a bit mergin or tolerance").
PROBE_TOLERANCE = 0.05

#: Grid spacing, in angstroms, of the labels each accuracy draws regions from. The cavities are the same at every
#: accuracy; only their outlines and volumes are finer.
LABEL_SPACING = {"low": 0.5, "medium": 0.35, "exact": 0.25}


def guest_probe(min_radius: float | None, guest: str | None) -> float:
    """The clearance a guest centre needs: half the guest's kinetic radius (or of `min_radius`), at least 0.3 A,
    less the tolerance."""
    if min_radius is None:
        min_radius = guest_probe_radius(guest) if guest is not None else 0.3
    return region_floor(float(min_radius)) - PROBE_TOLERANCE


def _label_key(label: Any) -> tuple:
    """A label's family letters, then its number as a number, so B2 comes before B10."""
    text = str(label)
    head = text.rstrip("0123456789")
    tail = text[len(head):]
    return (head, int(tail) if tail else -1, text)


def site_numbers(structure: Any, excluded: Any = ()) -> list[int]:
    """Each site's atomic number: the most occupied element of a shared site, as bonds and drawing take it. A host site
    that is empty part of the time is searched as if it were always there, which closes space it leaves open, so it is
    named in a warning."""
    from pymatgen.core import Element

    left_out = set(excluded)
    partial = [index for index, site in enumerate(structure)
               if index not in left_out and sum(site.species.values()) < 0.999]
    if partial:
        named = ", ".join(f"{index} ({structure[index].species_string})" for index in partial[:5])
        warnings.warn(f"{len(partial)} host sites are partly occupied and searched as if full, so cavities near them come "
                      f"out too small: sites {named}{' ...' if len(partial) > 5 else ''}. If they are solvent, leave them "
                      "out with excluded_indices= or auto_exclude_guests=True; otherwise give an ordered structure.",
                      UserWarning, stacklevel=3)
    return [Element(_dominant_element_symbol(site)).Z for site in structure]


def component_cavities(structure: Any, settings: Any) -> tuple[list[Cavity], list[int], Any]:
    """The cavities of `structure` under `settings`: per cavity its widest-point sphere, per sphere its cavity, and
    the region map whose region `g + 1` is cavity `g`."""
    excluded = host_exclusions(structure, settings.excluded_indices, settings.auto_exclude_guests, settings.bonding,
                               settings.bonds)
    matrix = np.asarray(structure.lattice.matrix, dtype=float)
    numbers = site_numbers(structure, excluded)
    radii = None if settings.radii in (None, "alvarez") else [_van_der_waals_radius(site, settings.radii) for site in structure]
    space = component.Map(matrix, structure.frac_coords, numbers, excluded, radii=radii)
    probe = settings.region_probe if settings.region_probe is not None else guest_probe(settings.min_radius,
                                                                                         settings.guest)
    found = space.cavities(probe, depth=settings.depth, separation=settings.separation,
                           spacing=LABEL_SPACING.get(settings.accuracy, LABEL_SPACING["exact"]))

    # Widest first; cavities equally wide (a framework's symmetry copies, equal to the last bits) by their label, so
    # the same structure gives the same order however the search's threads finished.
    order = sorted(range(len(found.table)), key=lambda c: (-round(found.table[c]["widest_clearance_A"], 6),
                                                          _label_key(found.table[c]["label"])))
    if settings.top_k is not None:
        order = order[:settings.top_k]
    excluded_set = set(excluded)
    kept = [i for i in range(len(numbers)) if i not in excluded_set]
    frac = np.asarray(structure.frac_coords, dtype=float)[kept]
    cavities = []
    nearest = nearest_sites(structure.lattice, frac, [found.table[c]["widest_fractional"] for c in order], kept, space)
    for c, nearest_site in zip(order, nearest):
        row = found.table[c]
        centre = np.asarray(row["widest_fractional"])
        cavities.append(Cavity(tuple(map(float, centre)), tuple(map(float, row["widest_cartesian_A"])),
                               float(row["widest_clearance_A"]), nearest_site, row["label"], row["id"]))
    renumber = np.zeros(len(found.table) + 1, dtype=np.int32)
    renumber[[c + 1 for c in order]] = np.arange(1, len(order) + 1)
    grid = renumber[found.labels + 1]
    groups = list(range(len(cavities)))
    return cavities, groups, region_map(cavities, grid, groups, matrix, probe)
