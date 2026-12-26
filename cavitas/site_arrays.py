"""A structure read as arrays: each site's element and coordinates, and its neighbour list.

pymatgen keeps a ``PeriodicSite`` and a ``Composition`` for every site, which
costs about seventeen microseconds and half a kilobyte a site to build:
twenty seconds and half a gigabyte at a million sites. A scene asks a structure
for its elements, its coordinates and its neighbour list, and every one of those
is an array, so :class:`ArrayStructure` holds the arrays and makes the sites only
when something asks for one.
"""

from __future__ import annotations

import sys
from collections.abc import Callable, Iterable, Sequence
from typing import Any

import numpy as np
from pymatgen.core import Lattice, Structure


def site_symbols(structure: Any, indices: Iterable[int] | None = None) -> list[str]:
    """Each site's element, or the element of each site in ``indices``: the majority one where a site is shared."""
    if isinstance(structure, ArrayStructure) and structure.arrays_current:
        return list(structure.symbols) if indices is None else [structure.symbols[index] for index in indices]
    sites = structure if indices is None else (structure[index] for index in indices)
    return [str(max(site.species.items(), key=lambda item: item[1])[0].symbol) for site in sites]


def site_codes(symbols: Sequence[str], names: Sequence[str]) -> np.ndarray:
    """Each site's element as its position in ``names``."""
    code = {name: at for at, name in enumerate(names)}
    return np.fromiter(map(code.__getitem__, symbols), dtype=np.int32, count=len(symbols))


def held_coordinates(structure: Any) -> tuple[np.ndarray, np.ndarray]:
    """The cartesian and fractional coordinates a scene is built from, read-only: the fractional ones the structure
    holds, and the cartesian ones :func:`_rows_times` makes of them.

    pymatgen's ``cart_coords`` come from BLAS, whose kernel is chosen by the
    processor: one with AVX-512 rounds some products differently, so a scene built
    from them would differ in the last bit from machine to machine. An
    :class:`ArrayStructure`'s arrays are handed over without the copy
    ``cart_coords`` and ``frac_coords`` make: 240 MB each at ten million sites.
    """
    if isinstance(structure, ArrayStructure) and structure.arrays_current:
        cartesian, fractional = structure._cartesian.view(), structure._fractional.view()
    else:
        fractional = np.asarray(structure.frac_coords, dtype=float)
        cartesian = _rows_times(fractional, np.asarray(structure.lattice.matrix, dtype=float))
    cartesian.flags.writeable = fractional.flags.writeable = False
    return cartesian, fractional


def _site_by_site(rows: np.ndarray, matrix: np.ndarray) -> np.ndarray:
    """``rows @ matrix`` as a ``PeriodicSite`` computes its one row, ``np.dot(row, matrix)``, so each value is the one it
    holds on this machine: one BLAS product a row. A product of all the rows at once is another kernel."""
    return np.matmul(rows[:, None, :], matrix)[:, 0]


def _rows_times(rows: np.ndarray, matrix: np.ndarray) -> np.ndarray:
    """``rows @ matrix``, summed term by term in IEEE double, so the same rows give the same values on every machine.

    BLAS is not: its kernel depends on the processor. Summed in place, two
    arrays rather than five: at ten million rows each is 240 MB the machine has to find.
    """
    out = np.multiply(rows[:, :1], matrix[0])
    term = np.empty_like(out)
    out += np.multiply(rows[:, 1:2], matrix[1], out=term)
    out += np.multiply(rows[:, 2:3], matrix[2], out=term)
    return out


