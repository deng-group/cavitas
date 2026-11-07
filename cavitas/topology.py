"""Periodic bond topology for separating frameworks from finite guests."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from operator import index as integer_index
from typing import Any

import numpy as np

from .bonding import DEFAULT, Bonding, resolve_bonding
from .native import native
from .site_arrays import held_coordinates, neighbour_list

Bond = tuple[int, int, tuple[int, int, int]]


@dataclass(frozen=True, slots=True, eq=False)
class PeriodicTopology:
    """One bond perception pass, and everything read off it.

    Perceiving bonds asks the structure for every neighbour of every site, which
    is the expensive half of separating a framework from its guests and the
    expensive half of drawing a molecule whole. Both questions are answered from
    this one object so a viewer that asks both does not pay twice.

    The components are held as each site's owner and made into tuples only when
    asked: a framework of ten million sites is one tuple of ten million ints.
    """

    owner: np.ndarray = field(repr=False)
    """(N,) each site's component, the components numbered by their lowest site."""

    shifts: np.ndarray = field(repr=False)
    """(N, 3) integer lattice images that assemble each component around its first atom."""

    reopened: np.ndarray = field(repr=False)
    """Per component, whether it bonds onto its own periodic image."""

    table: np.ndarray = field(repr=False)
    """Every perceived covalent bond once, as rows of first, second and the image's three components."""

    @property
    def components(self) -> tuple[tuple[int, ...], ...]:
        """The bonded components, as site indices, made when asked."""
        return _grouped(np.arange(len(self.owner)), self.owner)

    @property
    def extended(self) -> tuple[bool, ...]:
        """Whether each component bonds onto its own periodic image."""
        return tuple(self.reopened.tolist())

    @property
    def bonds(self) -> tuple[Bond, ...]:
        """Every perceived covalent bond once, as ``(first, second, image)``; made from ``table`` when asked."""
        return _as_bonds(self.table)

    @property
    def finite(self) -> tuple[tuple[int, ...], ...]:
        """The components that close on themselves rather than reaching an image."""
        sites = np.flatnonzero(~self.reopened[self.owner])
        return _grouped(sites, self.owner[sites])

    @property
    def assembly_shifts(self) -> np.ndarray:
        """The images that make every finite component whole, and move nothing else.

        An extended component has no image that holds it whole, and its stored
        coordinates are the ones that fill the cell, so it keeps them.
        """
        shifts = self.shifts.copy()
        shifts[self.reopened[self.owner]] = 0
        return shifts


def _grouped(sites: np.ndarray, owners: np.ndarray) -> tuple[tuple[int, ...], ...]:
    """``sites`` (ascending) as one tuple per owner, the owners in ascending order."""
    order = np.argsort(owners, kind="stable")
    bounds = np.flatnonzero(np.diff(owners[order])) + 1
    return tuple(tuple(group.tolist()) for group in np.split(sites[order], bounds)) if len(sites) else ()


def _dominant_element_symbol(site: Any) -> str:
    species, _occupancy = max(site.species.items(), key=lambda item: item[1])
    return species.symbol


def _positive_image(image: tuple[int, int, int]) -> bool:
    return next((component > 0 for component in image if component), False)


def _positive_image_mask(images: np.ndarray) -> np.ndarray:
    """Vectorized :func:`_positive_image`, row by row over an (N, 3) array."""
    nonzero = images != 0
    first = nonzero.argmax(axis=1)
    sign = images[np.arange(len(images)), first] > 0
    return np.where(nonzero.any(axis=1), sign, False)


