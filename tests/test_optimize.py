"""The batched simplex has to agree with the one it replaced, run by run."""

from __future__ import annotations

import numpy as np
import pytest
from scipy.optimize import minimize

from cavitas.cavity.optimize import batched_nelder_mead


def _rosenbrock(point: np.ndarray) -> float:
    return float(np.sum(100.0 * (point[1:] - point[:-1] ** 2) ** 2 + (1 - point[:-1]) ** 2))


def _wells(point: np.ndarray) -> float:
    """A max-min surface with the flat ridges cavity refinement runs into."""
    centers = np.array([[0.2, 0.3, 0.7], [0.8, 0.1, 0.4], [0.5, 0.9, 0.2], [0.05, 0.6, 0.95]])
    wrapped = np.mod(point, 1.0)
    return -float(np.min(np.linalg.norm(centers - wrapped, axis=1) - np.array([0.1, 0.2, 0.15, 0.05])))


def _batched(single):
    return lambda points: np.asarray([single(point) for point in points])


@pytest.mark.heavy
@pytest.mark.parametrize("objective", [_rosenbrock, _wells])
@pytest.mark.parametrize("tolerance", [1e-4, 1e-7])
def test_it_reproduces_scipy_from_every_start(objective, tolerance):
    starts = np.array(
        [
            [0.0, 0.0, 0.0],  # a start on the axes exercises the zero-coordinate simplex
            [0.13, 0.71, 0.42],
            [-1.2, 1.0, 0.5],
            [0.5, 0.5, 0.5],
            [0.999999, 0.0, 0.25],
        ]
    )
    options = {"maxiter": 200, "xatol": tolerance, "fatol": tolerance}
    reference = [minimize(objective, start, method="Nelder-Mead", options=options) for start in starts]

    points, values = batched_nelder_mead(
        _batched(objective), starts, maxiter=200, xatol=tolerance, fatol=tolerance
    )

    assert values.tolist() == [result.fun for result in reference]
    assert points.tolist() == [result.x.tolist() for result in reference]


def test_an_empty_batch_is_not_an_error():
    points, values = batched_nelder_mead(_batched(_rosenbrock), np.empty((0, 3)))
    assert points.shape == (0, 3)
    assert values.shape == (0,)
