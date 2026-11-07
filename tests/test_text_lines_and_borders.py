"""Text in lines and the one border vocabulary every kind of text takes: ``halo`` and ``halo_width`` on ``text=``,
``atom_text=`` and ``cavity_text=``, ``text_halo`` and ``text_halo_width`` on a shape."""

import pytest

from cavitas.viewer.atom_text import atom_text_specs
from cavitas.viewer.cavity_text import cavity_text_specs
from cavitas.viewer.labels import label_runs, label_specs
from cavitas.viewer.shapes import shape_specs

DOCUMENT = {
    "sites": [{"symbol": symbol} for symbol in ["C", "O", "O"]],
    "parts": [],
    "cavities": [{"label": "A1", "group": "A"}],
}
LINE = {"shape": "line", "from": (0, 0, 0), "to": (2.62, 0, 0), "style": "dashed"}


def test_a_line_break_starts_the_next_line_of_runs_and_math_is_read_a_line_at_a_time():
    assert label_runs("O···H–C\n2.620 $\\AA$") == [
        {"text": "O···H–C", "italic": False, "bold": False, "scale": 1.0, "rise": 0.0},
        {"text": "2.620 Å", "italic": False, "bold": False, "scale": 1.0, "rise": 0.0, "line": 1},
    ]
    assert label_runs("CO$_2$") == label_runs("CO$_2$\n")[:2]
    assert [run.get("line", 0) for run in label_runs("a\n\nCO$_2$")] == [0, 2, 2]
    with pytest.raises(ValueError, match="never closes it on the same line"):
        label_runs("$E\n_a$")


def test_every_kind_of_text_takes_a_border_colour_or_none_and_a_width_in_pixels():
    (label,) = label_specs({"A\nB": {"sites": [0], "halo": "#ffffff", "halo_width": 2}}, DOCUMENT)
    assert (label["halo"], label["haloWidth"]) == ("#ffffff", 2.0) and "halo_width" not in label
    (atom,) = atom_text_specs({"sites": [0], "halo": None}, DOCUMENT)
    assert atom["halo"] is None and "haloWidth" not in atom
    (cavity,) = cavity_text_specs({"cavities": "A", "halo": "#000000", "halo_width": 1.5}, DOCUMENT)
    assert (cavity["halo"], cavity["haloWidth"]) == ("#000000", 1.5)
    (shape,) = shape_specs({**LINE, "text": "O···H–C\n2.620 Å", "text_halo": "#ffffff", "text_halo_width": 3, "leader": False})
    assert (shape["textHalo"], shape["textHaloWidth"], shape["leader"]) == ("#ffffff", 3.0, False)
    assert [run.get("line", 0) for run in shape["runs"]] == [0, 1]


def test_a_border_left_out_is_left_out_of_the_document_so_each_kind_keeps_its_own():
    (label,) = label_specs({"A": [0]}, DOCUMENT)
    (atom,) = atom_text_specs([0], DOCUMENT)
    (cavity,) = cavity_text_specs("A1", DOCUMENT)
    (shape,) = shape_specs({**LINE, "text": "x"})
    for spec in (label, atom, cavity):
        assert "halo" not in spec and "haloWidth" not in spec
    assert "textHalo" not in shape and "textHaloWidth" not in shape


@pytest.mark.parametrize(("call", "says"), [
    (lambda: label_specs({"A": {"sites": [0], "halo": 3}}, DOCUMENT), "halo= is a CSS colour"),
    (lambda: label_specs({"A": {"sites": [0], "halo_width": 0}}, DOCUMENT), "halo_width= is how far"),
    (lambda: label_specs({"A": {"sites": [0], "border": "#fff"}}, DOCUMENT), "halo, halo_width; not border"),
    (lambda: atom_text_specs({"sites": [0], "halo_width": -1}, DOCUMENT), "atom_text halo_width="),
    (lambda: atom_text_specs({"sites": [0], "halo": ""}, DOCUMENT), "atom_text halo="),
    (lambda: cavity_text_specs({"cavities": "A", "halo_width": "2px"}, DOCUMENT), "cavity_text halo_width="),
    (lambda: shape_specs({**LINE, "text": "x", "text_halo": 0}), "text_halo= is a CSS colour"),
    (lambda: shape_specs({**LINE, "text": "x", "text_halo_width": float("nan")}), "text_halo_width= is how far"),
])
def test_a_bad_border_is_refused_by_name(call, says):
    with pytest.raises(ValueError, match=says):
        call()
