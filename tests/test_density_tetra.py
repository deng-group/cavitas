"""Density readouts integrate the exact surface's clipped linear simplices."""
import numpy as np
import pytest

from density_oracle import reference_integral

from cavitas.volume import Density
from cavitas.field_surface import extract_surface
from cavitas.studio.volume_layer import volume_record


@pytest.mark.parametrize("kind", ["disordered", "repeated", "constant"])
def test_readout_matches_integral_inside_reference_surface(kind):
    shape = np.array([4, 3, 3])
    grid = np.random.default_rng(21).random(tuple(shape))
    if kind == "repeated":
        grid = np.round(grid * 3)
    elif kind == "constant":
        grid[:] = 2
    cell = np.array([[4., 0, 0], [1.3, 3, 0], [-.8, .6, 5]])
    field = Density(grid, cell=cell, origin=[.2, -.1, .3])
    fractions = [.1, .27, .5, .81]
    record = volume_record(field, {"levels": fractions, "density": 8})
    results = []
    for fraction in fractions:
        level = field.peak * fraction
        integral = reference_integral(field.grid, cell, level, field.origin_fractional)
        results.append(integral)
        # The exported surface describes precisely these clipping planes, including the origin adapter.
        mesh = extract_surface(field.grid, shape, cell, level)
        points = mesh["fractional"].reshape(-1, 3) + field.origin_fractional - .5 / shape
        assert field.value(points) == pytest.approx(np.full(len(points), level), abs=1e-12)
    assert field.enclosed([f * field.peak for f in fractions]) == pytest.approx(results, abs=2e-12)
    # The UI/export threshold and samples have float32 display precision. Away from a plateau,
    # their mass agrees with the full-precision scientific field within the stated tolerance.
    assert [s["enclosed"] for s in record["surfaces"]] == pytest.approx(results, abs=2e-6)
    prepared_results = [reference_integral(field.grid.astype(np.float32), cell, surface["value"], field.origin_fractional)
                        for surface in record["surfaces"]]
    assert [s["enclosed"] for s in record["surfaces"]] == pytest.approx(prepared_results, abs=2e-12)
    # Float32 display samples retain ordinary non-plateau scientific readouts within the stated tolerance.
    display = Density(field.grid.astype(np.float32), cell=cell)
    assert display.enclosed([s["value"] for s in record["surfaces"]]) == pytest.approx(results, abs=2e-6)


def test_display_and_export_do_not_import_scikit_image(monkeypatch):
    import cavitas.volume as volume
    monkeypatch.setattr(volume, "_skimage_measure", lambda: pytest.fail("display must not need scikit-image"))
    grid = np.zeros((4, 4, 4)); grid[1, 1, 1] = 1
    record = volume_record(Density(grid, cell=np.eye(3)), {"density": 10})
    assert record["field"]["dtype"] == "f32"
    assert all(len(s["positions"]["shape"]) == 2 for s in record["surfaces"])


def test_display_threshold_rounding_at_a_plateau_matches_export_and_readout():
    from cavitas import volume_tetra
    grid = np.broadcast_to(np.array([3., 3., 1., 1.])[:, None, None], (4, 4, 4)).copy()
    field = Density(grid, cell=np.eye(3))
    fraction = (1 / 3) * (1 + 1e-10)
    record = volume_record(field, {"levels": [fraction], "density": 8})
    surface = record["surfaces"][0]
    prepared = field.grid.astype(np.float32)
    assert surface["value"] == float(prepared.min())
    assert surface["enclosed"] == pytest.approx(1, abs=1e-12)
    assert len(field.surface(fraction)[0]) == 0  # no boundary when the entire field is at/above level
    # No renormalization: integrate exactly the values carried to the card.
    corners = np.stack([c.ravel() for c in field._corners(prepared)], -1)
    assert surface["enclosed"] == pytest.approx(volume_tetra.enclosed(corners, [surface["value"]], field.volume)[0], abs=1e-12)
    # One quarter-cell plateau at density 0.5 has mass 0.125; the just-above threshold excludes it.
    assert field.enclosed([fraction * field.peak])[0] == pytest.approx(.875, abs=1e-9)
    assert reference_integral(prepared, field.matrix, surface["value"], field.origin_fractional) == pytest.approx(surface["enclosed"], abs=2e-12)
