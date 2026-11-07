import tempfile
from pathlib import Path

import pytest

from cavitas.studio.arrows import DEFAULTS, LEGEND, arrow_legend, arrow_specs

DOCUMENT = {
    "sites": [{"symbol": symbol} for symbol in ["C", "O", "O", "H", "H"]],
    "parts": [{"name": "hydrogens", "sites": [3, 4]}],
}


def test_true_is_every_moving_site_with_the_defaults():
    (spec,) = arrow_specs(True, DOCUMENT)
    assert spec["sites"] == "auto"
    assert spec["style"] == DEFAULTS["style"] and spec["merge"] == DEFAULTS["merge"]


@pytest.mark.parametrize(
    ("sites", "resolved"),
    [("O", [1, 2]), ("hydrogens", [3, 4]), ([0, 4], [0, 4]), (range(2), [0, 1])],
)
def test_sites_are_an_element_a_part_or_indices(sites, resolved):
    assert arrow_specs(sites, DOCUMENT)[0]["sites"] == resolved


def test_a_list_of_dicts_is_one_spec_each_and_keys_override_the_defaults():
    specs = arrow_specs([{"sites": "O", "color": "#d1495b"}, {"sites": [0], "style": "line", "size": 2}], DOCUMENT)
    assert [spec["sites"] for spec in specs] == [[1, 2], [0]]
    assert specs[0]["color"] == "#d1495b" and specs[1]["style"] == "line" and specs[1]["size"] == 2.0


@pytest.mark.parametrize(
    ("value", "says"),
    [
        ({"sites": "N"}, "neither an element"),
        ({"sites": [9]}, "not sites of this structure"),
        ({"colour": "red"}, "not colour"),
        ({"style": "fancy"}, "style= is one of"),
        ({"orientation": "up"}, "orientation= is one of"),
        ({"place": "above"}, "place= is one of"),
        ({"size": 0}, "size= is a multiplier above 0"),
        ({"head_on": 60}, "not head_on"),
        ({"place": "behind"}, "place= is one of"),
        ({"margin": -1}, "margin= is pixels"),
        ({"sites": []}, "is empty"),
        ({"merge": -1}, "merge= is pixels"),
    ],
)
def test_a_bad_arrows_value_is_refused_by_name(value, says):
    with pytest.raises(ValueError, match=says):
        arrow_specs(value, DOCUMENT)


@pytest.mark.parametrize(("merge", "pixels"), [(True, 12.0), (False, 0.0), (20, 20.0)])
def test_merge_is_pixels_true_for_the_default_or_false_for_none(merge, pixels):
    assert arrow_specs({"merge": merge}, DOCUMENT)[0]["merge"] == pixels


def test_no_arrows_is_an_empty_list():
    assert arrow_specs(None, DOCUMENT) == [] and arrow_specs(False, DOCUMENT) == []


@pytest.mark.heavy
def test_a_band_draws_an_arrow_in_the_page_and_a_dot_out_of_it(chromium):
    """One molecule slides right across the page, one comes straight at the camera."""
    from pymatgen.core import Lattice, Structure

    import cavitas
    from cavitas.studio.movie import _driven, _page_with_marks, _step

    lattice = Lattice.cubic(12.0)
    frames = [
        Structure(
            lattice,
            ["C", "O", "O", "C", "O", "O"],
            [[3 + 0.4 * step, 6, 6], [4.16 + 0.4 * step, 6, 6], [1.84 + 0.4 * step, 6, 6],
             [9, 6, 5 + 0.4 * step], [9, 7.16, 5 + 0.4 * step], [9, 4.84, 5 + 0.4 * step]],
            coords_are_cartesian=True,
        )
        for step in range(3)
    ]
    view = cavitas.View(frames, camera_projection="orthographic")
    with tempfile.TemporaryDirectory() as scratch:
        page = Path(scratch) / "scene.html"
        page.write_text(_page_with_marks(view, arrows=True), encoding="utf-8")
        with _driven(page, width=600, height=400, scale=1, frames=[1]) as (tab, wanted):
            _step(tab, wanted[0])
            plan = tab.evaluate("window.cavitas.arrows()")
    kinds = {mark["site"]: mark["kind"] for mark in plan["marks"]}
    assert kinds == {0: "arrow", 1: "arrow", 2: "arrow", 3: "toward", 4: "toward", 5: "toward"}, plan
    for mark in (mark for mark in plan["marks"] if mark["kind"] == "arrow"):
        assert mark["head"][0] - mark["tail"][0] > 5 and abs(mark["head"][1] - mark["tail"][1]) < 1e-6


def test_a_trace_refuses_arrows_and_names_the_call_that_draws_them():
    from cavitas.studio.trace import trace_document

    with pytest.raises(ValueError, match="save_frames"):
        trace_document(None, arrows=True)


