"""The figure keywords: their short forms, their refusals, and what a still keeps."""

from __future__ import annotations

import pytest

from cavitas.studio.figure import axes_setting, expand_figure, picture_size


def test_a_corner_name_puts_the_display_in_that_corner_of_the_picture():
    assert axes_setting("top-right") == {"show": True, "anchor": "picture", "corner": "top-right"}
    assert axes_setting(False) == {"show": False}


def test_the_long_form_names_a_box_corner_a_share_and_a_margin():
    assert axes_setting({"at": "box top-right", "size": "25%", "margin": 10, "labels": "xyz"}) == {
        "show": True, "anchor": "box", "corner": "top-right", "size": 0.25, "unit": "box",
        "margin": 10.0, "labels": "xyz",
    }
    assert axes_setting({"at": (0, 0, 0), "size": 90})["point"] == [0.0, 0.0, 0.0]


def test_the_size_is_a_share_of_the_picture_unless_pixels_or_the_box_are_named():
    assert axes_setting({"size": "auto"}) == {"show": True, "size": 0.12, "unit": "view"}
    assert axes_setting({"size": "20vmin"}) == {"show": True, "size": 0.2, "unit": "view"}
    assert axes_setting({"size": 224}) == {"show": True, "size": 224.0, "unit": "px"}


def test_three_named_directions_are_custom_labels():
    labels = axes_setting({"labels": [("[110]", (1, 1, 0)), ("[001]", (0, 0, 1)), ("[100]", (1, 0, 0))]})["labels"]
    assert labels[0] == {"label": "[110]", "vector": [1.0, 1.0, 0.0]}


@pytest.mark.parametrize(
    ("value", "says"),
    [
        ("middle", "a corner"),
        ({"at": "box"}, "a corner"),
        ({"size": "big"}, "'25%'"),
        ({"labels": [("a", (1, 0, 0))]}, "three"),
        ({"colour": "red"}, "show, at, size, margin, labels and ink"),
    ],
)
def test_a_bad_axes_value_is_refused_with_the_spelling_that_works(value, says):
    with pytest.raises(ValueError, match=says):
        axes_setting(value)


def test_millimetres_fix_the_printed_width_and_need_a_dpi():
    width, height, scale, across = picture_size("85mm", 600)
    assert across == 2008
    assert width * scale >= across
    assert (width, height) == (1280, 960)
    assert picture_size((640, 480)) == (640, 480, 2, None)
    with pytest.raises(ValueError, match="needs dpi="):
        picture_size("85mm")
    with pytest.raises(ValueError, match="millimetres such as '85mm'"):
        picture_size("85cm", 600)


def test_axes_is_expanded_in_place_and_margin_is_a_setting():
    options = {"axes": "top-left", "margin": 20}
    expand_figure(options)
    assert options["axes"]["corner"] == "top-left"
    from cavitas.studio.web import _split_style

    style = _split_style(dict(options))
    assert style["imageMargin"] == 20
    assert style["axes"]["anchor"] == "picture"




@pytest.mark.heavy
def test_a_still_keeps_the_zoom_it_was_given(chromium, tmp_path):
    """The chrome coming off re-frames the scene; the camera asked for is put back on it."""
    from PIL import Image
    from pymatgen.core import Lattice, Structure

    import cavitas

    lattice = Lattice.cubic(9.0)
    frames = [Structure(lattice, ["C", "O", "O"], [[0.5, 0.5, 0.5], [0.6, 0.5, 0.5], [0.4, 0.5, 0.5]])] * 2
    extents = []
    for zoom in (1.0, 2.0):
        (written, *_rest) = cavitas.save_frames(
            frames, tmp_path / f"zoom-{int(zoom)}", size=(300, 240), scale=1, crop=False, frames=[0],
            camera_zoom=zoom, title="",
        )
        with Image.open(written) as picture:
            left, _top, right, _bottom = picture.getchannel("A").getbbox()
        extents.append(right - left)
    assert extents[1] > 1.6 * extents[0], f"zoom 2 drew {extents[1]} px across against {extents[0]} at zoom 1"


def test_a_theme_writes_its_colours_and_a_keyword_beside_it_wins():
    options = {"theme": "dark", "cell_color": "#ff0000", "axes": "top-right"}
    expand_figure(options)
    assert options["background_color"] == "#181818"
    assert options["cell_color"] == "#ff0000", "a keyword given beside the theme wins"
    assert options["axes"]["corner"] == "top-right" and "ink" not in options["axes"]
    with pytest.raises(ValueError, match="theme must be 'light', 'dark', 'print'; not 'neon'"):
        expand_figure({"theme": "neon"})


def test_a_dark_still_keeps_its_ground_unless_asked():
    from cavitas.studio.figure import transparent_for

    assert transparent_for({"theme": "dark"}, None) is False
    assert transparent_for({"theme": "print"}, None) is True
    assert transparent_for({"theme": "dark"}, True) is True
    assert transparent_for({}, None) is True


def test_widgets_names_settings_by_keyword_and_refuses_the_rest():
    from cavitas.studio.widgets import widgets_setting

    assert widgets_setting(["fog", "cavity_mode", "showCavities"]) == {
        "active": "this-view",
        "sets": [{"id": "this-view", "name": "This view", "widgets": [{"key": "fog"}, {"key": "cavityMode"}, {"key": "showCavities"}]}],
    }
    assert [entry["name"] for entry in widgets_setting({"Cavities": ["cavity_mode"], "Light": ["fog"]})["sets"]] == ["Cavities", "Light"]
    with pytest.raises(ValueError, match="nearest are fog"):
        widgets_setting(["fgo"])
    with pytest.raises(ValueError, match="hides or moves"):
        widgets_setting(["show_chrome"])
