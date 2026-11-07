"""First-order optimality test for cavity centres.

Clearance is the max-min function

    f(x) = min_i ( |x - c_i| - r_i )

over atom centres c_i with van der Waals radii r_i. Let A(x) be the active set,
the atoms attaining that minimum, and u_i the unit vectors from x towards them.
A direction v increases f only if it moves away from every active atom at once,
that is u_i . v < 0 for all i in A(x). So x is a local maximum exactly when no
such v exists, which holds exactly when the origin lies in the convex hull of
the u_i. That needs at least four active atoms whose directions positively span
three-dimensional space.

Cavity centres in a symmetric crystal sit on special positions, so their active
sets are large: twelve carbons at the large cavity of aluminium formate, eight
oxygens at the small one, against four for a generic Voronoi vertex. Convex hull
construction is therefore ill-conditioned exactly at the points of interest, the
tessellation must joggle its input to triangulate them, and the resulting
scatter feeds the refiner starting points it can stall on. This module rejects
what the refiner fails to resolve, without introducing a chemical threshold.

See reports/05_cavity-stationarity-and-guest-gating.md.
"""

from __future__ import annotations

import numpy as np
from scipy.optimize import linprog


# Below this the linear-programme optimum counts as zero and the point is a
# maximum. Verified separations are of order 0.1, so the exact value is not
# delicate.
ASCENT_TOLERANCE = 1e-6

# An active set smaller than this cannot positively span three-dimensional
# space, so a maximum is impossible without solving anything.
_MINIMUM_ACTIVE_SET = 4


def active_directions(
    point: np.ndarray,
    atom_coords: np.ndarray,
    atom_radii: np.ndarray,
    tolerance: float,
) -> tuple[float, np.ndarray]:
    """Clearance at ``point`` and unit vectors towards the atoms attaining it.

    ``point`` and ``atom_coords`` are Cartesian. ``tolerance`` widens the active
    set to absorb the numerical spread of a degenerate tangency; the verdict is
    insensitive to it over at least 0.001 to 0.05 A.
    """
    deltas = atom_coords - point
    distances = np.linalg.norm(deltas, axis=1)
    finite = distances > 1e-9
    clearances = distances[finite] - atom_radii[finite]
    best = float(np.min(clearances))
    active = clearances <= best + tolerance
    directions = deltas[finite][active] / distances[finite][active, None]
    return best, directions


def ascent_score(directions: np.ndarray) -> float:
    """Largest s admitting a direction v with u_i . v <= -s for every u_i.

    A positive value exhibits an ascent direction, so the point is not a local
    maximum. Zero means the origin is enclosed by the active directions.
    """
    count = len(directions)
    if count < _MINIMUM_ACTIVE_SET:
        return 1.0
    # Variables are (v_x, v_y, v_z, s); maximise s, so minimise -s.
    result = linprog(
        c=np.array([0.0, 0.0, 0.0, -1.0]),
        A_ub=np.hstack([directions, np.ones((count, 1))]),
        b_ub=np.zeros(count),
        bounds=[(-1.0, 1.0), (-1.0, 1.0), (-1.0, 1.0), (None, 1.0)],
        method="highs",
    )
    if not result.success:
        # The programme is always feasible at v = 0, s = 0 and bounded above by
        # s <= 1, so a failure is a solver fault rather than a verdict. Guessing
        # either way would silently drop real cavities or admit artefacts.
        raise RuntimeError(f"stationarity test failed to solve: {result.message}")
    return float(result.x[3])


def is_local_maximum(
    point: np.ndarray,
    atom_coords: np.ndarray,
    atom_radii: np.ndarray,
    tolerance: float,
) -> bool:
    """Whether ``point`` is a local maximum of clearance."""
    _clearance, directions = active_directions(point, atom_coords, atom_radii, tolerance)
    return ascent_score(directions) <= ASCENT_TOLERANCE
