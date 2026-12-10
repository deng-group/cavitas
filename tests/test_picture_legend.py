import io
import tempfile
from pathlib import Path

import numpy as np
import pytest

from cavitas.studio.picture_legend import legend_spec

DOCUMENT = {
    "sites": [{"symbol": "C"}, {"symbol": "O"}],
    "cavities": [{"label": "A1", "group": "A"}],
    "parts": [{"name": "guest", "sites": [1], "edge": {"color": "#ff3b30"}}, {"name": "plain", "sites": [0]}],
    "arrows": [{"sites": [1]}],
    "style": {},
}


def test_a_name_is_that_entry_with_its_defaults_in_a_column():
    legend = legend_spec("cavities", DOCUMENT)
    (entry,) = legend["entries"]
    assert entry["kind"] == "cavities" and entry["quantity"] == "radius" and entry["layout"] == "row"
    assert entry["length"] == 160 and entry["thickness"] == 10 and entry["size"] == 12 and entry["ticks"] is None
    assert entry["title"] is None and entry["opacity"] is None and entry["box"] is None
    assert legend["layout"] == "column" and legend["gap"] == 12 and legend["align"] == "start" and legend["box"] is None
    assert legend_spec(None, DOCUMENT) is None and legend_spec(False, DOCUMENT) is None


def test_entries_keep_the_order_given_in_a_list_or_a_dict():
    assert [entry["kind"] for entry in legend_spec(["atoms", {"text": "x"}, "cavities"], DOCUMENT)["entries"]] == ["atoms", "text", "cavities"]
    given = {"text": ["a", "b"], "parts": True, "arrows": True, "atoms": False, "layout": "row"}
    legend = legend_spec(given, DOCUMENT)
    assert [entry["kind"] for entry in legend["entries"]] == ["text", "parts", "arrows"] and legend["layout"] == "row"


def test_each_entry_resolves_its_own_keys():
    legend = legend_spec({
        "cavities": {"quantity": "volume", "ticks": [31, 54], "title": "", "opacity": 0.5, "box": True},
        "atoms": {"elements": ["al", "O"], "labels": {"Al": "Al (framework)"}, "sizes": "equal", "title": "Atoms"},
        "text": {"lines": [r"$E_\mathrm{a}$ = 0.41 eV"], "align": "center", "size": 9},
        "arrows": {"labels": {"arrow": "moves"}},
        "size": 10,
        "box": {"fill": None, "padding": 4},
    }, DOCUMENT)
    cavities, atoms, text, arrows = legend["entries"]
    assert cavities["ticks"] == [31.0, 54.0] and cavities["title"] == [] and cavities["opacity"] == 0.5
    assert cavities["box"] == {"fill": "ground", "border": "ink", "width": 0.75, "padding": 6.0, "radius": 3.0}
    assert atoms["elements"] == ["Al", "O"] and atoms["sizes"] == "equal" and atoms["size"] == 10
    assert atoms["labels"]["Al"][0]["text"] == "Al (framework)" and atoms["title"][0]["text"] == "Atoms"
    assert text["size"] == 9 and text["align"] == "center" and [run["text"] for run in text["lines"][0]][:2] == ["E", "a"]
    assert arrows["legend"]["place"] == "alone" and arrows["legend"]["labels"]["arrow"] == "moves" and arrows["size"] == 10
    assert legend["box"]["fill"] is None and legend["box"]["padding"] == 4


def test_each_entry_flows_its_own_way_and_auto_turns_them_all():
    legend = legend_spec({"atoms": {"layout": "wrap", "width": 160}, "text": {"lines": ["a", "b"], "layout": "row"},
                          "cavities": True, "arrows": True, "layout": "wrap", "width": 520}, DOCUMENT)
    atoms, text, cavities, arrows = legend["entries"]
    assert (atoms["layout"], atoms["width"], text["layout"], text["width"]) == ("wrap", 160.0, "row", None)
    assert cavities["layout"] == "row" and arrows["layout"] == "column" and arrows["legend"]["layout"] == "column"
    assert legend["layout"] == "wrap" and legend["width"] == 520 and legend["fit"] is None
    auto = legend_spec({"atoms": True, "cavities": {"layout": "column"}, "layout": "auto", "fit": [220, 420]}, DOCUMENT)
    assert [entry["layout"] for entry in auto["entries"]] == ["auto", "column"] and auto["fit"] == [220.0, 420.0]


