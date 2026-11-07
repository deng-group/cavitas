"""Deterministic rigid-guest placement in labelled framework cavities."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from math import ceil, fsum
from pathlib import Path
from typing import Any

import numpy as np

from .pose_search import (
    FrameworkIndex,
    best_pose,
    exhaustive_best_pose,
    framework_index,
    pose_contacts,
    self_overlap_mask,
)
from ..cavity.analysis import CavityAnalysis
from ..cavity.detection import Cavity
from .geometry import (
    Guest,
    _axis_rotation,
    _canonical_vector,
    _orientations,
    euler_angles,
    rotation_from_angles,
)


# Collision threshold. Two atoms are in contact when their separation falls
# below SIGMA_SCALE * (r_i + r_j), with r the van der Waals radii.
#
# Where the value comes from:
#   The van der Waals radius sum is conventionally the Lennard-Jones minimum
#   r_min. The Lennard-Jones potential crosses zero at
#       sigma = 2**(-1/6) * r_min = 0.8909 * r_min,
#   which is the boundary between attraction and repulsion. Rejecting poses
#   below sigma therefore means "no atom pair sits in the repulsive part of
#   its own pair potential", which is the condition that stops a downstream
#   relaxation from taking a violent first step.
#
#   Empirical cross-check: in aluminium formate the Rietveld-refined CO2
#   oxygen sits 2.42(1) A from a formate hydrogen (Noncryogenic Air
#   Separation Using Aluminum Formate, JACS 2023, pages 3-4 of the PDF in
#   papers/). The O + H van der Waals sum is 2.720 A, so the measured contact
#   is 2.42 / 2.720 = 0.890 of the sum, within 0.13% of 2**(-1/6). Treat that
#   as a consistency check and not as the derivation: a hydrogen bond runs
#   shorter than a plain van der Waals contact, so the agreement is partly
#   fortuitous.
#
#   Unscaled van der Waals radii are far too strict to be usable. They demand
#   3.22 A between carbon and oxygen and 3.04 A between two oxygens, which
#   rejects every pose in a narrow-pored framework.
SIGMA_SCALE = 2.0 ** (-1.0 / 6.0)  # 0.8909


@dataclass(frozen=True, slots=True)
class SearchResolution:
    translational_spacing: float
    angular_spacing: float
    orientation_count: int
    translation_count: int


@dataclass(slots=True)
class InsertionResult:
    insertable: bool
    margin: float
    closest_contact: tuple[float, str, str]
    axis: tuple[float, float, float]
    angles: tuple[float, float, float]
    shift: tuple[float, float, float]
    tilt_tolerance: float
    resolution: SearchResolution
    translation_spacing: float
    """The grid spacing the search was asked for, in angstroms.

    ``resolution`` says what was explored and reads 0.0 for a pinned shift, so
    it cannot restate the request. A recipe needs the request.
    """

    orientation_count: int
    """The orientation count the search was asked for, before self-overlap
    filtering reduced it to ``resolution.orientation_count``."""

    warnings: list[str]
    structure: Any | None
    cavity: Cavity
    rotation: np.ndarray
    translation: tuple[float, float, float]
    cavities: tuple[Cavity, ...] = ()
    cavity_analysis: CavityAnalysis | None = None
    guest_indices: tuple[int, ...] = ()
    inserted_guest_indices: tuple[int, ...] = ()

    pose_kind: str = "searched"
    """Where this pose came from: ``"searched"`` when this search found it, and
    ``"existing"`` when the structure already held the guest and the pose was
    measured rather than chosen. A stored guest is its own reference, so it
    reports identity ``rotation`` and zero angles; see
    :func:`cavitas.measure_guest`."""

    @property
    def guest_body_offsets(self) -> np.ndarray:
        """Each guest atom's offset from the centre of mass, turn undone.

        This is the body frame ``rotation`` acts on, so it is the other half of
        the pose: the matrix says nothing without the offsets it multiplies.
        Recovered rather than stored because the guest itself is not retained --
        it may have been an ``ase.Atoms`` built in the session -- and the placed
        coordinates carry the same information exactly.

        Right-multiplying by the rotation is its inverse, a rotation matrix
        being orthogonal.
        """
        if self.structure is None or not self.inserted_guest_indices:
            return np.empty((0, 3))
        positions = np.asarray([self.structure[index].coords for index in self.inserted_guest_indices])
        return (positions - np.asarray(self.translation)) @ np.asarray(self.rotation)


@dataclass(slots=True)
class MultiInsertionResult:
    """What came of filling several cavities in one call.

    The cavities are filled in the order they were named, and each search sees
    the guests already placed as part of the framework, so the guests avoid one
    another and not just the walls. A cavity that admits no pose is reported
    and skipped; the ones after it are still tried.
    """

    insertable: bool
    """True only when every cavity named was given a pose."""

    results: tuple[InsertionResult, ...]
    """One result per cavity named, in that order."""

    structure: Any | None
    """The framework plus every guest placed, or None when none were."""

    warnings: list[str] = field(default_factory=list)
    """Each cavity's own warnings, prefixed with the label that raised them."""

    cavities: tuple[Cavity, ...] = ()
    """The complete cavity menu used for every placement."""

    cavity_analysis: CavityAnalysis | None = None
    """The reusable analysis, when insertion received one."""

    guest_indices: tuple[int, ...] = ()
    """Every guest site in ``structure``, in structure index order."""


