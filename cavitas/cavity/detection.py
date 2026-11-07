"""Periodic cavity detection with a radical (power) tessellation."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

import numpy as np
from scipy.spatial import ConvexHull, QhullError

from .tessellation import vertex_key
from .optimize import batched_nelder_mead
from ..radii import guest_probe_radius
from ..bonding import Bonding
from ..topology import Bond, find_guest_molecules
from .stationarity import is_local_maximum
from .clearance import (
    _image_clearances,
    _image_trees,
    _included_sites,
    _lattice_widths,
    _near_surfaces,
    _nearest_surfaces,
    _replicated_framework,
    _surface_clearances,
)
from .families import _assign_labels, _close_pairs, group_cavities_by_symmetry, labels_for_families  # noqa: F401 - re-exported for the split module's API


#: How many simplex iterations a candidate is given to reach its maximum.
#:
#: The tolerances below it -- 1e-7 of a cell in position, 1e-7 angstrom in
#: clearance -- are what a converged search satisfies, and most candidates
#: satisfy them well inside this. The ones that do not are stalled: a simplex
#: crawling along a ridge whose clearance is flat to the seventh decimal, which
#: is what the stationarity test then rejects. Letting them run to SciPy's own
#: default of two hundred spent about two fifths of the whole search refining
#: points that are thrown away.
#:
#: Eighty is where that tail is cut. Measured over the two ALF cells in
#: ``tests/data``, it reports the same cavities under the same labels, with
#: every free radius within 3e-6 angstrom of what two hundred reports and the
#: stalled ridge of ``test_stationarity_gate_removes_the_spurious_third_family``
#: still reached, faster than the whole search. Sixty is faster still and stops
#: short of that ridge, which is the first thing to change if this is ever
#: tuned again.
#:
#: It is a package decision rather than a parameter because it decides no
#: chemistry: see :mod:`cavitas.cache` for how a change to it invalidates
#: stored records.
REFINEMENT_ITERATIONS = 80

_PLANE_NORMAL_AXIS = {
    "xy": 2,
    "ab": 2,
    "xz": 1,
    "ac": 1,
    "yz": 0,
    "bc": 0,
}
_LABEL_PRECISION = 8


@dataclass(frozen=True, slots=True)
class Cavity:
    """A local maximum of atom-surface clearance in a periodic structure."""

    fractional_coords: tuple[float, float, float]
    cartesian_coords: tuple[float, float, float]
    free_radius: float
    nearest_site_index: int
    label: str = ""
    tag: str = ""
    """The pore this cavity is a copy of (cavities related by a lattice translation share it); empty: the label."""

    @property
    def free_diameter(self) -> float:
        return 2.0 * self.free_radius


@dataclass(slots=True)
class _Tessellation:
    centers: np.ndarray
    """The radical vertices inside the cell, in Cartesian coordinates."""

    atom_coords: np.ndarray
    """The framework and its one-cell image shell, which the refiner searches
    and the stationarity test reads its active set from."""

    atom_radii: np.ndarray


def _regular_tessellation(
    structure: Any,
    _included_indices: list[int],
    fractional_coords: np.ndarray,
    radii: np.ndarray,
) -> _Tessellation:
    """The radical tessellation's vertices inside the cell, with the shell they came from.

    Only the vertices inside the cell are returned, because they are the only
    ones the search can report: every candidate is wrapped into the cell before
    it is refined, so a vertex in a neighbouring image is either a duplicate of
    one here or outside what is being searched. The simplices themselves are not
    returned at all -- nothing downstream asks which four atoms a vertex came
    from, and identifying the shared faces to answer that cost more than the
    four-dimensional hull above it.
    """
    atom_coords, atom_radii = _replicated_framework(structure.lattice, fractional_coords, radii)
    lifted = np.column_stack((atom_coords, np.einsum("ij,ij->i", atom_coords, atom_coords) - atom_radii**2))
    try:
        hull = ConvexHull(lifted, qhull_options="QJ Qc")
    except QhullError as exc:
        raise ValueError("the framework does not define a 3D radical tessellation") from exc
    lower = hull.equations[:, 3] < -1e-12
    simplices = np.asarray(hull.simplices[lower], dtype=int)
    simplex_coords = atom_coords[simplices]
    simplex_radii = atom_radii[simplices]
    reference = simplex_coords[:, 0]
    matrices = 2.0 * (simplex_coords[:, 1:] - reference[:, None, :])
    reference_norms = np.einsum("ij,ij->i", reference, reference)
    rhs = (
        np.einsum("mij,mij->mi", simplex_coords[:, 1:], simplex_coords[:, 1:])
        - simplex_radii[:, 1:] ** 2
        - reference_norms[:, None]
        + simplex_radii[:, :1] ** 2
    )
    determinants = np.linalg.det(matrices)
    regular = np.abs(determinants) > 1e-12
    centers = np.full((len(simplices), 3), np.nan)
    centers[regular] = np.linalg.solve(matrices[regular], rhs[regular, :, None])[:, :, 0]
    for index in np.flatnonzero(~regular):
        try:
            centers[index] = np.linalg.solve(matrices[index], rhs[index])
        except np.linalg.LinAlgError:
            continue
    finite = np.all(np.isfinite(centers), axis=1)
    centers = centers[finite]
    fractional_centers = np.asarray(structure.lattice.get_fractional_coords(centers), dtype=float)
    in_cell = np.all(fractional_centers >= -1e-7, axis=1) & np.all(fractional_centers < 1.0 - 1e-7, axis=1)
    if not np.any(in_cell):
        raise ValueError("the framework produced no finite radical vertices")
    return _Tessellation(
        centers=centers[in_cell],
        atom_coords=atom_coords,
        atom_radii=atom_radii,
    )


def _refine_cavities(
    lattice: Any,
    starts: np.ndarray,
    framework_coords: np.ndarray,
    framework_radii: np.ndarray,
    atom_coords: np.ndarray | None = None,
    atom_radii: np.ndarray | None = None,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Polish every candidate vertex towards its clearance maximum.

    The simplices run in lockstep so that each stage of an iteration is a single
    distance call, which is why this takes a whole array of starts rather than
    one point. That call is the whole cost of a cavity search -- some four
    hundred and fifty of them per structure -- and it asks only how much room
    there is, discarding which site was nearest. So it is answered from k-d
    trees over the periodic images, built once here, while the two calls that do
    need the nearest site keep the minimum-image route that names it.

    ``atom_coords`` and ``atom_radii`` are the one-cell image shell the caller
    has already built for the stationarity test. Passing them costs nothing and
    saves replicating the framework a second time; leaving them out builds the
    shell here.
    """
    starts = np.atleast_2d(starts)
    if len(starts) == 0:
        return starts.copy(), np.empty(0, dtype=float), np.empty(0, dtype=int)

    if atom_coords is None or atom_radii is None:
        atom_coords, atom_radii = _replicated_framework(lattice, framework_coords, framework_radii)
    trees = _image_trees(atom_coords, atom_radii)
    widest_radius = float(np.max(atom_radii)) if len(atom_radii) else 0.0
    narrowest_width = float(np.min(_lattice_widths(lattice)))

    def objective(points: np.ndarray) -> np.ndarray:
        clearances = _image_clearances(lattice, trees, widest_radius, narrowest_width, points)
        if clearances is None:
            clearances, _indices = _surface_clearances(lattice, points, framework_coords, framework_radii)
        return -clearances

    optimum, _values = batched_nelder_mead(
        objective, starts, maxiter=REFINEMENT_ITERATIONS, xatol=1e-7, fatol=1e-7
    )
    fractional = np.mod(optimum, 1.0)
    clearances, nearest = _nearest_surfaces(
        lattice, fractional, framework_coords, framework_radii, trees, widest_radius, narrowest_width
    )
    return fractional, clearances, nearest


