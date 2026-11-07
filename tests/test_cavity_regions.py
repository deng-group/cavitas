"""Cavity maxima grouped into cavities, one mark each, and cavities as regions (spec/rendering/cavities.md)."""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

from cavitas.cavity import regions

DATA = Path(__file__).resolve().parent / "data"


@dataclass(frozen=True)
class Maximum:
    fractional_coords: tuple[float, float, float]
    free_radius: float
    label: str


def _open_cell() -> Structure:
    return Structure(Lattice.cubic(30.0), ["Ar"], [[0.0, 0.0, 0.0]])


def _network(tops, pairs, windows, orbits=None):
    from cavitas.cavity.network import WatershedNetwork

    return WatershedNetwork(np.zeros((len(tops), 3)), np.array(tops), np.array(pairs), np.array(windows),
                            np.zeros((len(pairs), 3)), np.zeros((len(pairs), 3), int), np.eye(3), orbits)


def test_two_maxima_in_open_space_are_one_cavity():
    maxima = [Maximum((0.45, 0.5, 0.5), 3.0, "A1"), Maximum((0.52, 0.5, 0.5), 2.9, "B1")]
    assert regions.cavity_groups(_open_cell(), maxima) == [0, 0]
    assert [m.label for m in regions.one_per_cavity(_open_cell(), maxima)] == ["A1"]


def test_a_window_narrower_by_more_than_the_threshold_keeps_two():
    """Use continuous saddle heights rather than the retired straight-segment mock."""
    from cavitas.cavity.network import merge_network

    graph = _network([3., 2.9], [[0, 1]], [2.4])
    assert len(set(merge_network(graph, .3))) == 2
    graph.windows[:] = 2.6
    assert len(set(merge_network(graph, .3))) == 1


def test_symmetry_orbit_merges_are_unanimous():
    """A shallow middle maximum joins both equivalent windows in one decision.

    The old segment heuristic left it apart from both; the accepted network rule
    joins the complete orbit, or none when any window exceeds the narrowing.
    """
    from cavitas.cavity.network import merge_network

    graph = _network([3., 1., 3.], [[0, 1], [1, 2]], [.8, .8], np.array([0, 0]))
    assert len(set(merge_network(graph, .3))) == 1
    graph.windows[1] = .5
    assert len(set(merge_network(graph, .3))) == 3


@pytest.fixture(scope="module")
def framework():
    from cavitas import find_cavities

    structure = Structure.from_file(DATA / "Al_0co2_empty.cif")
    return structure, find_cavities(structure, top_k=None)


@pytest.mark.heavy
def test_grouping_ignores_atom_order_and_a_translation(framework):
    structure, cavities = framework
    from cavitas import find_cavities

    def leads(host):
        found = find_cavities(host, top_k=None)
        return sorted(round(c.free_radius, 3) for c in regions.one_per_cavity(host, found))

    shuffled = Structure.from_sites([structure[i] for i in np.random.default_rng(0).permutation(len(structure))])
    moved = structure.copy()
    moved.translate_sites(list(range(len(moved))), [0.137, 0.271, 0.059], frac_coords=True)
    reference = leads(structure)
    assert 0 < len(reference) <= len(cavities)
    assert leads(shuffled) == reference
    assert leads(moved) == reference


@pytest.mark.heavy
def test_symmetry_equivalent_maxima_are_grouped_alike(framework):
    structure, cavities = framework
    kept = Counter(c.label.rstrip("0123456789") for c in regions.one_per_cavity(structure, cavities))
    every = Counter(c.label.rstrip("0123456789") for c in cavities)
    for family, count in kept.items():
        assert every[family] % count == 0, (family, count, every[family])


@pytest.mark.heavy
def test_regions_hold_the_probe_reachable_space_of_each_cavity(framework):
    structure, cavities = framework
    found = regions.find_regions(structure, cavities, probe=0.3)
    groups = regions.cavity_groups(structure, cavities)
    assert len(found.regions) == len(set(groups))
    assert all(r.volume > 0 for r in found.regions)
    assert set(found.region_at([c.fractional_coords for c in cavities]).tolist()) == {g + 1 for g in groups}
    for family in {r.label.rstrip("0123456789") for r in found.regions}:
        volumes = [r.volume for r in found.regions if r.label.rstrip("0123456789") == family]
        assert max(volumes) / min(volumes) <= 1.02


def test_a_frame_names_its_regions_by_the_track_labels_of_their_largest_spheres():
    from types import SimpleNamespace

    from cavitas.studio.cavity_track import _frame_regions

    tracked = [SimpleNamespace(label="A1"), SimpleNamespace(label="N1")]
    grid = {"dtype": "u8", "shape": [8], "chunks": [""], "grid": [2, 2, 2]}
    assert _frame_regions(([], grid, [1, 0, None], []), tracked) == {"grid": grid, "labels": ["N1", "A1", None]}
    assert _frame_regions(([], None, [], []), tracked) is None


def _region_block(values):
    from cavitas.studio.codec_blocks import _block

    array = np.asarray(values, dtype=np.uint8)
    return _block(array.reshape(-1), "u8", (array.size,)) | {"grid": list(array.shape)}