def _translations(framework: Any, cavity: Cavity, cavities: list[Cavity], spacing: float) -> np.ndarray:
    """Grid offsets inside one cavity, ordered from its centre outwards.

    An offset belongs to this cavity when no other cavity centre is nearer, so
    two neighbouring cavities never search the same ground. The whole grid is
    tested in one periodic distance call: asking point by point repeated the
    same set-up for each of the tens of thousands of grid points.
    """
    if spacing <= 0:
        raise ValueError("translation_spacing must be positive")
    limit = int(ceil(cavity.free_radius / spacing))
    steps = np.arange(-limit, limit + 1, dtype=float) * spacing
    offsets = np.stack(np.meshgrid(steps, steps, steps, indexing="ij"), axis=-1).reshape(-1, 3)

    # math.fsum is correctly rounded and independent of summation order, so it
    # is what decides both the cavity boundary and the ordering below: an array
    # sum can differ in the last bit between platforms and between two offsets
    # that are permutations of one another. The array sum screens first, and
    # only offsets whose length lands on the boundary are re-summed exactly.
    threshold = cavity.free_radius**2 + 1e-12
    approximate = np.einsum("ij,ij->i", offsets, offsets)
    inside = approximate <= threshold
    for row in np.flatnonzero(np.abs(approximate - threshold) < 1e-9):
        inside[row] = fsum(value * value for value in offsets[row].tolist()) <= threshold
    offsets = offsets[inside]

    chosen = next(index for index, item in enumerate(cavities) if item.label == cavity.label)
    points = np.asarray(cavity.cartesian_coords) + offsets
    fractional = framework.lattice.get_fractional_coords(points)
    cavity_fractional = np.asarray([item.fractional_coords for item in cavities])
    distances = framework.lattice.get_all_distances(fractional, cavity_fractional)
    # Ties on distance go to the lowest label, which reordering the columns by
    # label turns into "the first column attaining the minimum".
    by_label = np.argsort([item.label for item in cavities], kind="stable")
    nearest = by_label[np.argmin(np.round(distances[:, by_label], 10), axis=1)]
    offsets = offsets[nearest == chosen]

    lengths = np.round([fsum(value * value for value in offset) for offset in offsets.tolist()], 12)
    order = np.lexsort((offsets[:, 2], offsets[:, 1], offsets[:, 0], lengths))
    return offsets[order]


def _assemble(framework: Any, guest: Guest, positions: np.ndarray) -> Any:
    result = framework.copy()
    for symbol, position in zip(guest.symbols, positions):
        result.append(symbol, position, coords_are_cartesian=True, validate_proximity=False)
    return result


def _tilt_tolerance(
    index: FrameworkIndex,
    guest: Guest,
    rotation: np.ndarray,
    center: np.ndarray,
    scale: float,
) -> float:
    """The smallest tilt about any tested axis that puts the pose into contact.

    All ninety tilts about an axis are built and measured together; the answer
    is still the first angle that clashes.
    """
    placed_axis = rotation @ guest.principal_axis
    axes = np.eye(3)
    if guest.linear:
        axes = np.asarray([axis for axis in axes if abs(np.dot(axis, placed_axis)) < 0.9])
    angles = np.arange(1, 91)
    tolerance = 90.0
    for axis in axes:
        tilted = np.asarray([_axis_rotation(axis, np.deg2rad(float(angle))) @ rotation for angle in angles])
        positions = center + np.einsum("aj,tkj->tak", guest.offsets, tilted)
        margins, _distances, _guests, _frameworks = pose_contacts(index, positions, guest, scale)
        clashes = np.flatnonzero(margins < 0)
        if len(clashes):
            tolerance = min(tolerance, float(angles[clashes[0]] - 1))
    return tolerance


