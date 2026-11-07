"""The guests a structure arrived with, and how to move one of them.

An as-synthesised CIF usually has something inside it already. Cavity detection
can be told to look past that — ``auto_exclude_guests`` reports the empty host's
cavities from the occupied file — but the molecule doing the occupying was then
just another set of atoms: not named as a guest, not attached to the cavity it
sits in, and not something a hand could turn.

This module gives it the same footing a freshly placed guest has. Each finite
molecule inside an extended framework is matched to the cavity it sits in and
described in a body frame, so the six numbers that move a placed guest move this
one too, and :func:`adjust_guest` applies them from Python exactly as the panel
applies them on screen.

The one thing an existing guest cannot have is the search's own reference pose:
nothing here knows what orientation the molecule was built at, only where it
ended up. So a guest as the structure stores it *is* its zero, and an angle
typed against it says how far it has been turned from the structure as it
arrived.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np

from .geometry import rotation_from_angles
from ..cavity.detection import Cavity
from ..bonding import Bonding
from ..formula import hill_formula
from ..site_arrays import site_symbols
from ..topology import Bond
from ..topology import assembled_coordinates, guest_components, periodic_topology

Vector = tuple[float, float, float]


@dataclass(frozen=True, slots=True)
class ExistingGuest:
    """One molecule the structure already held, in the frame it can be turned in."""

    sites: tuple[int, ...]
    """The molecule's sites, as zero-based indices into the structure."""

    symbols: tuple[str, ...]
    """The element of each of those sites, in the same order."""

    label: str
    """The cavity it sits in, or ``""`` when it sits in none that was reported."""

    center: Vector
    """The cavity centre it is measured from, in the lattice image it sits in."""

    angles: Vector
    """Its reference orientation, which for a stored guest is no turn at all."""

    shift: Vector
    """How far its centre of mass sits from that cavity centre, in angstroms."""

    body_offsets: tuple[Vector, ...]
    """Each atom's offset from the centre of mass, in the stored orientation."""

    @property
    def formula(self) -> str:
        """The molecule's elements and their counts, in Hill order."""
        return hill_formula(self.symbols)

    def positions(self, angles: Sequence[float] = (0.0, 0.0, 0.0), shift: Sequence[float] = (0.0, 0.0, 0.0)):
        """Where this guest's atoms sit at a pose, as an ``(N, 3)`` array.

        A pose is a fresh rotation of the recorded body followed by a shift of
        its centre, never a rotation composed onto the placed coordinates, so
        typing an angle twice gives what typing it once gives and returning a
        field to zero returns the guest to where the structure had it.
        """
        rotation = rotation_from_angles(angles)
        center = np.asarray(self.center, dtype=float) + np.asarray(shift, dtype=float)
        return center + np.asarray(self.body_offsets, dtype=float) @ rotation.T


def _atomic_mass(symbol: str) -> float:
    from pymatgen.core import Element

    return float(Element(symbol).atomic_mass)


def _centers_of_mass(
    structure: Any,
    molecules: Sequence[Sequence[int]],
    coordinates: np.ndarray,
) -> np.ndarray:
    """The mass-weighted centre of each molecule, in the image the viewer draws it.

    Mass-weighted rather than plain, because that is the point a placed guest is
    built around in :class:`cavitas.Guest`, and two frames for one quantity is
    two answers to "how far has this moved".
    """
    centers = []
    for molecule in molecules:
        indices = np.asarray(molecule, dtype=int)
        masses = np.asarray([_atomic_mass(symbol) for symbol in site_symbols(structure, molecule)])
        centers.append(np.average(coordinates[indices], axis=0, weights=masses))
    return np.asarray(centers, dtype=float) if centers else np.empty((0, 3))


def _matched_cavities(
    structure: Any,
    centers: np.ndarray,
    cavities: Sequence[Cavity],
    distance: float | None,
) -> list[tuple[int, np.ndarray] | None]:
    """Pair each molecule with the cavity it sits in, nearest pair first.

    A molecule belongs to a cavity when its centre of mass falls inside that
    cavity's own free sphere, which is a bound the cavity carries rather than a
    threshold invented here; ``distance`` overrides it for a structure whose
    guests sit further out than that. Each cavity takes at most one molecule and
    each molecule at most one cavity, so two guests sharing a wall cannot both
    be reported as the same cavity's.

    The image matters as much as the pairing: a guest lying across a cell face
    sits in a *copy* of the cavity next to it, and it is that copy's centre the
    guest's offset is measured from.
    """
    matches: list[tuple[int, np.ndarray] | None] = [None] * len(centers)
    if not len(centers) or not cavities:
        return matches
    lattice = structure.lattice
    fractional = lattice.get_fractional_coords(centers)
    centres = [cavity.fractional_coords for cavity in cavities]
    # One periodic distance call answers every molecule against every cavity;
    # only the pairs that survive the reach are asked which image they are in,
    # which is the question that has to be put one pair at a time.
    separations = np.asarray(lattice.get_all_distances(fractional, centres))
    reach = np.asarray(
        [cavity.free_radius if distance is None else distance for cavity in cavities]
    )
    separations[separations > reach[None, :]] = np.inf

    taken_cavities: set[int] = set()
    order = np.argsort(separations, axis=None)
    for flat in order:
        molecule, index = (int(value) for value in np.unravel_index(flat, separations.shape))
        if not np.isfinite(separations[molecule, index]):
            break
        if matches[molecule] is not None or index in taken_cavities:
            continue
        taken_cavities.add(index)
        _span, image = lattice.get_distance_and_image(fractional[molecule], centres[index])
        matches[molecule] = (index, lattice.get_cartesian_coords(np.asarray(centres[index]) + image))
    return matches


