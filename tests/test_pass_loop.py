"""A sequence's loop played as passes: the keywords, their refusals, and the ``frames.loop`` block they write (`spec/rendering/pass-loop.md`)."""

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas
from cavitas.studio.pass_loop import cycled_keywords, loop_document

CYCLE = [
    {"show_cavities": False},
    {"show_cavities": True, "cavity_mode": "regions"},
    {"show_cavities": True, "cavity_mode": "channels"},
]


@pytest.fixture(scope="module")
def molecule():
    return Structure(Lattice.cubic(8), ["C", "O", "O"], [[0.5, 0.5, 0.5], [0.5, 0.5, 0.645], [0.5, 0.5, 0.355]])


@pytest.fixture(scope="module")
def run(molecule):
    coordinates = []
    for step in range(4):
        coordinates.append(molecule.cart_coords + [0.1 * step, 0.0, 0.0])
    return cavitas.Trajectory(molecule, np.asarray(coordinates))


def test_no_keyword_is_the_plain_loop():
    assert loop_document() is None


def test_the_keywords_write_seconds_and_settings_under_their_client_keys():
    block = loop_document(rest=(1.2, 1.8), fade=0.7, ease=True, cycle=CYCLE)
    assert block == {
        "rest": [1.2, 1.8],
        "fade": 0.7,
        "ease": True,
        "cycle": [
            {"showCavities": False},
            {"showCavities": True, "cavityMode": "regions"},
            {"showCavities": True, "cavityMode": "channels"},
        ],
    }


def test_one_rest_holds_both_ends_and_what_is_left_out_is_zero():
    assert loop_document(rest=1) == {"rest": [1.0, 1.0], "fade": 0.0, "ease": False, "cycle": []}
    assert loop_document(ease=True)["rest"] == [0.0, 0.0]


@pytest.mark.parametrize(
    "keywords, said",
    [
        ({"rest": -1}, "loop_rest must be a number of seconds, at least 0"),
        ({"rest": (1, 2, 3)}, r"one number for both, or \(first, last\)"),
        ({"rest": (1, "x")}, "loop_rest's second entry must be a number of seconds"),
        ({"fade": float("nan")}, "loop_fade must be a number of seconds"),
        ({"fade": True}, "loop_fade must be a number of seconds"),
        ({"ease": "yes"}, "loop_ease must be True or False"),
        ({"cycle": {"show_cavities": True}}, "loop_cycle must be a list of settings"),
        ({"cycle": ["regions"]}, r"loop_cycle\[0\] must be a dict of settings"),
        ({"cycle": [{"showCavities": True}]}, r"names 'showCavities'.*show_cavities"),
        ({"cycle": [{"fog": 0.5}]}, r"names 'fog', which a pass cannot cycle"),
        ({"cycle": [{"window": None}]}, r"names 'window'"),
        ({"cycle": [{"cavity_mode": "bubbles"}]}, r"cavity_mode must be 'spheres', 'regions' or 'channels'"),
        ({"cycle": [{"show_cavities": 1}]}, "show_cavities must be True or False"),
        ({"ease": True, "playback_mode": "once"}, "playback_mode='once' does not loop"),
    ],
)
def test_a_value_that_cannot_be_played_is_refused_by_its_accepted_spelling(keywords, said):
    with pytest.raises(ValueError, match=said):
        loop_document(**keywords)


def test_the_cycle_takes_the_settings_that_say_what_is_drawn():
    taken = cycled_keywords()
    assert {"show_cavities", "cavity_mode", "show_polyhedra", "show_periodic_cavities"} <= set(taken)
    assert not {"window", "cut", "repeat", "fog", "guest_opacity"} & set(taken)


def test_a_view_of_a_run_carries_the_loop_in_its_frames(run):
    view = cavitas.View(run, cavities=(), fps=10, autoplay=True, loop_rest=(1.2, 1.8), loop_fade=0.7,
                        loop_ease=True, loop_cycle=CYCLE)
    frames = view.document["frames"]
    assert frames["autoplay"] is True and frames["fps"] == 10.0
    assert frames["loop"]["rest"] == [1.2, 1.8] and frames["loop"]["fade"] == 0.7 and frames["loop"]["ease"] is True
    assert frames["loop"]["cycle"][2] == {"showCavities": True, "cavityMode": "channels"}


def test_a_run_without_the_keywords_writes_no_loop(run):
    assert "loop" not in cavitas.View(run, cavities=()).document["frames"]


def test_a_view_with_no_frames_refuses_the_loop_keywords(molecule):
    with pytest.raises(ValueError, match="loop_fade say how a sequence's frames play, and this view has none"):
        cavitas.View(molecule, cavities=(), loop_fade=0.7)
