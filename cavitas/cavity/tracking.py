"""Following cavities through the frames of one moving structure.

A cavity search answers for one arrangement of atoms. Along a band or a
trajectory the framework moves, and the void a guest was named for can shrink,
close, split in two or run into its neighbour; a label read off the reference
frame then names nothing in a later one. This module links each frame's cavities
to the next frame's, so that a label means the same void for as long as the void
lasts and says what happened to it when it stops.

The rule is the one pocket tracking in protein trajectories uses: two voids in
neighbouring frames are the same void when they overlap enough. Here a void is
the sphere its free radius describes, overlap is measured under the minimum
image, and "enough" is a fraction of the smaller sphere's volume held in a
:class:`TrackingPolicy`, because it decides what "the same cavity" means and so
is a policy rather than a constant.

What each link does to a label:

- one parent and one child: the child carries the parent's label;
- one parent, several children: a split, which ends the parent: every child is
  a new cavity, named as a birth is, recording the parent;
- several parents, one child: a merge, which ends the parents: the child is a
  new cavity, named as a birth is, recording every parent;
- a child with no parent: a birth, named ``N1``, ``N2`` in order of appearance;
- a parent with no child: a death, which is simply its absence from the frame.

The track is walked outwards from the reference frame in both directions, so
the reference frame keeps the labels its own search gave it. Everything here
takes values and returns values; it knows nothing of documents or viewers.
"""

from __future__ import annotations

import json
import math
from dataclasses import asdict, dataclass
from hashlib import sha256
from itertools import product
from typing import Callable, Sequence

import numpy as np

#: The events a tracked cavity can arrive at a frame by.
EVENTS = ("carried", "split", "merged", "born")


@dataclass(frozen=True, slots=True)
class TrackingPolicy:
    """What counts as one cavity from one frame to the next."""

    link_overlap: float = 0.3
    """The fraction of the smaller sphere's (or region's) volume two cavities of neighbouring frames must share."""

    event_frames: int = 20
    """How many frames a split, a merge or a closing has to last before it is one: a change of shape that is undone
    sooner is a cavity's outline flickering at the threshold of what is one cavity, and leaves every name as it was."""

    link_reach: float = 1.5
    """How far apart, in angstroms and across cell faces, the centres of a region and a region of the frame before that
    share too little to be linked may be for the region still to continue it: a cavity that moved further in one frame
    than its own width, and would otherwise close and open again."""

    version: int = 3

    def digest(self) -> str:
        payload = json.dumps(asdict(self), sort_keys=True, separators=(",", ":"))
        return sha256(payload.encode("utf-8")).hexdigest()


@dataclass(frozen=True, slots=True)
class Sphere:
    """One cavity as the tracker sees it: a centre and a free radius."""

    center: tuple[float, float, float]
    radius: float


@dataclass(frozen=True, slots=True)
class TrackedCavity:
    """A cavity in one frame, under the label the track gives it."""

    label: str
    center: tuple[float, float, float]
    radius: float
    event: str
    """How it arrived here from the frame nearer the reference: see :data:`EVENTS`."""
    source: tuple[str, ...]
    """The labels it came from: its parent, or every parent of a merge."""


@dataclass(frozen=True, slots=True)
class CavityTrack:
    frames: tuple[tuple[TrackedCavity, ...], ...]
    reference: int
    policy: TrackingPolicy

    def labels(self) -> tuple[str, ...]:
        """Every label the track uses, in the order each first appears."""
        seen: dict[str, None] = {}
        for cavity in self.frames[self.reference]:
            seen.setdefault(cavity.label)
        for frame in self.frames:
            for cavity in frame:
                seen.setdefault(cavity.label)
        return tuple(seen)


def overlap(first: Sphere, second: Sphere, lattice: np.ndarray) -> float:
    """The share of the smaller sphere's volume the two spheres have in common."""
    return float(_shares([first], [second], np.asarray(lattice, dtype=float))[0, 0])


def _shares(firsts: Sequence[Sphere], seconds: Sequence[Sphere], lattice: np.ndarray) -> np.ndarray:
    """:func:`overlap` for every sphere of ``firsts`` against every sphere of ``seconds``."""
    distance = _distances([sphere.center for sphere in firsts], [sphere.center for sphere in seconds], lattice)
    radii = np.asarray([sphere.radius for sphere in firsts], dtype=float)[:, None]
    others = np.asarray([sphere.radius for sphere in seconds], dtype=float)[None, :]
    small, large = np.minimum(radii, others), np.maximum(radii, others)
    reach = small + large - distance
    with np.errstate(divide="ignore", invalid="ignore"):
        lens = math.pi * reach**2 * (distance**2 + 2 * distance * (small + large) - 3 * (large - small) ** 2)
        lens /= 12 * distance
        shares = np.minimum(1.0, lens / (4 / 3 * math.pi * small**3))
    shares = np.where(distance <= large - small, 1.0, shares)
    return np.where((small <= 0) | (distance >= small + large), 0.0, shares)


