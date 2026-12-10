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


@pytest.mark.parametrize(
    ("value", "dpi", "density", "pixels"),
    [
        (40, None, 2, 40.0),
        ("40px", None, 2, 40.0),
        ("2mm", 600, 1, 2 / 25.4 * 600),
        ("2mm", 600, 2, 2 / 25.4 * 600 / 2),
        ("0.2cm", 600, 2, 2 / 25.4 * 600 / 2),
        ("0.5in", 300, 3, 0.5 * 300 / 3),
        ("36pt", 300, 1, 150.0),
    ],
)
def test_a_length_scale_is_canvas_pixels_to_the_angstrom(value, dpi, density, pixels):
    from cavitas.studio.figure import pixels_per_angstrom

    assert pixels_per_angstrom(value, dpi, density) == pytest.approx(pixels)


@pytest.mark.parametrize("value", ["2", "2km", "-2mm", "0mm", 0, -1, True, float("inf"), (2, "mm")])
def test_a_bad_length_scale_is_refused_with_the_spelling_that_works(value):
    from cavitas.studio.figure import pixels_per_angstrom

    with pytest.raises(ValueError, match="'2mm', '0.2cm', '0.08in' or '5.7pt' with dpi="):
        pixels_per_angstrom(value, 600)


def test_a_printed_length_scale_needs_a_dpi():
    from cavitas.studio.figure import pixels_per_angstrom

    with pytest.raises(ValueError, match="printed length, so it needs dpi="):
        pixels_per_angstrom("2mm")


def test_a_length_scale_replaces_the_picture_zoom_and_is_never_resampled():
    from cavitas.studio.figure import PICTURE_ZOOM, canvas, picture_scale

    plain = {}
    canvas(plain, None, None, 2)
    assert plain["camera_zoom"] == PICTURE_ZOOM
    scaled = {"length_scale": "2mm"}
    assert canvas(scaled, ("85mm", "60mm"), 600, 2) == (1004, 709, 2, None)
    assert "camera_zoom" not in scaled
    assert picture_scale(scaled, 600, 2) == pytest.approx(2 / 25.4 * 600 / 2)
    assert "length_scale" not in scaled
    assert canvas({"length_scale": 40}, (640, 480), None, 3) == (640, 480, 3, None)
    with pytest.raises(ValueError, match="replaces camera_zoom"):
        canvas({"length_scale": 40, "camera_zoom": 2}, None, None, 2)


def test_a_view_takes_its_length_scale_in_canvas_pixels():
    from cavitas.studio.document_inputs import validate_camera

    assert validate_camera({"scale": "40px", "angles": (10, 0, 0)}) == {"angles": [10.0, 0.0, 0.0], "scale": 40.0}
    with pytest.raises(ValueError, match="a View on screen has none of"):
        validate_camera({"scale": "2mm"})
    with pytest.raises(ValueError, match="replaces camera_zoom"):
        validate_camera({"scale": 40, "zoom": 2})


def test_a_cropped_picture_at_a_fixed_scale_opens_a_canvas_its_cells_fit():
    from cavitas.studio.figure import SCALED_LEAST, scaled_canvas

    document = {
        "lattice": {"matrix": [[10, 0, 0], [0, 10, 0], [0, 0, 10]]},
        "repeat": {"a": {"count": 1, "mode": "both"}, "b": {"count": 1, "mode": "both"}, "c": {"count": 1, "mode": "both"}},
        "style": {},
    }
    side = scaled_canvas(document, 40)[0]
    assert side == pytest.approx(2 * 3 ** 0.5 * 5 * 40 * 1.5, abs=1)
    assert scaled_canvas(document, 1) == (SCALED_LEAST, SCALED_LEAST)


def _cube(edge: float):
    from pymatgen.core import Lattice, Structure

    return Structure(Lattice.cubic(edge), ["C"], [[0.5, 0.5, 0.5]])


@pytest.mark.heavy
def test_two_cells_at_one_length_scale_are_drawn_at_one_scale_on_any_canvas():
    """The camera a still opens at (``covers.camera_of``, the page's arithmetic in Python): an ångström at the rotation
    centre is 40 CSS pixels for a 9 Å and a 17 Å cell, on canvases of different sizes and shapes."""
    import numpy as np

    from cavitas.studio.covers import camera_of, home_view, resolved_settings, scene_objects
    from cavitas.studio.web import View

    for edge in (9.0, 17.0):
        view = View(_cube(edge), cavities=(), length_scale=40)
        assert view.document["camera"] == {"scale": 40.0}
        settings = resolved_settings(view.document)
        frame = {"angles": [0, 0, 0], "offset": [0, 0, 0], "zoom": 1, "scale": 40.0}
        for size in ((1280, 960), (500, 700)):
            camera, in_camera = camera_of(scene_objects(view.document, settings), view.document, settings, frame, size)
            centre = -home_view(view.document, settings, size)[0]
            step = in_camera(centre + np.array([1.0, 0.0, 0.0]))[0] - in_camera(centre)[0]
            assert step * size[0] / (2 * camera["half_width"]) == pytest.approx(40.0), (edge, size)


@pytest.mark.heavy
def test_a_picture_call_draws_a_built_view_at_its_length_scale(monkeypatch):
    from cavitas.studio import web
    from cavitas.studio.movie import _page_with_marks

    view = web.View(_cube(9.0), cavities=(), camera_zoom=2, camera_angles=(10, 0, 0))
    seen = {}
    monkeypatch.setattr(web, "scene_page", lambda document, selection=None: seen.setdefault("camera", document["camera"]))
    _page_with_marks(view, length_scale=23.5)
    assert seen["camera"] == {"angles": [10.0, 0.0, 0.0], "scale": 23.5}
    assert view.document["camera"]["zoom"] == 2, "the built View keeps its own camera"


@pytest.mark.heavy
def test_two_cells_saved_at_one_length_scale_draw_an_angstrom_the_same_width(chromium, tmp_path):
    """The lattice box of a 9 Å and a 15 Å cube, looked at square on, is its edge times the scale wide in the file."""
    from PIL import Image

    import cavitas

    for edge in (9.0, 15.0):
        (written,) = cavitas.save_frames(
            [_cube(edge)] * 2, tmp_path / f"cube-{edge:g}", frames=[0], length_scale="1mm", dpi=254, scale=2,
            margin=0, title="", show_unit_cell=True, cavities=(),
        )
        with Image.open(written) as picture:
            left, _top, right, _bottom = picture.getchannel("A").getbbox()
            assert picture.info["dpi"] == pytest.approx((254, 254))
        assert right - left == pytest.approx(edge * 10, abs=3), f"{edge} A drawn {right - left} px across at 10 px to the angstrom"
