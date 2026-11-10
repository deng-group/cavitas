"""Negative controls (plan 020, step 5): each breaks one rule of `cavitas/volume.py` and its check must fail."""

from __future__ import annotations

import numpy as np
import pytest

import cavitas.volume as volume
import cavitas.field_surface as reference
from test_volume import (
    TRICLINIC,
    Density,
    check_dots_per_voxel,
    check_dots_within_voxels,
    check_normals,
    check_on_level_inside_and_whole,
    coarse_field,
    gaussian,
)

pytestmark = pytest.mark.heavy


def straddling_and_inside():
    return (Density(gaussian(centre=(0.02, 0.5, 0.5)), cell=TRICLINIC),
            Density(gaussian(centre=(0.5, 0.5, 0.5)), cell=TRICLINIC))


def test_without_periodic_reads_the_straddling_surface_is_not_whole(monkeypatch):
    extract = reference.extract_surface
    def omit_seam(*args, **kwargs):
        mesh = extract(*args, **kwargs)
        keep = (mesh["fractional"] <= 1).all(axis=(1, 2))
        return {key: value[keep] for key, value in mesh.items()}
    monkeypatch.setattr(reference, "extract_surface", omit_seam)
    with pytest.raises(AssertionError):
        check_on_level_inside_and_whole(*straddling_and_inside())


def test_with_transposed_axes_the_vertices_leave_their_level(monkeypatch):
    extract = reference.extract_surface
    monkeypatch.setattr(reference, "extract_surface", lambda values, shape, *args, **kw: extract(values.transpose(2, 1, 0), shape, *args, **kw))
    with pytest.raises((AssertionError, ValueError, IndexError)):
        check_on_level_inside_and_whole(*straddling_and_inside())


def test_without_the_triclinic_transform_the_normals_leave_the_sheet(monkeypatch):
    extract = reference.extract_surface
    def wrong_normals(values, shape, cell, *args, **kwargs):
        mesh = extract(values, shape, cell, *args, **kwargs)
        wrong = extract(values, shape, np.eye(3), *args, **kwargs)
        mesh["normals"] = wrong["normals"]
        return mesh
    monkeypatch.setattr(reference, "extract_surface", wrong_normals)
    with pytest.raises(AssertionError):
        check_normals(Density(gaussian(centre=(0.5, 0.5, 0.5), sigma=0.8), cell=TRICLINIC))


def test_uniform_jitter_in_a_voxel_misses_the_tetrahedron_field_inside_it(monkeypatch):
    monkeypatch.setattr(volume, "accepted", lambda uniform, tops, values: np.ones(len(uniform), bool))
    with pytest.raises(AssertionError):
        check_dots_within_voxels(Density(gaussian(shape=(8, 8, 8), sigma=1.2), cell=TRICLINIC))


def test_nearest_point_accumulation_misses_each_voxel_probability(monkeypatch):
    monkeypatch.setattr(volume, "voxel_mass", lambda corners: corners[:, 0])
    with pytest.raises(AssertionError):
        check_dots_per_voxel(coarse_field())
