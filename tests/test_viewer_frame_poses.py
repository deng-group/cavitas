"""Turning a guest while a sequence is on screen.

A band is many structures behind one scene document, and only the reference
frame's guest body travels in it. So a pose typed into the panel is read against
the frame in front of it: that image's own arrangement is the guest's zero, an
angle says how far the molecule has been turned from where that image had it,
and what comes back to Python is that image rather than the reference frame.

The browser does the same arithmetic in ``web/src/lib/guests.ts``, over the same
document, and ``web/scripts/guests.test.ts`` holds it to the same properties.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Structure

from cavitas import Cavity
from cavitas.studio.structures import frame_coordinates, frame_structure, posed_frames, poses_on_frame
from cavitas.studio.trajectory import _build_trajectory

pytestmark = pytest.mark.heavy


DATA = Path(__file__).resolve().parent / "data"

#: Half a CO2 along its axis, in angstroms.
HALF_BOND = 1.17866

#: The pore the guest starts in, and the free radius it was measured at.
CENTER = (0.0, 0.5, 0.0)
FREE_RADIUS = 2.0343


def _occupied(empty, offset):
    """The empty reference with one CO2 in its pore, carried `offset` along b."""
    structure = empty.copy()
    center = np.asarray(CENTER, dtype=float) + np.asarray([0.0, offset, 0.0])
    half = HALF_BOND / float(empty.lattice.a)
    structure.append("C", center)
    structure.append("O", center + [half, 0.0, 0.0])
    structure.append("O", center - [half, 0.0, 0.0])
    return structure


@pytest.fixture(scope="module")
def band():
    """Four images of one CO2 walking out of the pore it started in."""
    empty = Structure.from_file(DATA / "Al_0co2_empty.cif")
    cavity = Cavity(
        fractional_coords=CENTER,
        cartesian_coords=tuple(empty.lattice.get_cartesian_coords(CENTER)),
        free_radius=FREE_RADIUS,
        nearest_site_index=0,
        label="A1",
    )
    viewer = _build_trajectory(
        [_occupied(empty, step * 0.05) for step in range(4)], cavities=[cavity]
    )
    return viewer


@pytest.fixture(scope="module")
def guest(band):
    guests = band.document["guests"]
    assert [entry["label"] for entry in guests] == ["A1"]
    return guests[0]


def _nothing():
    return {"A1": {"angles": [0.0, 0.0, 0.0], "shift": [0.0, 0.0, 0.0]}}


def _turned(angles=(0.0, 0.0, 90.0), shift=(0.0, 0.0, 0.0)):
    return {"A1": {"angles": list(angles), "shift": list(shift)}}


def test_a_guest_in_a_band_is_named_and_carries_its_weights(guest):
    """The control the panel edits exists, and says what the browser needs."""
    assert guest["source"] == "structure"
    assert len(guest["sites"]) == 3
    assert [round(mass) for mass in guest["masses"]] == [12, 16, 16]


def test_the_frame_on_screen_is_what_comes_back(band):
    """Not the reference frame, which is a different structure."""
    for index in range(4):
        returned = frame_structure(band.document, _nothing(), band.structure, index)
        expected = frame_coordinates(band.document, index)
        assert np.allclose([site.coords for site in returned], expected, atol=1e-5)


def test_that_frame_is_the_guest_s_zero(band):
    """An untouched pose returns the image exactly as it arrived."""
    third = frame_structure(band.document, _nothing(), band.structure, 3)
    assert np.allclose(
        [site.coords for site in third], frame_coordinates(band.document, 3), atol=1e-5
    )


def test_a_turn_is_read_against_the_frame_it_is_applied_to(band, guest):
    """The molecule turns about where *this* image holds it, not the first one."""
    sites = guest["sites"]
    for index in (0, 3):
        held = frame_coordinates(band.document, index)[sites]
        center = np.average(held, axis=0, weights=guest["masses"])
        turned = frame_structure(band.document, _turned(), band.structure, index)
        moved = np.asarray([turned[site].coords for site in sites])
        assert np.allclose(np.average(moved, axis=0, weights=guest["masses"]), center, atol=1e-4)
        assert np.allclose(
            np.linalg.norm(moved[1] - moved[0]), np.linalg.norm(held[1] - held[0]), atol=1e-4
        )


def test_typing_an_angle_twice_gives_what_typing_it_once_gives(band, guest):
    """A pose is a fresh rotation of the frame's body, never a composed one."""
    once = frame_structure(band.document, _turned((0.0, 0.0, 90.0)), band.structure, 2)
    again = frame_structure(band.document, _turned((0.0, 0.0, 90.0)), band.structure, 2)
    assert np.allclose([site.coords for site in once], [site.coords for site in again])


