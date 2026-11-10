"""cavitas.Density and the volume= record (spec/rendering/volume-*.md, spec/figure/density-contours.md)."""

from __future__ import annotations

import numpy as np
import pytest

from cavitas.volume import voxel_mass, Density, clipped_into_cell, clipped_segments, split_triangles

pytestmark = pytest.mark.heavy

TRICLINIC = np.array([[10.0, 0, 0], [2.0, 9.0, 0], [1.0, 1.5, 8.0]])
SHAPE = (50, 45, 40)
SIGMA = 0.8


def gaussian(centre=(0.02, 0.5, 0.5), matrix=TRICLINIC, shape=SHAPE, sigma=SIGMA):
    fractional = np.stack(np.meshgrid(*[np.arange(n) / n for n in shape], indexing="ij"), -1)
    delta = fractional - np.asarray(centre)
    delta -= np.round(delta)
    return np.exp(-((delta @ matrix) ** 2).sum(-1) / (2 * sigma**2))


def area(corners, matrix):
    cartesian = corners @ matrix
    return 0.5 * np.linalg.norm(np.cross(cartesian[:, 1] - cartesian[:, 0], cartesian[:, 2] - cartesian[:, 0]), axis=1).sum()


def test_grid_is_normalised_to_integral_one_and_keeps_the_given_integral():
    field = Density(3 * gaussian(), cell=TRICLINIC)
    volume = abs(np.linalg.det(TRICLINIC))
    assert field.grid.mean() * volume == pytest.approx(1.0)
    assert field.integral == pytest.approx(3 * (2 * np.pi * SIGMA**2) ** 1.5, rel=1e-5)


@pytest.mark.parametrize(
    ("grid", "cell", "samples", "message"),
    [
        (np.ones((4, 4)), TRICLINIC, None, "3-D"),
        (np.ones((4, 4, 1)), TRICLINIC, None, "at least 2"),
        (-np.ones((4, 4, 4)), TRICLINIC, None, "negative"),
        (np.zeros((4, 4, 4)), TRICLINIC, None, "sums to zero"),
        (np.full((4, 4, 4), np.nan), TRICLINIC, None, "not finite"),
        (np.ones((4, 4, 4)), np.eye(2), None, "3 x 3"),
        (np.ones((4, 4, 4)), np.zeros((3, 3)), None, "enclose a volume"),
        (None, TRICLINIC, np.ones((5, 2)), "(N, 3)"),
        (None, TRICLINIC, None, "grid, samples, or both"),
    ],
)
def test_bad_input_is_refused_by_name(grid, cell, samples, message):
    with pytest.raises(ValueError, match=message.replace("(", r"\(").replace(")", r"\)")):
        Density(grid, cell=cell, samples=samples)


def test_raw_cloud_is_every_sample_once_wrapped_and_otherwise_unchanged():
    rng = np.random.default_rng(1)
    fractional = rng.random((500, 3)) * 3 - 1
    field = Density(samples=fractional @ TRICLINIC, cell=TRICLINIC)
    dots, source = field.cloud()
    assert source == "samples" and len(dots) == 500
    assert Density(np.ones((4, 4, 4)), cell=TRICLINIC, samples=fractional @ TRICLINIC).cloud(density=10)[1] == (
        "samples from smoothed density")
    assert ((dots >= 0) & (dots < 1)).all()
    shift = dots - fractional
    assert np.allclose(shift, np.round(shift), atol=1e-9)
    chosen, _ = field.cloud(density=120, seed=3)
    assert len(np.unique(chosen, axis=0)) == 120 and all((dots == row).all(1).any() for row in chosen)
    with pytest.raises(ValueError, match="never up-sampled"):
        field.cloud(density=501)


def pooled_chi2_pass(observed, expected, at_least=20):
    """Whether counts follow expectations by a chi-squared test over bins pooled to ``at_least`` expected each."""
    from scipy.stats import chi2

    order = np.argsort(expected)
    pooled, run_o, run_e = [], 0.0, 0.0
    for at in order[expected[order] > 0]:
        run_o += observed[at]
        run_e += expected[at]
        if run_e >= at_least:
            pooled.append((run_o, run_e))
            run_o = run_e = 0.0
    statistic = sum((o - e) ** 2 / e for o, e in pooled)
    return chi2.sf(statistic, len(pooled) - 1) > 1e-3


