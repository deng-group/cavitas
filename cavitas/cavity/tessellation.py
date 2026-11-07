"""How a radical tessellation's vertices are named.

Not public API. ``cavity.detection`` is the only intended
caller, and it comes here for one thing: two vertices that are the same
point have to key as one, whichever side of a cell boundary the arithmetic left
them on.

This module once also carried a probe-accessibility flood fill, which decided
whether each cavity was reachable from outside the cell and reported the answer
as ``Cavity.accessible``. It has been removed. The test it implemented was
whether a *rigid* sphere of the guest's kinetic radius percolates a *single
static* snapshot, and that question is not the one the flag was read as
answering: a framework whose porosity is thermally gated — ALF admits CO2 by
rotating its formate ligands — reports every cavity sealed under it, which is
geometrically true of the snapshot and badly misleading about the material.
Reintroducing accessibility means first settling what probe it should ask about
and what it should be called, not restoring the same flood fill.
"""

from __future__ import annotations

import numpy as np


_VERTEX_PRECISION = 7


def vertex_key(fractional: np.ndarray) -> tuple[float, float, float]:
    """Wrap a fractional point into the cell and round it to a hashable key.

    ``np.mod`` alone leaves a point a hair below a cell boundary wrapped to
    ``0.999999...`` rather than to ``0.0``, so two circumcenters straddling a
    corner by a floating-point epsilon would key as different vertices. Snapping
    values within the rounding tolerance of 1.0 back down to 0.0 makes them one.
    """
    wrapped = np.mod(fractional, 1.0)
    wrapped[np.isclose(wrapped, 1.0, atol=10.0**-_VERTEX_PRECISION)] = 0.0
    return tuple(float(value) for value in np.round(wrapped, _VERTEX_PRECISION))