def test_direction_tail_and_flat_drawing_are_carried_as_given():
    (spec,) = arrow_specs({"sites": [3], "direction": (0, -1, 0), "tail": [0.5, -1], "foreshorten": False}, DOCUMENT)
    assert spec["direction"] == [0.0, -1.0, 0.0] and spec["tail"] == [0.5, -1.0] and spec["foreshorten"] is False
    assert spec["ring"] is None and arrow_specs({"sites": [3], "ring": 7}, DOCUMENT)[0]["ring"] == 7.0


@pytest.mark.parametrize(
    ("given", "says"),
    [
        ({"sites": [3], "direction": [0, 0, 0]}, "no length"),
        ({"sites": True, "direction": [0, 1, 0]}, "named sites"),
        ({"sites": [3], "direction": [0, 1]}, "3 finite numbers"),
        ({"sites": [3], "direction": [0, float("nan"), 1]}, "3 finite numbers"),
        ({"sites": [3], "tail": [0, 1, 2]}, "2 finite numbers"),
        ({"sites": [3], "foreshorten": 0}, "True or False"),
        ({"sites": [3], "ring": 0}, "radius in pixels above 0"),
        ({"sites": [3], "ring": "7pt"}, "radius in pixels above 0"),
    ],
)
def test_direction_tail_and_foreshorten_are_refused_by_name(given, says):
    with pytest.raises(ValueError, match=says):
        arrow_specs(given, DOCUMENT)


@pytest.mark.slow
def test_a_picture_past_the_drawing_buffer_cap_keeps_its_atoms_where_their_marks_say(chromium):
    """At device ratio 5 on a 1200 px page the canvas asks for more than Chrome's drawing buffer holds.

    Two atoms each carry a mark whose tail stands straight above it, 5 and 10 angstrom. In the picture each drawn
    atom must sit exactly below its tail, the second twice as far: a picture enlarged or shifted against the CSS
    pixels the marks are planned in fails both.
    """
    import base64
    import io

    import numpy as np
    from PIL import Image
    from pymatgen.core import Lattice, Structure

    import cavitas
    from cavitas.studio.movie import _driven, _page_with_marks

    structure = Structure(Lattice.cubic(30.0), ["Na", "Na"], [[3, 3, 6], [27, 27, 6]], coords_are_cartesian=True)
    view = cavitas.View(structure, camera_projection="orthographic", show_unit_cell=False, axes=False,
                        show_cavities=False)
    marks = [{"sites": [site], "direction": [1, 0, 0], "foreshorten": False, "tail": [0, rise], "color": "#ff00ff"}
             for site, rise in ((0, 5), (1, 10))]
    with tempfile.TemporaryDirectory() as scratch:
        page = Path(scratch) / "scene.html"
        page.write_text(_page_with_marks(view, arrows=marks), encoding="utf-8")
        with _driven(page, width=1200, height=1200, scale=5, frames=[]) as (tab, _):
            uri = tab.evaluate("async () => await window.cavitas.capture({scale: 1, transparent: true, crop: false})")
            painted = tab.evaluate("window.cavitas.arrows('painted')")
    picture = np.asarray(Image.open(io.BytesIO(base64.b64decode(uri.split(",", 1)[1]))).convert("RGBA")).astype(int)
    pixels = picture.shape[1] / 1200
    rows, columns = np.mgrid[: picture.shape[0], : picture.shape[1]]
    magenta = (picture[..., 0] > 200) & (picture[..., 1] < 80) & (picture[..., 2] > 200)
    atom = (picture[..., 3] > 128) & ~magenta

    offsets = {}
    for mark in painted["marks"]:
        tail = np.array(mark["tail"])
        across, down = columns / pixels - tail[0], rows / pixels - tail[1]
        mine = atom & (np.abs(across) < 25) & (down > 20) & (down < 600)
        assert mine.sum() > 100, (mark, picture.shape)
        offsets[mark["site"]] = np.array([columns[mine].mean(), rows[mine].mean()]) / pixels - tail
    near, far = offsets[0], offsets[1]
    assert abs(near[0]) < 0.5 and abs(far[0]) < 0.5 and abs(far[1] - 2 * near[1]) < 1.0, (offsets, picture.shape)