class ArrayStructure(Structure):
    """``Structure(lattice, symbols, cartesian, coords_are_cartesian=True)``, with its sites made on first use.

    Made by :meth:`of`, its species, its coordinates and its neighbour list are
    read off arrays holding the values those sites would hold on this machine,
    and :func:`held_coordinates` hands a scene the fractional ones with the
    cartesian ones every machine makes of them. Asking for a site makes them all, and from then on it is the structure pymatgen would have
    built, mutable as that one is. Built the way a ``Structure`` is built -- as
    pymatgen's own copies are -- it is one from the start.
    """

    _made: list[Any] | None = []
    #: Which residue and chain each site is of, where the file it was read from says (:mod:`cavitas.residues`).
    residues: Any = None

    @classmethod
    def of(cls, lattice: Lattice, symbols: Sequence[str], cartesian: np.ndarray) -> "ArrayStructure":
        """The structure of these elements at these cartesian coordinates, holding no site yet."""
        self = cls.__new__(cls)
        self._lattice = lattice
        self._charge = None
        self._properties = {}
        self.symbols = tuple(sys.intern(str(symbol)) for symbol in symbols)
        # The input cartesian array is kept as-is when it is already float64: a scene reads its
        # coordinates from _fractional/_cartesian, and _given is only handed to pymatgen when a site is
        # asked for, so copying it here costs a 240 MB duplicate at ten million sites for nothing.
        self._given = np.asarray(cartesian, dtype=float)
        self._fractional = _site_by_site(self._given, lattice.inv_matrix)
        self._cartesian = _rows_times(self._fractional, lattice.matrix)
        self._made = None
        return self

    @property
    def arrays_current(self) -> bool:
        """Whether no site has been made, so nothing can have moved one away from the arrays."""
        return self._made is None

    @property
    def _sites(self) -> list[Any]:
        if self._made is None:
            self._made = list(Structure(self._lattice, list(self.symbols), self._given, coords_are_cartesian=True))
        return self._made

    @_sites.setter
    def _sites(self, sites: Any) -> None:
        self._made = sites

    def __len__(self) -> int:
        return len(self.symbols) if self._made is None else len(self._made)

    @property
    def frac_coords(self) -> np.ndarray:
        return self._fractional.copy() if self._made is None else super().frac_coords

    @property
    def cart_coords(self) -> np.ndarray:
        return _site_by_site(self._fractional, self.lattice.matrix) if self._made is None else super().cart_coords

    @property
    def is_ordered(self) -> bool:
        return True if self._made is None else super().is_ordered

    @property
    def site_properties(self) -> dict[str, Any]:
        return {} if self._made is None else super().site_properties

    def get_neighbor_list(
        self, r: float, sites: Any = None, numerical_tol: float = 1e-8, exclude_self: bool = True
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
        """:meth:`Structure.get_neighbor_list`, from the arrays."""
        if self._made is not None or sites is not None:
            return super().get_neighbor_list(r, sites, numerical_tol, exclude_self)
        return _points_in_spheres(self, self.cart_coords, r, numerical_tol, exclude_self)


#: Centres one neighbour search takes at a time (:func:`neighbour_list` with ``keep``): the whole sphere both ways
#: is 600 MB at a million sites, and a search of this many centres holds about a quarter of it. Each search lays
#: every site in its grid again, so smaller chunks cost time (17 of 65,536 centres took 14 s more at M2).
SEARCH_CHUNK = 1 << 18

#: Which rows of a neighbour list a reader keeps, from their centres, others and distances.
Keep = Callable[[np.ndarray, np.ndarray, np.ndarray], np.ndarray]


def neighbour_list(structure: Any, r: float, keep: Keep | None = None) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """:meth:`Structure.get_neighbor_list` over the coordinates a scene is built from (:func:`held_coordinates`).

    ``keep`` (centres, others, distances to a mask) leaves out the rows no reader wants as the search goes, a chunk of
    :data:`SEARCH_CHUNK` centres at a time (:func:`_chunked_points_in_spheres`): the rows kept are those of the whole
    search, in its order, so a reader of the kept rows sees what it would have read in the whole list.
    """
    cartesian = held_coordinates(structure)[0]
    if keep is None or len(cartesian) <= SEARCH_CHUNK:
        found = _points_in_spheres(structure, cartesian, r)
        return found if keep is None else _kept(found, keep)
    return _chunked_points_in_spheres(structure, cartesian, r, keep)


def _kept(found: tuple[np.ndarray, ...], keep: Keep) -> tuple[np.ndarray, ...]:
    """The rows of ``found`` (centres, others, images, distances) that ``keep`` keeps, in their order."""
    rows = np.flatnonzero(keep(found[0], found[1], found[3]))
    return tuple(column[rows] for column in found)


def _chunked_points_in_spheres(
    structure: Any, cartesian: np.ndarray, r: float, keep: Keep, numerical_tol: float = 1e-8
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """:func:`_points_in_spheres` (self pairs left out) a chunk of centres at a time, each chunk's rows cut by ``keep``.

    pymatgen's search lays its grid of cubes from the extent of the centres it is given, and a centre's rows come in
    the order of that grid, so each chunk is searched with two more centres at the corners of every site's extent:
    the grid, the images and so the rows are the whole search's, row for row, and the corners' own rows are dropped.
    The rows come centre by centre, so the chunks' rows joined in order are the whole list's.
    """
    from pymatgen.optimization.neighbors import find_points_in_spheres

    coordinates = np.ascontiguousarray(cartesian, dtype=float)
    corners = np.stack([coordinates.min(axis=0), coordinates.max(axis=0)])
    pbc = np.ascontiguousarray(structure.pbc, dtype=np.int64)
    lattice = np.ascontiguousarray(structure.lattice.matrix, dtype=float)
    parts = []
    for first in range(0, len(coordinates), SEARCH_CHUNK):
        centres_here = np.ascontiguousarray(np.concatenate([coordinates[first : first + SEARCH_CHUNK], corners]))
        centres, others, images, distances = find_points_in_spheres(
            coordinates, centres_here, r=r, pbc=pbc, lattice=lattice, tol=numerical_tol
        )
        centres += first
        rows = (centres < first + len(centres_here) - 2) & ~((centres == others) & (distances <= numerical_tol))
        rows[rows] = keep(centres[rows], others[rows], distances[rows])
        parts.append(tuple(column[rows] for column in (centres, others, images, distances)))
        del centres, others, images, distances, rows
    return tuple(np.concatenate(column) for column in zip(*parts))  # type: ignore[return-value]


def _points_in_spheres(
    structure: Any, cartesian: np.ndarray, r: float, numerical_tol: float = 1e-8, exclude_self: bool = True
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """pymatgen's neighbour search, as :meth:`Structure.get_neighbor_list` runs it, at these cartesian coordinates."""
    from pymatgen.optimization.neighbors import find_points_in_spheres

    coordinates = np.ascontiguousarray(cartesian, dtype=float)
    centres, others, images, distances = find_points_in_spheres(
        coordinates,
        coordinates,
        r=r,
        pbc=np.ascontiguousarray(structure.pbc, dtype=np.int64),
        lattice=np.ascontiguousarray(structure.lattice.matrix, dtype=float),
        tol=numerical_tol,
    )
    if exclude_self:
        kept = ~((centres == others) & (distances <= numerical_tol))
        return centres[kept], others[kept], images[kept], distances[kept]
    return centres, others, images, distances
