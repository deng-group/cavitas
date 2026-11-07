"""A sufficient P1 certificate; any surviving symmetry candidate keeps the full spglib search.

For an operation to match every atom within symprec, aligning one anchor exactly can displace its true
translation by at most symprec. Every other atom must then have a same-species image within 2*symprec.
Rejecting every non-identity rotation/anchor-image pair proves P1. Sample limits only cause fallback.
"""

from dataclasses import replace

import numpy as np
import spglib
from scipy.spatial import cKDTree

from .geometry import periodic_copies


def p1_dataset(cell, frac, numbers, symprec, workers):
    """A spglib-compatible P1 dataset when absence of all other operations is certified, otherwise None.

    The lattice point group is obtained from spglib's one-site cell. P1's canonical basis and origin are
    obtained from spglib on a small asymmetric subset of the same cell; no structure is approximated.
    """
    if len(numbers) < 32:
        return None
    lattice = spglib.get_symmetry((cell, [[0, 0, 0]], [1]), symprec=symprec)
    if lattice is None:
        return None
    kinds, counts = np.unique(numbers, return_counts=True)
    anchor_kind = kinds[counts.argmin()]
    images = np.flatnonzero(numbers == anchor_kind)
    anchor = images[0]
    # A finite witness set can reject a symmetry, never establish one.
    witness = np.unique(np.r_[np.unique(numbers, return_index=True)[1],
                              np.linspace(0, len(numbers) - 1, 512, dtype=int)])
    guard = 1e-10 * (1 + np.linalg.norm(cell, axis=1).sum())
    tolerance = 2 * symprec + guard
    positions, owner = periodic_copies(frac, cell, tolerance)
    trees = {}
    for rotation in lattice["rotations"]:
        translation = frac[images] - frac[anchor] @ rotation.T
        if np.array_equal(rotation, np.eye(3, dtype=rotation.dtype)):
            translation = translation[images != anchor]
            # Coincident copies of the anchor give the identity operation too.
            translation = translation[np.any(np.mod(translation, 1.0) != 0, axis=1)]
        lower = np.full((len(translation), 3), -symprec - guard)
        upper = np.full((len(translation), 3), symprec + guard)
        for at in witness:
            if not len(translation):
                break
            kind = numbers[at]
            if kind not in trees:
                trees[kind] = cKDTree(positions[numbers[owner] == kind])
            moved = ((frac[at] @ rotation.T + translation) % 1.0) @ cell
            distance, hit = trees[kind].query(moved, k=2, workers=workers if len(moved) > 20000 else 1)
            possible = distance[:, 0] <= tolerance
            # With only one target within 2*symprec, every possible true translation must map to that target.
            # Its Cartesian correction is then inside this residual's radius-symprec ball; intersecting the
            # enclosing boxes can prove that no common correction exists, without accepting any candidate.
            unique = possible & (distance[:, 1] > tolerance)
            residual = trees[kind].data[hit[unique, 0]] - moved[unique]
            lower[unique] = np.maximum(lower[unique], residual - symprec - guard)
            upper[unique] = np.minimum(upper[unique], residual + symprec + guard)
            possible &= np.all(lower <= upper, axis=1)
            translation, lower, upper = translation[possible], lower[possible], upper[possible]
        if len(translation):
            return None
    # A genuine asymmetric subset supplies the exact P1 lattice convention used by the full calculation.
    subset = witness[:16]
    data = spglib.get_symmetry_dataset((cell, frac[subset], numbers[subset]), symprec=symprec)
    if data is None or data.number != 1:
        return None
    n = len(numbers)
    indices = np.arange(n, dtype=np.int32)
    return replace(data, wyckoffs=["a"] * n, site_symmetry_symbols=["1"] * n,
                   crystallographic_orbits=indices.copy(), equivalent_atoms=indices.copy(),
                   mapping_to_primitive=indices.copy(), std_types=np.asarray(numbers, dtype=np.int32),
                   std_positions=(frac @ data.transformation_matrix.T + data.origin_shift) % 1.0,
                   std_mapping_to_primitive=indices.copy())
