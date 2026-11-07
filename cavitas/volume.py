"""A probability density in a periodic cell, and what the viewer draws of it (``spec/rendering/volume-data.md``).

The density between grid points is the periodic trilinear interpolant of the grid, normalised so that its integral
over the cell is one (Å⁻³). Every geometry prepared here lies in the half-open fundamental cell, fractional
``[0, 1)³``: the cloud of dots (``volume-cloud.md``), the nested surfaces at fractions of the peak
(``volume-surfaces.md``) and the contour lines on a lattice plane (``figure/density-contours.md``).
"""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Any

import numpy as np

#: Sub-cells per voxel edge for the midpoint quadrature of an enclosed probability.
QUADRATURE_CUTS = 4
#: Section samples per smallest voxel edge.
SECTION_REFINE = 4
#: Decades below the peak a log-scaled cloud spans: a thousandth of the peak weighs nothing.
LOG_DECADES = 3
#: Dots drawn from a grid when no density is given: enough for a cloud read as shading, as an orbital is drawn.
GRID_CLOUD_COUNT = 100_000
DEFAULT_LEVELS = (0.1, 0.5)
VOLUME_EXTRA = "pip install 'cavitas[volume]'"


def _matrix(cell: Any) -> np.ndarray:
    matrix = np.asarray(getattr(cell, "matrix", getattr(cell, "array", cell)), dtype=float)
    if matrix.shape != (3, 3):
        raise ValueError(f"cell must be the 3 x 3 lattice (rows a, b, c in Å), not shape {matrix.shape}")
    if not np.isfinite(matrix).all():
        raise ValueError("cell holds a value that is not finite")
    if abs(np.linalg.det(matrix)) < 1e-6:
        raise ValueError(f"cell has volume {abs(np.linalg.det(matrix)):.3g} Å³; it must enclose a volume")
    return matrix


def _skimage_measure() -> Any:
    try:
        from skimage import measure
    except ImportError as error:
        raise ImportError(f"surfaces and contours of a density need scikit-image: {VOLUME_EXTRA}") from error
    return measure


def wrapped(fractional: np.ndarray) -> np.ndarray:
    """Fractional coordinates in ``[0, 1)``; a value that rounds up to one is zero."""
    out = np.mod(fractional, 1.0)
    out[out >= 1.0] = 0.0
    return out