def test_a_genuine_merge_gets_a_new_name_and_keeps_its_region():
    """The merged channel is one new cavity; its region is never cut along old names."""
    from types import SimpleNamespace

    from cavitas.cavity.tracking import Sphere, TrackingPolicy
    from cavitas.studio.cavity_track import _followed
    from cavitas.studio.codec_blocks import _values

    structure = Structure(Lattice.orthorhombic(6.0, 2.0, 2.0), ["Ar"], [[0.0, 0.0, 0.0]])
    reference = np.zeros((6, 2, 2), dtype=int)
    reference[0:2], reference[2:4] = 1, 2
    frame = np.zeros((6, 2, 2), dtype=int)
    frame[0:4], frame[5] = 1, 2
    cavity = lambda label, x, r: SimpleNamespace(  # noqa: E731
        label=label, fractional_coords=(x / 6.0, 0.25, 0.25), cartesian_coords=(x, 0.5, 0.5), free_radius=r)
    leads = [cavity("A1", 0.5, 1.0), cavity("B1", 2.5, 0.8)]
    spheres = {
        0: ([], _region_block(reference), [0, 1], [Sphere((0.5, 0.5, 0.5), 1.0), Sphere((2.5, 0.5, 0.5), 0.8)]),
        1: ([], _region_block(frame), [0, None], [Sphere((1.5, 0.5, 0.5), 1.1)]),
    }
    own = {"grid": spheres[0][1], "regions": [{"label": "A1"}, {"label": "B1"}]}
    result, regions = _followed(spheres, 0, 2, own, leads, leads, structure, (), TrackingPolicy())
    merged = [c for c in result.frames[1] if c.event == "merged"]
    assert len(merged) == 1
    assert merged[0].source == ("A1", "B1")
    assert merged[0].label not in ("A1", "B1")
    born = [c for c in result.frames[1] if c.event == "born"]
    assert len(born) == 1 and born[0].label != merged[0].label
    labels = regions[1]["labels"]
    cut = _values(regions[1]["grid"], (24,)).reshape(6, 2, 2)
    assert [labels[value - 1] if value else None for value in cut[:, 0, 0]] == [merged[0].label] * 4 + [None, born[0].label]


def _follow(frames, event_frames):
    """Track ``frames`` (each a 6 x 2 x 2 region grid) from frame 0, whose regions are A1 and B1."""
    from types import SimpleNamespace

    from cavitas.cavity.tracking import Sphere, TrackingPolicy
    from cavitas.studio.cavity_track import _followed

    structure = Structure(Lattice.orthorhombic(6.0, 2.0, 2.0), ["Ar"], [[0.0, 0.0, 0.0]])
    cavity = lambda label, x, r: SimpleNamespace(  # noqa: E731
        label=label, fractional_coords=(x / 6.0, 0.25, 0.25), cartesian_coords=(x, 0.5, 0.5), free_radius=r)
    leads = [cavity("A1", 0.5, 1.0), cavity("B1", 3.5, 0.8)]
    spheres = {index: ([], _region_block(grid), [], [Sphere((0.5, 0.5, 0.5), 1.0), Sphere((3.5, 0.5, 0.5), 0.8),
                                                     Sphere((5.5, 0.5, 0.5), 0.6)])
               for index, grid in enumerate(frames)}
    own = {"grid": spheres[0][1], "regions": [{"label": "A1"}, {"label": "B1"}]}
    result, regions = _followed(spheres, 0, len(frames), own, leads, leads, structure, (),
                                TrackingPolicy(event_frames=event_frames))
    return [sorted((c.label, c.event) for c in frame) for frame in result.frames], regions


def _grid(*runs):
    """A 6 x 2 x 2 grid from (value, start, end) runs along x."""
    grid = np.zeros((6, 2, 2), dtype=int)
    for value, start, end in runs:
        grid[start:end] = value
    return grid


def test_a_cavity_keeps_its_name_while_it_lasts():
    frames = [_grid((1, 0, 2), (2, 3, 6))] * 3
    named, regions = _follow(frames, 2)
    assert named == [[("A1", "carried"), ("B1", "carried")]] * 3
    assert regions[2]["labels"] == ["A1", "B1"]


def test_a_split_that_is_undone_within_the_window_changes_no_name():
    whole, split = _grid((1, 0, 2), (2, 3, 6)), _grid((1, 0, 2), (2, 3, 4), (3, 5, 6))
    named, regions = _follow([whole, split, whole, whole], 3)
    assert all(frame == [("A1", "carried"), ("B1", "carried")] for frame in named)
    assert regions[1]["labels"] == ["A1", "B1", "B1"]


def test_a_split_that_lasts_ends_the_cavity_and_both_pieces_are_new():
    whole, split = _grid((1, 0, 2), (2, 3, 6)), _grid((1, 0, 2), (2, 3, 4), (3, 5, 6))
    named, _regions = _follow([whole, split, split, split], 2)
    assert named[0] == [("A1", "carried"), ("B1", "carried")]
    after = dict(named[1])
    assert "B1" not in after and after["A1"] == "carried"
    assert sorted(event for label, event in named[1] if label != "A1") == ["split", "split"]
    assert named[3] == sorted((label, "carried") for label, _event in named[1])


def test_a_region_that_moved_off_its_last_place_keeps_its_name_within_reach():
    frames = [_grid((1, 0, 1), (2, 3, 4)), _grid((1, 1, 2), (2, 3, 4))]
    named, _ = _follow(frames, 2)
    assert named[1] == [("A1", "carried"), ("B1", "carried")]