def test_shapes_key_one_swatch_per_label_in_its_colour_and_style():
    from cavitas.viewer.shapes import shape_specs

    shapes = shape_specs([
        {"shape": "line", "from": (0, 0, 0), "to": (2, 0, 0), "style": "dashed", "color": "#d1495b", "label": "C–H···O hydrogen bond"},
        {"shape": "line", "from": (0, 1, 0), "to": (2, 1, 0), "color": "#2e86ab", "label": r"C$\cdot\cdot\cdot$F contact"},
        {"shape": "line", "from": (0, 2, 0), "to": (2, 2, 0), "style": "dashed", "color": "#d1495b", "label": "C–H···O hydrogen bond"},
        {"at": (5, 5, 5), "color": "#3b3b3b", "label": "density peak"},
        {"at": (6, 5, 5)},
    ])
    (entry,) = legend_spec({"shapes": {"title": "Contacts"}}, {**DOCUMENT, "shapes": shapes})["entries"]
    assert [(row["key"], row["color"], row["glyph"]) for row in entry["swatches"]] == [
        ("C–H···O hydrogen bond", "#d1495b", "dashed"), (r"C$\cdot\cdot\cdot$F contact", "#2e86ab", "solid"), ("density peak", "#3b3b3b", "disc")]
    assert entry["kind"] == "shapes" and entry["layout"] == "column" and entry["title"][0]["text"] == "Contacts"
    assert "$" not in "".join(run["text"] for run in entry["swatches"][1]["runs"])


def test_shapes_key_refuses_a_scene_without_labels_and_one_label_drawn_two_ways():
    from cavitas.viewer.shapes import shape_specs

    with pytest.raises(ValueError, match="give shapes= a label"):
        legend_spec("shapes", {**DOCUMENT, "shapes": shape_specs({"at": (0, 0, 0)})})
    clash = shape_specs([{"shape": "line", "from": (0, 0, 0), "to": (1, 0, 0), "color": "red", "label": "x"},
                         {"shape": "line", "from": (0, 0, 0), "to": (1, 0, 0), "color": "blue", "label": "x"}])
    with pytest.raises(ValueError, match=r"shapes\[0\] and shapes\[1\] share label='x'"):
        legend_spec("shapes", {**DOCUMENT, "shapes": clash})


def test_atoms_are_drawn_to_size_by_default():
    assert legend_spec("atoms", DOCUMENT)["entries"][0]["sizes"] == "drawn"


def test_a_pinned_scale_needs_no_cavities():
    document = {**DOCUMENT, "cavities": [], "style": {"cavitySizeRange": (1.94, 2.35)}}
    assert legend_spec("cavities", document)["entries"][0]["kind"] == "cavities"