def _distance_to_plane(
    lattice: Any,
    fractional_coords: np.ndarray,
    plane: str,
    position: float,
) -> float:
    try:
        normal_axis = _PLANE_NORMAL_AXIS[plane.lower()]
    except (AttributeError, KeyError) as exc:
        choices = ", ".join(sorted(_PLANE_NORMAL_AXIS))
        raise ValueError(f"plane must be one of: {choices}") from exc
    fractional_delta = abs((fractional_coords[normal_axis] - position + 0.5) % 1.0 - 0.5)
    reciprocal_normal = lattice.reciprocal_lattice_crystallographic.matrix[normal_axis]
    return fractional_delta / float(np.linalg.norm(reciprocal_normal))


def resolve_backend(value: str) -> str:
    """Which implementation ``value`` names on this machine.

    The native tessellation is the only implementation; ``"auto"`` is accepted
    and names it, so a stored record always says ``"native"``.
    """
    if value not in {"auto", "native"}:
        raise ValueError("backend must be 'auto' or 'native'")
    return "native"


def find_cavities(
    structure: Any,
    *,
    top_k: int | None = 3,
    excluded_indices: Iterable[int] = (),
    auto_exclude_guests: bool = False,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    guest: str | None = None,
    min_radius: float | None = None,
    min_separation: float = 2.0,
    plane: str | None = None,
    plane_position: float = 0.0,
    plane_tolerance: float = 0.3,
    refine: bool = True,
    require_maximum: bool = True,
    stationarity_tolerance: float = 1e-2,
    backend: str = "native",
    label_symprec: float = 0.01,
    label_position_tolerance: float = 0.1,
    label_angle_symprec: float = 5.0,
    radii: str = "pymatgen",
) -> list[Cavity]:
    """Find radical-tessellation cavity centers ranked and labelled stably.

    Two independent gates decide what is reported.

    ``require_maximum`` applies the first-order optimality test in
    :mod:`cavitas.stationarity` and discards any candidate that is not a local
    maximum of clearance. It introduces no threshold and removes refinement
    artefacts rather than small cavities.

    ``guest`` applies the second. Naming a molecule sizes ``min_radius`` from its
    kinetic diameter, so the result means "cavities large enough to hold this
    guest" rather than "clearance maxima above an arbitrary floor". It may still
    be passed explicitly to override that. Without a guest the floor falls back
    to 0.3 A, which reports every maximum.

    Note that neither gate says anything about whether a guest can *reach* a
    cavity from outside the crystal. Cavitas reported that as well until it was
    found to mislead more than it informed; see :mod:`cavitas.cavity.tessellation`.

    ``backend`` names the engine that finds the Voronoi vertices this search
    starts from: ``'native'``, the radical tessellation, or ``'auto'``, which
    is the same.

    ``label_symprec``, ``label_position_tolerance`` and ``label_angle_symprec``
    decide which cavities count as one symmetry family, and therefore every
    label this returns. They are parameters rather than constants because a
    label is a name other records refer to: a run whose grouping cannot be
    restated has labels nobody else can resolve.

    ``label_symprec`` is the distance in angstroms the space-group
    determination is allowed to call agreement, and it is the one tolerance here
    worth choosing deliberately. At 0.01 -- this default, and the same value
    :func:`cavitas.cavity.symmetry.framework_operations` and the configuration
    enumeration use -- a relaxed or lightly perturbed cell is still read with
    the symmetry it was built with. Tighter, a thousandth of an angstrom of
    thermal noise is enough to make every cavity its own family, and the letters
    then rank the cavities by size instead of grouping them: well-formed labels
    that mean something else. Which value a material wants is a question about
    that material, so :func:`cavitas.scan_tolerances` measures the whole ladder
    rather than this package asserting one.

    ``auto_exclude_guests`` lets an occupied CIF describe its own empty host.
    Finite covalently bonded components are omitted when the same structure
    also contains an extended periodic component. ``bonding`` controls that
    perception, or ``bonds`` supplies it outright as ``(i, j, image)``. Explicit
    ``excluded_indices`` and automatically detected guest indices are combined.
    """
    if top_k is not None and top_k < 1:
        raise ValueError("top_k must be at least 1")
    if guest is not None and min_radius is None:
        min_radius = guest_probe_radius(guest)
    min_radius = 0.3 if min_radius is None else min_radius
    if min_radius < 0:
        raise ValueError("radii must not be negative")
    if stationarity_tolerance <= 0:
        raise ValueError("stationarity_tolerance must be positive")
    if min_separation <= 0:
        raise ValueError("min_separation must be positive")
    if plane_tolerance < 0:
        raise ValueError("plane_tolerance must not be negative")
    if plane is not None:
        _distance_to_plane(structure.lattice, np.zeros(3), plane, plane_position)
    excluded_indices = tuple(dict.fromkeys(int(index) for index in excluded_indices))
    if auto_exclude_guests:
        detected_guests = find_guest_molecules(
            structure,
            bonding=bonding,
            bonds=bonds,
        )
        detected_indices = tuple(
            index
            for molecule in detected_guests
            for index in molecule
        )
        excluded_indices = tuple(dict.fromkeys((*excluded_indices, *detected_indices)))
    included, framework_fractional, framework_radii = _included_sites(structure, excluded_indices, radii)
    resolve_backend(backend)
    tessellation = _regular_tessellation(structure, included, framework_fractional, framework_radii)
    fractional_centers = np.asarray(structure.lattice.get_fractional_coords(tessellation.centers), dtype=float)
    raw_candidates: dict[tuple[float, float, float], np.ndarray] = {}
    for center in fractional_centers:
        if np.all(center >= -1e-7) and np.all(center < 1.0 - 1e-7):
            raw_candidates.setdefault(vertex_key(center), np.mod(center, 1.0))
    atom_coords = tessellation.atom_coords
    atom_radii = tessellation.atom_radii

    keys = list(raw_candidates)
    starts = np.asarray([raw_candidates[key] for key in keys]) if keys else np.empty((0, 3))
    if refine:
        positions, radii, nearest_locals = _refine_cavities(
            structure.lattice, starts, framework_fractional, framework_radii, atom_coords, atom_radii
        )
    else:
        positions = starts
        radii, nearest_locals = _surface_clearances(
            structure.lattice, starts, framework_fractional, framework_radii
        )

    candidates: list[tuple[np.ndarray, float, int]] = []
    for position, _key in enumerate(keys):
        fractional = positions[position]
        radius = float(radii[position])
        if radius < min_radius:
            continue
        if (
            plane is not None
            and _distance_to_plane(structure.lattice, fractional, plane, plane_position) > plane_tolerance
        ):
            continue
        candidates.append((fractional, radius, int(nearest_locals[position])))
    candidates.sort(
        key=lambda item: (
            -round(item[1], _LABEL_PRECISION),
            *tuple(round(float(value) % 1.0, _LABEL_PRECISION) for value in item[0]),
        )
    )

    # Each candidate's neighbours within the separation, with the minimum-image
    # distance the lattice gives each pair: all the merge below ever reads.
    ranked = np.asarray([item[0] for item in candidates]) if candidates else np.empty((0, 3))
    close = _close_pairs(structure.lattice, ranked, min_separation)
    # The stationarity test is the most expensive check a candidate faces, and a
    # candidate merged into a nearer cavity never reaches the result whatever
    # its verdict. Asking only for candidates that survive the separation merge
    # therefore runs the linear programme a handful of times instead of once per
    # tessellation vertex, and reports the same cavities. It is handed only the
    # atoms whose surface is within its tolerance of the nearest, which are all
    # the atoms it can count as active.
    shell = _image_trees(atom_coords, atom_radii) if require_maximum and candidates else ()
    cavities: list[Cavity] = []
    accepted = np.zeros(len(ranked), dtype=bool)
    for position, (fractional, radius, nearest_local) in enumerate(candidates):
        near, distances = close[position]
        if np.any(accepted[near] & (distances < min_separation)):
            continue
        if require_maximum:
            centre = np.asarray(structure.lattice.get_cartesian_coords(fractional), dtype=float)
            active = _near_surfaces(shell, centre[None, :], stationarity_tolerance)
            coords, radii_near = (atom_coords, atom_radii) if active is None else (atom_coords[active[0]], atom_radii[active[0]])
            if not is_local_maximum(centre, coords, radii_near, stationarity_tolerance):
                continue
        accepted[position] = True
        cartesian = structure.lattice.get_cartesian_coords(fractional)
        cavities.append(
            Cavity(
                fractional_coords=tuple(float(value) for value in fractional),
                cartesian_coords=tuple(float(value) for value in cartesian),
                free_radius=float(radius),
                nearest_site_index=included[nearest_local],
            )
        )
        if top_k is not None and len(cavities) >= top_k:
            break
    return _assign_labels(
        structure,
        cavities,
        excluded_indices,
        label_symprec,
        label_position_tolerance,
        label_angle_symprec,
    )


