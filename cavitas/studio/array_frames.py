"""The frame set of an array trajectory: bonds perceived once, each step matched by array arithmetic."""

from __future__ import annotations

from itertools import product
from typing import TYPE_CHECKING, Any

import numpy as np

from .correspondence import MATCH_TOLERANCE
from .frame_motion import _framework_moves, _minimum_image_lengths, _reference, _rigid_moves, _unwrapped, _whole
from .frame_set import FrameSet, Step

if TYPE_CHECKING:
    from .trajectory import Trajectory


def trajectory_frames(trajectory: Trajectory) -> FrameSet:
    """The frame set of an array trajectory, with its bonds perceived once.

    A step is the identical match when no site moved further than
    ``MATCH_TOLERANCE`` by the minimum image, or when only the sites of the
    first frame's finite molecules did and none of those moved an exactly
    ambiguous half cell -- the rule :func:`correspond` states, read off the
    first frame's molecules rather than perceiving each frame's. Anything else
    cuts. A frame whose bonds changed is still drawn with the first frame's,
    which is the one scene the page carries.
    """
    from ..site_arrays import ArrayStructure, site_symbols
    from ..topology import assembled_coordinates, periodic_topology
    from .trajectory import _as_structure

    structure = _as_structure(trajectory.structure)
    given = trajectory.coordinates
    # Anything that slices like an array: a memmap, or frames made on request.
    coordinates = np.asarray(given if isinstance(given, np.ndarray) else given[0 : given.shape[0]], dtype=float)
    if coordinates.ndim != 3 or coordinates.shape[2] != 3 or coordinates.shape[1] != len(structure):
        raise ValueError(
            f"coordinates must be shaped (frames, {len(structure)}, 3) -- cartesian angstroms for "
            f"every site of the structure, in its order -- and these are {coordinates.shape}"
        )
    if not len(coordinates):
        raise ValueError("a trajectory needs at least one frame; these coordinates hold none")
    lattice = structure.lattice
    symbols = tuple(site_symbols(structure))
    first = ArrayStructure.of(lattice, symbols, coordinates[0])
    topology = periodic_topology(first)
    units = tuple(unit for unit in topology.finite if len(unit) > 1)
    positions = coordinates.copy()
    positions[0] = assembled_coordinates(first, topology)
    present = np.ones(positions.shape[:2], dtype=bool)
    in_unit = np.zeros(len(structure), dtype=bool)
    for unit in units:
        in_unit[list(unit)] = True
    # Every later frame's molecules made whole about their own first atoms, as
    # a structure's frames are assembled one by one: a frame writes an atom
    # that crossed a face on the other side of the cell, and the path the
    # molecule walked is only readable from its atoms together.
    members = np.asarray([site for unit in units for site in unit], dtype=int)
    anchors = np.asarray([unit[0] for unit in units for _ in unit], dtype=int)
    if len(members) and len(positions) > 1:
        inverse = np.asarray(lattice.inv_matrix, dtype=float)
        matrix = np.asarray(lattice.matrix, dtype=float)
        offsets = (positions[1:, members] - positions[1:, anchors]) @ inverse
        offsets -= np.round(offsets)
        positions[1:, members] = positions[1:, anchors] + offsets @ matrix

    steps: list[Step] = []
    for index in range(1, len(positions)):
        distances = _minimum_image_lengths(lattice, coordinates[index] - coordinates[index - 1])
        steps.append(_array_step(lattice, distances, positions, coordinates, index, units, in_unit))
    steps_tuple = tuple(steps)
    labels = (
        tuple(str(label) for label in trajectory.labels)
        if trajectory.labels is not None
        else tuple(f"{index}" for index in range(len(positions)))
    )
    unwrapped = _unwrapped(np.asarray(lattice.matrix, dtype=float), positions, present, steps_tuple, units)
    reference = _reference(lattice, symbols, unwrapped[0], structure)
    frames = FrameSet(
        reference=reference,
        reference_index=0,
        symbols=symbols,
        positions=unwrapped,
        present=present,
        labels=labels,
        moving_framework=_framework_moves(unwrapped, present, ()),
        steps=steps_tuple,
        rigid_units=units,
        rigid_moves=_rigid_moves(unwrapped, present, steps_tuple, units),
        properties=trajectory.properties,
    )
    return frames


def _array_step(
    lattice: Any,
    distances: np.ndarray,
    positions: np.ndarray,
    coordinates: np.ndarray,
    index: int,
    units: tuple[tuple[int, ...], ...],
    in_unit: np.ndarray,
) -> Step:
    """How one gap of an array trajectory matched: identical, or a cut."""
    count = len(distances)
    rms = float(np.sqrt(np.mean(np.square(distances))))
    worst = float(distances.max())
    identical = Step("identical", count, 0, 0, rms, worst, "")
    spacing = 1.0 / np.linalg.norm(lattice.inv_matrix, axis=0).max()
    if worst <= MATCH_TOLERANCE and spacing > 2 * MATCH_TOLERANCE:
        return identical
    host = ~in_unit
    if host.any() and distances[host].max() > MATCH_TOLERANCE:
        return Step("none", 0, 0, 0, 0.0, 0.0, "indexed framework sites exceed the matching distance")
    matrix = np.asarray(lattice.matrix, dtype=float)
    for unit in units:
        sites = list(unit)
        before = _whole(lattice, coordinates[index - 1][sites]).mean(axis=0) @ lattice.inv_matrix
        after = _whole(lattice, coordinates[index][sites]).mean(axis=0) @ lattice.inv_matrix
        travel = after - before
        travel -= np.round(travel)
        lengths = sorted(np.linalg.norm((travel + np.asarray(delta)) @ matrix) for delta in product((-1, 0, 1), repeat=3))
        if lengths[1] <= lengths[0] + 1e-6:
            return Step("none", 0, 0, 0, 0.0, 0.0, "exactly half-cell molecular travel is ambiguous")
    return identical
