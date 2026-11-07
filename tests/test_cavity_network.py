"""Continuous critical points, periodic clearance, orbit merges and sampling semantics."""

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

from cavitas.cavity.network import build_network, merge_network, network_components
from cavitas.cavity.network_geometry import ClearanceField
from cavitas.cavity.network_regions import partition


def test_clearance_is_exact_in_a_skew_cell_and_uses_the_selected_table():
    from cavitas.cavity.clearance import _included_sites

    cell = [[7., 0, 0], [6., 3., 0], [-4., 2., 5.]]
    structure = Structure(cell, ["C", "H"], [[.2, .2, .2], [.6, .6, .6]])
    points = np.array([[1., 2., 3.], [6., 4., -2.], [10., 10., 10.]])
    for table in ("alvarez", "pymatgen"):
        field = ClearanceField(structure, radii=table)
        _, fractional, sizes = _included_sites(structure, (), table)
        expected = (structure.lattice.get_all_distances(points @ structure.lattice.inv_matrix, fractional)
                    - sizes).min(axis=1)
        np.testing.assert_allclose(field(points), expected, atol=1e-12)


@pytest.mark.heavy
def test_single_atom_cell_has_the_known_continuous_peak_and_winding_windows():
    structure = Structure(Lattice.cubic(8), ["C"], [[0, 0, 0]])
    field = ClearanceField(structure, radii="alvarez")
    graph = build_network(field, field.grid(.6), .2)
    assert len(graph.peaks) == 1
    np.testing.assert_allclose(graph.peaks, [[4, 4, 4]], atol=1e-7)
    np.testing.assert_allclose(graph.tops, field([[4, 4, 4]]), atol=1e-8)
    assert len(graph.windows) == 3
    _, winding = network_components(graph, .2)
    assert winding.all()


def test_running_component_tops_prevent_a_second_merge():
    from cavitas.cavity.network import WatershedNetwork

    graph = WatershedNetwork(np.zeros((3, 3)), np.array([3., 2., 2.5]), np.array([[0, 1], [1, 2]]),
                             np.array([1.8, 1.7]), np.zeros((2, 3)), np.zeros((2, 3), int), np.eye(3))
    merged, interval = merge_network(graph, .2, .4, return_interval=True)
    assert merged[0] == merged[1] != merged[2]
    assert interval == pytest.approx((.2, .8))
    assert len(set(merge_network(graph, 1.9))) == 3


@pytest.mark.heavy
def test_sampling_cannot_change_the_continuous_partition():
    structure = Structure([[7., 0, 0], [1., 6., 0], [.4, .7, 8.]], ["C", "H", "O"],
                          [[.13, .21, .07], [.67, .61, .53], [.4, .27, .69]])
    prepared = [partition(structure, .8, spacing, radii="alvarez") for spacing in (.6, .35, .25)]
    first = prepared[0]
    for found in prepared[1:]:
        np.testing.assert_allclose(found.network.peaks, first.network.peaks, atol=1e-7)
        np.testing.assert_allclose(found.network.windows, first.network.windows, atol=1e-7)
        np.testing.assert_array_equal(found.lookup, first.lookup)
    assert first.reach >= .7  # P1/approximate operations cannot decide merges.
    assert first.network.orbits is None


@pytest.mark.heavy
def test_excluded_sites_do_not_enter_the_continuous_field():
    structure = Structure(Lattice.cubic(8), ["C", "H"], [[0, 0, 0], [.5, .5, .5]])
    field = ClearanceField(structure, (1,), radii="alvarez")
    host = ClearanceField(Structure.from_sites([structure[0]]), radii="alvarez")
    points = np.array([[4, 4, 4], [2, 1, 3]])
    np.testing.assert_array_equal(field(points), host(points))


@pytest.mark.heavy
def test_a_probe_above_every_peak_has_no_reachable_region():
    structure = Structure(Lattice.cubic(8), ["C"], [[0, 0, 0]])
    found = partition(structure, 100, .6)
    assert not found.labels.any()
    assert not found.lookup.any()


@pytest.mark.heavy
def test_fine_sampling_prunes_only_certifiably_unreachable_points():
    structure = Structure(Lattice.cubic(8), ["C"], [[0, 0, 0]])
    field = ClearanceField(structure, radii="alvarez")
    full = field.grid(.25)
    bounded = field.grid(.25, minimum=2.)
    np.testing.assert_array_equal(bounded >= 2., full >= 2.)
    np.testing.assert_array_equal(bounded[full >= 2.], full[full >= 2.])
    assert field.grid_upper_bound >= float(field([[4, 4, 4]])[0])


@pytest.mark.heavy
def test_a_supplied_marker_in_a_wall_remains_a_marker_without_a_region():
    from cavitas.cavity.detection import Cavity

    structure = Structure(Lattice.cubic(10), ["C", "O"], [[.4, .5, .5], [.6, .5, .5]])
    prepared = partition(structure, .3, .6)
    marker = Cavity((.5, .5, .5), (5., 5., 5.), 2.5, 0, "A1")
    labels, groups = prepared.spheres([marker])
    assert groups == [0] and not labels.any()


@pytest.mark.heavy
def test_a_coplanar_contact_saddle_ascends_to_a_continuous_peak():
    from cavitas.cavity.detection import Cavity

    atoms = np.array([[2, 3, 0], [-2, 3, 0], [2, -3, 0], [-2, -3, 0]]) + 6
    structure = Structure(Lattice.cubic(12), ["C"] * 4, atoms, coords_are_cartesian=True)
    prepared = partition(structure, .3, .6, radii="alvarez")
    point = np.array([6., 6., 6.000001])
    marker = Cavity(tuple(point / 12), tuple(point), float(prepared.field([point])[0]), 0, "A1")
    labels, groups = prepared.spheres([marker])
    assert groups == [0] and labels.any()


@pytest.mark.heavy
def test_exact_orbits_do_not_depend_on_the_magnitude_of_the_label_tolerance():
    structure = Structure(Lattice.cubic(8), ["C"], [[0, 0, 0]])
    prepared = partition(structure, .3, .6, symprec=1.)
    assert prepared.reach == 1.
    assert prepared.operations.exact
    assert prepared.network.orbits is not None
