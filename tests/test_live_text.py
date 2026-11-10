"""The text of every labelled object drawn over the live canvas, counted in pixels of a screenshot of the page.

``text=`` labels, a shape's ``text``, ``atom_text`` and ``cavity_text`` each stand centred on their anchor, in lines
centred on each other, in their ink inside their border, and follow the camera. ``window.cavitas.shownText()`` says
where each was drawn; the screenshot says what is there.
"""

import io
import tempfile
from pathlib import Path

import numpy as np
import pytest

LINE = "#2e86ab"


def _scene(monkeypatch, background):
    from pymatgen.core import Lattice, Structure

    import cavitas
    from cavitas.cavity.detection import Cavity

    lattice = Lattice.cubic(16.0)
    structure = Structure(lattice, ["C", "O", "O", "C", "O", "O"],
                          [[5, 8, 8], [6.16, 8, 8], [3.84, 8, 8], [11, 8, 8], [12.16, 8, 8], [9.84, 8, 8]],
                          coords_are_cartesian=True)
    cavities = [Cavity(label="A1", fractional_coords=(0.5, 0.78, 0.5), cartesian_coords=tuple(lattice.get_cartesian_coords([0.5, 0.78, 0.5])),
                       free_radius=2.5, nearest_site_index=0)]
    monkeypatch.setattr("cavitas.viewer.document.cavity_grouping", lambda *a, **k: ([0], None, None))
    return structure, cavities, lambda **keys: cavitas.View(structure, cavities=cavities, camera_projection="orthographic",
                                                            background_color=background, label_cavities=False, show_cavities=True, whole_molecules=False, **keys)


def _shots(page_html, *, camera=None):
    from PIL import Image

    from cavitas.viewer.page_driver import _driven

    with tempfile.TemporaryDirectory() as scratch:
        page = Path(scratch) / "scene.html"
        page.write_text(page_html, encoding="utf-8")
        with _driven(page, width=700, height=500, scale=1, frames=None) as (tab, _):
            shots = []
            for turn in [None, *([camera] if camera else [])]:
                if turn:
                    tab.evaluate(f"window.cavitas.setCamera({turn})")
                    tab.wait_for_timeout(300)
                tab.wait_for_timeout(200)
                pixels = np.asarray(Image.open(io.BytesIO(tab.screenshot())).convert("RGB")).astype(int)
                shots.append((pixels, tab.evaluate("window.cavitas.shownText()")))
            return shots


def _inside(pixels, box, pad=0):
    rows = slice(max(0, int(box["top"] - pad)), int(box["top"] + box["height"] + pad) + 1)
    columns = slice(max(0, int(box["left"] - pad)), int(box["left"] + box["width"] + pad) + 1)
    return pixels[rows, columns]


def _two_lines(patch):
    """Near-black ink in the box's upper and lower halves (its two lines): each half's count and the middle of its
    inked columns, and the ink in the two rows either side of the line between them."""
    dark = patch.max(axis=2) < 80
    half = dark.shape[0] // 2
    lines = []
    for rows in (dark[:half], dark[half:]):
        columns = np.flatnonzero(rows.any(axis=0))
        lines.append((int(rows.sum()), (columns.min() + columns.max()) / 2 if columns.size else None))
    return lines, int(dark[half - 1 : half + 1].sum())


def _ring(dark):
    """The pixels within one pixel of ink that are not ink: where a glyph's border stands."""
    grown = dark.copy()
    grown[1:] |= dark[:-1]
    grown[:-1] |= dark[1:]
    grown[:, 1:] |= dark[:, :-1]
    grown[:, :-1] |= dark[:, 1:]
    return grown & ~dark


def _assert_two_centred_lines(patch, centre, kind):
    lines, between = _two_lines(patch)
    assert all(count >= 8 for count, _ in lines), (kind, lines)
    assert all(abs(middle - centre) <= 2.5 for _, middle in lines), (kind, lines, centre)
    assert between <= 3, (kind, between)


@pytest.mark.heavy
def test_every_kind_of_text_is_drawn_live_in_two_centred_lines_inside_a_white_border(chromium, monkeypatch):
    """On a grey ground, so a white border cannot be the ground: a label on a CO2, text on an atom, on a cavity and on a
    dashed line, each two lines. In each box there is near-black ink in its upper and lower half with a clear row
    between them, each half's ink centred on the box, and white border pixels that the same scene without text does not have there."""
    from cavitas.viewer.movie import _page_with_marks

    structure, _, view_of = _scene(monkeypatch, "#9a9a9a")
    xyz = structure.cart_coords
    line = {"shape": "line", "from": xyz[1], "to": xyz[5], "style": "dashed", "color": LINE, "width": 0.25,
            "text": "O···O\n3.680 Å", "text_halo": "#ffffff", "text_color": "#111111"}
    marks = {"text": {"CO$_2$\nguest": {"sites": [3, 4, 5], "halo": "#ffffff", "color": "#111111", "at": [0, 2.2]}},
             "atom_text": {"sites": {0: "a\nb"}, "size": 11},
             "cavity_text": {"A1": "LC\n2.50"}}
    (bare, _), = _shots(_page_with_marks(view_of(shapes=[{**line, "text": None}])))
    (shot, shown), (turned, moved) = _shots(_page_with_marks(view_of(shapes=[line]), **marks), camera="{angles: [0, 40, 0], zoom: 1.3}")

    assert sorted(text["kind"] for text in shown) == ["atom", "cavity", "label", "shape"], shown
    for text in shown:
        patch, before = _inside(shot, text["box"], 2), _inside(bare, text["box"], 2)
        white = int((patch.min(axis=2) > 240).sum()) - int((before.min(axis=2) > 240).sum())
        _assert_two_centred_lines(_inside(shot, text["box"]), text["box"]["width"] / 2, text["kind"])
        assert white > 40, (text["kind"], white)
    shape = next(text for text in shown if text["kind"] == "shape")
    assert shape["halo"] == "#ffffff" and shape["color"] == "#111111"
    turned_shape = next(text for text in moved if text["kind"] == "shape")
    cavity, turned_cavity = (next(text for text in texts if text["kind"] == "cavity") for texts in (shown, moved))
    assert abs(turned_cavity["at"][1] - cavity["at"][1]) > 20, (cavity["at"], turned_cavity["at"])
    _assert_two_centred_lines(_inside(turned, turned_cavity["box"]), turned_cavity["box"]["width"] / 2, "turned cavity")
    _assert_two_centred_lines(_inside(turned, turned_shape["box"]), turned_shape["box"]["width"] / 2, "turned shape")