@pytest.mark.heavy
def test_an_enlarged_capture_plans_its_marks_in_the_pages_own_pixels(chromium):
    """Save PNG at 2x draws the marks as the page would, twice as dense, not half as thick against the atoms."""
    from pymatgen.core import Lattice, Structure

    import cavitas
    from cavitas.studio.movie import _driven, _page_with_marks

    structure = Structure(Lattice.cubic(12.0), ["Na", "Na"], [[3, 3, 6], [9, 9, 6]], coords_are_cartesian=True)
    view = cavitas.View(structure, camera_projection="orthographic", show_cavities=False)
    marks = {"sites": [0, 1], "direction": [1, 0, 0]}
    with tempfile.TemporaryDirectory() as scratch:
        page = Path(scratch) / "scene.html"
        page.write_text(_page_with_marks(view, arrows=marks), encoding="utf-8")
        with _driven(page, width=600, height=400, scale=1, frames=[]) as (tab, _):
            painted = {}
            for scale in (1, 2):
                tab.evaluate(f"async () => await window.cavitas.capture({{scale: {scale}, crop: false}})")
                painted[scale] = tab.evaluate("window.cavitas.arrows('painted')")["marks"]
    assert len(painted[1]) == 2
    for one, two in zip(painted[1], painted[2]):
        assert one["tail"] == pytest.approx(two["tail"], abs=0.5) and one["head"] == pytest.approx(two["head"], abs=0.5)


@pytest.mark.heavy
def test_a_dot_given_a_tail_and_a_ring_is_inked_there_at_that_size(chromium):
    """The picture itself, not only the readback: a ring of 9 px round a dot 1.5 angstrom right of an outlined atom."""
    import base64
    import io

    import numpy as np
    from PIL import Image
    from pymatgen.core import Lattice, Structure

    import cavitas
    from cavitas.studio.movie import _driven, _page_with_marks

    structure = Structure(Lattice.cubic(12.0), ["O"], [[6, 6, 6]], coords_are_cartesian=True)
    view = cavitas.View(structure, camera_projection="orthographic", show_cavities=False, show_unit_cell=False,
                        axes=False, parts={"outlined": {"sites": [0]}})
    toward = {"sites": [0], "direction": [0, 0, 1], "tail": [1.5, 0], "ring": 9, "color": "#ff00ff"}
    with tempfile.TemporaryDirectory() as scratch:
        page = Path(scratch) / "scene.html"
        page.write_text(_page_with_marks(view, arrows=toward), encoding="utf-8")
        with _driven(page, width=400, height=400, scale=2, frames=[]) as (tab, _):
            uri = tab.evaluate("async () => await window.cavitas.capture({scale: 1, crop: false})")
            (mark,) = tab.evaluate("window.cavitas.arrows('painted')")["marks"]
    picture = np.asarray(Image.open(io.BytesIO(base64.b64decode(uri.split(",", 1)[1]))).convert("RGB")).astype(int)
    pixels = picture.shape[1] / 400
    magenta = (picture[..., 0] > 200) & (picture[..., 1] < 80) & (picture[..., 2] > 200)
    x, y = (np.array(mark["tail"]) * pixels).round().astype(int)
    assert mark["kind"] == "toward" and mark["place"] == "at" and mark["ring"] == 9 and not mark["bordered"]
    assert magenta[y - 1 : y + 2, x - 1 : x + 2].all()
    angles = np.linspace(0, 2 * np.pi, 36, endpoint=False)
    on_ring = [magenta[int(round(y + 9 * pixels * np.sin(a))), int(round(x + 9 * pixels * np.cos(a)))] for a in angles]
    assert all(on_ring), on_ring



def test_a_legend_is_off_unless_asked_and_a_dict_overrides_the_defaults():
    assert arrow_legend(None) is None and arrow_legend(False) is None and arrow_legend(True) == LEGEND
    legend = arrow_legend({"corner": "bottom-left", "place": "inside", "gap": 4, "labels": {"arrow": "formate turns"}})
    assert legend["corner"] == "bottom-left" and legend["place"] == "inside" and legend["gap"] == 4.0
    assert legend["labels"] == {**LEGEND["labels"], "arrow": "formate turns"}


@pytest.mark.parametrize(
    ("value", "says"),
    [
        ("yes", "True, False, or a dict"),
        ({"corner": "left"}, "corner= is one of"),
        ({"place": "beside"}, "place= is one of"),
        ({"gap": -1}, "gap= is pixels"),
        ({"size": 0}, "size= is pixels above 0"),
        ({"labels": {"dot": "x"}}, "labels= maps"),
        ({"position": "top"}, "takes corner"),
    ],
)
def test_a_bad_legend_is_refused_by_name(value, says):
    with pytest.raises(ValueError, match=says):
        arrow_legend(value)


