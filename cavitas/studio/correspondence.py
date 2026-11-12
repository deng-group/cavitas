"""Which atom of one structure is which atom of the next.

Site order is atom identity. Framework correspondence is bounded by distance,
while finite molecules are exempt from that ceiling: a guest is what travels,
and a ceiling that fits a linker would cut every band a guest crosses a cavity
in. What a molecule is not exempt from is the periodic image it arrives in,
which :mod:`cavitas.studio.molecular_match` refuses when it is ambiguous.

A molecule that deforms still corresponds. Whether it may be *drawn* as a rigid
turn is a separate question, and :func:`fit_rigid` is the only place it is
asked. The accepted correspondence is not evidence of a computed path between
the frames either; the browser interpolates it only for display.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Sequence

import numpy as np

#: How far an atom may be from its match, in angstroms. Half a bond.
MATCH_TOLERANCE = 1.5

#: How close two lattices must be, per matrix element, to be the same cell.
LATTICE_TOLERANCE = 1e-6

#: Kabsch residual past which a unit is deforming rather than moving rigidly.
RIGID_RESIDUAL = 0.05

#: Rotation below which a rigid unit's arc is under a pixel and is not shipped.
RIGID_MIN_ANGLE = np.deg2rad(5.0)


class SequenceCutWarning(UserWarning):
    """Raised when a set handed over as one sequence is drawn as several."""


@dataclass(frozen=True, slots=True)
class Match:
    """How the sites of one structure correspond to the sites of the next."""

    rung: str
    """``identical``, ``prefix``, or ``none`` for a cut."""

    mapping: tuple[int | None, ...]
    """One entry per site of the *second* structure: which site of the first it
    is, or ``None`` when it arrives there. This is the direction a union site
    list is built in -- the new frame is walked, and each atom asks where it
    goes."""

    rms: float
    worst: float
    """The largest displacement of any matched pair, which is where a wrong
    match hides. Reported beside the count rather than an rms alone."""

    note: str
    """One clause naming why a cut cut, empty when nothing cut."""

    @property
    def cut(self) -> bool:
        return self.rung == "none"

    @property
    def matched(self) -> int:
        return sum(1 for site in self.mapping if site is not None)

    def departed(self, first_count: int) -> tuple[int, ...]:
        """Sites of the first structure that no site of the second claims."""
        taken = {site for site in self.mapping if site is not None}
        return tuple(site for site in range(first_count) if site not in taken)


@dataclass(frozen=True, slots=True)
class RigidMove:
    """One rigid unit's rotation and translation across one step.

    **The browser draws this as a rotation about the unit's moving centroid**:
    the quaternion is slerped from the identity while the centroid travels in a
    straight line from ``start_center`` to ``end_center``. That is deliberately
    *not* the true rigid motion between the two poses, which by Chasles' theorem
    is a screw -- a rotation about an axis together with a translation along
    that same axis -- and is what ScLERP on dual quaternions computes and what
    ChimeraX's ``corkscrew`` morph draws.

    The straight centroid is taken anyway, and the reason is honesty rather than
    convenience. Both structures state where the unit's centroid is; neither
    states that it travelled a helix to get there. A morph is a difference made
    visible, not a path, so where the honest choice and the physically truer one
    disagree the honest one wins -- ScLERP would draw an arc the fit invented.
    Nothing is lost geometrically either way: every distance inside the unit is
    constant at every phase under this construction, which is the property
    ``web/scripts/rigid.test.mjs`` asserts.
    """

    sites: tuple[int, ...]
    """Which sites of the *second* structure the unit is, in its own order."""

    quaternion: tuple[float, float, float, float]
    """``(w, x, y, z)`` with ``w >= 0``, so a slerp takes the short arc."""

    start_center: tuple[float, float, float]
    end_center: tuple[float, float, float]
    residual: float
    angle: float


def correspond(
    first: Any,
    second: Any,
    *,
    tolerance: float = MATCH_TOLERANCE,
    topologies: tuple[Any, Any] | None = None,
    indexed: bool = False,
) -> Match:
    """Decide whether the indexed sites remain the same atoms in both frames.

    ``indexed`` is the caller saying so outright: the frames are one run's, in
    one atom order, as a band's images and an MD run's frames are. Then the
    species agreeing site for site is the whole test, and no distance ceiling
    applies -- a framework at 1000 K moves further between two frames taken
    picoseconds apart than the ceiling allows, and is still the same atoms.
    """

    lattice = np.asarray(first.lattice.matrix, dtype=float)
    if not np.allclose(lattice, np.asarray(second.lattice.matrix, dtype=float), atol=LATTICE_TOLERANCE):
        return _cut(len(second), "lattice differs")

    first_symbols = _symbols(first)
    second_symbols = _symbols(second)
    if indexed and first_symbols == second_symbols:
        step = second.frac_coords - first.frac_coords
        step -= np.round(step)
        held = np.linalg.norm(step @ lattice, axis=1)
        return Match("identical", tuple(range(len(second_symbols))), _rms(held), _worst(held), "")
    from .molecular_match import molecular_correspond

    molecular = molecular_correspond(first, second, tolerance, topologies=topologies)
    if molecular is not None:
        return molecular
    shared = min(len(first_symbols), len(second_symbols))
    if first_symbols[:shared] == second_symbols[:shared]:
        held = _displacements(first, second, range(shared), range(shared))
        if not len(held) or held.max() <= tolerance:
            mapping = tuple(list(range(shared)) + [None] * (len(second_symbols) - shared))
            rung = "identical" if len(first_symbols) == len(second_symbols) else "prefix"
            return Match(rung, mapping, _rms(held), _worst(held), "")

    return _cut(
        len(second),
        f"{len(first_symbols)} sites against {len(second_symbols)}, and their indexed atoms "
        "do not agree",
    )


def fit_rigid(
    first_coords: np.ndarray,
    second_coords: np.ndarray,
    sites: Sequence[int],
) -> RigidMove | None:
    """One unit's rotation and translation, by Kabsch, or ``None``.

    ``None`` means the unit is not worth shipping: it deformed rather than
    moved, so interpolating it as a rigid body would draw a shape it never
    held, or it barely turned, so the arc it cuts is under a pixel and a
    straight line between its atoms is the same picture for less.
    """
    here = np.asarray(first_coords, dtype=float)
    there = np.asarray(second_coords, dtype=float)
    if here.shape != there.shape or len(here) < 2:
        return None
    start = here.mean(axis=0)
    end = there.mean(axis=0)
    rotation = _kabsch(here - start, there - end)
    residual = float(np.sqrt((((here - start) @ rotation.T - (there - end)) ** 2).sum(axis=1).mean()))
    if residual > RIGID_RESIDUAL:
        return None
    quaternion = _quaternion(rotation)
    angle = 2.0 * np.arccos(np.clip(quaternion[0], -1.0, 1.0))
    if angle < RIGID_MIN_ANGLE:
        return None
    return RigidMove(
        sites=tuple(int(site) for site in sites),
        quaternion=tuple(float(value) for value in quaternion),
        start_center=tuple(float(value) for value in start),
        end_center=tuple(float(value) for value in end),
        residual=residual,
        angle=float(angle),
    )


def _kabsch(here: np.ndarray, there: np.ndarray) -> np.ndarray:
    """The rotation carrying centred ``here`` onto centred ``there``.

    A **linear** molecule has no unique answer, and CO2 is linear: spinning it
    about its own axis moves no atom, so the fit is free to return any amount
    of that spin and the reported angle is then an artefact rather than a
    turn. Left alone, a CO2 turning thirty degrees fits as ninety-four. The
    free spin is removed by keeping the smallest rotation that carries the
    molecular axis where the fit carries it.
    """
    left, _scale, right = np.linalg.svd(there.T @ here)
    # A negative determinant is a reflection, which no molecule performs; the
    # smallest singular direction is flipped instead, which is Kabsch's own
    # correction rather than a guess at which axis was wrong.
    correction = np.eye(3)
    correction[2, 2] = np.sign(np.linalg.det(left @ right))
    rotation = left @ correction @ right

    # CIF rounding and small endpoint distortions make nominally linear
    # molecules full-rank. Their tiny transverse offsets must not determine an
    # otherwise invisible axial spin. Accept the axis-only turn only when both
    # bodies are linear within the same geometric tolerance as the rigid fit.
    axes = []
    for points in (here, there):
        _, spread, basis = np.linalg.svd(points, full_matrices=False)
        if spread[0] < 1e-12:
            return np.eye(3)
        if np.linalg.norm(spread[1:]) / np.sqrt(len(points)) > RIGID_RESIDUAL:
            return rotation
        axes.append(basis[0])
    axis = axes[0]
    minimal = _minimal_rotation(axis, rotation @ axis)
    residual = np.sqrt(np.mean(np.sum((here @ minimal.T - there) ** 2, axis=1)))
    return minimal if residual <= RIGID_RESIDUAL else rotation


def _minimal_rotation(here: np.ndarray, there: np.ndarray) -> np.ndarray:
    """The smallest rotation carrying one unit vector onto another."""
    here = here / np.linalg.norm(here)
    there = there / np.linalg.norm(there)
    axis = np.cross(here, there)
    sine = np.linalg.norm(axis)
    cosine = float(np.dot(here, there))
    if sine < 1e-12:
        if cosine > 0:
            return np.eye(3)
        # A half turn must be about an axis perpendicular to the vector being
        # reversed. Choose the least parallel Cartesian axis deterministically.
        axis = np.cross(here, np.eye(3)[np.argmin(np.abs(here))])
        axis /= np.linalg.norm(axis)
        return 2 * np.outer(axis, axis) - np.eye(3)
    axis = axis / sine
    cross = np.array(
        [[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]]
    )
    return np.eye(3) + sine * cross + (1 - cosine) * (cross @ cross)


def _quaternion(rotation: np.ndarray) -> np.ndarray:
    """``(w, x, y, z)`` with ``w >= 0``, so a slerp takes the short arc."""
    trace = np.trace(rotation)
    if trace > 0:
        scale = np.sqrt(trace + 1.0) * 2
        quaternion = np.array(
            [
                0.25 * scale,
                (rotation[2, 1] - rotation[1, 2]) / scale,
                (rotation[0, 2] - rotation[2, 0]) / scale,
                (rotation[1, 0] - rotation[0, 1]) / scale,
            ]
        )
    else:
        axis = int(np.argmax(np.diag(rotation)))
        other, third = (axis + 1) % 3, (axis + 2) % 3
        scale = np.sqrt(1.0 + rotation[axis, axis] - rotation[other, other] - rotation[third, third]) * 2
        quaternion = np.empty(4)
        quaternion[0] = (rotation[third, other] - rotation[other, third]) / scale
        quaternion[1 + axis] = 0.25 * scale
        quaternion[1 + other] = (rotation[other, axis] + rotation[axis, other]) / scale
        quaternion[1 + third] = (rotation[third, axis] + rotation[axis, third]) / scale
    quaternion /= np.linalg.norm(quaternion)
    return quaternion if quaternion[0] >= 0 else -quaternion


def _symbols(structure: Any) -> tuple[str, ...]:
    return tuple(_symbol(site) for site in structure)


def _symbol(site: Any) -> str:
    species, _occupancy = max(site.species.items(), key=lambda item: item[1])
    return str(species.symbol)


def _displacements(first: Any, second: Any, here: Any, there: Any) -> np.ndarray:
    lattice = first.lattice
    return np.asarray(
        [
            lattice.get_distance_and_image(first[a].frac_coords, second[b].frac_coords)[0]
            for a, b in zip(here, there)
        ],
        dtype=float,
    )


def _rms(held: np.ndarray) -> float:
    return float(np.sqrt((held**2).mean())) if len(held) else 0.0


def _worst(held: np.ndarray) -> float:
    return float(held.max()) if len(held) else 0.0


def _cut(count: int, note: str) -> Match:
    return Match("none", (None,) * count, 0.0, 0.0, note)