class Density:
    """A probability density in a periodic cell: a grid, samples, or both. See the module."""

    def __init__(self, grid: Any = None, *, cell: Any, origin: Sequence[float] | None = None, samples: Any = None) -> None:
        self.matrix = _matrix(cell)
        self.inverse = np.linalg.inv(self.matrix)
        self.volume = abs(float(np.linalg.det(self.matrix)))
        if grid is None and samples is None:
            raise ValueError("a Density needs a grid, samples, or both")
        origin_array = np.zeros(3) if origin is None else np.asarray(origin, dtype=float)
        if origin_array.shape != (3,) or not np.isfinite(origin_array).all():
            raise ValueError("origin must be 3 finite numbers (Å)")
        self.origin = origin_array
        self.grid: np.ndarray | None = None
        self.integral: float | None = None
        if grid is not None:
            values = np.asarray(grid, dtype=float)
            if values.ndim != 3 or min(values.shape) < 2:
                raise ValueError(f"grid must be 3-D with at least 2 points a side, not shape {values.shape}")
            if not np.isfinite(values).all():
                raise ValueError("grid holds a value that is not finite")
            if values.min() < 0:
                raise ValueError(f"grid holds a negative value ({values.min():.3g}); a probability density cannot")
            self.integral = float(values.mean() * self.volume)
            if self.integral <= 0:
                raise ValueError("grid sums to zero; there is no density to normalise")
            self.grid = values / self.integral
        self.samples: np.ndarray | None = None
        if samples is not None:
            points = np.asarray(samples, dtype=float)
            if points.ndim != 2 or points.shape[1] != 3 or not len(points):
                raise ValueError(f"samples must be (N, 3) cartesian points in Å, not shape {points.shape}")
            if not np.isfinite(points).all():
                raise ValueError("samples hold a point that is not finite")
            self.samples = wrapped(points @ self.inverse)

    # -- the field -------------------------------------------------------------------------------------------------

    @property
    def shape(self) -> tuple[int, int, int]:
        return tuple(self._need_grid().shape)  # type: ignore[return-value]

    @property
    def origin_fractional(self) -> np.ndarray:
        return self.origin @ self.inverse

    @property
    def peak(self) -> float:
        return float(self._need_grid().max())

    def _need_grid(self) -> np.ndarray:
        if self.grid is None:
            raise ValueError("this needs a grid; the Density holds samples alone")
        return self.grid

    def value(self, fractional: Any) -> np.ndarray:
        """The density (Å⁻³) at fractional points, by periodic trilinear interpolation."""
        grid = self._need_grid()
        sizes = np.asarray(grid.shape)
        index = (np.asarray(fractional, dtype=float) - self.origin_fractional) * sizes
        low = np.floor(index)
        t = index - low
        low = low.astype(np.int64) % sizes
        high = (low + 1) % sizes
        out = np.zeros(len(index))
        for corner in range(8):
            pick = [(corner >> axis) & 1 for axis in range(3)]
            at = tuple(np.where(pick[axis], high[:, axis], low[:, axis]) for axis in range(3))
            weight = np.prod([np.where(pick[axis], t[:, axis], 1 - t[:, axis]) for axis in range(3)], axis=0)
            out += weight * grid[at]
        return out

    def _corners(self, grid: np.ndarray | None = None) -> list[np.ndarray]:
        """``grid`` (the density by default) rolled so each voxel's eight corners stand at its low index, corner bit
        ``axis`` for +1."""
        grid = self._need_grid() if grid is None else grid
        return [np.roll(grid, [-((corner >> axis) & 1) for axis in range(3)], axis=(0, 1, 2)) for corner in range(8)]

    def enclosed(self, levels: Sequence[float], cuts: int = QUADRATURE_CUTS) -> list[float]:
        """The probability where the density is at least each value, by midpoint quadrature, ``cuts``³ per voxel."""
        corners = self._corners()
        totals = np.zeros(len(levels))
        middles = (np.arange(cuts) + 0.5) / cuts
        for ta in middles:
            for tb in middles:
                for tc in middles:
                    t = (ta, tb, tc)
                    values = sum(
                        np.prod([t[axis] if (corner >> axis) & 1 else 1 - t[axis] for axis in range(3)]) * corners[corner]
                        for corner in range(8)
                    )
                    for at, level in enumerate(levels):
                        totals[at] += values[values >= level].sum()
        return list(totals * self.volume / (corners[0].size * cuts**3))

    # -- the cloud -------------------------------------------------------------------------------------------------

    def cloud(self, *, source: str | None = None, density: int | None = None, scale: str = "linear",
              seed: int = 0) -> tuple[np.ndarray, str]:
        """Fractional dots in ``[0, 1)³`` and their source (``volume-cloud.md``): ``density`` dots, their number per
        volume following the density (``scale="linear"``) or its logarithm over ``LOG_DECADES`` (``"log"``)."""
        source = source or ("grid" if self.grid is not None else "samples")
        if scale not in ("linear", "log"):
            raise ValueError(f"scale is 'linear' or 'log', not {scale!r}")
        rng = np.random.default_rng(seed)
        if source == "samples":
            if self.samples is None:
                raise ValueError("source='samples' needs samples; this Density holds a grid alone")
            if scale == "log":
                raise ValueError("scale='log' weighs a grid; raw samples are observations, so they take scale='linear'")
            if density is None:
                return self.samples.copy(), "samples"
            if not 0 < density <= len(self.samples):
                raise ValueError(f"density={density} of {len(self.samples)} samples: raw samples are never up-sampled")
            return self.samples[np.sort(rng.choice(len(self.samples), density, replace=False))], "samples"
        if source != "grid":
            raise ValueError(f"source is 'samples' or 'grid', not {source!r}")
        weight = self._need_grid() if scale == "linear" else log_weight(self._need_grid())
        dots = self._grid_cloud(GRID_CLOUD_COUNT if density is None else int(density), rng, weight)
        return dots, "samples from smoothed density" + (", log scale" if scale == "log" else "")

    def _grid_cloud(self, count: int, rng: np.random.Generator, grid: np.ndarray) -> np.ndarray:
        """``count`` fractional dots from the trilinear interpolant of ``grid`` (the density, or a weight of it)."""
        if count <= 0:
            raise ValueError(f"density must be a positive number of dots, not {count}")
        sizes = np.asarray(grid.shape)
        corners = np.stack([corner.ravel() for corner in self._corners(grid)], axis=1)
        mass = voxel_mass(corners)
        voxels = rng.choice(len(mass), size=count, p=mass / mass.sum())
        tops = corners[voxels].max(axis=1)
        low = np.stack(np.unravel_index(voxels, grid.shape), axis=1)
        jitter = np.empty((count, 3))
        waiting = np.arange(count)
        while waiting.size:
            proposed = rng.random((waiting.size, 3))
            weights = [np.prod([proposed[:, axis] if (corner >> axis) & 1 else 1 - proposed[:, axis] for axis in range(3)], axis=0)
                       for corner in range(8)]
            values = sum(weight * corners[voxels[waiting], corner] for corner, weight in enumerate(weights))
            kept = accepted(rng.random(waiting.size), tops[waiting], values)
            jitter[waiting[kept]] = proposed[kept]
            waiting = waiting[~kept]
        return wrapped(self.origin_fractional + (low + jitter) / sizes)

    # -- surfaces --------------------------------------------------------------------------------------------------

    def surface(self, fraction: float) -> tuple[np.ndarray, np.ndarray]:
        """Triangles of the surface at ``fraction`` of the peak: fractional corners ``(T, 3, 3)`` in ``[0, 1)³``
        and cartesian unit normals ``(T, 3, 3)``."""
        measure = _skimage_measure()
        grid = self._need_grid()
        sizes = np.asarray(grid.shape, dtype=float)
        padded = periodic_padding(grid)
        level = fraction * self.peak
        if not grid.min() < level < grid.max():
            return np.zeros((0, 3, 3)), np.zeros((0, 3, 3))
        vertices, faces, normals, _ = measure.marching_cubes(padded, level, allow_degenerate=False)
        normals = normals_to_cartesian(normals, np.diag(1 / sizes) @ self.matrix)
        normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-300)
        corners = (np.mod(self.origin_fractional, 1.0) + vertices / sizes)[faces]
        corners, normals = clipped_into_cell(corners, normals[faces])
        edges = (corners[:, 1:] - corners[:, :1]) @ self.matrix
        kept = np.linalg.norm(np.cross(edges[:, 0], edges[:, 1]), axis=1) > 1e-12
        return corners[kept], normals[kept]

    def surfaces(self, levels: Sequence[float] = DEFAULT_LEVELS) -> list[dict[str, Any]]:
        values = [fraction * self.peak for fraction in levels]
        enclosed = self.enclosed(values)
        out = []
        for fraction, value, share in zip(levels, values, enclosed):
            corners, normals = self.surface(fraction)
            out.append({"fraction": float(fraction), "value": value, "enclosed": share,
                        "positions": (corners.reshape(-1, 3) @ self.matrix), "normals": normals.reshape(-1, 3)})
        return out

    # -- the contour section ---------------------------------------------------------------------------------------

    def maximum(self) -> np.ndarray:
        """The fractional point of the grid's global maximum; equal maxima resolve to the lowest flat index."""
        grid = self._need_grid()
        index = np.asarray(np.unravel_index(int(np.argmax(grid)), grid.shape), dtype=float)
        return wrapped(self.origin_fractional + index / np.asarray(grid.shape))

    def section(self, plane: dict[str, Any] | None = None, levels: Sequence[float] = DEFAULT_LEVELS,
                refine: int = SECTION_REFINE) -> dict[str, Any]:
        """The density on a lattice plane and its contour lines (``figure/density-contours.md``)."""
        measure = _skimage_measure()
        plane = dict(plane or {})
        unknown = set(plane) - {"hkl", "through"}
        if unknown:
            raise ValueError(f"plane takes hkl and through, not {', '.join(sorted(unknown))}")
        hkl = np.asarray(plane.get("hkl", (0, 0, 1)), dtype=float)
        if hkl.shape != (3,) or not np.any(hkl):
            raise ValueError(f"plane hkl must be three integers, not all zero; not {plane.get('hkl')!r}")
        through = plane.get("through", "maximum")
        if isinstance(through, str):
            if through != "maximum":
                raise ValueError(f"plane through is 'maximum' or a fractional point, not {through!r}")
            point_fractional = self.maximum()
        else:
            point_fractional = np.asarray(through, dtype=float)
            if point_fractional.shape != (3,) or not np.isfinite(point_fractional).all():
                raise ValueError("plane through must be 3 fractional coordinates")
        point = point_fractional @ self.matrix
        normal = hkl @ self.inverse.T
        normal /= np.linalg.norm(normal)
        first = next(vector for vector in self.matrix if np.linalg.norm(np.cross(vector, normal)) > 1e-6 * np.linalg.norm(vector))
        e1 = first - (first @ normal) * normal
        e1 /= np.linalg.norm(e1)
        e2 = np.cross(normal, e1)
        polygon = plane_polygon(self.matrix, normal, point)
        if len(polygon) < 3:
            raise ValueError("the plane does not cross the cell")
        flat = np.stack([(polygon - point) @ e1, (polygon - point) @ e2], axis=1)
        step = min(np.linalg.norm(self.matrix, axis=1) / np.asarray(self._need_grid().shape)) / refine
        s = np.arange(flat[:, 0].min(), flat[:, 0].max() + step, step)
        t = np.arange(flat[:, 1].min(), flat[:, 1].max() + step, step)
        ss, tt = np.meshgrid(s, t, indexing="ij")
        cartesian = point + ss[..., None] * e1 + tt[..., None] * e2
        values = self.value((cartesian.reshape(-1, 3) @ self.inverse)).reshape(ss.shape)
        lines = []
        for fraction in levels:
            level = fraction * self.peak
            segments = []
            for path in measure.find_contours(values, level):
                path = self._on_level(path, level, point, s[0], t[0], step, e1, e2)
                at = point + (s[0] + path[:, :1] * step) * e1 + (t[0] + path[:, 1:] * step) * e2
                segments.append(np.stack([at[:-1], at[1:]], axis=1))
            joined = np.concatenate(segments) if segments else np.zeros((0, 2, 3))
            inside = clipped_segments(joined @ self.inverse)
            vertices = inside.reshape(-1, 3)
            vertices = vertices[~(np.abs(vertices - np.round(vertices)) < 1e-9).any(axis=1)]
            residual = float(np.abs(self.value(vertices) - level).max() / level) if len(vertices) else 0.0
            lines.append({"fraction": float(fraction), "value": level, "segments": inside @ self.matrix, "residual": residual})
        return {"hkl": [int(round(value)) for value in hkl], "point": point, "normal": normal, "e1": e1, "e2": e2,
                "polygon": polygon, "flat": flat, "s": s, "t": t, "values": values, "lines": lines, "step": step}

    def _on_level(self, path: np.ndarray, level: float, point: np.ndarray, s0: float, t0: float, step: float,
                  e1: np.ndarray, e2: np.ndarray) -> np.ndarray:
        """Each marching-squares vertex moved along its sample edge to where the trilinear field equals ``level``."""
        along_t = np.abs(path[:, 0] - np.round(path[:, 0])) < 1e-9
        fixed = np.where(along_t, np.round(path[:, 0]), np.round(path[:, 1]))
        low = np.floor(np.where(along_t, path[:, 1], path[:, 0]))
        low = np.minimum(low, np.where(along_t, path[:, 1], path[:, 0]))
        lo, hi = low.copy(), low + 1.0

        def field(moving: np.ndarray) -> np.ndarray:
            i = np.where(along_t, fixed, moving)
            j = np.where(along_t, moving, fixed)
            at = point + (s0 + i[:, None] * step) * e1 + (t0 + j[:, None] * step) * e2
            return self.value(at @ self.inverse) - level

        rising = field(hi) > field(lo)
        for _ in range(40):
            middle = (lo + hi) / 2
            above = field(middle) > 0
            go_low = above == rising
            hi = np.where(go_low, middle, hi)
            lo = np.where(go_low, lo, middle)
        moved = (lo + hi) / 2
        return np.stack([np.where(along_t, fixed, moved), np.where(along_t, moved, fixed)], axis=1)


