"""Checks that read a frame against the run's first frame: a molecule that comes apart, a bond pulled too long.

The first frame's bonds are the reference. A finite molecule there is one component of bonds that does not reach
its own periodic image, read exactly as ``cavitas.topology.periodic_topology`` reads it.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

from ..native import native
from ..topology import _walked
from .pairs import FrameBonds
from .policy import CheckPolicy
from .structure import ORIGIN, Report, _name


@dataclass(frozen=True)
class Reference:
    """The first frame's bonds, their cutoffs and lengths, and which molecule each site belongs to."""

    frame: FrameBonds
    cutoffs: np.ndarray
    lengths: np.ndarray
    molecule: np.ndarray
    """Per site, the finite molecule it belongs to, or -1 for an extended component."""


def reference(frame: FrameBonds, table: np.ndarray) -> Reference:
    rows = frame.rows
    owner, shifts = _walked(frame.count, rows)
    first, second = rows[:, 0], rows[:, 1]
    reopened = (owner[first] == owner[second]) & (shifts[second] - shifts[first] != rows[:, 2:]).any(axis=1)
    extended = np.zeros(owner.max(initial=-1) + 1, dtype=bool)
    extended[owner[first[reopened]]] = True
    molecule = np.where(extended[owner], -1, owner) if len(owner) else owner
    cutoffs = table[frame.species[first], frame.species[second]]
    return Reference(frame, cutoffs, np.linalg.norm(frame.vectors, axis=1), molecule)


_STEPS = np.array([(a, b, c) for a in (-1, 0, 1) for b in (-1, 0, 1) for c in (-1, 0, 1)])


def _nearest_images(frame: FrameBonds, first: np.ndarray, second: np.ndarray, within: np.ndarray):
    """The copy of each ``second`` nearest its ``first``, and the distance to it.

    Rounding the fractional separation finds it whenever the bond is short beside the cell; the neighbouring
    images are searched only for the bonds that rounding leaves longer than ``within``, the ones about to be
    reported, so a skewed cell cannot report a bond at the wrong copy.
    """
    if native is not None:
        return native.geometry.nearest_images(
            frame.cartesian, np.ascontiguousarray(frame.lattice, dtype=np.float64), frame.periodic,
            np.ascontiguousarray(first, dtype=np.uint32), np.ascontiguousarray(second, dtype=np.uint32),
        )
    vectors = frame.cartesian[second] - frame.cartesian[first]
    images = -np.rint(vectors @ np.linalg.inv(frame.lattice) * np.asarray(frame.periodic)).astype(np.int64)
    lengths = np.linalg.norm(vectors + images @ frame.lattice, axis=1)
    long = np.flatnonzero(lengths > within)
    for step in _STEPS * np.asarray(frame.periodic, dtype=np.int64):
        trial = images[long] + step
        trial_lengths = np.linalg.norm(vectors[long] + trial @ frame.lattice, axis=1)
        closer = trial_lengths < lengths[long]
        images[long[closer]], lengths[long[closer]] = trial[closer], trial_lengths[closer]
    return images, lengths


def stretched_bond(frame: FrameBonds, start: Reference, policy: CheckPolicy) -> Report:
    """A first-frame bond whose ends have moved further apart than its cutoff allows."""
    first, second = start.frame.rows[:, 0], start.frame.rows[:, 1]
    limits = policy.stretch_factor * start.cutoffs
    images, lengths = _nearest_images(frame, first, second, limits)
    for bond in np.flatnonzero(lengths > limits).tolist():
        a, b = int(first[bond]), int(second[bond])
        yield (
            f"the {_name(frame, a)}–{_name(frame, b)} bond is {lengths[bond]:.3f} Å at frame {frame.frame}, past "
            f"{limits[bond]:.3f} Å ({start.lengths[bond]:.3f} Å at frame {start.frame.frame})",
            [(a, ORIGIN), (b, tuple(int(v) for v in images[bond]))],
        )


def broken_molecule(frame: FrameBonds, start: Reference, policy: CheckPolicy) -> Report:
    """A first-frame molecule whose atoms the frame's own bonds no longer hold together."""
    molecule = start.molecule
    if not (molecule >= 0).any():
        return
    first, second = frame.rows[:, 0], frame.rows[:, 1]
    inside = (molecule[first] >= 0) & (molecule[first] == molecule[second])
    graph = coo_matrix(
        (np.ones(int(inside.sum()), dtype=np.int8), (first[inside], second[inside])), shape=(frame.count, frame.count)
    )
    _count, pieces = connected_components(graph, directed=False)
    members = np.flatnonzero(molecule >= 0)
    pairs = np.unique(np.column_stack([molecule[members], pieces[members]]), axis=0)
    split, counts = np.unique(pairs[:, 0], return_counts=True)
    for label in split[counts > 1].tolist():
        sites = np.flatnonzero(molecule == label)
        parts = len(np.unique(pieces[sites]))
        kinds, counts_of = np.unique(frame.symbols[sites], return_counts=True)
        formula = "".join(f"{kind}{count if count > 1 else ''}" for kind, count in zip(kinds, counts_of))
        yield (
            f"the molecule of sites {sites[0]}..{sites[-1]} ({formula}, whole at frame {start.frame.frame}) is in "
            f"{parts} pieces at frame {frame.frame}",
            [(int(site), ORIGIN) for site in sites],
        )
