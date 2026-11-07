"""Indexed correspondence for finite molecules in a periodic host.

An atomistic sequence already says which atom is which: its site index. That is
the whole of the identity question, and a finite molecule is free to travel
further than the host displacement ceiling and to change shape while it does --
a reaction path deforms the thing that reacts. The one thing checked of a
molecule's travel is that the periodic image it arrived in is unambiguous, which
is a question about the picture rather than about identity.

Whether a unit *moved rigidly* is decided elsewhere, per unit, by
:func:`~cavitas.studio.correspondence.fit_rigid`: a deforming unit is simply not
shipped as a rigid turn and the browser interpolates its atoms. Asking that
question here as well cost the whole sequence its continuity over one stretched
bond.
"""

from itertools import product

import numpy as np

from ..topology import assembled_coordinates, periodic_topology


def _units(topology):
    return tuple(sorted(tuple(unit) for unit in topology.finite if len(unit) > 1))


def _farthest_host_move(first, second, host, tolerance):
    """How far the farthest host site moved, exactly wherever it matters.

    The nearest whole-cell shift of each fractional step is one image of it,
    so its length is never shorter than the true minimum-image distance: every
    site it puts within the tolerance is within it. Only the sites it leaves
    beyond are measured again, image by image.
    """
    step = second.frac_coords[host] - first.frac_coords[host]
    step -= np.round(step)
    lengths = np.linalg.norm(step @ first.lattice.matrix, axis=1)
    beyond = np.flatnonzero(lengths > tolerance)
    if not beyond.size:
        return float(lengths.max())
    return max(
        first.lattice.get_distance_and_image(
            first[host[place]].frac_coords, second[host[place]].frac_coords
        )[0]
        for place in beyond
    )


def molecular_correspond(first, second, tolerance, *, topologies=None):
    """Return the indexed molecular match, or ``None`` for the prefix path."""
    from .correspondence import Match, _cut, _symbols

    ta, tb = topologies if topologies is not None else (
        periodic_topology(first),
        periodic_topology(second),
    )
    ua, ub = _units(ta), _units(tb)
    if not ua and not ub:
        return None
    if len(first) != len(second):
        return None  # Composition changes retain the arrival/prefix path.

    sa, sb = _symbols(first), _symbols(second)
    if sa != sb:
        return _cut(len(second), "the species do not agree site for site")
    xa, xb = assembled_coordinates(first, ta), assembled_coordinates(second, tb)
    # A guest that hydrogen-bonds to a wall in one frame is a finite molecule in
    # the other, and it is a guest in both. The host is what neither frame calls
    # a molecule, and only the host answers to the displacement ceiling.
    finite = {site for units in (ua, ub) for unit in units for site in unit}
    host = [site for site in range(len(first)) if site not in finite]
    if host and _farthest_host_move(first, second, host, tolerance) > tolerance:
        return _cut(len(second), "indexed framework sites exceed the matching distance")

    for unit in ua:
        sites = list(unit)
        here, there = xa[sites], xb[sites]
        ca = here.mean(0) @ first.lattice.inv_matrix
        cb = there.mean(0) @ first.lattice.inv_matrix
        distance, image = first.lattice.get_distance_and_image(ca, cb)
        alternatives = [
            np.linalg.norm((cb - ca + image + delta) @ first.lattice.matrix)
            for delta in product((-1, 0, 1), repeat=3)
            if any(delta)
        ]
        if min(alternatives) <= distance + 1e-6:
            return _cut(len(second), "exactly half-cell molecular travel is ambiguous")

    distances = [
        first.lattice.get_distance_and_image(
            first[site].frac_coords, second[site].frac_coords
        )[0]
        for site in range(len(second))
    ]
    return Match(
        "identical",
        tuple(range(len(second))),
        float(np.sqrt(np.mean(np.square(distances)))),
        float(max(distances, default=0)),
        "",
    )
