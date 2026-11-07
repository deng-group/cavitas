"""Following a cavity through the frames of a moving structure.

Each case is a handful of spheres in a 10 A cube, moved the way a deforming
framework moves a void: kept, split, merged, closed, opened, and carried across
a face of the cell, where only the minimum image says it is the same void.
"""

from __future__ import annotations

import numpy as np
import pytest

from cavitas.cavity.tracking import Sphere, TrackingPolicy, home, overlap, track

CELL = np.eye(3) * 10.0


def _labels(frame):
    return [(cavity.label, cavity.event, cavity.source) for cavity in frame]


def test_a_void_that_stays_keeps_its_label():
    frames = [[Sphere((5, 5, 5), 2.0)], [Sphere((5.3, 5, 5), 1.9)], [Sphere((5.6, 5, 5), 1.8)]]
    result = track(frames, CELL, 0, ["A1"])
    assert [_labels(frame) for frame in result.frames] == [
        [("A1", "carried", ())],
        [("A1", "carried", ("A1",))],
        [("A1", "carried", ("A1",))],
    ]


def test_a_void_that_splits_ends_and_its_pieces_are_new():
    frames = [[Sphere((5, 5, 5), 2.0)], [Sphere((5.9, 5, 5), 1.2), Sphere((4.3, 5, 5), 1.4)]]
    result = track(frames, CELL, 0, ["A1"])
    assert sorted(_labels(result.frames[1])) == [("N1", "split", ("A1",)), ("N2", "split", ("A1",))]
    assert next(cavity for cavity in result.frames[1] if cavity.label == "N1").radius == 1.4


def test_two_voids_that_merge_end_and_the_joined_void_is_new():
    frames = [[Sphere((4, 5, 5), 1.5), Sphere((6.5, 5, 5), 1.0)], [Sphere((4.8, 5, 5), 2.2)]]
    result = track(frames, CELL, 0, ["A1", "B1"])
    assert _labels(result.frames[1]) == [("N1", "merged", ("A1", "B1"))]


def test_a_void_that_closes_is_absent_and_one_that_opens_is_born():
    frames = [[Sphere((2, 2, 2), 1.5)], [Sphere((7, 7, 7), 1.5)]]
    result = track(frames, CELL, 0, ["A1"])
    assert _labels(result.frames[1]) == [("N1", "born", ())]


def test_a_void_carried_across_a_face_of_the_cell_is_the_same_void():
    frames = [[Sphere((9.7, 5, 5), 1.5)], [Sphere((0.2, 5, 5), 1.5)]]
    result = track(frames, CELL, 0, ["A1"])
    assert _labels(result.frames[1]) == [("A1", "carried", ("A1",))]


def test_the_reference_frame_keeps_its_names_in_both_directions():
    frames = [[Sphere((5.6, 5, 5), 1.8)], [Sphere((5, 5, 5), 2.0)], [Sphere((4.4, 5, 5), 1.8)]]
    result = track(frames, CELL, 1, ["A1"])
    assert [frame[0].label for frame in result.frames] == ["A1", "A1", "A1"]
    assert result.labels() == ("A1",)


def test_the_overlap_threshold_is_policy():
    frames = [[Sphere((5, 5, 5), 1.0)], [Sphere((6.5, 5, 5), 1.0)]]
    assert overlap(frames[0][0], frames[1][0], CELL) == pytest.approx(0.0859, abs=1e-3)
    strict = TrackingPolicy(link_reach=0.0)
    assert track(frames, CELL, 0, ["A1"], strict).frames[1][0].label == "N1"
    loose = TrackingPolicy(link_overlap=0.05, link_reach=0.0)
    assert track(frames, CELL, 0, ["A1"], loose).frames[1][0].label == "A1"
    assert loose.digest() != strict.digest()


def test_a_void_that_moved_further_than_it_overlaps_is_still_the_same_void_within_reach():
    frames = [[Sphere((9.6, 5, 5), 0.6), Sphere((2, 2, 2), 1.0)], [Sphere((0.8, 5, 5), 0.6), Sphere((7, 7, 7), 1.0)]]
    result = track(frames, CELL, 0, ["A1", "B1"])
    assert sorted(_labels(result.frames[1])) == [("A1", "carried", ("A1",)), ("N1", "born", ())]


def test_a_guest_lives_in_the_cavity_that_holds_its_centre():
    result = track([[Sphere((5, 5, 5), 2.0), Sphere((0.5, 1, 1), 1.0)]], CELL, 0, ["A1", "B1"])
    assert home((5.5, 5, 5), result.frames[0], CELL) == "A1"
    assert home((9.8, 1, 1), result.frames[0], CELL) == "B1"
    assert home((3, 8, 3), result.frames[0], CELL) is None


def test_a_reference_the_frames_do_not_have_is_refused():
    with pytest.raises(IndexError):
        track([[]], CELL, 2, [])
    with pytest.raises(ValueError, match="labels"):
        track([[Sphere((5, 5, 5), 1.0)]], CELL, 0, [])


def test_a_measured_overlap_links_cavities_whose_spheres_do_not_meet():
    """A low-accuracy sphere stands anywhere along a flat channel; the overlap of the two regions links it."""
    frames = [[Sphere((2, 5, 5), 1.0)], [Sphere((8, 5, 5), 1.0)]]
    assert _labels(track(frames, CELL, 0, ["A1"]).frames[1]) == [("N1", "born", ())]
    linked = track(frames, CELL, 0, ["A1"], shares=lambda before, after: np.array([[0.8]]))
    assert _labels(linked.frames[1]) == [("A1", "carried", ("A1",))]
    unmeasured = track(frames, CELL, 0, ["A1"], shares=lambda before, after: np.array([[np.nan]]))
    assert _labels(unmeasured.frames[1]) == [("N1", "born", ())]