@pytest.mark.parametrize(
    ("value", "says"),
    [
        (True, "legend= names what the key holds"),
        ("legends", "takes the entries"),
        ({"atoms": False}, "names no entry"),
        (["atoms", "atoms"], "names 'atoms' twice"),
        ({"cavities": {"quantity": "area"}}, "quantity= is one of 'radius', 'volume'"),
        ({"cavities": {"layout": "grid"}}, "cavities layout= is one of 'row', 'column', 'auto'"),
        ({"cavities": {"layout": "wrap"}}, "cavities layout= is one of 'row', 'column', 'auto'"),
        ({"arrows": {"layout": "wrap"}}, "arrows layout= is one of 'column', 'row', 'auto'"),
        ({"atoms": {"layout": "auto"}}, "turns with the key's own; give the key layout='auto'"),
        ({"atoms": {"layout": "wrap"}}, "legend atoms layout='wrap' breaks its lines at width="),
        ({"atoms": {"width": 100}}, "legend atoms width= is where layout='wrap' breaks"),
        ({"atoms": True, "layout": "wrap"}, "legend layout='wrap' breaks its lines at width="),
        ({"atoms": True, "layout": "wrap", "width": 0}, "legend width= is CSS pixels above 0"),
        ({"atoms": True, "layout": "auto"}, r"fits the key in fit=\(width, height\)"),
        ({"atoms": True, "layout": "auto", "fit": (100, -1)}, r"fits the key in fit=\(width, height\)"),
        ({"atoms": True, "fit": (100, 100)}, "legend fit= is the box layout='auto' fits"),
        ({"cavities": {"length": 0}}, "length= is CSS pixels above 0"),
        ({"cavities": {"thickness": -1}}, "thickness= is CSS pixels above 0"),
        ({"cavities": {"size": float("nan")}}, "size= is CSS pixels above 0"),
        ({"cavities": {"ticks": [1, "two"]}}, "ticks= is a list of finite numbers"),
        ({"cavities": {"opacity": 1.5}}, "opacity= is from 0 to 1"),
        ({"cavities": {"title": 3}}, "title= is words"),
        ({"cavities": {"colour": "red"}}, "legend cavities takes quantity"),
        ({"atoms": {"elements": ["Xx"]}}, "names 'Xx', which are not elements"),
        ({"atoms": {"sizes": "real"}}, "sizes= is one of 'drawn', 'equal'"),
        ({"parts": {"parts": ["host"]}}, "names 'host'; the parts are guest, plain"),
        ({"text": 3}, "legend text is a line or a list of lines"),
        ({"text": {"lines": ["$x"]}}, "never closes it"),
        ({"arrows": {"place": "inside"}}, "legend arrows takes labels"),
        ({"atoms": True, "box": {"shadow": 1}}, "legend box= is True, False, or a dict of fill"),
        ({"atoms": True, "box": {"padding": -2}}, "legend box padding= is CSS pixels, 0 or more"),
        ({"atoms": True, "align": "left"}, "align= is one of 'start', 'center', 'end'"),
    ],
)
def test_a_bad_legend_is_refused_by_name(value, says):
    with pytest.raises(ValueError, match=says):
        legend_spec(value, DOCUMENT)


def test_what_the_scene_lacks_is_refused_by_name():
    with pytest.raises(ValueError, match="cavity_size_range=\\(low, high\\)"):
        legend_spec("cavities", {**DOCUMENT, "cavities": []})
    with pytest.raises(ValueError, match="give parts= an edge"):
        legend_spec("parts", {**DOCUMENT, "parts": []})
    with pytest.raises(ValueError, match="give arrows= in the same call"):
        legend_spec("arrows", {**DOCUMENT, "arrows": []})


def test_view_carries_the_legend_and_refuses_a_second_key():
    from pymatgen.core import Lattice, Structure

    import cavitas

    structure = Structure(Lattice.cubic(10.0), ["C", "O"], [[0, 0, 0], [0.5, 0.5, 0.5]])
    view = cavitas.View(structure, legend={"atoms": {"elements": ["C", "O"]}}, cavities=[])
    assert view.document["legend"]["entries"][0]["elements"] == ["C", "O"]
    with pytest.raises(ValueError, match="both ask for the picture to be a key"):
        cavitas.View(structure, cavities=[], legend="atoms", arrow_legend={"place": "alone"})