def _pinned_shift(
    framework: Any, cavity: Cavity, cavities: list[Cavity], shift: Any
) -> tuple[np.ndarray, list[str]]:
    """The single offset asked for, and what is unusual about where it points.

    An explicit shift is honoured wherever it lands. The search grid covers only
    the ground a cavity owns, but that rule belongs to the search: a shift is a
    deliberate request for one pose, so a shift outside the cavity is reported
    and then measured like any other, rather than moved or refused.
    """
    values = [float(value) for value in shift]
    if len(values) != 3:
        raise ValueError("shift must be an (x, y, z) triple in angstroms")
    offset = np.asarray(values)
    warnings: list[str] = []
    length = float(np.linalg.norm(offset))
    if length > cavity.free_radius:
        warnings.append(
            f"requested shift sits {length:.3f} A from the cavity centre, outside "
            f"{cavity.label}'s free radius of {cavity.free_radius:.3f} A"
        )
    point = framework.lattice.get_fractional_coords(np.asarray(cavity.cartesian_coords) + offset)
    fractional = np.asarray([item.fractional_coords for item in cavities])
    distances = framework.lattice.get_all_distances(np.asarray([point]), fractional)[0]
    by_label = np.argsort([item.label for item in cavities], kind="stable")
    nearest = cavities[int(by_label[np.argmin(np.round(distances[by_label], 10))])]
    if nearest.label != cavity.label:
        warnings.append(f"requested shift lands nearer cavity {nearest.label} than {cavity.label}")
    return offset, warnings


def _search_one(
    framework: Any,
    guest_value: Guest,
    chosen: Cavity,
    cavities: list[Cavity],
    collision_scale: float,
    translation_spacing: float,
    orientation_count: int,
    angles: Any | None = None,
    shift: Any | None = None,
) -> InsertionResult:
    """Search deterministic translations and orientations at one labelled cavity.

    ``framework`` is whatever the guest has to avoid, which on a repeated call
    is the framework plus the guests already placed.

    ``angles`` and ``shift`` each pin one half of the pose. Whichever is given
    replaces its sampled set with the single value asked for; whichever is not
    is searched as before, so the two can be used together or on their own.
    """
    warnings: list[str] = []
    if shift is None:
        translations = _translations(framework, chosen, cavities, translation_spacing)
    else:
        offset, warnings = _pinned_shift(framework, chosen, cavities, shift)
        translations = offset[None, :]
    if angles is None:
        rotations, angular_spacing = _orientations(guest_value, orientation_count)
    else:
        rotations, angular_spacing = [rotation_from_angles(angles)], 0.0
    index = framework_index(framework)
    center = np.asarray(chosen.cartesian_coords)
    searchable = np.flatnonzero(
        ~self_overlap_mask(guest_value, np.asarray(rotations), framework.lattice)
    )
    valid_orientations = len(searchable)
    if valid_orientations == 0:
        if angles is not None:
            requested = tuple(float(value) for value in angles)
            raise ValueError(f"the requested orientation {requested} overlaps a periodic image of the guest")
        raise ValueError("every orientation overlaps a periodic image of the guest")
    # The bounded search reads clearance off a grid of ``translation_spacing``
    # multiples, and an arbitrary shift is not one of them. A pinned shift is a
    # single pose per orientation, so it is measured directly instead.
    if shift is None:
        best = best_pose(
            index,
            guest_value,
            center,
            translations,
            rotations,
            searchable,
            translation_spacing,
            collision_scale,
        )
    else:
        best = exhaustive_best_pose(
            index,
            guest_value,
            center,
            translations,
            rotations,
            searchable,
            collision_scale,
        )
    (
        margin,
        distance,
        guest_symbol,
        framework_symbol,
        rotation_index,
        translation_index,
    ) = best
    rotation = rotations[rotation_index]
    translation = center + translations[translation_index]
    positions = translation + guest_value.offsets @ rotation.T
    shortest = min(np.linalg.norm(vector) for vector in framework.lattice.get_lll_reduced_lattice().matrix)
    if guest_value.longest_extent > 0.5 * shortest:
        multiplier = max(2, int(ceil(2.0 * guest_value.longest_extent / shortest)))
        warnings.append(f"guest extent may interact with its periodic image; use at least a {multiplier}x supercell")
    if guest_value.flexible:
        warnings.append("guest has rotatable bonds; only this rigid conformer was searched")
    insertable = margin >= 0.0
    if not insertable:
        warnings.append("no insertable pose was found at the reported search resolution")
    axis = _canonical_vector(rotation @ guest_value.principal_axis)
    tilt = _tilt_tolerance(index, guest_value, rotation, translation, collision_scale) if insertable else 0.0
    resolution = SearchResolution(
        0.0 if shift is not None else translation_spacing,
        angular_spacing,
        valid_orientations,
        len(translations),
    )
    return InsertionResult(
        insertable=insertable,
        margin=margin,
        closest_contact=(distance, guest_symbol, framework_symbol),
        axis=tuple(float(value) for value in axis),
        angles=euler_angles(rotation),
        shift=tuple(float(value) for value in translations[translation_index]),
        tilt_tolerance=tilt,
        resolution=resolution,
        translation_spacing=translation_spacing,
        orientation_count=orientation_count,
        warnings=warnings,
        structure=_assemble(framework, guest_value, positions) if insertable else None,
        cavity=chosen,
        rotation=rotation,
        translation=tuple(float(value) for value in translation),
    )