@pytest.mark.heavy
def test_a_dashed_lines_text_stands_on_its_middle_black_in_a_white_border_live_and_in_the_picture(chromium, monkeypatch):
    """On the default white ground, with no text keys but the text and ``leader=False``: live, the text's box is centred
    on the line's middle, black ink stands there, and the pixels bordering the glyphs, where the bare scene shows the
    line's own colour, are white; the saved picture puts the label's box on the same middle."""
    from cavitas.viewer.movie import _page_with_marks, _still
    from cavitas.viewer.page_driver import _driven

    structure, _, view_of = _scene(monkeypatch, "#ffffff")
    xyz = structure.cart_coords
    line = {"shape": "line", "from": xyz[1], "to": xyz[5], "style": "dashed", "color": LINE, "width": 0.3,
            "text": "O···O\n3.680 Å", "leader": False}
    # The scene opens on its 16 Å cell, twice the reach of its atoms: looked at closer, so the line is thick enough to border the text.
    page_html = _page_with_marks(view_of(shapes=[line], camera_zoom=2))
    (bare, _), = _shots(_page_with_marks(view_of(shapes=[{**line, "text": None}], camera_zoom=2)))
    (shot, shown), = _shots(page_html)
    (text,) = shown
    box = text["box"]
    assert abs(box["left"] + box["width"] / 2 - text["at"][0]) < 0.5 and abs(box["top"] + box["height"] / 2 - text["at"][1]) < 0.5
    line_colour = np.array([0x2e, 0x86, 0xab])
    patch, before = _inside(shot, box), _inside(bare, box)
    dark = patch.max(axis=2) < 80
    ring = _ring(dark)
    tinted = lambda pixels: np.abs(pixels - line_colour).sum(axis=-1) < 90
    assert dark.sum() > 60, int(dark.sum())
    assert tinted(before[ring]).sum() > 20, int(tinted(before[ring]).sum())
    assert tinted(patch[ring]).sum() <= 0.03 * ring.sum(), (int(tinted(patch[ring]).sum()), int(ring.sum()))
    assert (patch[ring].min(axis=-1) > 200).mean() > 0.5, float((patch[ring].min(axis=-1) > 200).mean())
    _assert_two_centred_lines(_inside(shot, box), box["width"] / 2, "shape")

    with tempfile.TemporaryDirectory() as scratch:
        page = Path(scratch) / "scene.html"
        page.write_text(page_html, encoding="utf-8")
        with _driven(page, width=700, height=500, scale=1, frames=None) as (tab, _):
            _still(tab, transparent=False)
            painted = tab.evaluate("window.cavitas.text('painted')")
    (label,) = painted["labels"]
    middle = [label["box"]["left"] + label["box"]["width"] / 2, label["box"]["top"] + label["box"]["height"] / 2]
    assert label["leader"] is None and label["place"] == "at"
    assert abs(middle[0] - text["at"][0]) < 1.5 and abs(middle[1] - text["at"][1]) < 1.5, (middle, text["at"])


@pytest.mark.heavy
def test_text_whose_object_is_out_of_view_is_not_drawn_and_a_scene_without_text_adds_no_canvas(chromium, monkeypatch):
    from cavitas.viewer.movie import _page_with_marks
    from cavitas.viewer.page_driver import _driven

    structure, _, view_of = _scene(monkeypatch, "#ffffff")
    xyz = structure.cart_coords
    line = {"shape": "line", "from": xyz[1], "to": xyz[5], "text": "far"}
    (_, shown), (_, panned) = _shots(_page_with_marks(view_of(shapes=[line])), camera="{offset: [400, 0, 0]}")
    assert [text["text"] for text in shown] == ["far"] and panned == [], panned
    with tempfile.TemporaryDirectory() as scratch:
        page = Path(scratch) / "bare.html"
        page.write_text(_page_with_marks(view_of(shapes=[{**line, "text": None}])), encoding="utf-8")
        with _driven(page, width=400, height=300, scale=1, frames=None) as (tab, _):
            assert tab.evaluate("document.querySelectorAll('canvas[data-cavitas-text]').length") == 0
