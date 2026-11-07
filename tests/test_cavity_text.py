import io
import tempfile
from pathlib import Path

import numpy as np
import pytest

from cavitas.studio.cavity_text import cavity_text_specs

DOCUMENT = {
    "sites": [{"symbol": "C"}],
    "cavities": [
        {"label": label, "group": label.rstrip("0123456789")} for label in ["A1", "A2", "B1", "B2", "B3"]
    ],
}


@pytest.mark.parametrize(
    ("value", "labels", "texts"),
    [
        (True, ["A1", "A2", "B1", "B2", "B3"], ["A1", "A2", "B1", "B2", "B3"]),
        ("A", ["A1", "A2"], ["A1", "A2"]),
        ("B3", ["B3"], ["B3"]),
        (["A1", "B"], ["A1", "B1", "B2", "B3"], ["A1", "B1", "B2", "B3"]),
        ({"B3": "SC", "A1": "LC"}, ["A1", "B3"], ["LC", "SC"]),
        ({"A": "large", "B": "small"}, ["A1", "A2", "B1", "B2", "B3"], ["large", "large", "small", "small", "small"]),
        ({"B": "SC", "B2": 2.35}, ["B1", "B2", "B3"], ["SC", "2.35", "SC"]),
        ({"cavities": {"A1": "2.35 $\\AA$"}, "size": 10}, ["A1"], ["2.35 $\\AA$"]),
        ({"color": "#1F1E1C"}, ["A1", "A2", "B1", "B2", "B3"], ["A1", "A2", "B1", "B2", "B3"]),
    ],
)
def test_cavity_text_names_its_cavities_and_what_is_printed(value, labels, texts):
    (spec,) = cavity_text_specs(value, DOCUMENT)
    assert spec["labels"] == labels and spec["texts"] == texts and len(spec["runs"]) == len(labels)


def test_a_list_of_dicts_is_one_spec_each_and_nothing_is_none():
    specs = cavity_text_specs([{"cavities": "A"}, {"cavities": {"B1": "SC"}, "size": 9, "periodic": True}], DOCUMENT)
    assert [spec["labels"] for spec in specs] == [["A1", "A2"], ["B1"]]
    assert specs[1]["size"] == 9.0 and specs[1]["periodic"] and not specs[0]["periodic"]
    assert not specs[0]["leader"] and cavity_text_specs({"leader": True}, DOCUMENT)[0]["leader"]
    assert cavity_text_specs(None, DOCUMENT) == cavity_text_specs(False, DOCUMENT) == cavity_text_specs([], DOCUMENT) == []


@pytest.mark.parametrize(
    ("value", "says"),
    [
        ("A9", "names 'A9'; the cavities are A1, A2, B1, B2, B3"),
        ({"C": "x"}, "names 'C'"),
        ({"size": 0}, "size= is pixels above 0"),
        ({"periodic": 1}, "periodic= is True or False"),
        ({"leader": "yes"}, "leader= is True or False"),
        ({"A1": None}, "text on a cavity is a string"),
        ({"A1": "$x"}, "never closes it"),
        (3, "cavities= is True, a label"),
    ],
)
def test_a_bad_cavity_text_value_is_refused_by_name(value, says):
    with pytest.raises(ValueError, match=says):
        cavity_text_specs(value, DOCUMENT)


def test_a_scene_without_cavities_is_refused_by_name():
    with pytest.raises(ValueError, match="needs cavity markers, and this scene carries none"):
        cavity_text_specs(True, {"sites": [], "cavities": []})


def test_a_trace_refuses_cavity_text():
    from cavitas.studio.trace import trace_document

    with pytest.raises(ValueError, match="save_frames"):
        trace_document(None, cavity_text=True)


