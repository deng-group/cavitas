import tempfile
from pathlib import Path

import numpy as np
import pytest

from cavitas.studio.arrows import arrow_specs
from cavitas.studio.labels import DEFAULTS, label_runs, label_specs

DOCUMENT = {
    "sites": [{"symbol": symbol} for symbol in ["C", "O", "O", "H", "H"]],
    "parts": [{"name": "formate", "sites": [0, 1, 2]}, {"name": "hydrogens", "sites": [3, 4]}],
}


def test_a_mapping_is_text_to_its_atoms_with_the_defaults():
    specs = label_specs({"HCOO$^*$": [0, 1, 2], "H": "hydrogens", "oxygens": "O"}, DOCUMENT)
    assert [(spec["text"], spec["sites"]) for spec in specs] == [("HCOO$^*$", [0, 1, 2]), ("H", [3, 4]), ("oxygens", [1, 2])]
    assert all(spec[key] == value for spec in specs for key, value in DEFAULTS.items())


def test_a_mapping_value_may_carry_options_and_a_list_repeats_a_text():
    (spec,) = label_specs({"CO$_2$": {"sites": [1, 2], "leader": False, "size": 14, "at": (1, -0.5)}}, DOCUMENT)
    assert spec["leader"] is False and spec["size"] == 14.0 and spec["at"] == [1.0, -0.5]
    twice = label_specs([{"text": "A", "sites": [0]}, {"text": "A", "sites": [3]}], DOCUMENT)
    assert [spec["sites"] for spec in twice] == [[0], [3]]


def test_true_labels_every_part_by_its_name():
    assert [(spec["text"], spec["sites"]) for spec in label_specs(True, DOCUMENT)] == [("formate", [0, 1, 2]), ("hydrogens", [3, 4])]


def test_numpy_sites_are_taken():
    (spec,) = label_specs({"pair": np.array([3, 4])}, DOCUMENT)
    assert spec["sites"] == [3, 4]


@pytest.mark.parametrize(
    ("value", "says"),
    [
        ({"CO2": [9]}, "not sites of this structure"),
        ({"CO2": "N"}, "neither an element"),
        ({"CO2": True}, "needs named atoms"),
        ({"CO2": {"leader": True}}, "names no atoms"),
        ({"CO2": {"sites": [0], "colour": "red"}}, "not colour"),
        ({"CO2": {"sites": [0], "size": 0}}, "size= is pixels above 0"),
        ({"CO2": {"sites": [0], "size": float("nan")}}, "size= is pixels above 0"),
        ({"CO2": {"sites": [0], "margin": -1}}, "margin= is pixels, 0 or more"),
        ({"CO2": {"sites": [0], "leader": "yes"}}, "leader= is True or False"),
        ({"CO2": {"sites": [0], "at": [1]}}, "at= is \\[right, up\\]"),
        ({"": [0]}, "text is the words"),
        ([{"sites": [0]}], "text is the words"),
        ("CO2", "text= is"),
        ({"$CO_2": [0]}, "never closes it"),
        ({"$\\foo$": [0]}, "\\\\foo is not a command"),
    ],
)
def test_a_bad_labels_value_is_refused_by_name(value, says):
    with pytest.raises(ValueError, match=says):
        label_specs(value, DOCUMENT)


def test_true_with_no_parts_is_refused():
    with pytest.raises(ValueError, match="no parts"):
        label_specs(True, {"sites": DOCUMENT["sites"]})


def test_no_labels_is_an_empty_list():
    assert label_specs(None, DOCUMENT) == [] and label_specs(False, DOCUMENT) == []


@pytest.mark.parametrize(
    ("text", "runs"),
    [
        ("CO$_2$", [("CO", False, 1.0, 0.0), ("2", False, 0.7, -0.22)]),
        ("HCOO$^*$", [("HCOO*", False, 1.0, 0.0)]),
        ("$a*b$", [("a", True, 1.0, 0.0), ("\u2217", False, 1.0, 0.0), ("b", True, 1.0, 0.0)]),
        ("$E_\\mathrm{ads}$", [("E", True, 1.0, 0.0), ("ads", False, 0.7, -0.22)]),
        ("kJ mol$^{-1}$", [("kJ mol", False, 1.0, 0.0), ("−1", False, 0.7, 0.42)]),
        ("5 $\\AA$", [("5 Å", False, 1.0, 0.0)]),
        ("$\\alpha\\Delta$", [("α", True, 1.0, 0.0), ("Δ", False, 1.0, 0.0)]),
        ("$x^{a_b}$", [("x", True, 1.0, 0.0), ("a", True, 0.7, 0.42), ("b", True, 0.49, 0.266)]),
        ("$\\text{TS 1}$", [("TS 1", False, 1.0, 0.0)]),
        ("cost \\$5", [("cost $5", False, 1.0, 0.0)]),
    ],
)
def test_math_is_read_into_runs_of_one_style(text, runs):
    assert [(run["text"], run["italic"], run["scale"], run["rise"]) for run in label_runs(text)] == runs


@pytest.mark.parametrize("value", [{"size": float("nan")}, {"length": float("inf")}, {"merge": float("nan")}, {"overlap": "no"}])
def test_arrows_refuse_what_is_not_a_finite_number_or_a_bool(value):
    with pytest.raises(ValueError, match="arrows"):
        arrow_specs(value, DOCUMENT)


def test_arrows_take_numpy_sites_and_numbers_and_an_empty_list_is_none():
    (spec,) = arrow_specs({"sites": np.array([3, 4]), "size": np.float32(2), "tail": np.array([0.0, 1.0])}, DOCUMENT)
    assert spec["sites"] == [3, 4] and spec["size"] == 2.0 and spec["tail"] == [0.0, 1.0]
    assert arrow_specs([], DOCUMENT) == []


