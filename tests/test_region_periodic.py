"""Small periodicity regressions; scientific search settings and partitions are unchanged."""
import numpy as np
import pytest
from cavitas.cavity.regions import RegionMap
from cavitas.volume import Density


@pytest.mark.parametrize("matrix", [np.diag([3., 4., 5.]), np.array([[3., 0., 0.], [.7, 4., 0.], [-.5, .8, 5.]])])
def test_region_queries_at_faces_edges_and_corners_are_lattice_periodic(matrix):
    labels = (np.arange(7*6*5).reshape(7, 6, 5) % 3).astype(np.int32)
    field = RegionMap(labels, matrix, (), .3)
    points = np.array([[0., .27, .61], [0., 0., .37], [0., 0., 0.], [1., .2, 1.], [-.001, .7, .3]])
    # Query through Cartesian space as callers using triclinic structures do.
    expected = field.region_at(points)
    for shift in np.array([[1, 0, 0], [0, -2, 0], [0, 0, 3], [-1, 2, -3]]):
        actual = field.region_at(((points+shift) @ matrix) @ np.linalg.inv(matrix))
        # Exact zeros can round infinitesimally negative in a Cartesian round trip; use binary-exact fractions there.
        assert np.array_equal(field.region_at(points+shift), expected)
        non_faces = (np.abs(points-np.rint(points)) > 1e-12).all(axis=1)
        assert np.array_equal(actual[non_faces], expected[non_faces])


def test_triangular_cpu_mesh_crossing_a_face_has_matching_boundary_segments():
    # The volume exporter already extracts triangles using a wrapped ghost plane. Guard that behaviour.
    shape = (12, 10, 8)
    x, y, z = np.meshgrid(*(np.arange(n)/n for n in shape), indexing="ij")
    delta = np.minimum(x, 1-x)
    grid = np.exp(-40*(delta**2+(y-.5)**2+(z-.5)**2))
    matrix = np.array([[3., 0., 0.], [.7, 4., 0.], [-.5, .8, 5.]])
    corners, _ = Density(grid, cell=matrix).surface(.4)
    sides = []
    for face in (0., 1.):
        edges = []
        for triangle in corners:
            for a, b in ((0, 1), (1, 2), (2, 0)):
                if np.all(np.abs(triangle[[a, b], 0]-face) < 1e-6):
                    edges.append(tuple(sorted(tuple(np.round(p, 5)) for p in triangle[[a, b], 1:])))
        sides.append(sorted(set(edges)))
    assert len(sides[0]) > 4
    assert sides[0] == sides[1]


@pytest.mark.parametrize("matrix", [np.diag([3., 4., 5.]), np.array([[3., 0., 0.], [.7, 4., 0.], [-.5, .8, 5.]])])
def test_calculated_clearance_uses_periodic_images_at_faces_and_corners(matrix):
    from pymatgen.core import Lattice, Structure
    from cavitas.cavity.network_geometry import ClearanceField
    host = Structure(Lattice(matrix), ["He"], [[.15, .23, .31]])
    field = ClearanceField(host)
    points = np.array([[0., .27, .61], [0., 0., .37], [0., 0., 0.], [1., .2, 1.], [-.001, .7, .3]])
    reference = field(points @ matrix)
    for shift in np.array([[1, 0, 0], [0, -2, 0], [0, 0, 3], [-1, 2, -3]]):
        np.testing.assert_allclose(field((points+shift) @ matrix), reference, atol=1e-12, rtol=0)


def test_basin_ascent_does_not_invent_a_maximum_at_the_cell_face(monkeypatch):
    from types import SimpleNamespace
    from cavitas.cavity import network_basins
    shape = (7, 6, 5)
    x = np.arange(shape[0])/shape[0]
    free = np.broadcast_to((10-np.minimum(x, 1-x)**2)[:, None, None], shape).copy()
    starts = []

    def identify(_field, points, _peaks):
        starts.extend(points)
        return np.zeros(len(points), dtype=int), None

    # Isolate sampled ascent; continuous refinement must be called only at x=0's plateau.
    monkeypatch.setattr(network_basins, "trace_peaks", identify)
    result = network_basins.ascent_basins(SimpleNamespace(cell=np.eye(3)), free, .5, np.array([[0., .5, .5]]), 0.)
    assert len(starts) == shape[1]*shape[2]
    np.testing.assert_allclose(np.array(starts)[:, 0], .5/shape[0])
    assert (result == 1).all()