@pytest.mark.heavy
def test_a_legend_lists_the_kinds_inked_and_a_cropped_picture_keeps_it_beside_the_structure(chromium):
    import base64
    import io

    import numpy as np
    from PIL import Image
    from pymatgen.core import Lattice, Structure

    import cavitas
    from cavitas.studio.movie import _driven, _page_with_marks, _step

    frames = [
        Structure(Lattice.cubic(12.0), ["C", "O", "O", "C", "O", "O"],
                  [[3 + 0.4 * k, 6, 6], [4.16 + 0.4 * k, 6, 6], [1.84 + 0.4 * k, 6, 6],
                   [9, 6, 5 + 0.4 * k], [9, 7.16, 5 + 0.4 * k], [9, 4.84, 5 + 0.4 * k]], coords_are_cartesian=True)
        for k in range(3)
    ]
    view = cavitas.View(frames, camera_projection="orthographic", show_cavities=False, axes=False)
    with tempfile.TemporaryDirectory() as scratch:
        page = Path(scratch) / "scene.html"
        page.write_text(_page_with_marks(view, arrows={"sites": [0, 3], "merge": 0}, arrow_legend=True), encoding="utf-8")
        with _driven(page, width=1000, height=400, scale=1, frames=[1]) as (tab, wanted):
            _step(tab, wanted[0])
            uncropped = tab.evaluate("async () => await window.cavitas.capture({scale: 1, transparent: true, crop: false})")
            painted = tab.evaluate("window.cavitas.arrows('painted')")
            cropped = tab.evaluate("async () => await window.cavitas.capture({scale: 1, transparent: true, crop: true, margin: 0})")
    def alpha(uri):
        return np.asarray(Image.open(io.BytesIO(base64.b64decode(uri.split(",", 1)[1]))).convert("RGBA"))[..., 3]

    legend = painted["legend"]
    assert legend["kinds"] == ["arrow", "toward"], legend
    whole = alpha(uncropped)
    pixels = whole.shape[1] / 1000
    left, top = round(legend["left"] * pixels), round(legend["top"] * pixels)
    right, bottom = round((legend["left"] + legend["width"]) * pixels), round((legend["top"] + legend["height"]) * pixels)
    inside = whole[top:bottom, left:right] > 0
    marks = max(max(mark["tail"][0], mark["head"][0]) for mark in painted["marks"]) * pixels
    assert inside.mean() > 0.05 and left > marks, (legend, marks)
    assert alpha(cropped).shape[1] >= (legend["width"] + 8) * pixels


def _split_formate(**style):
    """A formate cut by the x face of a 10 angstrom cell: its O at x = 8 is bonded across the face to its C at 0.3."""
    from pymatgen.core import Lattice, Structure

    import cavitas

    structure = Structure(
        Lattice.cubic(10.0), ["C", "O", "O", "H", "Al"],
        [[0.3, 5, 5], [8, 5, 5], [0.9, 6, 5], [0.9, 4.1, 5], [5, 5, 5]], coords_are_cartesian=True,
    )
    return cavitas.View(structure, bonds=[(0, 1, (-1, 0, 0)), (0, 2, (0, 0, 0)), (0, 3, (0, 0, 0))], camera_projection="orthographic",
                        show_cavities=False, show_unit_cell=False, axes=False, **style)


@pytest.mark.heavy
def test_a_part_outlined_once_carries_its_marks_on_the_copy_it_outlines(chromium):
    from cavitas.studio.movie import _driven, _page_with_marks

    def painted_o(copies):
        view = _split_formate(parts={"formate": {"sites": [0, 1, 2, 3], "edge_copies": copies}},
                              show_periodic_context=True, complete_bonds_across_faces=True)
        with tempfile.TemporaryDirectory() as scratch:
            page = Path(scratch) / "scene.html"
            page.write_text(_page_with_marks(view, arrows={"sites": [1], "direction": [0, 1, 0], "tail": [0, 0]}), encoding="utf-8")
            with _driven(page, width=600, height=400, scale=1, frames=[]) as (tab, _):
                tab.evaluate("async () => await window.cavitas.capture({scale: 1, crop: false})")
                (mark,) = tab.evaluate("window.cavitas.arrows('painted')")["marks"]
                return mark["tail"][0], tab.evaluate("window.cavitas.outlineFragments()")

    every, _ = painted_o("all")
    once, fragments = painted_o("one")
    assert fragments == [] and every - once > 100, (every, once)


@pytest.mark.heavy
def test_save_frames_warns_when_a_part_outlined_once_has_no_whole_copy_drawn(chromium, tmp_path):
    import cavitas

    view = _split_formate(parts={"formate": {"sites": [0, 1, 2, 3], "edge_copies": "one"}}, show_periodic_context=False)
    with pytest.warns(UserWarning, match="no whole copy of the molecule of sites \\[0, 1, 2, 3\\]"):
        cavitas.save_frames([view.structure, view.structure], tmp_path, frames=[0],
                            parts={"formate": {"sites": [0, 1, 2, 3], "edge_copies": "one"}}, bonds=[(0, 1, (-1, 0, 0)), (0, 2, (0, 0, 0)), (0, 3, (0, 0, 0))],
                            show_periodic_context=False, show_cavities=False)