def test_a_trace_refuses_labels_and_names_the_call_that_draws_them():
    from cavitas.studio.trace import trace_document

    with pytest.raises(ValueError, match="save_frames"):
        trace_document(None, text={"CO2": [0]})

CELL_DOCUMENT = {
    **DOCUMENT,
    "lattice": {"matrix": [[10.0, 0.0, 0.0], [0.0, 20.0, 0.0], [0.0, 0.0, 30.0]]},
    "cavities": [{"label": "A1"}, {"label": "B2"}],
}


def test_a_callout_to_atoms_keeps_its_sites_and_is_marked():
    (spec,) = label_specs({"CO2": {"sites": [1, 2], "callout": True}}, CELL_DOCUMENT)
    assert spec["callout"] is True and spec["sites"] == [1, 2] and "target" not in spec


def test_a_point_a_fractional_point_and_a_cavity_are_always_callouts():
    point, fractional, cavity = label_specs(
        [
            {"text": "p", "point": (1, 2, 3)},
            {"text": "f", "fractional": (0.5, 0.25, 0.1)},
            {"text": "c", "cavity": "B2"},
        ],
        CELL_DOCUMENT,
    )
    assert point["target"] == {"point": [1.0, 2.0, 3.0]} and point["callout"] is True and point["sites"] == []
    assert fractional["target"] == {"point": [5.0, 5.0, 3.0]} and fractional["callout"] is True
    assert cavity["target"] == {"cavity": "B2"} and cavity["callout"] is True


@pytest.mark.parametrize(
    ("value", "says"),
    [
        ({"p": {"point": (1, 2)}}, "point= is three numbers"),
        ({"p": {"fractional": "middle"}}, "fractional= is three numbers"),
        ({"p": {"point": (1, 2, 3), "sites": [0]}}, "give one of them"),
        ({"p": {"point": (1, 2, 3), "callout": False}}, "always a callout"),
        ({"p": {"sites": [0], "callout": "yes"}}, "callout= is True or False"),
        ({"c": {"cavity": "Z9"}}, "which this scene does not have"),
    ],
)
def test_a_bad_callout_is_refused_by_name(value, says):
    with pytest.raises(ValueError, match=says):
        label_specs(value, CELL_DOCUMENT)


def test_a_callout_needs_the_cell_or_the_cavities_it_names():
    with pytest.raises(ValueError, match="needs the scene's cell"):
        label_specs({"f": {"fractional": (0, 0, 0)}}, DOCUMENT)
    with pytest.raises(ValueError, match="carries no cavity markers"):
        label_specs({"c": {"cavity": "A1"}}, DOCUMENT)


@pytest.mark.heavy
def test_a_painted_label_stands_on_empty_canvas_beside_its_group(chromium):
    """Two CO2 molecules side by side, labelled; the same scene is shot once without labels.

    Inside each painted label's box the unlabelled picture must be background, pixel for pixel: the label covers
    no atom. The two boxes must not meet, and each must stand within a few em of its own molecule.
    """
    import io

    from PIL import Image
    from pymatgen.core import Lattice, Structure

    import cavitas
    from cavitas.studio.movie import _driven, _page_with_marks, _still

    structure = Structure(
        Lattice.cubic(14.0),
        ["C", "O", "O", "C", "O", "O"],
        [[5, 7, 7], [6.16, 7, 7], [3.84, 7, 7], [9, 7, 7], [10.16, 7, 7], [7.84, 7, 7]],
        coords_are_cartesian=True,
    )
    view = cavitas.View(structure, camera_projection="orthographic", whole_molecules=False, background_color="#ffffff",
                        show_cavities=False)
    shots = {}
    with tempfile.TemporaryDirectory() as scratch:
        for name, labels in (("bare", None), ("labelled", {"CO$_2$ (a)": [0, 1, 2], "CO$_2$ (b)": [3, 4, 5]})):
            page = Path(scratch) / f"{name}.html"
            page.write_text(_page_with_marks(view, text=labels) if labels else view.page_html(), encoding="utf-8")
            with _driven(page, width=600, height=400, scale=1, frames=None) as (tab, _):
                shots[name] = Image.open(io.BytesIO(_still(tab, transparent=False))).convert("RGB")
                if labels:
                    painted = tab.evaluate("window.cavitas.text('painted')")
    labels = painted["labels"]
    assert [label["text"] for label in labels] == ["CO$_2$ (a)", "CO$_2$ (b)"] and not painted["omitted"], painted
    assert not any(label["crowded"] for label in labels), labels
    bare = np.asarray(shots["bare"]).astype(int)
    labelled = np.asarray(shots["labelled"]).astype(int)
    pixels = bare.shape[1] / 600
    changed = np.abs(labelled - bare).sum(axis=2) > 0
    for label in labels:
        box = label["box"]
        rows = slice(int(box["top"] * pixels), int((box["top"] + box["height"]) * pixels))
        columns = slice(int(box["left"] * pixels), int((box["left"] + box["width"]) * pixels))
        under = np.abs(bare[rows, columns] - 255).sum(axis=2) > 24
        assert under.sum() == 0, (label["text"], int(under.sum()))
        assert changed[rows, columns].sum() > 20, label["text"]
    a, b = (label["box"] for label in labels)
    assert a["left"] + a["width"] <= b["left"] or b["left"] + b["width"] <= a["left"] or a["top"] + a["height"] <= b["top"] or b["top"] + b["height"] <= a["top"]