def check_dots_per_voxel(field, n=12):
    dots, source = field.cloud(source="grid", density=40_000, seed=7)
    assert source == "samples from smoothed density"
    corners = np.stack([c.ravel() for c in field._corners()], 1)
    probability = voxel_mass(corners) / voxel_mass(corners).sum()
    voxel = np.ravel_multi_index(tuple(np.floor(dots * n).astype(int).T % n), (n, n, n))
    counts = np.bincount(voxel, minlength=probability.size)
    assert counts[(corners == 0).all(1)].sum() == 0
    assert pooled_chi2_pass(counts, probability * len(dots))


def check_dots_within_voxels(field, n=8):
    """Octant masses integrate the six linear pieces, rather than evaluating the box centre.

    Freudenthal subdivision is conforming under this factor-two refinement.
    """
    dots, _ = field.cloud(source="grid", density=200_000, seed=11)
    index = dots * n
    voxel = np.floor(index).astype(int) % n
    octant = (index - np.floor(index) >= 0.5).astype(int)
    cell = np.ravel_multi_index(tuple((2 * voxel + octant).T), (2 * n,) * 3)
    counts = np.bincount(cell, minlength=(2 * n) ** 3)
    points = np.stack(np.meshgrid(*[np.arange(2 * n) / (2 * n)] * 3, indexing="ij"), -1).reshape(-1, 3)
    refined = field.value(points).reshape((2 * n,) * 3)
    corners = np.stack([c.ravel() for c in field._corners(refined)], -1)
    expected = voxel_mass(corners)
    assert pooled_chi2_pass(counts, expected / expected.sum() * len(dots))


def test_log_scale_follows_the_log_weight_and_leaves_the_far_tail_empty():
    from cavitas.volume import log_weight

    field = Density(gaussian(shape=(12, 12, 12), sigma=1.5), cell=TRICLINIC)
    dots, source = field.cloud(density=40_000, scale="log", seed=5)
    assert source == "samples from smoothed density, log scale"
    weight = log_weight(field.grid)
    corners = np.stack([c.ravel() for c in field._corners(weight)], 1)
    voxel = np.ravel_multi_index(tuple(np.floor(dots * 12).astype(int).T % 12), (12, 12, 12))
    counts = np.bincount(voxel, minlength=corners.shape[0])
    assert counts[(corners == 0).all(1)].sum() == 0 and (corners == 0).all(1).any()
    assert pooled_chi2_pass(counts, voxel_mass(corners) / voxel_mass(corners).sum() * len(dots))
    linear, _ = field.cloud(density=40_000, seed=5)
    far = lambda points: (field.value(points) < 0.05 * field.peak).mean()  # noqa: E731
    assert far(dots) > 3 * far(linear)
    with pytest.raises(ValueError, match="raw samples are observations"):
        Density(field.grid, cell=TRICLINIC, samples=np.zeros((3, 3))).cloud(source="samples", scale="log")


def coarse_field():
    grid = gaussian(shape=(12, 12, 12), sigma=1.5)
    grid[grid < 0.05 * grid.max()] = 0
    return Density(grid, cell=TRICLINIC)


def test_grid_cloud_follows_each_voxel_probability_and_leaves_empty_voxels_empty():
    check_dots_per_voxel(coarse_field())


def test_grid_cloud_follows_the_tetrahedron_field_inside_each_voxel():
    check_dots_within_voxels(Density(gaussian(shape=(8, 8, 8), sigma=1.2), cell=TRICLINIC))


def check_on_level_inside_and_whole(straddling, inside):
    for fraction in (0.1, 0.5):
        corners, _ = straddling.surface(fraction)
        assert ((corners >= 0) & (corners <= 1)).all()
        residual = np.abs(straddling.value(corners.reshape(-1, 3)) / straddling.peak - fraction)
        assert residual.max() < 1e-6
        assert area(corners, TRICLINIC) == pytest.approx(area(inside.surface(fraction)[0], TRICLINIC), rel=2e-3)


def test_surface_vertices_lie_on_their_level_inside_the_cell_whole_across_a_face():
    check_on_level_inside_and_whole(Density(gaussian(centre=(0.02, 0.5, 0.5)), cell=TRICLINIC),
                                    Density(gaussian(centre=(0.5, 0.5, 0.5)), cell=TRICLINIC))


