"""Checks that read one frame on its own, after MOFChecker's (``mofchecker_data.py`` carries its notice).

Each takes the frame's bonds and the policy, and yields ``(message, evidence)`` with evidence as ``(site, image)``
pairs. MOFChecker's undercoordinated-nitrogen geometry for two and three neighbours, its floating-molecule check
(a guest is what cavitas is looking for), and its charge, porosity and open-metal checks are not ported.
"""

from __future__ import annotations

from collections.abc import Iterator

import numpy as np

from ..radii import radii_table
from .mofchecker_data import COVALENT_RADII, METALS, NO_TERMINAL_OXO
from .pairs import FrameBonds, cutoff_table, pair_rows
from .policy import CheckPolicy

Report = Iterator[tuple[str, list[tuple[int, tuple[int, int, int]]]]]
ORIGIN = (0, 0, 0)


def _name(frame: FrameBonds, site: int) -> str:
    return f"{frame.symbols[site]} {site}"


def _with_neighbours(frame: FrameBonds, site: int) -> list[tuple[int, tuple[int, int, int]]]:
    partners, images = frame.neighbours(site)
    return [(site, ORIGIN), *((int(p), tuple(int(v) for v in i)) for p, i in zip(partners, images))]


def atomic_overlap(frame: FrameBonds, policy: CheckPolicy) -> Report:
    """MOFChecker's ``AtomicOverlapCheck``: two sites closer than ``tolerance * min(r1, r2)``."""
    radii = COVALENT_RADII if policy.overlap_radii == "mofchecker" else radii_table(policy.overlap_radii)

    def limit(first: str, second: str) -> float:
        if first not in radii or second not in radii:
            return 0.0
        return policy.overlap_tolerance * min(radii[first], radii[second])

    table = cutoff_table(frame.kinds, limit)
    rows = pair_rows(frame.cartesian, frame.lattice, frame.periodic, frame.species, table)
    for first, second, *image in rows.tolist():
        vector = frame.cartesian[second] + np.asarray(image) @ frame.lattice - frame.cartesian[first]
        bound = table[frame.species[first], frame.species[second]]
        yield (
            f"{_name(frame, first)} and {_name(frame, second)} are {np.linalg.norm(vector):.3f} Å apart, "
            f"under {bound:.3f} Å ({policy.overlap_tolerance:g} × the smaller covalent radius)",
            [(first, ORIGIN), (second, tuple(image))],
        )


def isolated_atom(frame: FrameBonds, policy: CheckPolicy) -> Report:
    for site in np.flatnonzero(frame.coordination == 0).tolist():
        yield f"{_name(frame, site)} has no bond", [(site, ORIGIN)]


def over_coordinated(frame: FrameBonds, policy: CheckPolicy) -> Report:
    """MOFChecker's overcoordinated carbon and nitrogen checks, for any element the policy caps."""
    metal_bonded = frame.bonded_to_any(frame.of_kind(METALS)) if policy.metal_bonds_excuse else None
    for symbol, most in sorted(policy.maximum_coordination.items()):
        flagged = (frame.of_kind({symbol})) & (frame.coordination > most)
        if metal_bonded is not None:
            flagged &= ~metal_bonded
        for site in np.flatnonzero(flagged).tolist():
            yield (
                f"{_name(frame, site)} has {frame.coordination[site]} bonds, more than {most}",
                _with_neighbours(frame, site),
            )


def _bend(frame: FrameBonds, sites: np.ndarray) -> np.ndarray:
    """How far from straight, in degrees, each two-bonded site's pair of bonds is, as MOFChecker measures it."""
    pairs = np.asarray([frame.bond_vectors(site) for site in sites.tolist()]).reshape(-1, 2, 3)
    first, second = pairs[:, 0], pairs[:, 1]
    cosine = np.einsum("ij,ij->i", first, second) / (np.linalg.norm(first, axis=1) * np.linalg.norm(second, axis=1))
    angle = np.degrees(np.arccos(np.clip(cosine, -1.0, 1.0)))
    return 180.0 - np.maximum(angle, np.abs(180.0 - angle))


def under_coordinated(frame: FrameBonds, policy: CheckPolicy) -> Report:
    """MOFChecker's undercoordinated carbon check, and its nitrogen check for one neighbour."""
    carbon = frame.of_kind({"C"})
    for site in np.flatnonzero(carbon & (frame.coordination == 1)).tolist():
        yield f"{_name(frame, site)} has one bond", _with_neighbours(frame, site)
    bent = np.flatnonzero(carbon & (frame.coordination == 2))
    for site, bend in zip(bent.tolist(), _bend(frame, bent).tolist()):
        if bend > policy.carbon_bend_tolerance:
            yield (
                f"{_name(frame, site)} has two bonds bent {bend:.1f}° from straight, past "
                f"{policy.carbon_bend_tolerance:g}°: it is missing a neighbour",
                _with_neighbours(frame, site),
            )
    metal = frame.of_kind(METALS)
    for site in np.flatnonzero((frame.of_kind({"N"})) & (frame.coordination == 1)).tolist():
        partner = int(frame.neighbours(site)[0][0])
        if not metal[partner] and frame.coordination[partner] > 2:
            yield (
                f"{_name(frame, site)} has one bond, to {_name(frame, partner)} which has "
                f"{frame.coordination[partner]}: not a nitrile",
                _with_neighbours(frame, site),
            )


def hydrogen_coordination(frame: FrameBonds, policy: CheckPolicy) -> Report:
    hydrogen = frame.of_kind({"H"})
    for site in np.flatnonzero(hydrogen & (frame.coordination == 0)).tolist():
        yield f"{_name(frame, site)} has no bond", [(site, ORIGIN)]
    for site in np.flatnonzero(hydrogen & (frame.coordination > 1)).tolist():
        yield f"{_name(frame, site)} has {frame.coordination[site]} bonds", _with_neighbours(frame, site)


def metal_coordination(frame: FrameBonds, policy: CheckPolicy) -> Report:
    """A metal with fewer or more bonds than it can hold; MOFChecker's undercoordinated alkali, alkaline-earth
    and rare-earth checks are the policy's default ranges."""
    for site in np.flatnonzero(frame.of_kind(METALS)).tolist():
        low, high = policy.metal_range(str(frame.symbols[site]))
        count = int(frame.coordination[site])
        if not low <= count <= high:
            yield (
                f"{_name(frame, site)} has {count} bonds, outside the {low} to {high} it can hold",
                _with_neighbours(frame, site),
            )


def terminal_oxo(frame: FrameBonds, policy: CheckPolicy) -> Report:
    """MOFChecker's ``FalseOxoCheck``: an oxygen bonded only to a metal that does not carry a terminal oxo."""
    for site in np.flatnonzero((frame.of_kind({"O"})) & (frame.coordination == 1)).tolist():
        partners, images = frame.neighbours(site)
        partner = int(partners[0])
        if frame.symbols[partner] in NO_TERMINAL_OXO:
            yield (
                f"{_name(frame, site)} is bonded only to {_name(frame, partner)}, which does not carry a terminal oxo",
                [(site, ORIGIN), (partner, tuple(int(v) for v in images[0]))],
            )