def _requested_labels(cavity: str | Iterable[str], cavities: list[Cavity]) -> tuple[str, ...]:
    """Resolve the cavity label(s) asked for against the menu that was found."""
    requested = (cavity,) if isinstance(cavity, str) else tuple(str(label) for label in cavity)
    available = ", ".join(item.label for item in cavities)
    if not requested:
        raise ValueError(f"cavity list must name at least one cavity; available labels: {available}")
    repeated = sorted({label for label in requested if requested.count(label) > 1})
    if repeated:
        raise ValueError(
            f"cavity list repeats {', '.join(repr(label) for label in repeated)}; "
            "one cavity takes one guest"
        )
    for label in requested:
        # A label must name exactly one cavity: two cavities sharing a label
        # would make the request ambiguous rather than unknown.
        if len([item for item in cavities if item.label == label]) != 1:
            raise ValueError(f"unknown cavity label {label!r}; available labels: {available}")
    return requested


def insert_guest(
    framework: Any,
    guest: str | Path | Any,
    *,
    cavity: str | Iterable[str],
    cavity_analysis: CavityAnalysis | None = None,
    cavities: list[Cavity] | None = None,
    collision_scale: float = SIGMA_SCALE,
    translation_spacing: float = 0.1,
    orientation_count: int = 1000,
    angles: Any | None = None,
    shift: Any | None = None,
) -> InsertionResult | MultiInsertionResult:
    """Place a rigid guest in one labelled cavity, or one in each of several.

    ``cavity_analysis`` is the preferred cavity source: pass the object returned
    by :func:`cavitas.analyze_cavities` and the original search is reused and
    checked against ``framework``. ``cavities`` remains available for callers
    that already hold the legacy list returned by :func:`cavitas.find_cavities`.
    Insertion never performs a hidden cavity search.

    ``cavity`` takes a single label and returns a single
    :class:`InsertionResult`, exactly as before. Give it a list of labels
    instead and it fills them in the order written, returning a
    :class:`MultiInsertionResult` whose ``structure`` carries every guest.

    Filling is sequential, not independent: each cavity is searched against the
    framework plus the guests already placed, so a guest also avoids its
    neighbours. The order therefore matters, and the tightest cavities are
    worth naming first, while they still have the most room to work with.

    ``angles`` is an ``(x, y, z)`` Euler triple in degrees and ``shift`` an
    ``(x, y, z)`` offset in angstroms from the cavity centre. Each pins one half
    of the pose: give one and the other is still searched, give both and the one
    pose named is measured and reported. A result carries both back in the same
    form, so a pose a search found can be typed straight back in. A pinned pose
    that clashes is reported with its negative margin and the contact that
    caused it, because "does this pose fit?" is answered by measuring it.
    """
    if collision_scale <= 0:
        raise ValueError("collision_scale must be positive")
    guest_value = Guest.from_value(guest)
    if cavity_analysis is not None and cavities is not None:
        raise ValueError("pass cavity_analysis or cavities, not both")
    if cavity_analysis is not None:
        if not cavity_analysis.matches(framework):
            raise ValueError("cavity_analysis was produced for a different framework")
        cavities = list(cavity_analysis.cavities)
    if cavities is None:
        raise ValueError(
            "insertion needs existing cavity results; pass cavity_analysis from "
            "analyze_cavities or cavities from find_cavities"
        )
    cavity_values = tuple(cavities)
    labels = _requested_labels(cavity, list(cavity_values))
    results = []
    filled = framework
    guest_indices: tuple[int, ...] = ()
    for label in labels:
        chosen = next(item for item in cavity_values if item.label == label)
        previous_site_count = len(filled)
        result = _search_one(
            filled,
            guest_value,
            chosen,
            list(cavity_values),
            collision_scale,
            translation_spacing,
            orientation_count,
            angles,
            shift,
        )
        result.cavities = cavity_values
        result.cavity_analysis = cavity_analysis
        if result.structure is not None:
            inserted = tuple(range(previous_site_count, len(result.structure)))
            guest_indices += inserted
            result.inserted_guest_indices = inserted
        result.guest_indices = guest_indices
        results.append(result)
        if result.structure is not None:
            filled = result.structure
    if isinstance(cavity, str):
        return results[0]
    warnings = []
    for result in results:
        for warning in result.warnings:
            entry = f"{result.cavity.label}: {warning}"
            if entry not in warnings:
                warnings.append(entry)
    return MultiInsertionResult(
        insertable=all(result.insertable for result in results),
        results=tuple(results),
        structure=filled if filled is not framework else None,
        warnings=warnings,
        cavities=cavity_values,
        cavity_analysis=cavity_analysis,
        guest_indices=guest_indices,
    )