def check_normals(field):
    corners, normals = field.surface(0.3)
    cartesian = corners @ TRICLINIC
    face = np.cross(cartesian[:, 1] - cartesian[:, 0], cartesian[:, 2] - cartesian[:, 0])
    face /= np.linalg.norm(face, axis=1, keepdims=True)
    mean = normals.mean(1) / np.linalg.norm(normals.mean(1), axis=1, keepdims=True)
    # Each simplex is planar: export now has exact flat gradient normals, not smoothed cube normals.
    assert np.abs((mean * face).sum(1)) == pytest.approx(np.ones(len(face)), abs=1e-10)


def test_normals_stay_perpendicular_to_the_sheet_in_a_sheared_cell():
    check_normals(Density(gaussian(centre=(0.5, 0.5, 0.5), sigma=0.8), cell=TRICLINIC))


def test_exact_enclosed_probability_matches_gaussian_and_accepts_legacy_cuts():
    from scipy.stats import chi2

    field = Density(gaussian(centre=(0.5, 0.5, 0.5)), cell=TRICLINIC)
    levels = [0.1 * field.peak, 0.5 * field.peak]
    # Exact simplex integration supersedes midpoint quadrature; cuts remains a compatibility argument.
    coarse, fine = field.enclosed(levels), field.enclosed(levels, cuts=8)
    assert coarse == fine
    assert coarse == pytest.approx([chi2.cdf(-2 * np.log(f), 3) for f in (0.1, 0.5)], abs=6e-3)


def test_contour_vertices_lie_on_their_level_on_a_plane_through_the_maximum():
    field = Density(gaussian(centre=(0.02, 0.5, 0.5)), cell=TRICLINIC)
    section = field.section()
    assert abs((field.maximum() @ TRICLINIC - section["point"]) @ section["normal"]) < 1e-9
    for line in section["lines"]:
        assert len(line["segments"]) > 20
        assert line["residual"] < 1e-9


def test_split_conserves_area_and_clip_keeps_everything_inside():
    rng = np.random.default_rng(2)
    corners = rng.random((300, 3, 3)) * 1.6 - 0.3
    extra = np.zeros_like(corners)
    (up, _), (down, _) = split_triangles(corners, extra, corners[..., 0] - 0.4)
    assert area(up, np.eye(3)) + area(down, np.eye(3)) == pytest.approx(area(corners, np.eye(3)))
    clipped, _ = clipped_into_cell(corners, extra)
    assert ((clipped >= -1e-12) & (clipped <= 1 + 1e-12)).all()
    assert area(clipped, np.eye(3)) == pytest.approx(area(corners, np.eye(3)))
    segments = clipped_segments(rng.random((200, 2, 3)) * 2 - 0.5)
    assert ((segments >= -1e-12) & (segments <= 1 + 1e-12)).all()


def test_volume_record_carries_every_mode_and_refuses_what_it_cannot_give():
    from cavitas.studio.volume_layer import volume_record, with_volume

    rng = np.random.default_rng(4)
    field = Density(gaussian(), cell=TRICLINIC, samples=rng.random((50, 3)) @ TRICLINIC)
    record = volume_record(field, {"levels": (0.2, 0.6), "density": 2000})
    assert record["cloud"]["source"] == "samples from smoothed density"
    assert record["cloud"]["count"] == 2000 and record["cloud"]["points"]["dtype"] == "u16"
    raw = volume_record(field, {"source": "samples"})
    assert raw["cloud"]["count"] == 50 and raw["cloud"]["points"]["shape"] == [50, 3]
    assert [s["fraction"] for s in record["surfaces"]] == [0.2, 0.6]
    assert "contours" not in record
    options = {"volume": field, "volume_style": {"mode": "cloud", "opacity": 0.5}}
    assert with_volume(options) is not None
    assert options == {"show_volume": True, "volume_mode": "cloud", "volume_opacity": 0.5}
    with pytest.raises(ValueError, match="needs a grid"):
        volume_record(Density(samples=rng.random((5, 3)), cell=TRICLINIC), {"mode": "surface"})
    with pytest.raises(ValueError, match="plane is gone"):
        volume_record(field, {"plane": {"hkl": (0, 0, 1)}})
    with pytest.raises(ValueError, match="count is now density"):
        volume_record(field, {"count": 10})
    with pytest.raises(ValueError, match="volume_style takes"):
        volume_record(field, {"colour": "#000000"})
