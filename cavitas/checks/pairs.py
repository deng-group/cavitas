"""Close pairs of one frame, by the native kernel when it is installed and by pymatgen's neighbour list otherwise.

Both paths give the rows ``cavitas.topology`` stores: first site, second site and the second's image, each pair
once, in lexicographic order.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import cached_property
from typing import Mapping, Sequence

import numpy as np

from ..native import native


def cutoff_table(kinds: Sequence[str], rule) -> np.ndarray:
    """``rule(first, second)`` for every pair of ``kinds``, as a symmetric square table."""
    table = np.zeros((len(kinds), len(kinds)))
    for first, second in zip(*np.triu_indices(len(kinds))):
        table[first, second] = table[second, first] = rule(kinds[first], kinds[second])
    return table


def pair_rows(
    cartesian: np.ndarray, lattice: np.ndarray, periodic: Sequence[bool], species: np.ndarray, cutoffs: np.ndarray
) -> np.ndarray:
    """Every pair closer than its cutoff, as ``(first, second, a, b, c)`` rows."""
    cartesian = np.ascontiguousarray(cartesian, dtype=np.float64)
    lattice = np.ascontiguousarray(lattice, dtype=np.float64)
    species = np.ascontiguousarray(species, dtype=np.uint16)
    periodic = tuple(bool(axis) for axis in periodic)
    if native is not None:
        return native.geometry.bonds(cartesian, lattice, periodic, species, np.ascontiguousarray(cutoffs, float))
    return _pymatgen_rows(cartesian, lattice, periodic, species, cutoffs)


def _pymatgen_rows(cartesian, lattice, periodic, species, cutoffs) -> np.ndarray:
    from pymatgen.optimization.neighbors import find_points_in_spheres

    from ..topology import _once_each

    present = np.unique(species)
    reach = float(cutoffs[np.ix_(present, present)].max(initial=0.0))
    if reach <= 0 or not len(species):
        return np.zeros((0, 5), dtype=np.int64)
    centres, others, images, distances = find_points_in_spheres(
        cartesian, cartesian, r=reach, pbc=np.asarray(periodic, dtype=np.int64), lattice=lattice, tol=1e-8
    )
    kept = ~((centres == others) & (distances <= 1e-8))
    centres, others, images, distances = centres[kept], others[kept], images[kept], distances[kept]
    once = _once_each(centres, others, images)
    centres, others, images, distances = centres[once], others[once], images[once], distances[once]
    limits = cutoffs[species[centres], species[others]]
    close = (limits > 0) & (distances < limits)
    rows = np.column_stack([centres[close], others[close], np.rint(images[close]).astype(np.int64)]).astype(np.int64)
    return rows[np.lexsort((rows[:, 4], rows[:, 3], rows[:, 2], rows[:, 1], rows[:, 0]))]


@dataclass(frozen=True)
class FrameBonds:
    """One frame and the bonds perceived in it, with what the checks read off them."""

    frame: int
    symbols: np.ndarray
    kinds: list[str]
    species: np.ndarray
    cartesian: np.ndarray
    lattice: np.ndarray
    periodic: tuple[bool, bool, bool]
    rows: np.ndarray

    @property
    def count(self) -> int:
        return len(self.symbols)

    @cached_property
    def coordination(self) -> np.ndarray:
        return np.bincount(self.rows[:, 0], minlength=self.count) + np.bincount(self.rows[:, 1], minlength=self.count)

    @cached_property
    def vectors(self) -> np.ndarray:
        """Each bond from its first site to the second's copy, in angstrom."""
        first, second, images = self.rows[:, 0], self.rows[:, 1], self.rows[:, 2:]
        return self.cartesian[second] + images @ self.lattice - self.cartesian[first]

    @cached_property
    def ends(self) -> tuple[np.ndarray, np.ndarray]:
        """Every bond seen from both ends, sorted by the site it is seen from: the sites, and each end's entry.

        Entry ``e`` is row ``e`` seen from its first site, or row ``e - len(rows)`` seen from its second.
        """
        sites = np.concatenate([self.rows[:, 0], self.rows[:, 1]])
        order = np.argsort(sites, kind="stable")
        return sites[order], order

    def _entries(self, site: int) -> tuple[np.ndarray, np.ndarray]:
        sites, order = self.ends
        low, high = np.searchsorted(sites, [site, site + 1])
        entries = order[low:high]
        return entries % len(self.rows), np.where(entries < len(self.rows), 1, -1)

    def neighbours(self, site: int) -> tuple[np.ndarray, np.ndarray]:
        """The partners of ``site`` and the images of their copies."""
        rows, sign = self._entries(site)
        partners = np.where(sign > 0, self.rows[rows, 1], self.rows[rows, 0])
        return partners, self.rows[rows, 2:] * sign[:, None]

    def bond_vectors(self, site: int) -> np.ndarray:
        """Each bond of ``site`` from it to its partner's copy, in angstrom."""
        partners, images = self.neighbours(site)
        return self.cartesian[partners] + images @ self.lattice - self.cartesian[site]

    def bonded_to_any(self, members: np.ndarray) -> np.ndarray:
        """Whether each site has a partner for which ``members`` is true."""
        first, second = self.rows[:, 0], self.rows[:, 1]
        touched = np.zeros(self.count, dtype=bool)
        touched[first[members[second]]] = True
        touched[second[members[first]]] = True
        return touched

    def of_kind(self, symbols) -> np.ndarray:
        """Whether each site is one of ``symbols``."""
        wanted = np.zeros(len(self.kinds), dtype=bool)
        wanted[[at for at, kind in enumerate(self.kinds) if kind in symbols]] = True
        return wanted[self.species]


def species_codes(symbols: Sequence[str]) -> tuple[list[str], np.ndarray]:
    kinds = sorted(set(symbols))
    code: Mapping[str, int] = {symbol: at for at, symbol in enumerate(kinds)}
    return kinds, np.fromiter((code[symbol] for symbol in symbols), dtype=np.uint16, count=len(symbols))
