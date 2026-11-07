"""A Nelder-Mead simplex run over many starting points at once.

Cavity refinement polishes several hundred tessellation vertices with the same
objective, and the objective is far cheaper per point in a batch than on its
own: one periodic distance call answers a thousand points for barely more than
it costs to answer one. Driving the searches one at a time therefore spends
almost all of its time on call overhead.

This module runs the simplices in lockstep instead. Every search keeps its own
simplex and takes its own branch; the points those branches ask for are pooled
into one evaluation per stage, so an iteration costs three batched calls rather
than three per search.

The recurrence is SciPy's non-adaptive ``Nelder-Mead`` step for step, including
its initial simplex, its reflection, expansion, contraction and shrink
coefficients, its termination test and its iteration count, so a batched run
reproduces what a loop over :func:`scipy.optimize.minimize` produces. Owning
the implementation also fixes the arithmetic against a future SciPy revision,
which matters here because the result is a ranked list.

Not public API. ``cavity.detection`` is the only intended caller.
"""

from __future__ import annotations

from collections.abc import Callable

import numpy as np


# SciPy's non-adaptive simplex coefficients: reflection, expansion, contraction
# and shrink. Written out rather than folded into the arithmetic below so the
# expressions stay comparable with the reference implementation.
_RHO = 1
_CHI = 2
_PSI = 0.5
_SIGMA = 0.5

# How the initial simplex is spread around the starting point: a relative step
# for non-zero coordinates and an absolute one for coordinates that are zero.
_NONZERO_DELTA = 0.05
_ZERO_DELTA = 0.00025


def batched_nelder_mead(
    objective: Callable[[np.ndarray], np.ndarray],
    starts: np.ndarray,
    *,
    maxiter: int = 200,
    xatol: float = 1e-4,
    fatol: float = 1e-4,
) -> tuple[np.ndarray, np.ndarray]:
    """Minimise ``objective`` from every row of ``starts`` simultaneously.

    ``objective`` takes an ``(m, n)`` array of points and returns the ``(m,)``
    values at them. Returns the minimising point and the value reached for each
    start, in the order the starts were given.
    """
    starts = np.asarray(starts, dtype=float)
    if starts.ndim != 2:
        raise ValueError("starts must be a two-dimensional array of points")
    count, dimension = starts.shape
    if count == 0:
        return starts.copy(), np.empty(0, dtype=float)

    simplex = np.repeat(starts[:, None, :], dimension + 1, axis=1)
    for axis in range(dimension):
        column = simplex[:, axis + 1, axis]
        simplex[:, axis + 1, axis] = np.where(column != 0.0, (1 + _NONZERO_DELTA) * column, _ZERO_DELTA)

    values = np.empty((count, dimension + 1), dtype=float)
    for vertex in range(dimension + 1):
        values[:, vertex] = objective(simplex[:, vertex, :])
    simplex, values = _sort(simplex, values)

    # SciPy enters its loop with the counter already at one, so ``maxiter``
    # allows ``maxiter - 1`` reflections.
    running = np.ones(count, dtype=bool)
    for _iteration in range(1, maxiter):
        spread = np.max(np.abs(simplex[:, 1:, :] - simplex[:, :1, :]), axis=(1, 2))
        drop = np.max(np.abs(values[:, :1] - values[:, 1:]), axis=1)
        running &= ~((spread <= xatol) & (drop <= fatol))
        rows = np.flatnonzero(running)
        if len(rows) == 0:
            break

        worst = simplex[rows, -1, :]
        centroid = np.add.reduce(simplex[rows, :-1, :], axis=1) / dimension
        reflected = (1 + _RHO) * centroid - _RHO * worst
        reflected_value = objective(reflected)

        # Which branch each running search takes. The tests mirror SciPy's
        # nested conditionals, flattened so that the points every branch wants
        # can be evaluated together.
        expand = reflected_value < values[rows, 0]
        accept = ~expand & (reflected_value < values[rows, -2])
        contract = ~expand & ~accept & (reflected_value < values[rows, -1])
        contract_inside = ~expand & ~accept & ~contract

        trial = np.empty_like(reflected)
        trial[expand] = ((1 + _RHO * _CHI) * centroid - _RHO * _CHI * worst)[expand]
        trial[contract] = ((1 + _PSI * _RHO) * centroid - _PSI * _RHO * worst)[contract]
        trial[contract_inside] = ((1 - _PSI) * centroid + _PSI * worst)[contract_inside]
        wanted = expand | contract | contract_inside
        trial_value = np.full(len(rows), np.inf)
        if np.any(wanted):
            trial_value[wanted] = objective(trial[wanted])

        # Expansion keeps the trial point only when it beats the reflection;
        # both contractions keep it only when it beats what they compare with.
        take_trial = np.zeros(len(rows), dtype=bool)
        take_trial[expand] = trial_value[expand] < reflected_value[expand]
        take_trial[contract] = trial_value[contract] <= reflected_value[contract]
        take_trial[contract_inside] = trial_value[contract_inside] < values[rows, -1][contract_inside]
        take_reflected = (expand & ~take_trial) | accept
        shrink = (contract | contract_inside) & ~take_trial

        replaced = rows[take_trial]
        simplex[replaced, -1, :] = trial[take_trial]
        values[replaced, -1] = trial_value[take_trial]
        replaced = rows[take_reflected]
        simplex[replaced, -1, :] = reflected[take_reflected]
        values[replaced, -1] = reflected_value[take_reflected]

        shrunk = rows[shrink]
        if len(shrunk):
            best = simplex[shrunk, :1, :]
            simplex[shrunk, 1:, :] = best + _SIGMA * (simplex[shrunk, 1:, :] - best)
            points = simplex[shrunk, 1:, :].reshape(-1, dimension)
            values[shrunk, 1:] = objective(points).reshape(len(shrunk), dimension)

        simplex[rows], values[rows] = _sort(simplex[rows], values[rows])

    return simplex[:, 0, :].copy(), values[:, 0].copy()


def _sort(simplex: np.ndarray, values: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Order every simplex so that its first vertex has the lowest value."""
    order = np.argsort(values, axis=1, kind="stable")
    rows = np.arange(len(values))[:, None]
    return simplex[rows, order], values[rows, order]