# -- the rules the checks hold, one function each so a negative control can break one (tests/test_volume_controls.py) --


def log_weight(grid: np.ndarray) -> np.ndarray:
    """``max(0, log10(rho / peak) + LOG_DECADES) / LOG_DECADES``: 1 at the peak, 0 at a thousandth of it and below."""
    with np.errstate(divide="ignore"):
        return np.clip(np.log10(grid / grid.max()) + LOG_DECADES, 0, None) / LOG_DECADES


def voxel_mass(corners: np.ndarray) -> np.ndarray:
    """A voxel's share of the trilinear field: the mean of its eight corners (all voxels have one volume)."""
    return corners.mean(axis=1)


def accepted(uniform: np.ndarray, tops: np.ndarray, values: np.ndarray) -> np.ndarray:
    """A proposal kept with probability ``rho(point) / max(corners)``."""
    return uniform * tops < values


def periodic_padding(grid: np.ndarray) -> np.ndarray:
    """The grid with its own first plane after its last on each axis, so extraction crosses the cell's faces."""
    return np.pad(grid, [(0, 1)] * 3, mode="wrap")


def normals_to_cartesian(normals: np.ndarray, to_cartesian: np.ndarray) -> np.ndarray:
    """Gradient normals carried from grid-index space by the inverse transpose of the map to cartesian."""
    return normals @ np.linalg.inv(to_cartesian).T


