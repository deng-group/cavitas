"""Which atoms of a sequence moved, and which of its frames are drawn as a trace's layers."""

from __future__ import annotations

from typing import Iterable, Sequence

import numpy as np

from .trajectory import FrameSet


#: Travel below which an atom is not moving, in angstroms. Relaxation jitter and
#: the tail of a converged optimisation live under here; a real hop does not.
#: It is a floor on the automatic choice, never a threshold in its own right.
MIN_TRAVEL = 0.1

#: How far an atom must travel, as a share of the furthest atom's travel, to be
#: drawn as a mover when the caller names no threshold. Scale-free on purpose: a
#: short hop and a long migration get the same picture, and the rule survives a
#: caption -- every atom that moved at least this share as far as the furthest.
TRAVEL_SHARE = 0.03


def travelled(frames: FrameSet) -> np.ndarray:
    """How far each site gets from the reference frame, at its furthest.

    The reference frame is the one the scene is built from, which is what every
    layer is drawn against, so this is the displacement OVITO would report with
    its reference frame left at the default. An atom that wanders and comes back
    still counts as having moved, which is right: the picture is going to show
    where it went.
    """
    origin = frames.positions[frames.reference_index]
    reach = np.linalg.norm(frames.positions - origin, axis=2)
    reach[~frames.present] = 0.0
    return reach.max(axis=0)


def choose_threshold(travel: np.ndarray) -> float:
    """The travel that separates the atoms worth drawing, as a share of the most.

    An earlier version of this looked for the widest gap in the sorted travel,
    on the assumption that jitter and motion form two populations. They do not.
    A real 31-image band runs smoothly from 0.035 to 0.51 angstrom and then
    jumps to its guest at 4.4 -- so the only gap in the data is the one between
    the guest and the framework, and the widest-gap rule drew the guest alone
    and threw away the framework deformation that was the point of the figure.
    It was not wrong on that band so much as answering a different question, and
    nothing in the output said which question it had answered.

    A fixed share of the furthest travel answers one question every time, on any
    scale, and it is a sentence a caption can carry. The floor stops a sequence
    that barely moves from promoting its own noise.
    """
    reach = float(np.max(np.asarray(travel, dtype=float), initial=0.0))
    if reach < MIN_TRAVEL:
        raise ValueError(
            f"no atom travels {MIN_TRAVEL} A from the reference frame, so there is nothing to "
            f"trace (the furthest moves {reach:.3f} A). These frames are the same structure; "
            "draw one of them instead."
        )
    return max(reach * TRAVEL_SHARE, MIN_TRAVEL)


def moving_sites(
    frames: FrameSet,
    *,
    threshold: float | None = None,
    most: int | None = None,
    movers: Sequence[int] | None = None,
) -> tuple[tuple[int, ...], float]:
    """Which sites are drawn as ghosts, and the travel that decided it.

    ``movers`` names them outright, as :func:`cavitas.band_body` does, so the
    atoms stacked are exactly the ones a spacing was judged on.
    """
    if sum(value is not None for value in (threshold, most, movers)) > 1:
        raise ValueError(
            "threshold=, most= and movers= each say which atoms move, in different currencies. "
            "Give a distance in angstroms, a count, or the sites, not more than one"
        )
    travel = travelled(frames)
    if movers is not None:
        chosen = tuple(sorted(int(site) for site in movers))
        if not chosen:
            raise ValueError("movers= names no site; give the atoms to stack, or leave it out")
        return chosen, float(travel[list(chosen)].min())
    if most is not None:
        if most < 1:
            raise ValueError(f"most= is how many atoms to draw moving, so it cannot be {most}")
        ranked = np.argsort(travel)[::-1][:most]
        chosen = tuple(sorted(int(index) for index in ranked))
        return chosen, float(travel[ranked[-1]])
    cut = choose_threshold(travel) if threshold is None else float(threshold)
    chosen = tuple(int(index) for index in np.flatnonzero(travel >= cut))
    if not chosen:
        raise ValueError(
            f"no atom travels {cut} A from the reference frame. The furthest moves "
            f"{travel.max():.3f} A; lower threshold=, or pass most= to take the largest movers"
        )
    return chosen, cut


def choose_layers(
    frames: FrameSet, moving: Sequence[int], layers: int, keep: Iterable[int] = ()
) -> tuple[int, ...]:
    """Which frames become ghosts: evenly spaced in motion, not in index.

    Sampling by index assumes the frames are already evenly spaced in the
    picture, and a band's are not reliably so. A plain NEB's springs do hold its
    images apart, but a climbing image feels no spring along the tangent, and an
    energy-weighted spring constant crowds images at the barrier deliberately --
    so the spacing that reaches this function is whatever the run happened to
    produce. Re-deriving it from the geometry costs nothing and is right either
    way.

    Spacing by cumulative travel is arc-length reparameterisation, and it is
    also what an animator means by even spacing: drawings laid down at equal
    distances read as steady motion, while drawings that bunch read as a pause
    that never happened.

    The frames are taken greedily, each one as far along that travel as it can
    get from every frame already taken -- farthest-point sampling under the
    separation it implies. Even spacing is what that gives on a path that only
    goes forward, and it is what keeps a held frame from dragging a second ghost
    down on top of it: asking for the nearest frame to each of N even targets
    does exactly that, and was how this read before a band said so.

    The last frame is always drawn -- it is the state the path arrives at --
    and ``keep`` adds any frame the caller will not let the spacing drop. For a
    climbing-image band that is the image that climbed: this module has no
    energies and cannot find it, and the frame that matters chemically is not
    one geometry can nominate.
    """
    if layers < 1:
        raise ValueError(f"layers= is how many ghosts to draw, so it cannot be {layers}")
    order = [index for index in range(len(frames)) if index != frames.reference_index]
    if not order:
        raise ValueError("a trace needs at least two frames; this sequence has one")

    forced = [order[-1]] + [index for index in dict.fromkeys(int(i) for i in keep) if index != order[-1]]
    outside = sorted(index for index in forced if index not in order)
    if outside:
        raise IndexError(
            f"keep= names frame{'s' if len(outside) > 1 else ''} {outside}, which this "
            f"sequence of {len(frames)} frames does not draw as a layer"
        )
    if len(forced) > layers:
        raise ValueError(
            f"keep= holds {len(forced)} frames (the last one always counts) and layers={layers} "
            "has room for fewer. Raise layers=, or keep fewer frames"
        )
    if layers >= len(order):
        return tuple(order)

    tracked = np.asarray(moving, dtype=int)
    walk = frames.positions[:, tracked, :]
    steps = np.linalg.norm(np.diff(walk, axis=0), axis=2).sum(axis=1)
    distance = np.concatenate([[0.0], np.cumsum(steps)])

    # The reference frame is already on the page, so it is seeded as a taken
    # position rather than left free. Without it the first pick is whatever lies
    # furthest from the last frame, which is the frame next to the reference --
    # a ghost drawn exactly on top of the structure it is supposed to be moving
    # away from.
    taken = [float(distance[frames.reference_index])] + [float(distance[index]) for index in forced]
    chosen = list(forced)
    while len(chosen) < layers:
        free = [index for index in order if index not in chosen]
        if not free:
            break
        apart = [min(abs(float(distance[index]) - held) for held in taken) for index in free]
        winner = free[int(np.argmax(apart))]
        chosen.append(winner)
        taken.append(float(distance[winner]))
    return tuple(sorted(chosen))