def find_existing_guests(
    structure: Any,
    cavities: Iterable[Cavity] = (),
    *,
    coordinates: Any | None = None,
    molecules: Iterable[Sequence[int]] | None = None,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    cavity_distance: float | None = None,
) -> tuple[ExistingGuest, ...]:
    """Describe every guest already sitting in ``structure``, cavity by cavity.

    The molecules are the finite bonded components of an extended framework —
    the same ones :func:`cavitas.find_guest_molecules` reports and
    ``auto_exclude_guests`` leaves out of a cavity search — so an occupied file
    describes both its host and its guests without being edited.

    ``cavities`` decides which of them can be named and turned: a guest is
    reported against the cavity its centre of mass falls inside, and a guest
    that falls inside none is still returned, with an empty label. Pass the
    cavities found on the same structure with ``auto_exclude_guests=True``.

    A guest lying across a cell face is described whole. A CIF stores it in two
    halves, one folded back to the opposite face, and the centre of mass of
    those halves is a point halfway across the cell that the molecule can be
    turned about only into nonsense. ``coordinates`` and ``molecules`` let a
    caller that has already reassembled and perceived hand both back rather than
    pay for them twice; see :func:`cavitas.studio.molecules.molecule_geometry`.
    """
    if molecules is None or coordinates is None:
        topology = periodic_topology(structure, bonding=bonding, bonds=bonds)
        molecules = guest_components(topology) if molecules is None else molecules
        coordinates = assembled_coordinates(structure, topology) if coordinates is None else coordinates
    molecules = [tuple(int(index) for index in molecule) for molecule in molecules]
    invalid = sorted(
        {index for molecule in molecules for index in molecule if not 0 <= index < len(structure)}
    )
    if invalid:
        raise IndexError(f"guest site indices out of range: {invalid}")
    if cavity_distance is not None and cavity_distance < 0:
        raise ValueError("cavity_distance must not be negative")
    if not molecules:
        return ()

    positions = np.asarray(coordinates, dtype=float)
    cavities = list(cavities)
    centers = _centers_of_mass(structure, molecules, positions)
    matches = _matched_cavities(structure, centers, cavities, cavity_distance)

    guests = []
    for molecule, center, match in zip(molecules, centers, matches, strict=True):
        indices = np.asarray(molecule, dtype=int)
        anchor = center if match is None else match[1]
        guests.append(
            ExistingGuest(
                sites=molecule,
                symbols=tuple(site_symbols(structure, molecule)),
                label="" if match is None else cavities[match[0]].label,
                center=tuple(float(value) for value in anchor),
                angles=(0.0, 0.0, 0.0),
                shift=tuple(float(value) for value in center - anchor),
                body_offsets=tuple(
                    tuple(float(value) for value in offset) for offset in positions[indices] - center
                ),
            )
        )
    return tuple(guests)


def adjust_guest(
    structure: Any,
    cavity: str,
    *,
    angles: Sequence[float] = (0.0, 0.0, 0.0),
    shift: Sequence[float] = (0.0, 0.0, 0.0),
    cavities: Iterable[Cavity] = (),
    guests: Iterable[ExistingGuest] | None = None,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    cavity_distance: float | None = None,
) -> Any:
    """Turn and move the guest already sitting in one cavity.

    This is what the panel's pose fields do, said in Python: ``angles`` is an
    extrinsic x-y-z triple in degrees about the guest's own centre of mass, and
    ``shift`` moves that centre from the cavity's, in angstroms. Both are
    measured from the structure as it arrived, so ``angles=(0, 0, 0)`` and
    ``shift=(0, 0, 0)`` return exactly the file that was read.

    The guest is named by its cavity, which means the cavities have to be the
    ones its labels came from — pass the analysis the panel was built with. A
    fresh structure is returned; the one handed in is not touched.
    """
    if guests is None:
        guests = find_existing_guests(
            structure,
            cavities,
            bonding=bonding,
            bonds=bonds,
            cavity_distance=cavity_distance,
        )
    guests = list(guests)
    guest = next((entry for entry in guests if entry.label == cavity), None)
    if guest is None:
        named = ", ".join(sorted(entry.label for entry in guests if entry.label)) or "none"
        raise KeyError(f"no guest sits in cavity {cavity!r}; the structure's guests sit in: {named}")
    result = structure.copy()
    for site, position in zip(guest.sites, guest.positions(angles, shift), strict=True):
        # Moved by the difference rather than assigned, which keeps the site's
        # species and properties and lets pymatgen decide the fractional
        # coordinate. `to_unit_cell` stays off so a guest that straddles a cell
        # face comes out whole rather than cut in two.
        result.translate_sites(
            [site], position - np.asarray(result[site].coords), frac_coords=False, to_unit_cell=False
        )
    return result