# -- geometry clipped at the cell's faces ---------------------------------------------------------------------------


def split_triangles(corners: np.ndarray, extra: np.ndarray, signed: np.ndarray) -> tuple[tuple[np.ndarray, np.ndarray], tuple[np.ndarray, np.ndarray]]:
    """Triangles cut where ``signed`` (per corner, ``(T, 3)``) changes sign: (corners, extra) at or above zero, below.

    ``extra`` (per corner, ``(T, 3, k)``) is interpolated along the cut edges with the corners. A triangle cut in two
    is one triangle on its lone corner's side and two on the other, each in the original winding.
    """
    side = signed >= 0
    count = side.sum(axis=1)
    above = count == 3
    below = count == 0
    mixed = ~(above | below)
    out_above = [corners[above]], [extra[above]]
    out_below = [corners[below]], [extra[below]]
    if mixed.any():
        c, e, s, n = corners[mixed], extra[mixed], signed[mixed], count[mixed]
        lone = np.where(n == 1, np.argmax(side[mixed], axis=1), np.argmin(side[mixed], axis=1))
        order = (lone[:, None] + np.arange(3)) % 3
        rows = np.arange(len(c))[:, None]
        c, e, s = c[rows, order], e[rows, order], s[rows, order]
        a, b, d = c[:, 0], c[:, 1], c[:, 2]
        ea, eb, ed = e[:, 0], e[:, 1], e[:, 2]
        tp = (s[:, 0] / (s[:, 0] - s[:, 1]))[:, None]
        tq = (s[:, 0] / (s[:, 0] - s[:, 2]))[:, None]
        p, q = a + (b - a) * tp, a + (d - a) * tq
        ep, eq = ea + (eb - ea) * tp, ea + (ed - ea) * tq
        lone_tri, lone_extra = np.stack([a, p, q], 1), np.stack([ea, ep, eq], 1)
        quad = np.concatenate([np.stack([p, b, d], 1), np.stack([p, d, q], 1)])
        quad_extra = np.concatenate([np.stack([ep, eb, ed], 1), np.stack([ep, ed, eq], 1)])
        lone_up = n == 1
        out_above[0].extend([lone_tri[lone_up], quad[np.tile(~lone_up, 2)]])
        out_above[1].extend([lone_extra[lone_up], quad_extra[np.tile(~lone_up, 2)]])
        out_below[0].extend([lone_tri[~lone_up], quad[np.tile(lone_up, 2)]])
        out_below[1].extend([lone_extra[~lone_up], quad_extra[np.tile(lone_up, 2)]])
    join = lambda parts: (np.concatenate(parts[0]), np.concatenate(parts[1]))  # noqa: E731
    return join(out_above), join(out_below)


