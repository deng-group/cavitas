"""Collapsing a sequence into one still: what moves, which frames, how they read.

Most of this file is about the two decisions the caller did not make -- which
atoms count as moving, and which frames become layers -- because both of them
fail by drawing a picture that looks entirely reasonable and answers a different
question than the one asked. So each is tested on a band whose right answer is
known by construction rather than by eye.
"""

from __future__ import annotations

import numpy as np
import pytest

pytest.importorskip("pymatgen")

from pymatgen.core import Lattice, Structure  # noqa: E402

from cavitas.studio import trace  # noqa: E402
from cavitas.studio.trajectory import build_trajectory  # noqa: E402

LATTICE = Lattice.cubic(20.0)


def band(travel: dict[int, float], *, sites: int = 8, frames: int = 11) -> list[Structure]:
    """A sequence in which named sites walk a stated distance and the rest do not.

    Everything sits far enough apart to perceive no bonds, so the geometry under
    test is only ever the displacement.
    """
    start = np.array([[2.0 + 5.0 * (index % 2), 2.0 + 5.0 * (index // 2), 2.0] for index in range(sites)])
    built = []
    for step in range(frames):
        moved = start.copy()
        for site, distance in travel.items():
            moved[site, 2] += distance * step / (frames - 1)
        built.append(Structure(LATTICE, ["C"] * sites, moved, coords_are_cartesian=True))
    return built


def one_cell(document) -> bool:
    """Whether the scene draws the cell once along every axis."""
    return all(axis["count"] == 1 for axis in document["repeat"].values())


@pytest.mark.heavy
def test_travelled_measures_each_site_against_the_reference():
    frames = build_trajectory(band({1: 3.0, 4: 0.5}))
    travel = trace.travelled(frames)
    assert travel[1] == pytest.approx(3.0)
    assert travel[4] == pytest.approx(0.5)
    assert travel[0] == pytest.approx(0.0)


def test_the_share_rule_keeps_a_small_mover_the_widest_gap_would_drop():
    # The gap between 3.0 and 0.5 is the widest in this distribution, so a
    # widest-gap rule draws the one big mover alone. That is the band this
    # module met in practice and the reason the rule is a share of the furthest.
    frames = build_trajectory(band({1: 3.0, 4: 0.5}))
    moving, cut = trace.moving_sites(frames)
    assert cut == pytest.approx(max(3.0 * trace.TRAVEL_SHARE, trace.MIN_TRAVEL))
    assert moving == (1, 4)


def test_a_threshold_selects_exactly_what_clears_it():
    frames = build_trajectory(band({1: 3.0, 4: 0.5, 6: 0.2}))
    assert trace.moving_sites(frames, threshold=0.4)[0] == (1, 4)
    assert trace.moving_sites(frames, threshold=2.0)[0] == (1,)


def test_most_takes_the_largest_movers_whatever_they_travelled():
    frames = build_trajectory(band({1: 3.0, 4: 0.5, 6: 0.2}))
    assert trace.moving_sites(frames, most=2)[0] == (1, 4)


def test_threshold_and_most_together_are_refused_by_name():
    frames = build_trajectory(band({1: 3.0}))
    with pytest.raises(ValueError, match="different currencies"):
        trace.moving_sites(frames, threshold=0.5, most=2)


def test_a_sequence_that_does_not_move_is_refused_rather_than_traced():
    frames = build_trajectory(band({1: 0.01}))
    with pytest.raises(ValueError, match="nothing to trace"):
        trace.moving_sites(frames)


def test_layers_are_spaced_by_travel_and_always_reach_the_last_frame():
    frames = build_trajectory(band({1: 10.0}))
    moving, _cut = trace.moving_sites(frames)
    chosen = trace.choose_layers(frames, moving, 4)
    assert len(chosen) == 4
    assert chosen[-1] == len(frames) - 1
    # Motion is uniform in this band, so even spacing in travel is even spacing
    # in index, and the gaps between layers are equal to within one frame.
    gaps = np.diff((0,) + chosen)
    assert gaps.max() - gaps.min() <= 1


def test_a_kept_frame_does_not_drag_a_second_layer_on_top_of_itself():
    frames = build_trajectory(band({1: 10.0}), )
    moving, _cut = trace.moving_sites(frames)
    chosen = trace.choose_layers(frames, moving, 4, keep=(5,))
    assert 5 in chosen and chosen[-1] == len(frames) - 1
    assert 4 not in chosen and 6 not in chosen


def test_keeping_more_frames_than_there_are_layers_is_refused():
    frames = build_trajectory(band({1: 10.0}))
    moving, _cut = trace.moving_sites(frames)
    with pytest.raises(ValueError, match="Raise layers="):
        trace.choose_layers(frames, moving, 2, keep=(3, 5))


def test_keeping_a_frame_the_sequence_does_not_have_is_refused():
    frames = build_trajectory(band({1: 10.0}))
    moving, _cut = trace.moving_sites(frames)
    with pytest.raises(IndexError, match="does not draw as a layer"):
        trace.choose_layers(frames, moving, 4, keep=(99,))


def test_the_document_holds_the_reference_frame_and_one_part_per_layer():
    frames = build_trajectory(band({1: 10.0, 4: 2.0}))
    document = trace.trace_document(frames, layers=3)
    moving, _cut = trace.moving_sites(frames)
    # Three layers of copies, plus the reference frame's own movers drawn as the
    # first layer from the sites already there.
    assert len(document["sites"]) == frames.site_count + 3 * len(moving)
    assert len(document["parts"]) == 4
    assert document["parts"][0]["name"] == "frame 0"
    assert document["parts"][-1]["name"] == f"frame {len(frames) - 1}"
    assert all(len(part["sites"]) == len(moving) for part in document["parts"])


def test_start_false_hides_the_first_position_and_the_sticks_that_reached_it():
    frames = build_trajectory(band({1: 10.0, 4: 2.0}))
    document = trace.trace_document(frames, layers=2, start=False)
    first = document["parts"][0]
    assert first["name"] == "frame 0"
    assert first["style"]["opacity"] == 0.0 and first["style"]["stickRadius"] == 0.0
    assert first["edge"] is None
    moving, _cut = trace.moving_sites(frames)
    reaching = [
        bond
        for bond in document["bonds"]
        if bond["start"] in moving or bond["end"] in moving
    ]
    assert reaching == []


def test_the_layers_fade_grow_and_clear_towards_the_final_frame():
    frames = build_trajectory(band({1: 10.0}))
    styles = [part["style"] for part in trace.trace_document(frames, layers=3)["parts"]]
    # Opacity is deliberately not in the ramp: the layers recede by fog and stay
    # opaque, because two see-through molecules crossing read as neither.
    assert all(style["opacity"] == pytest.approx(1.0) for style in styles)
    assert [style["atomScale"] for style in styles] == sorted(style["atomScale"] for style in styles)
    assert [style["fog"] for style in styles] == sorted((style["fog"] for style in styles), reverse=True)
    assert styles[-1]["fog"] == pytest.approx(1.0)
    assert styles[-1]["atomScale"] == pytest.approx(styles[-1]["atomScale"])
    # A ghost's periodic copies are the cell repeated, not the motion.
    assert all(style["periodicOpacity"] == 0.0 for style in styles)


def test_ghost_takes_a_number_or_the_ramps_by_name():
    frames = build_trajectory(band({1: 10.0}))
    named = trace.trace_document(frames, layers=2, ghost={"opacity": 0.1})["parts"]
    assert named[0]["style"]["opacity"] == pytest.approx(0.1)
    # The ramps it did not name are inherited at full recession, not reset.
    assert named[0]["style"]["fog"] == pytest.approx(trace.FULL_RECESSION["fog"])
    with pytest.raises(ValueError, match="does not understand"):
        trace.trace_document(frames, layers=2, ghost={"opacty": 0.1})
    with pytest.raises(ValueError, match="from 0 to 1"):
        trace.trace_document(frames, layers=2, ghost=1.5)


@pytest.mark.heavy
def test_merged_puts_every_layer_in_one_silhouette_and_frame_leaves_them_apart():
    frames = build_trajectory(band({1: 10.0}))
    merged = trace.trace_document(frames, layers=3, outline="merged")["parts"]
    assert {part["edge"]["group"] for part in merged} == {trace.MERGED_GROUP}
    separate = trace.trace_document(frames, layers=3, outline="frame")["parts"]
    assert all("group" not in part["edge"] for part in separate)
    assert all(part["edge"] is None for part in trace.trace_document(frames, layers=3, outline="none")["parts"])


def test_more_layers_than_stencil_bits_is_refused_only_when_each_wants_its_own():
    frames = build_trajectory(band({1: 10.0}), )
    # The reference frame's movers are a traced layer too, so the cap is reached
    # one copied layer earlier than the bit count alone would say.
    too_many = trace.MAX_SILHOUETTES
    with pytest.raises(ValueError, match="outline='merged'"):
        trace.trace_document(frames, layers=too_many, outline="frame")
    merged = trace.trace_document(frames, layers=too_many, outline="merged")["parts"]
    assert len(merged) == too_many + 1
    assert {part["edge"]["group"] for part in merged} == {trace.MERGED_GROUP}


def test_an_unknown_outline_is_refused_with_the_ones_that_work():
    frames = build_trajectory(band({1: 10.0}))
    with pytest.raises(ValueError, match="none, merged, frame"):
        trace.trace_document(frames, layers=2, outline="halo")


def test_the_trace_says_what_it_chose_and_a_given_title_survives():
    frames = build_trajectory(band({1: 10.0}))
    document = trace.trace_document(frames, layers=2)
    assert "atoms move at least" in document["trace"]
    assert document["title"] == document["trace"]
    assert trace.trace_document(frames, layers=2, title="")["title"] == ""


def test_save_trace_needs_a_file_not_a_directory():
    frames = build_trajectory(band({1: 10.0}))
    with pytest.raises(ValueError, match="needs a suffix"):
        trace.save_trace(frames, "somewhere")


def test_every_layer_is_painted_in_its_own_turn():
    frames = build_trajectory(band({1: 10.0}))
    parts = trace.trace_document(frames, layers=3)["parts"]
    # The starting position is the bottom of the stack and the last frame the
    # top, so a later position lands over an earlier one rather than among it.
    assert [part["stack"] for part in parts] == [0, 1, 2, 3]


@pytest.mark.heavy
def test_home_carries_a_free_body_by_whole_lattice_vectors_and_nothing_else():
    frames = build_trajectory(band({1: 25.0}, frames=21))
    carried = trace.trace_document(frames, layers=3, home=(0, 0, 1))
    left = trace.trace_document(frames, layers=3, home=False)
    offsets = (np.asarray([site["cartesian"] for site in carried["sites"]])
               - np.asarray([site["cartesian"] for site in left["sites"]]))
    moved = np.flatnonzero(np.linalg.norm(offsets, axis=1) > 1e-8)
    # The mover and every copy of it, carried one cell down c and nowhere else.
    assert set(moved) == {1, *range(8, 8 + 3)}
    assert np.allclose(offsets[moved], [0.0, 0.0, -20.0])
    # One cell, still, and that is the point of carrying it.
    assert one_cell(carried)
    with pytest.raises(ValueError, match="three components"):
        trace.trace_document(frames, layers=3, home=(0, 1))


def test_a_body_that_stays_in_its_cell_is_not_carried_anywhere():
    frames = build_trajectory(band({1: 3.0}))
    home = trace.trace_document(frames, layers=2)
    left = trace.trace_document(frames, layers=2, home=False)
    assert np.allclose([site["cartesian"] for site in home["sites"]],
                       [site["cartesian"] for site in left["sites"]])
    assert one_cell(home)


def test_a_mover_bonded_into_the_framework_is_never_carried():
    # Two atoms a bond apart, one of them stationary: the pair is one body, it
    # reaches the framework, and carrying it would stretch the stick a whole
    # lattice vector.
    built = []
    for step in range(11):
        coordinates = [[2.0, 2.0, 2.0], [2.0, 2.0, 3.2 + 2.0 * step / 10]]
        built.append(Structure(LATTICE, ["C", "C"], coordinates, coords_are_cartesian=True))
    frames = build_trajectory(built)
    carried = trace.trace_document(frames, layers=2, home=(0, 0, 1))
    left = trace.trace_document(frames, layers=2, home=False)
    assert np.allclose([site["cartesian"] for site in carried["sites"]],
                       [site["cartesian"] for site in left["sites"]])


def test_the_image_a_body_occupies_is_the_one_it_spends_most_frames_in():
    from cavitas.studio.periodic_context import occupied_image

    walk = np.array([[[0.0, 0.0, z]] for z in (2.0, 8.0, 14.0, 21.0, 27.0)])
    assert occupied_image(walk, LATTICE.matrix) == (0, 0, 0)
    assert occupied_image(walk[2:], LATTICE.matrix) == (0, 0, 1)


def swinging_hydrogen(frames: int = 9) -> list[Structure]:
    """A hydrogen on a carbon chain that runs through the cell, turning a quarter circle every other step, stored wrapped.

    The chain makes it framework, which answers to the matching distance; a
    quarter turn moves the hydrogen past it, so every other step cuts. The
    hydrogen ends outside the x face while its carbon stays inside, so the file
    stores the two a cell apart.
    """
    lattice = Lattice.cubic(9.0)
    built = []
    for step in range(frames):
        carbon = [8.6 + 0.05 * step, 4.5, 0.0]
        turn = np.radians(90 * ((step + 1) // 2) + 10 * (step // 2))
        hydrogen = [carbon[0] + 1.1 * np.cos(turn), 4.5 + 1.1 * np.sin(turn), 0.0]
        chain = [[8.8, 4.5, 1.5 * link] for link in range(1, 6)]
        built.append(Structure(lattice, ["C", "H"] + ["C"] * 5, [carbon, hydrogen, *chain], coords_are_cartesian=True, to_unit_cell=True))
    return built


def test_a_step_that_cuts_still_walks_the_shortest_way():
    frames = build_trajectory(swinging_hydrogen())
    assert [step.cut for step in frames.steps] == [True, False] * 4
    walked = frames.walked()
    steps = np.linalg.norm(np.diff(walked.positions, axis=0), axis=2)
    assert steps.max() < 2.0
    assert np.allclose(walked.positions[0], frames.positions[0])


def test_no_layer_draws_a_stick_across_the_cell_where_its_atoms_cross_a_face():
    document = trace.trace_document(build_trajectory(swinging_hydrogen()), movers=(0, 1), layers=4)
    lengths = [bond["length"] for bond in document["bonds"]]
    assert max(lengths) < 2.0
    positions = np.asarray([site["cartesian"] for site in document["sites"]])
    for first in range(7, len(positions), 2):
        assert np.linalg.norm(positions[first + 1] - positions[first]) == pytest.approx(1.1, abs=1e-6)


def test_a_band_whose_framework_outruns_the_matching_distance_every_step_is_still_one_run():
    from cavitas.studio.band import read_band

    sparse = swinging_hydrogen()[::2]
    with pytest.raises(ValueError, match="no two adjacent frames"):
        build_trajectory(sparse)
    frames = read_band(sparse)
    assert not any(step.cut for step in frames.steps)
    assert np.linalg.norm(np.diff(frames.positions, axis=0), axis=2).max() < 2.0


def test_a_named_guest_touching_the_framework_is_traced_with_a_contact_not_a_stick():
    from cavitas.studio.band import band_body, read_band

    lattice = Lattice.cubic(9.0)
    built = []
    for step in range(6):
        carbon = [4.5 + 0.6 * step, 4.5, 1.5]
        guest = [carbon, [carbon[0] - 1.16, 4.5, 1.5], [carbon[0] + 1.16, 4.5, 1.5]]
        chain = [[2.0, 4.5, 1.5 * link] for link in range(6)]
        built.append(Structure(lattice, ["C", "O", "O"] + ["C"] * 6, [*guest, *chain], coords_are_cartesian=True))
    frames = read_band(built, guests=(0, 1, 2))
    assert band_body(frames) == (0, 1, 2)
    document = trace.trace_document(frames, movers=(0, 1, 2), layers=3)
    guest = {0, 1, 2}
    copies = set(range(9, len(document["sites"])))
    for bond in document["bonds"]:
        ends = {bond["start"], bond["end"]}
        assert not (ends & guest and ends - guest - copies)
