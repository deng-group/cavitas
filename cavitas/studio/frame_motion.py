"""How atoms travel between frames: the minimum image, frames made continuous, and the molecules that turn as bodies."""

from __future__ import annotations

from itertools import product
from typing import TYPE_CHECKING, Any, Iterable

import numpy as np

from ..bonding import Bonding
from ..topology import Bond
from .correspondence import RigidMove, fit_rigid

if TYPE_CHECKING:
    from .frame_set import Step


def _minimum_image_lengths(lattice: Any, displacement: np.ndarray) -> np.ndarray:
    """Each row's length by the minimum image, measured as pymatgen measures it."""
    reduced = lattice.lll_matrix
    step = np.asarray(displacement, dtype=float) @ np.linalg.inv(reduced)
    step -= np.round(step)
    cartesian = step @ reduced
    best = np.einsum("ij,ij->i", cartesian, cartesian)
    # A row within half the narrowest spacing between lattice planes is its own
    # minimum image, since no lattice vector is shorter than that spacing; only
    # the rest are tried against the 26 neighbouring images.
    faces = np.linalg.norm(np.cross(reduced[[1, 2, 0]], reduced[[2, 0, 1]]), axis=1)
    spacing = abs(np.linalg.det(reduced)) / faces.max()
    far = np.flatnonzero(best > (spacing / 2) ** 2)
    for image in product((-1, 0, 1), repeat=3):
        if far.size and any(image):
            shifted = (step[far] + image) @ reduced
            best[far] = np.minimum(best[far], np.einsum("ij,ij->i", shifted, shifted))
    return np.sqrt(best)


def _whole(lattice: Any, points: np.ndarray) -> np.ndarray:
    """A molecule's atoms put back together about its first, by the minimum image."""
    offsets = (points - points[0]) @ lattice.inv_matrix
    offsets -= np.round(offsets)
    return points[0] + offsets @ np.asarray(lattice.matrix, dtype=float)


def _reference(lattice: Any, symbols: tuple[str, ...], coordinates: np.ndarray, first: Any) -> Any:
    """The union as one real structure, which is what the scene is built from.

    Every slot the sequence will ever draw has to exist in the structure the
    species, the bonds, the molecules and the polyhedra are perceived on. A
    slot the reference frame does not hold sits where it first appeared, which
    is a real coordinate rather than the origin -- a hidden atom is still in
    what the depth cue measures and what the camera frames. Its chains and
    residues are those of ``first``, the run's first structure.
    """
    from ..site_arrays import ArrayStructure

    structure = ArrayStructure.of(lattice, symbols, coordinates)
    structure.residues = getattr(first, "residues", None)
    return structure


def _unwrapped(
    lattice: np.ndarray,
    positions: np.ndarray,
    present: np.ndarray,
    steps: tuple[Step, ...] = (),
    units: tuple[tuple[int, ...], ...] = (),
) -> np.ndarray:
    """Frames made continuous, by accumulating minimum-image displacements.

    Only the step between consecutive frames is reduced, never the coordinates
    themselves, so frame zero is left exactly as the file stored it and every
    later frame is frame zero plus the path that was actually walked.

    A step that cuts breaks the accumulation. Nothing is drawn travelling
    across it, so carrying a displacement through it would add a path nobody
    walked to every frame after it.
    """
    if len(positions) < 2:
        return positions
    from ase.geometry import find_mic

    unwrapped = positions.copy()
    for index in range(1, len(positions)):
        if index - 1 < len(steps) and steps[index - 1].cut:
            unwrapped[index] = positions[index]
            continue
        step = positions[index] - positions[index - 1]
        reduced, _ = find_mic(step, lattice)
        for unit in units:
            sites = list(unit)
            if present[index, sites].all() and present[index - 1, sites].all():
                reduced[sites] = unit_travel(step[sites], lattice)
        # A site absent from the previous frame has no displacement to reduce:
        # it arrives where it arrives.
        carried = present[index] & present[index - 1]
        unwrapped[index] = np.where(
            carried[:, None], unwrapped[index - 1] + reduced, positions[index]
        )
    return unwrapped


def unit_travel(step: np.ndarray, lattice: np.ndarray) -> np.ndarray:
    """One molecule's step: whole, and moved by the lattice image that keeps its centre's travel shortest.

    Two frames can store one molecule whole across different faces, so one
    atom's raw step can carry a whole lattice vector the others do not. Each
    atom is first taken relative to the first, which drops that vector.
    """
    from ase.geometry import find_mic

    relative, _ = find_mic(step - step[0], lattice)
    whole = step[0] + relative
    center = whole.mean(axis=0)
    nearest, _ = find_mic(center, lattice)
    return whole + nearest - center


def _rigid_units(
    reference: Any,
    *,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    separate_indices: Iterable[int] = (),
) -> tuple[tuple[int, ...], ...]:
    """The finite molecules of the union, which are the units a rotation applies to.

    Bond perception can fail on a synthesised union -- a slot parked at the
    coordinates of a frame it does not belong to may bond to nothing at all --
    and a sequence with no rigid units simply interpolates straight, so this
    never raises.
    """
    from ..topology import periodic_topology

    try:
        return periodic_topology(
            reference,
            bonding=bonding,
            bonds=bonds,
            separate_indices=separate_indices,
        ).finite
    except Exception:  # noqa: BLE001 - a failed perception costs the rotation, not the sequence
        return ()


def _rigid_moves(
    positions: np.ndarray,
    present: np.ndarray,
    steps: tuple[Step, ...],
    units: tuple[tuple[int, ...], ...],
) -> tuple[tuple[RigidMove, ...], ...]:
    """Each gap's rigid table: the units that turned far enough to need one.

    A straight line between two positions of a turning molecule is a chord, and
    a chord cuts inside the arc -- a CO2 turned half a turn passes through its
    own centroid at the midpoint, which is a picture of nothing. Only the units
    that both frames hold whole are fitted; a unit half-arrived has no rotation
    to measure.
    """
    if not units or len(positions) < 2:
        return ()
    table: list[tuple[RigidMove, ...]] = []
    for index in range(1, len(positions)):
        moves: list[RigidMove] = []
        if not (index - 1 < len(steps) and steps[index - 1].cut):
            for unit in units:
                sites = list(unit)
                if not (present[index - 1][sites].all() and present[index][sites].all()):
                    continue
                move = fit_rigid(positions[index - 1][sites], positions[index][sites], sites)
                if move is not None:
                    moves.append(move)
        table.append(tuple(moves))
    return tuple(table)


def _framework_moves(positions: np.ndarray, present: np.ndarray, guests: tuple[int, ...]) -> bool:
    """Whether any site that is not a guest moves across the sequence."""
    if len(positions) < 2:
        return False
    framework = np.setdiff1d(np.arange(positions.shape[1]), np.asarray(guests, dtype=int))
    if not len(framework):
        return False
    held = present[:, framework].all(axis=0)
    if not held.any():
        return False
    walked = positions[:, framework][:, held]
    return bool(np.abs(walked - walked[0]).max() > 1e-6)