def clipped_into_cell(corners: np.ndarray, extra: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Fractional triangles cut at the cell's faces, every piece outside translated back into ``[0, 1)³``."""
    for axis in range(3):
        for at, shift in ((1.0, -1.0), (0.0, 1.0)):
            (up, up_extra), (down, down_extra) = split_triangles(corners, extra, corners[..., axis] - at)
            moved, moved_extra, kept, kept_extra = (up, up_extra, down, down_extra) if shift < 0 else (down, down_extra, up, up_extra)
            moved = moved.copy()
            moved[..., axis] += shift
            corners, extra = np.concatenate([kept, moved]), np.concatenate([kept_extra, moved_extra])
    return corners, extra


def clipped_segments(segments: np.ndarray) -> np.ndarray:
    """Fractional segments ``(S, 2, 3)`` cut to the closed cell ``[0, 1]³`` (Liang-Barsky); outside parts dropped."""
    if not len(segments):
        return segments.reshape(0, 2, 3)
    start, delta = segments[:, 0], segments[:, 1] - segments[:, 0]
    low, high = np.zeros(len(segments)), np.ones(len(segments))
    for axis in range(3):
        for bound, sign in ((0.0, -1.0), (1.0, 1.0)):
            p = sign * delta[:, axis]
            q = sign * (bound - start[:, axis])
            with np.errstate(divide="ignore", invalid="ignore"):
                r = q / p
            entering = p < 0
            leaving = p > 0
            parallel_out = (p == 0) & (q < 0)
            low = np.where(entering, np.maximum(low, r), low)
            high = np.where(leaving, np.minimum(high, r), high)
            high = np.where(parallel_out, -1.0, high)
    keep = high > low
    return np.stack([start + low[:, None] * delta, start + high[:, None] * delta], axis=1)[keep]


def plane_polygon(matrix: np.ndarray, normal: np.ndarray, point: np.ndarray) -> np.ndarray:
    """Where the plane through ``point`` with ``normal`` crosses the cell's twelve edges, ordered round the plane."""
    corners = np.array([[x, y, z] for x in (0, 1) for y in (0, 1) for z in (0, 1)], dtype=float) @ matrix
    distance = (corners - point) @ normal
    found = []
    for i in range(8):
        for j in range(i + 1, 8):
            if bin(i ^ j).count("1") != 1:
                continue
            a, b = distance[i], distance[j]
            if a == 0:
                found.append(corners[i])
            if (a < 0 < b) or (b < 0 < a):
                found.append(corners[i] + (corners[j] - corners[i]) * a / (a - b))
    if not found:
        return np.zeros((0, 3))
    points = np.unique(np.round(np.asarray(found), 9), axis=0)
    centre = points.mean(axis=0)
    e1 = points[0] - centre
    if np.linalg.norm(e1) == 0:
        return points
    e1 /= np.linalg.norm(e1)
    e2 = np.cross(normal, e1)
    angles = np.arctan2((points - centre) @ e2, (points - centre) @ e1)
    return points[np.argsort(angles)]