def test_an_offset_moves_the_body_and_leaves_the_framework_alone(band, guest):
    """The guest travels; every other site is the frame's own."""
    sites = set(guest["sites"])
    shifted = frame_structure(band.document, _turned((0.0, 0.0, 0.0), (0.5, 0.0, 0.0)), band.structure, 1)
    arrived = frame_coordinates(band.document, 1)
    for index, site in enumerate(shifted):
        if index in sites:
            assert np.allclose(site.coords, arrived[index] + [0.5, 0.0, 0.0], atol=1e-4)
        else:
            assert np.allclose(site.coords, arrived[index], atol=1e-5)


def test_a_pose_never_touches_the_structure_it_was_read_from(band):
    """The viewer's own structure is the reference frame, and it stays that way."""
    before = np.asarray([site.coords for site in band.structure])
    frame_structure(band.document, _turned(), band.structure, 3)
    assert np.allclose([site.coords for site in band.structure], before)


def test_a_frame_outside_the_sequence_is_refused_by_number(band):
    with pytest.raises(IndexError, match="frame 9 is outside this sequence of 4"):
        frame_structure(band.document, _nothing(), band.structure, 9)


def _report(frame_poses, frame=0):
    """What a panel reports: the frame on screen's poses, and every frame's own."""
    return {
        "version": 2,
        "poses": frame_poses.get(str(frame), _nothing()),
        "frame": frame,
        "framePoses": frame_poses,
    }


def test_a_pose_belongs_to_the_frame_it_was_set_on(band):
    """Frame two moved; frames nought, one and three come back as they arrived."""
    state = _report({"2": _turned((0.0, 0.0, 0.0), (0.5, 0.0, 0.0))})
    images = posed_frames(band.document, state, band.structure)
    assert len(images) == 4
    for index, image in enumerate(images):
        arrived = frame_coordinates(band.document, index)
        moved = not np.allclose([site.coords for site in image], arrived, atol=1e-5)
        assert moved == (index == 2)


def test_a_page_that_kept_one_pose_for_every_frame_is_read_that_way(band):
    """An older page reports only `poses`, which it applied everywhere."""
    old = {"version": 2, "poses": _turned(), "frame": 1}
    assert poses_on_frame(old, 3) == _turned()
    assert poses_on_frame(_report({"1": _turned()}), 3) == {}


def test_the_viewer_hands_back_any_frame_it_is_asked_for(band, monkeypatch):
    """`to_pymatgen(frame=)` and `posed_frames()` read the panel's own report."""
    state = _report({"3": _turned((0.0, 0.0, 0.0), (0.0, 0.5, 0.0))}, frame=0)
    monkeypatch.setattr(band, "panel_state", lambda: state)
    on_screen = band.to_pymatgen()
    assert np.allclose([site.coords for site in on_screen], frame_coordinates(band.document, 0), atol=1e-5)
    third = band.to_pymatgen(frame=3)
    assert not np.allclose([site.coords for site in third], frame_coordinates(band.document, 3), atol=1e-5)
    assert len(band.posed_frames()) == 4


def test_a_search_that_asks_for_a_track_follows_every_frame(band):
    """One search per frame, linked from the reference frame, and each guest's home."""
    answer = band.search_request({"track": True})
    assert answer["ok"], answer.get("error")
    track = answer["document"]["frames"]["cavityTrack"]
    assert len(track["frames"]) == 4
    assert track["reference"] == answer["document"]["frames"]["reference"]
    # One cavity, one mark: the reference frame is tracked as the cavities its spheres make up, each by its lead.
    reference_labels = [cavity["label"] for cavity in answer["document"]["cavities"] if cavity.get("lead", True)]
    assert sorted(cavity["label"] for cavity in track["frames"][track["reference"]]) == sorted(reference_labels)
    guests = [guest["label"] for guest in answer["document"]["guests"]]
    assert set(track["homes"]) == set(guests)
    assert all(len(homes) == 4 for homes in track["homes"].values())
    plain = band.search_request({})
    assert "cavityTrack" not in plain["document"]["frames"]


def test_a_frame_this_process_has_searched_is_not_searched_again(band, monkeypatch):
    """The spheres a worker sent back answer the next track of the same frames."""
    from cavitas.studio import cavity_track

    first = band.search_request({"track": True})["document"]["frames"]["cavityTrack"]
    searched = []
    each = cavity_track.search_frames
    monkeypatch.setattr(cavity_track, "search_frames", lambda search, structures, guests: searched.extend(structures) or each(search, structures, guests))
    again = _build_trajectory([_occupied(Structure.from_file(DATA / "Al_0co2_empty.cif"), step * 0.05) for step in range(4)], cavities=band.analysis)
    answer = again.search_request({"track": True})
    assert answer["ok"], answer.get("error")
    assert searched == []
    assert answer["document"]["frames"]["cavityTrack"]["frames"] == first["frames"]
