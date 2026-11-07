"""Certify numerically exact homothetic repeats before asking spglib about the smaller motif.

Only exact copies of an already conventional, zero-origin motif are eligible. Any failed coordinate,
occupancy, subcell or standard-setting check keeps the full spglib calculation.
"""

from dataclasses import replace
from math import gcd

import numpy as np
import spglib

from .geometry import plane_spacings


def repeated_dataset(cell, frac, numbers, symprec):
    """The full-cell dataset from an exact n x n x n repeat, or None. No cavity geometry is reduced."""
    if len(numbers) < 32:
        return None
    guard = 512 * np.finfo(float).eps * (1 + np.linalg.norm(cell))
    fractional_guard = guard / plane_spacings(cell)
    kinds, counts = np.unique(numbers, return_counts=True)
    indices = np.flatnonzero(numbers == kinds[counts.argmin()])
    delta = (frac[indices] - frac[indices[0]]) % 1.0
    edge = []
    for axis in range(3):
        other = [k for k in range(3) if k != axis]
        aligned = np.all(np.abs(delta[:, other] - np.round(delta[:, other])) <= fractional_guard[other], axis=1)
        positive = delta[aligned, axis]
        positive = positive[positive > fractional_guard[axis]]
        if not len(positive):
            return None
        spacing = positive.min()
        count = int(np.rint(1 / spacing))
        if count < 2 or abs(1 / count - spacing) > fractional_guard[axis]:
            return None
        edge.append(count)
    common = gcd(gcd(*edge[:2]), edge[2])
    candidates = [n for n in range(2, min(common, int(round(len(numbers) ** (1 / 3))) + 1) + 1)
                  if common % n == 0 and len(numbers) % (n ** 3) == 0]
    for repeat in reversed(candidates):
        copies = repeat ** 3
        scaled = frac * repeat
        reduced = scaled % 1.0
        keys = np.column_stack([numbers, np.round(reduced, 9) % 1.0])
        _, first, group, population = np.unique(keys, axis=0, return_index=True, return_inverse=True,
                                                 return_counts=True)
        if not np.all(population == copies):
            continue
        reference = reduced[first]
        difference = ((reduced - reference[group] + 0.5) % 1.0 - 0.5) @ (cell / repeat)
        if np.linalg.norm(difference, axis=1).max() > guard:
            continue
        offsets = np.rint(scaled - reference[group]).astype(np.int64) % repeat
        subcell = (offsets[:, 0] * repeat + offsets[:, 1]) * repeat + offsets[:, 2]
        if len(np.unique(group * copies + subcell)) != len(numbers):
            continue
        first_order = np.argsort(first)
        first = first[first_order]
        local_index = np.empty(len(first), int)
        local_index[first_order] = np.arange(len(first))
        local = local_index[group]
        data = spglib.get_symmetry_dataset((cell / repeat, reduced[first], numbers[first]), symprec=symprec)
        if (data is None or not np.allclose(data.transformation_matrix, np.eye(3), atol=1e-12, rtol=0)
                or not np.allclose(data.origin_shift, 0, atol=1e-12, rtol=0)):
            continue
        shifts = np.array(np.meshgrid(*[np.arange(repeat)] * 3, indexing="ij")).reshape(3, -1).T / repeat
        rotations = np.tile(data.rotations, (copies, 1, 1))
        translations = ((data.translations[None] / repeat + shifts[:, None]) % 1.0).reshape(-1, 3)
        return replace(data, transformation_matrix=data.transformation_matrix * repeat,
                       rotations=rotations, translations=translations,
                       wyckoffs=[data.wyckoffs[i] for i in local],
                       site_symmetry_symbols=[data.site_symmetry_symbols[i] for i in local],
                       crystallographic_orbits=first[data.crystallographic_orbits[local]].astype(np.int32),
                       equivalent_atoms=first[data.equivalent_atoms[local]].astype(np.int32),
                       mapping_to_primitive=data.mapping_to_primitive[local])
    return None