@pytest.mark.heavy
def test_the_painted_bar_takes_the_markers_colours_at_its_ends(chromium):
    """A size scale pinned at 2.0 to 2.6 A: the picture is the key alone, as large as the page says it is, and the
    bar's two ends are the colours of a 2.0 and a 2.6 A marker; the out-of-range tick is left out and warned of."""
    from PIL import Image
    from pymatgen.core import Lattice, Structure

    import cavitas
    from cavitas.cavity.detection import Cavity
    from cavitas.studio.movie import _driven, _page_with_marks, _still, _warn_left_out

    lattice = Lattice.cubic(14.0)
    structure = Structure(lattice, ["C", "O", "O"], [[7, 7, 7], [8.16, 7, 7], [5.84, 7, 7]], coords_are_cartesian=True)
    cavities = [
        Cavity(label=label, fractional_coords=tuple(where), cartesian_coords=tuple(lattice.get_cartesian_coords(where)),
               free_radius=radius, nearest_site_index=0)
        for label, where, radius in (("A1", [0.3, 0.5, 0.5], 2.1), ("B1", [0.75, 0.5, 0.5], 2.5))
    ]
    view = cavitas.View(structure, cavities=cavities, background_color="#ffffff", cavity_color_by="size",
                        cavity_size_range=(2.0, 2.6))
    with tempfile.TemporaryDirectory() as scratch:
        page = Path(scratch) / "scene.html"
        page.write_text(_page_with_marks(view, legend={"cavities": {"opacity": 1, "ticks": [2.0, 2.3, 2.9]}}), encoding="utf-8")
        with _driven(page, width=600, height=400, scale=2, frames=None) as (tab, _):
            shot = np.asarray(Image.open(io.BytesIO(_still(tab, transparent=False))).convert("RGB")).astype(int)
            painted = tab.evaluate("window.cavitas.legend('painted')")
            with pytest.warns(UserWarning, match="tick 2.9 Å is outside the scale"):
                _warn_left_out(tab, "key.png")
    assert shot.shape[1] == pytest.approx(2 * painted["width"], abs=1) and shot.shape[0] == pytest.approx(2 * painted["height"], abs=1)
    (bar,) = [part for part in painted["entries"] if part["kind"] == "bar"]
    assert [tick["text"] for tick in bar["ticks"]] == ["2.00", "2.30"] and len(painted["omitted"]) == 1
    # The device pixel that holds the point: pixel k covers [k, k + 1), so half a CSS pixel inside either end is
    # wholly inside the bar wherever the labels' widths have put its ends.
    middle = int(2 * (bar["bar"]["top"] + bar["bar"]["height"] / 2))
    for x, colour in ((bar["bar"]["left"] + 0.5, bar["ends"][0]), (bar["bar"]["left"] + bar["bar"]["width"] - 0.5, bar["ends"][1])):
        want = np.array([int(colour[i : i + 2], 16) for i in (1, 3, 5)])
        assert np.abs(shot[middle, int(2 * x)] - want).max() <= 8, (x, shot[middle, int(2 * x)], colour)


@pytest.mark.heavy
def test_auto_fits_the_box_it_is_given_and_a_box_too_small_is_refused(chromium):
    """layout='auto' in a tall box lays the key out to fit it; in a box nothing fits, save_frames refuses before
    writing, naming the size the nearest arrangement needs."""
    from pymatgen.core import Lattice, Structure

    import cavitas
    from cavitas.studio.movie import _driven, _page_with_marks, _refuse_unfit_legend, _still

    structure = Structure(Lattice.cubic(10.0), ["Al", "O", "C", "H"], [[0, 0, 0], [0.5, 0, 0], [0, 0.5, 0], [0, 0, 0.5]])
    view = cavitas.View(structure, cavities=[], cavity_color_by="size", cavity_size_range=(1.94, 2.35))
    entries = {"cavities": True, "atoms": True, "text": ["CI-NEB, frame 7"]}
    for fit, fits in (((220, 420), True), ((100, 60), False)):
        with tempfile.TemporaryDirectory() as scratch:
            page = Path(scratch) / "scene.html"
            page.write_text(_page_with_marks(view, legend={**entries, "layout": "auto", "fit": fit}), encoding="utf-8")
            with _driven(page, width=600, height=400, scale=1, frames=None) as (tab, _):
                _still(tab, transparent=True)
                painted = tab.evaluate("window.cavitas.legend('painted')")
                if fits:
                    _refuse_unfit_legend(tab)
                else:
                    with pytest.raises(ValueError, match="no arrangement that fits fit=\\(100, 60\\)"):
                        _refuse_unfit_legend(tab)
        assert painted["fit"]["fits"] is fits, painted["fit"]
        if fits:
            assert painted["width"] <= 220 and painted["height"] <= 420 and painted["fit"]["entries"] == "column", painted["fit"]
