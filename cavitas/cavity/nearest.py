"""Exact nearest-site identities for cavity markers, using the engine's existing periodic image index."""

import numpy as np


def nearest_sites(lattice, fractional, centres, kept, space):
    """Match the original all-sites minimum-image argmin, including lowest-source-index ties.

    A nearest centre strictly inside the engine's image margin cannot be beaten by an omitted image.
    The tree only shortlists possible ties; pymatgen still computes their original minimum-image distances.
    A point outside that certificate uses the full original computation.
    """
    centres = np.asarray(centres, float).reshape(-1, 3)
    candidates = {}
    if (getattr(space, "copy_atom", None) is not None
            and getattr(space.clearance, "kernels", None) is not None and len(centres)):
        cartesian = centres @ np.asarray(lattice.matrix)
        distance, _ = space.clearance.tree.query(cartesian, workers=space.workers)
        safe = np.flatnonzero(distance + 1e-6 < space.policy.margin_A)
        found = space.clearance.tree.query_ball_point(cartesian[safe], distance[safe] + 1e-6,
                                                      workers=space.workers)
        candidates = {int(row): np.unique(space.copy_atom[images]) for row, images in zip(safe, found)}
    result = []
    for row, centre in enumerate(centres):
        local = candidates.get(row)
        if local is None or not len(local):
            nearest = int(np.argmin(lattice.get_all_distances(centre[None], fractional)[0]))
        else:
            nearest = int(local[np.argmin(lattice.get_all_distances(centre[None], fractional[local])[0])])
        result.append(int(kept[nearest]))
    return result
