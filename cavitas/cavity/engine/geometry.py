"""Lattice helpers: neighbouring shifts, periodic copies and the grid of a cell."""

import itertools

import numpy as np

SHIFTS = np.array(list(itertools.product((-1, 0, 1), repeat=3)))


def plane_spacings(cell):
    return 1.0 / np.linalg.norm(np.linalg.inv(cell), axis=0)


def periodic_copies(frac, cell, margin):
    """Atoms of the cell and every lattice copy within `margin` angstrom of it, and which atom each copy is."""
    reach = margin / plane_spacings(cell)
    span = [range(-int(np.ceil(r)), int(np.ceil(r)) + 1) for r in reach]
    shifts = np.array(list(itertools.product(*span)))
    shifted = frac[None] + shifts[:, None]
    copy_shift, atom = np.nonzero(np.all((shifted >= -reach) & (shifted < 1 + reach), axis=2))
    return shifted[copy_shift, atom] @ cell, atom