def _pair_cutoffs(
    bonding: Bonding, symbols: Sequence[str], first_codes: np.ndarray, second_codes: np.ndarray, codes: np.ndarray | None = None
) -> np.ndarray:
    """``bonding.cutoff`` looked up once per unique element pair, not per bond.

    ``first_codes``/``second_codes`` index into ``symbols``; a structure with a
    handful of elements asks the rule a handful of times no matter how many
    neighbour pairs it has. ``codes`` is each site's place in the sorted elements, when already in hand.
    """
    unique_symbols = sorted(set(symbols))
    if codes is None:
        code = {symbol: at for at, symbol in enumerate(unique_symbols)}
        codes = np.fromiter(map(code.__getitem__, symbols), dtype=np.int32, count=len(symbols))
    pair_codes = codes[first_codes] * len(unique_symbols) + codes[second_codes]
    table = np.zeros(len(unique_symbols) ** 2, dtype=np.float64)
    for pair in np.flatnonzero(np.bincount(pair_codes, minlength=table.size)).tolist():
        table[pair] = bonding.cutoff(
            unique_symbols[pair // len(unique_symbols)], unique_symbols[pair % len(unique_symbols)]
        )
    return table[pair_codes]


def _once_each(centres: np.ndarray, others: np.ndarray, images: np.ndarray) -> np.ndarray:
    """The rows of a neighbour list that name each pair once: the lower site first, or a positive image of itself."""
    keep = others > centres
    itself = np.flatnonzero(others == centres)
    keep[itself] = _positive_image_mask(np.rint(images[itself]).astype(np.int64))
    return np.flatnonzero(keep)


def _bond_rows(
    structure: Any,
    bonding: Bonding = DEFAULT,
    neighbours: tuple[np.ndarray, ...] | None = None,
) -> np.ndarray:
    """Every perceived bond once, as rows of first, second and image, in that order.

    ``neighbours`` is the structure's neighbour list out to at least its longest
    cutoff, when one was asked for already; a pair's distance is the same in a
    list of any reach.
    """
    from .site_arrays import site_symbols

    nothing = np.zeros((0, 5), dtype=np.int64)
    symbols = site_symbols(structure)
    max_length = bonding.max_cutoff(set(symbols))
    if max_length <= 0:
        return nothing
    if neighbours is None and native is not None:
        return _native_bond_rows(structure, bonding, symbols)
    # One neighbour list for the whole structure: a query per site costs the
    # same cell search once for every atom, and a band perceives every frame.
    centres, others, images, distances = neighbours or neighbour_list(structure, max_length)
    # No cutoff is longer than the longest, so a longer list is cut to it first.
    near = np.flatnonzero(distances < max_length)
    centres, others, distances = centres[near], others[near], distances[near]
    once = _once_each(centres, others, images[near])
    near, centres, others, distances = near[once], centres[once], others[once], distances[once]
    cutoffs = _pair_cutoffs(bonding, symbols, centres, others)
    bonded = (cutoffs > 0) & (distances < cutoffs)
    rows = np.column_stack(
        [centres[bonded], others[bonded], np.rint(images[near[bonded]]).astype(np.int64)]
    ).astype(np.int64)
    return rows[np.lexsort((rows[:, 4], rows[:, 3], rows[:, 2], rows[:, 1], rows[:, 0]))]


def _native_arguments(structure: Any, bonding: Bonding, symbols: Sequence[str], codes: np.ndarray | None = None) -> tuple[Any, ...]:
    """What the native bond kernel reads: cartesians, lattice, periodic axes, a species code a site, and the cutoff
    table those codes index; ``codes`` the species codes, when already in hand."""
    unique_symbols = sorted(set(symbols))
    code = {symbol: at for at, symbol in enumerate(unique_symbols)}
    cutoffs = np.zeros((len(unique_symbols), len(unique_symbols)))
    for first, second in zip(*np.triu_indices(len(unique_symbols))):
        cutoffs[first, second] = cutoffs[second, first] = bonding.cutoff(unique_symbols[first], unique_symbols[second])
    return (
        np.ascontiguousarray(held_coordinates(structure)[0], dtype=np.float64),
        np.ascontiguousarray(structure.lattice.matrix, dtype=np.float64),
        tuple(bool(axis) for axis in structure.pbc),
        np.fromiter(map(code.__getitem__, symbols), dtype=np.uint16, count=len(symbols)) if codes is None else codes.astype(np.uint16),
        cutoffs,
    )


def _native_bond_rows(structure: Any, bonding: Bonding, symbols: Sequence[str]) -> np.ndarray:
    """:func:`_bond_rows` by ``cavitas_native``, which reproduces pymatgen's neighbour distances bit for bit."""
    return native.geometry.bonds(*_native_arguments(structure, bonding, symbols))


def native_contacts(
    structure: Any, bonding: Bonding, symbols: Sequence[str], envelope: float, codes: np.ndarray | None = None
) -> tuple[np.ndarray, tuple[np.ndarray, ...]] | None:
    """The perceived bonds as :func:`_bond_rows` gives them, and every pair past its own cutoff but within
    ``envelope`` times it, once each, as a neighbour list: centres, others, images and distances. Both from one
    search; ``None`` without ``cavitas_native``.

    The neighbour list ``Structure.get_neighbor_list`` makes out to the longest
    cutoff times ``envelope`` holds every pair of every site within that sphere,
    both ways: 29 GB at ten million sites. The declined contacts read only the
    pairs in their own pair's band, once each, and these are those rows: the
    native bond kernel's rows under the widened table less its rows under the
    table itself, each distance computed with pymatgen's own arithmetic, so it is
    the value pymatgen's neighbour search reports at the scene's coordinates
    (:func:`~cavitas.site_arrays.neighbour_list`). They come ordered by first site,
    second site and image, where pymatgen's list comes in the order its cell
    search visits them.
    """
    if native is None:
        return None
    bonds, near, distances = native.geometry.contacts(*_native_arguments(structure, bonding, symbols, codes), float(envelope))
    return bonds, (near[:, 0], near[:, 1], near[:, 2:], distances)


def _as_bonds(rows: np.ndarray) -> tuple[Bond, ...]:
    return tuple((first, second, (a, b, c)) for first, second, a, b, c in rows.tolist())


def _as_rows(bonds: Sequence[Bond]) -> np.ndarray:
    flat = (value for first, second, image in bonds for value in (first, second, *image))
    return np.fromiter(flat, dtype=np.int64, count=5 * len(bonds)).reshape(-1, 5)


def _bonded_images(
    structure: Any,
    bonding: Bonding = DEFAULT,
) -> tuple[Bond, ...]:
    """Return every perceived bond once, including its cell image."""
    return _as_bonds(_bond_rows(structure, bonding))


def _explicit_bonds(structure: Any, values: Iterable[Any]) -> tuple[Bond, ...]:
    """Validate and canonicalize bonds supplied by another perception tool."""
    result: list[Bond] = []
    seen: set[Bond] = set()
    for place, raw in enumerate(values):
        try:
            first_raw, second_raw, image_raw = raw
        except (TypeError, ValueError) as exc:
            raise ValueError(f"bonds[{place}] must be (first, second, image)") from exc
        try:
            first, second = integer_index(first_raw), integer_index(second_raw)
        except TypeError as exc:
            raise ValueError(f"bonds[{place}] site indices must be integers") from exc
        try:
            components = tuple(image_raw)
        except TypeError as exc:
            raise ValueError(f"bonds[{place}] image must contain three integers") from exc
        if len(components) != 3:
            raise ValueError(f"bonds[{place}] image must contain three integers")
        try:
            image = tuple(integer_index(value) for value in components)
        except TypeError as exc:
            raise ValueError(f"bonds[{place}] image must contain three integers") from exc
        if first < 0 or first >= len(structure) or second < 0 or second >= len(structure):
            raise IndexError(
                f"bonds[{place}] site indices {(first, second)} are outside a structure with {len(structure)} sites"
            )
        if first == second and not any(image):
            raise ValueError(f"bonds[{place}] joins site {first} to itself in the same cell")
        if second < first or (first == second and not _positive_image(image)):
            first, second = second, first
            image = tuple(-value for value in image)
        bond = (first, second, image)
        if bond in seen:
            raise ValueError(f"bonds[{place}] duplicates {bond}")
        seen.add(bond)
        result.append(bond)
    return tuple(result)


#: The most crossing pairs a refusal names before it says how many more.
_NAMED_CROSSING = 3


def _crossing_message(crossing: tuple[Bond, ...]) -> str:
    """Name the supplied bonds a guest statement will not let through."""
    named = ", ".join(f"{first}\u2013{second}" for first, second, _image in crossing[:_NAMED_CROSSING])
    if len(crossing) > _NAMED_CROSSING:
        named += f" and {len(crossing) - _NAMED_CROSSING} more"
    return (
        f"{len(crossing)} supplied bond{'s join' if len(crossing) != 1 else ' joins'} a named guest "
        f"site to a site outside the guest ({named}). A named guest is a chemical statement that makes "
        "every such pair a contact rather than a bond, so it cannot be drawn as a stick while it "
        "holds. Outline those atoms with parts= instead, which is appearance and carries no "
        "chemical claim, or leave them unnamed as guests."
    )


def periodic_topology(
    structure: Any,
    *,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    separate_indices: Iterable[int] = (),
    neighbours: tuple[np.ndarray, ...] | None = None,
    rows: np.ndarray | None = None,
) -> PeriodicTopology:
    """Perceive the bonds once, and resolve what they connect.

    ``separate_indices`` keeps a set of sites out of every bond that would join
    it to a site outside that set. A guest atom close enough to a wall to read
    as bonded to it would otherwise belong to the framework's own component,
    which is not where a guest belongs.

    A supplied ``bonds`` list that crosses that boundary is refused by name
    rather than quietly shortened: the caller has stated the chemistry twice
    and in two different ways, and a picture cannot show which one it drew.

    ``neighbours`` is a neighbour list of the structure already in hand, reaching
    at least its longest cutoff, which then is not asked for again. ``rows`` is
    the perceived bonds themselves, as :func:`_bond_rows` gives them under
    ``bonding``, when they were found already (:func:`native_contacts`).
    """
    separate = {int(index) for index in separate_indices}
    invalid = sorted(index for index in separate if index < 0 or index >= len(structure))
    if invalid:
        raise IndexError(f"separate site indices out of range: {invalid}")
    supplied = bonds is not None
    if supplied:
        rows = _as_rows(_explicit_bonds(structure, bonds))
    elif rows is None:
        rows = _bond_rows(structure, resolve_bonding(bonding), neighbours)
    count = len(structure)
    if separate:
        # A named guest is a chemical statement. A close guest-framework pair is
        # a contact, not a bond in this topology, and must not leak out through
        # PeriodicTopology.bonds after being excluded from only the adjacency.
        named = np.zeros(count, dtype=bool)
        named[list(separate)] = True
        crosses = named[rows[:, 0]] != named[rows[:, 1]]
        crossing = _as_bonds(rows[crosses])
        # An explicit list is the caller's own chemical statement, and two
        # chemical statements about one pair cannot both be honoured. Dropping it
        # would answer the question by discarding the half the caller wrote out
        # by hand, in a picture that shows no sign of the loss, so it is named
        # and refused.
        if crossing and supplied:
            raise ValueError(_crossing_message(crossing))
        rows = rows[~crosses]
    owner, shifts, reopened = _components(count, rows)
    return PeriodicTopology(owner=owner, shifts=shifts, reopened=reopened, table=rows)


def _components(count: int, rows: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Each site's component and lattice shift, as :func:`_walked` finds them, and whether each component bonds onto
    its own periodic image."""
    if native is not None:
        return native.geometry.components(count, np.ascontiguousarray(rows, dtype=np.int32).reshape(-1, 5))
    owner, shifts = _walked(count, rows)
    first, second = rows[:, 0], rows[:, 1]
    reopened = (owner[first] == owner[second]) & (shifts[second] - shifts[first] != rows[:, 2:]).any(axis=1)
    extended = np.zeros(owner.max(initial=-1) + 1, dtype=bool)
    extended[owner[first[reopened]]] = True
    return owner, shifts, extended


def _walked(count: int, rows: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Each site's component and lattice shift, as a breadth-first walk from each component's lowest site finds them.

    A site is reached from the first site of the walk's frontier that lists it,
    each listing its bonds in the order they are stored, which is the order a
    queue taking one site at a time reaches them in. All components are walked
    at once, a frontier at a time, since none can reach another.
    """
    from scipy.sparse import csr_matrix
    from scipy.sparse.csgraph import connected_components

    if not count:
        return np.zeros(0, dtype=np.int64), np.zeros((0, 3), dtype=np.int64)
    joined = rows[rows[:, 0] != rows[:, 1]]
    ends = joined[:, :2].ravel()
    reached = joined[:, 1::-1].ravel()
    images = np.stack([joined[:, 2:], -joined[:, 2:]], axis=1).reshape(-1, 3)
    graph = csr_matrix((np.ones(len(ends), dtype=np.int8), (ends, reached)), shape=(count, count))
    _found, labels = connected_components(graph, directed=False)
    roots = np.sort(np.unique(labels, return_index=True)[1])
    listed = np.argsort(ends, kind="stable")
    reached, images = reached[listed], images[listed]
    starts = np.searchsorted(ends[listed], np.arange(count + 1))

    owner = np.full(count, -1, dtype=np.int64)
    owner[roots] = np.arange(len(roots))
    shifts = np.zeros((count, 3), dtype=np.int64)
    frontier = roots
    while frontier.size:
        lengths = starts[frontier + 1] - starts[frontier]
        entries = np.repeat(starts[frontier] - np.cumsum(lengths) + lengths, lengths) + np.arange(lengths.sum())
        sources = np.repeat(frontier, lengths)
        fresh = owner[reached[entries]] < 0
        entries, sources = entries[fresh], sources[fresh]
        first = np.sort(np.unique(reached[entries], return_index=True)[1])
        entries, sources = entries[first], sources[first]
        frontier = reached[entries]
        owner[frontier] = owner[sources]
        shifts[frontier] = shifts[sources] + images[entries]
    return owner, shifts


def assembled_coordinates(structure: Any, topology: PeriodicTopology, shifts: np.ndarray | None = None) -> np.ndarray:
    """Cartesian positions with every finite molecule whole.

    A CIF folds an atom past a cell face back to the opposite one, which leaves
    a molecule lying across that face stored in two halves. Each finite
    component is put back together around its own first atom; an extended
    component is left exactly as it is stored, because no image holds a
    framework whole and the stored coordinates are the ones that fill the cell.

    ``shifts`` is ``topology.assembly_shifts``, when already in hand. The value is
    ``cartesian + shifts @ lattice``; a site that moves no cell gets the zero row's
    ``+0.0``, so only the sites that move are multiplied, and where none moves and
    no coordinate is ``-0.0`` the coordinates are the ones held (read-only for an
    :class:`~cavitas.site_arrays.ArrayStructure`), not a copy.
    """
    coordinates, _fractional = held_coordinates(structure)
    shifts = topology.assembly_shifts if shifts is None else shifts
    moved = np.flatnonzero(shifts.any(axis=1))
    if not moved.size and not np.signbit(coordinates[coordinates == 0]).any():
        return coordinates
    assembled = coordinates + 0.0
    assembled[moved] = coordinates[moved] + shifts[moved] @ np.asarray(structure.lattice.matrix)
    return assembled


def guest_components(topology: PeriodicTopology) -> tuple[tuple[int, ...], ...]:
    """The finite molecules in a topology that also holds an extended framework.

    Nothing is guessed when no component reaches its own periodic image: without
    a framework there is nothing for a guest to be inside, and every molecule of
    a molecular crystal would answer to the same description.
    """
    return topology.finite if any(topology.extended) else ()


def find_guest_molecules(
    structure: Any,
    *,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
) -> tuple[tuple[int, ...], ...]:
    """Return finite bonded components inside an extended periodic framework.

    A component is a guest when its bonds can be assembled into one finite
    molecule, while at least one other component bonds onto its own periodic
    image.  If no extended component can be identified, nothing is guessed;
    this prevents a molecular crystal from being mistaken for an empty host.

    The returned integers are the original structure's zero-based site
    indices.  Bond perception is deliberately configurable for unusual
    coordination chemistry.
    """
    return guest_components(
        periodic_topology(structure, bonding=bonding, bonds=bonds)
    )