def track(
    frames: Sequence[Sequence[Sphere]],
    lattice: np.ndarray,
    reference: int,
    reference_labels: Sequence[str],
    policy: TrackingPolicy = TrackingPolicy(),
    shares: Callable[[int, int], np.ndarray | None] | None = None,
) -> CavityTrack:
    """Label every frame's cavities by following them out from the reference.

    ``shares(before, after)`` may give, for frame ``before``'s cavities against frame ``after``'s, the overlap measured
    some better way than by their spheres -- the share of the smaller of two cavity regions they have in common -- with
    NaN where it has none to give; those pairs are measured by their spheres.
    """
    if not 0 <= reference < len(frames):
        raise IndexError(f"reference frame {reference} is outside {len(frames)} frames")
    if len(reference_labels) != len(frames[reference]):
        raise ValueError(
            f"{len(reference_labels)} labels for the reference frame's {len(frames[reference])} cavities"
        )
    lattice = np.asarray(lattice, dtype=float)
    labelled: list[tuple[TrackedCavity, ...] | None] = [None] * len(frames)
    labelled[reference] = tuple(
        TrackedCavity(label, tuple(sphere.center), sphere.radius, "carried", ())
        for label, sphere in zip(reference_labels, frames[reference])
    )
    born = _Births()
    for order in (range(reference + 1, len(frames)), range(reference - 1, -1, -1)):
        previous = labelled[reference]
        before = reference
        for index in order:
            current = _link(previous, frames[index], lattice, policy, born, shares(before, index) if shares else None)
            labelled[index] = current
            previous = current
            before = index
    return CavityTrack(tuple(labelled), reference, policy)  # type: ignore[arg-type]


def home(center: Sequence[float], cavities: Sequence[TrackedCavity], lattice: np.ndarray) -> str | None:
    """The cavity whose sphere holds a point, nearest centre first, or none."""
    if not cavities:
        return None
    distances = _distances([center], [cavity.center for cavity in cavities], np.asarray(lattice, dtype=float))[0]
    inside = [(distance, cavity.label) for distance, cavity in zip(distances, cavities) if distance <= cavity.radius]
    return min(inside)[1] if inside else None


class _Births:
    """The labels handed to cavities that appear from nowhere, in order."""

    def __init__(self) -> None:
        self.count = 0

    def next(self) -> str:
        self.count += 1
        return f"N{self.count}"


def _link(
    previous: Sequence[TrackedCavity],
    spheres: Sequence[Sphere],
    lattice: np.ndarray,
    policy: TrackingPolicy,
    born: _Births,
    measured: np.ndarray | None = None,
) -> tuple[TrackedCavity, ...]:
    """One frame's cavities, labelled from the frame beside it."""
    shares = _shares([Sphere(parent.center, parent.radius) for parent in previous], spheres, lattice)
    if measured is not None and measured.shape == shares.shape:
        shares = np.where(np.isnan(measured), shares, measured)
    linked = shares >= policy.link_overlap
    best = {j: int(np.argmax(np.where(linked[:, j], shares[:, j], -1.0))) for j in range(len(spheres)) if linked[:, j].any()}
    children: dict[int, list[int]] = {}
    for j, parent in best.items():
        children.setdefault(parent, []).append(j)
    names: dict[int, tuple[str, str, tuple[str, ...]]] = {}
    for parent, taken in children.items():
        label = previous[parent].label
        for j in sorted(taken, key=lambda child: -shares[parent, child]):
            parents = tuple(previous[i].label for i in np.flatnonzero(linked[:, j]))
            if len(taken) == 1 and len(parents) == 1:
                names[j] = (label, "carried", parents)
            else:
                # A split or a merge ends the cavities it involves: every piece is a new cavity.
                names[j] = (born.next(), "merged" if len(parents) > 1 else "split", parents)
    # A cavity that shares too little with any of the frame before's is still one of those no other cavity continued
    # whose centre is within the link reach of its own, the nearest pairs first.
    alone = [j for j in range(len(spheres)) if j not in names]
    free = [i for i in range(len(previous)) if i not in children]
    if alone and free:
        distances = _distances([spheres[j].center for j in alone], [previous[i].center for i in free], lattice)
        for row, column in sorted(np.argwhere(distances <= policy.link_reach).tolist(), key=lambda at: distances[at[0], at[1]]):
            j, parent = alone[row], free[column]
            if j in names or parent in children:
                continue
            children[parent] = [j]
            names[j] = (previous[parent].label, "carried", (previous[parent].label,))
    result = []
    for j, sphere in enumerate(spheres):
        label, event, source = names.get(j) or (born.next(), "born", ())
        result.append(TrackedCavity(label, tuple(sphere.center), sphere.radius, event, source))
    return tuple(result)


#: Every neighbouring cell, tried after the nearest one by rounding.
_SHIFTS = np.asarray(list(product((-1, 0, 1), repeat=3)), dtype=float)


def _distances(firsts: Sequence[Sequence[float]], seconds: Sequence[Sequence[float]], lattice: np.ndarray) -> np.ndarray:
    """Every pairwise distance through the nearest periodic image.

    The fractional separation is rounded to the nearest cell and every cell
    beside that one tried as well, which is the nearest image in any cell
    however skewed. A block of rows at a time, so a frame of a thousand
    cavities against the next is never one array of 27 million vectors.
    """
    firsts = np.asarray(firsts, dtype=float).reshape(-1, 3)
    seconds = np.asarray(seconds, dtype=float).reshape(-1, 3)
    distances = np.empty((len(firsts), len(seconds)))
    rows = max(1, 65536 // max(1, len(seconds)))
    for start in range(0, len(firsts), rows):
        delta = seconds[None, :, :] - firsts[start : start + rows, None, :]
        fractional = np.linalg.solve(lattice.T, delta.reshape(-1, 3).T).T.reshape(delta.shape)
        fractional -= np.round(fractional)
        images = (fractional[:, :, None, :] + _SHIFTS) @ lattice
        distances[start : start + rows] = np.linalg.norm(images, axis=-1).min(axis=-1)
    return distances
