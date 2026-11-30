"""The contacts the bonding rule turned down, and by how far.

A cutoff is a cliff. A nickel-oxygen pair at 2.47 A is drawn as a stick and
counted as a vertex of the octahedron; the same pair at 2.48 A is drawn as
nothing at all, and the picture that results -- a metal with five arms and a
loose oxygen beside it -- says the two atoms are unrelated rather than saying
the rule was asked and answered no. That silence is the defect: a reader cannot
tell a pair the rule declined by 11 mA from a pair that was never close.

So the pairs that came within a stated band of their own cutoff travel with the
scene, each carrying the distance it reached and the cutoff it was measured
against, and the panel draws them as dashes. Nothing here changes what is
bonded: a declined contact is not a bond, is not a polyhedron vertex, joins no
component and is drawn in no other layer. It is the rule's own answer, shown.

Two kinds of pair are left out, because neither is a candidate the rule turned
down. A pair already joined through a shared bonded neighbour is the far corner
of a bond angle -- a metal and the carbon behind its own oxygen, at the distance
two bonds and an angle put them -- and would fill the picture with dashes that
report geometry already drawn. A pair of which exactly one atom is a named guest
is a contact by statement rather than by distance; the guest layer owns it and
:mod:`cavitas.studio.contacts` measures it.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from typing import Any

import numpy as np

from ..bonding import Bonding
from ..native import native
from ..site_arrays import neighbour_list, site_codes
from ..topology import PeriodicTopology, _once_each, _pair_cutoffs

#: How far past its cutoff a pair is still carried, as a multiple of it. The
#: panel's own band is a fraction of this, so the slider can be widened to the
#: edge of what was computed and no further without asking Python again.
DECLINED_ENVELOPE = 1.25


def _explained(topology: PeriodicTopology, count: int, firsts: np.ndarray, seconds: np.ndarray) -> np.ndarray:
    """Whether each pair is already joined by one bond or by two.

    Images are deliberately not tracked. Two atoms bonded to the same atom in
    two different images are a bond angle wrapped around a small cell, and
    treating them as one is the conservative direction: it can only leave a
    contact out of the band, never invent one.
    """
    from scipy.sparse import csr_matrix

    if not len(firsts):
        return np.zeros(0, dtype=bool)
    if native is not None:
        return native.geometry.joined(
            count,
            np.ascontiguousarray(topology.table, dtype=np.int32).reshape(-1, 5),
            np.ascontiguousarray(firsts, dtype=np.int64),
            np.ascontiguousarray(seconds, dtype=np.int64),
        )
    ends = topology.table[:, :2]
    rows, columns = np.concatenate([ends[:, 0], ends[:, 1]]), np.concatenate([ends[:, 1], ends[:, 0]])
    bonded = csr_matrix((np.ones(len(rows)), (rows, columns)), shape=(count, count))
    near = bonded[firsts]
    joined = near + near @ bonded
    return np.asarray(joined[np.arange(len(firsts)), seconds]).ravel() != 0


def within_envelope(
    bonding: Bonding, symbols: Sequence[str], codes: np.ndarray | None = None, envelope: float = DECLINED_ENVELOPE
) -> Callable[[np.ndarray, np.ndarray, np.ndarray], np.ndarray]:
    """Which rows of a neighbour list the perceived bonds and :func:`declined_contacts` read: a pair whose own cutoff is
    positive and whose distance is under ``envelope`` times it. A bond lies inside its cutoff and a declined contact
    inside the band, so a list cut to these rows, in its own order, gives both the same answer as the whole list; at a
    million sites it is a sixth of it (``neighbour_list(..., keep=...)``).
    """
    if codes is None:
        codes = site_codes(symbols, sorted(set(symbols)))

    def keep(centres: np.ndarray, others: np.ndarray, distances: np.ndarray) -> np.ndarray:
        cutoffs = _pair_cutoffs(bonding, symbols, centres, others, codes)
        return (cutoffs > 0) & (distances < cutoffs * envelope)

    return keep


def declined_reach(bonding: Bonding, symbols: Sequence[str], envelope: float = DECLINED_ENVELOPE) -> float:
    """How far the neighbour list :func:`declined_contacts` reads reaches."""
    return bonding.max_cutoff(set(symbols)) * envelope


def declined_contacts(
    structure: Any,
    *,
    topology: PeriodicTopology,
    shifts: np.ndarray,
    symbols: Sequence[str],
    bonding: Bonding,
    guest_indices: Iterable[int] = (),
    envelope: float = DECLINED_ENVELOPE,
    neighbours: tuple[np.ndarray, ...] | None = None,
    codes: np.ndarray | None = None,
) -> list[dict[str, Any]]:
    """Every pair within ``envelope`` of its own cutoff, nearest miss first.

    ``shifts`` are the assembly shifts the scene was drawn with, so a contact is
    reported against the atoms where the picture puts them: its ``image`` is the
    hop from the drawn first atom to the drawn second one, and is absent when
    both stand in the same cell.

    ``neighbours`` is the structure's neighbour list out to
    :func:`declined_reach`, when one was asked for already.
    """
    if envelope <= 1:
        raise ValueError("the declined band must reach past the cutoff it is measured from")
    guests = {int(index) for index in guest_indices}
    reach = declined_reach(bonding, symbols, envelope)
    if reach <= 0:
        return []
    shifts = np.asarray(shifts)
    # One neighbour list for the whole cell. Asking site by site rebuilt the
    # cell's coordinate arrays for every atom, which made a 10,000-atom frame
    # cost hours rather than seconds. The rows outside the band go first, so
    # the bond graph is asked only about the few left, an image is read only
    # for a row that stays, and the Python loop at the bottom runs only over
    # what is left.
    centres, others, images, lengths = neighbours or neighbour_list(structure, reach)
    index = _once_each(centres, others, images)
    centres, others, lengths = centres[index], others[index], lengths[index]
    cutoffs = _pair_cutoffs(bonding, symbols, centres, others, codes)
    keep = np.flatnonzero((cutoffs > 0) & (cutoffs <= lengths) & (lengths < cutoffs * envelope))
    centres, others, lengths, cutoffs, index = centres[keep], others[keep], lengths[keep], cutoffs[keep], index[keep]

    count = len(structure)
    is_guest = np.zeros(count, dtype=bool)
    if guests:
        is_guest[np.fromiter(guests, dtype=np.int64)] = True
    keep = (is_guest[centres] == is_guest[others]) & ~_explained(topology, count, centres, others)
    centres, others, lengths, cutoffs, index = centres[keep], others[keep], lengths[keep], cutoffs[keep], index[keep]
    if centres.size == 0:
        return []

    images = np.rint(images[index]).astype(np.int64)
    hops = images - (shifts[others] - shifts[centres])
    ratios = lengths / cutoffs
    order = np.lexsort((index, others, centres, ratios))
    found = []
    for position in order.tolist():
        first, second = int(centres[position]), int(others[position])
        entry = {
            "start": first,
            "end": second,
            "length": float(lengths[position]),
            "cutoff": float(cutoffs[position]),
        }
        hop = hops[position]
        if hop.any():
            entry["image"] = [int(value) for value in hop]
        found.append(entry)
    return found