@pytest.mark.heavy
def test_painted_cavity_text_stands_on_its_markers_in_a_white_border(chromium, monkeypatch):
    """Two cavities, one each side of a CO2: each text painted stands on its own marker's centre, and the picture there
    holds both near-black ink and white border."""
    from PIL import Image
    from pymatgen.core import Lattice, Structure

    import cavitas
    from cavitas.cavity.detection import Cavity
    from cavitas.studio.movie import _driven, _page_with_marks, _still

    lattice = Lattice.cubic(14.0)
    structure = Structure(lattice, ["C", "O", "O"], [[7, 7, 7], [8.16, 7, 7], [5.84, 7, 7]], coords_are_cartesian=True)
    cavities = [
        Cavity(label=label, fractional_coords=tuple(where), cartesian_coords=tuple(lattice.get_cartesian_coords(where)),
               free_radius=2.5, nearest_site_index=0)
        for label, where in (("A1", [0.3, 0.5, 0.5]), ("B1", [0.75, 0.5, 0.5]))
    ]
    # These are two supplied annotation markers, not maxima of the CO2 host's
    # single connected void. Declare their separate groups to test text layout.
    monkeypatch.setattr("cavitas.studio.document.cavity_grouping", lambda *a, **k: ([0, 1], None, None))
    view = cavitas.View(structure, cavities=cavities, camera_projection="orthographic", background_color="#ffffff",
                        label_cavities=False, show_cavities=True)
    with tempfile.TemporaryDirectory() as scratch:
        page = Path(scratch) / "scene.html"
        page.write_text(_page_with_marks(view, cavity_text={"A1": "LC", "B1": "$\\alpha$"}), encoding="utf-8")
        with _driven(page, width=600, height=400, scale=1, frames=None) as (tab, _):
            shot = np.asarray(Image.open(io.BytesIO(_still(tab, transparent=False))).convert("RGB")).astype(int)
            painted = tab.evaluate("window.cavitas.cavityText('painted')")
    assert sorted(mark["label"] for mark in painted["texts"]) == ["A1", "B1"] and not painted["omitted"], painted
    (left,), (right,) = ([mark for mark in painted["texts"] if mark["label"] == label] for label in ("A1", "B1"))
    assert left["at"][0] < right["at"][0] and abs(left["at"][1] - right["at"][1]) < 1, painted
    for mark in painted["texts"]:
        x, y = (round(v) for v in mark["at"])
        patch = shot[y - 6 : y + 7, x - 6 : x + 7]
        assert (patch.max(axis=2) < 60).any() and (patch.min(axis=2) > 240).any(), mark


@pytest.mark.heavy
def test_a_text_an_arrow_covers_is_moved_out_and_the_arrow_kept(chromium, monkeypatch):
    """An arrow from the CO2 runs across B1's centre: with no leader=True, B1's text moves inside its marker or out on
    a leader, clear of the arrow; A1's stays on its centre; the arrow is painted where it was given."""
    from pymatgen.core import Lattice, Structure

    import cavitas
    from cavitas.cavity.detection import Cavity
    from cavitas.studio.movie import _driven, _page_with_marks, _still

    lattice = Lattice.cubic(14.0)
    structure = Structure(lattice, ["C", "O", "O"], [[7, 7, 7], [8.16, 7, 7], [5.84, 7, 7]], coords_are_cartesian=True)
    cavities = [
        Cavity(label=label, fractional_coords=tuple(where), cartesian_coords=tuple(lattice.get_cartesian_coords(where)),
               free_radius=2.5, nearest_site_index=0)
        for label, where in (("A1", [0.3, 0.5, 0.5]), ("B1", [0.75, 0.5, 0.5]))
    ]
    # These are two supplied annotation markers, not maxima of the CO2 host's
    # single connected void. Declare their separate groups to test text layout.
    monkeypatch.setattr("cavitas.studio.document.cavity_grouping", lambda *a, **k: ([0, 1], None, None))
    view = cavitas.View(structure, cavities=cavities, camera_projection="orthographic", background_color="#ffffff",
                        label_cavities=False, show_cavities=True)
    arrow = {"sites": [0], "direction": [1, 0, 0], "foreshorten": False, "tail": [2.3, 0.0], "length": 2.4, "merge": 0}
    with tempfile.TemporaryDirectory() as scratch:
        page = Path(scratch) / "scene.html"
        page.write_text(_page_with_marks(view, cavity_text={"A1": "LC", "B1": "SC"}, arrows=[arrow]), encoding="utf-8")
        with _driven(page, width=600, height=400, scale=1, frames=None) as (tab, _):
            _still(tab, transparent=False)
            painted = tab.evaluate("window.cavitas.cavityText('painted')")
            marks = tab.evaluate("window.cavitas.arrows('painted')")["marks"]
    places = {mark["label"]: mark["place"] for mark in painted["texts"]}
    assert places["A1"] == "centre" and places["B1"] in ("nudged", "away") and not painted["omitted"], painted
    (moved,) = [mark for mark in painted["texts"] if mark["label"] == "B1"]
    (drawn,) = marks
    (tail, head), size = (drawn["tail"], drawn["head"]), moved["size"]
    if moved["place"] == "away":
        box = moved["box"]
        assert moved["leader"] and not moved["crowded"], moved
        assert box["top"] > max(tail[1], head[1]) + 2 or box["top"] + box["height"] < min(tail[1], head[1]) - 2 \
            or box["left"] > max(tail[0], head[0]) or box["left"] + box["width"] < min(tail[0], head[0]), (moved, drawn)
    else:
        assert abs(moved["at"][1] - tail[1]) > size / 2 + 2, (moved, drawn)
