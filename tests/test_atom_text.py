import io
import tempfile
from pathlib import Path

import numpy as np
import pytest

from cavitas.studio.atom_text import atom_text_specs

DOCUMENT = {
    "sites": [{"symbol": symbol} for symbol in ["C", "O", "O", "H", "H"]],
    "parts": [{"name": "hydrogens", "sites": [3, 4]}],
}


@pytest.mark.parametrize(
    ("value", "sites", "texts"),
    [
        (True, [0, 1, 2, 3, 4], ["0", "1", "2", "3", "4"]),
        ("O", [1, 2], ["1", "2"]),
        ("hydrogens", [3, 4], ["3", "4"]),
        ([0, 4], [0, 4], ["0", "4"]),
        (np.array([2]), [2], ["2"]),
        ({3: 1, 4: 2.50, 0: "$a$"}, [3, 4, 0], ["1", "2.5", "$a$"]),
        ({1: "a", 2: "β", 3: "*"}, [1, 2, 3], ["a", "β", "*"]),
        ({"sites": "O", "start": 1}, [1, 2], ["2", "3"]),
        ({"sites": {0: "Zn1"}, "start": 1}, [0], ["Zn1"]),
    ],
)
def test_atom_text_names_its_atoms_and_what_is_printed(value, sites, texts):
    (spec,) = atom_text_specs(value, DOCUMENT)
    assert spec["sites"] == sites and spec["texts"] == texts and len(spec["runs"]) == len(sites)


def test_a_list_of_dicts_is_one_spec_each_and_nothing_is_none():
    specs = atom_text_specs([{"sites": "H", "size": 9}, {"sites": {0: "x"}, "color": "#ffffff"}], DOCUMENT)
    assert [spec["sites"] for spec in specs] == [[3, 4], [0]] and specs[0]["size"] == 9.0 and specs[1]["color"] == "#ffffff"
    assert atom_text_specs(None, DOCUMENT) == atom_text_specs(False, DOCUMENT) == atom_text_specs([], DOCUMENT) == []


@pytest.mark.parametrize(
    ("value", "says"),
    [
        ({"start": 1.5}, "start= is a whole number"),
        ({9: 1}, "site indices of this structure"),
        ({"size": 0}, "size= is pixels above 0"),
        ({"size": float("nan")}, "size= is pixels above 0"),
        ({"colour": "red"}, "not colour"),
        ({3: None}, "a string, an integer or a finite float"),
        ({3: "$x"}, "never closes it"),
        ("N", "neither an element"),
    ],
)
def test_a_bad_atom_text_value_is_refused_by_name(value, says):
    with pytest.raises(ValueError, match=says):
        atom_text_specs(value, DOCUMENT)


def test_a_trace_refuses_atom_text():
    from cavitas.studio.trace import trace_document

    with pytest.raises(ValueError, match="save_frames"):
        trace_document(None, atom_text=True)


@pytest.mark.heavy
def test_painted_atom_text_stands_on_its_atoms_in_a_white_border(chromium):
    """Every text painted on a CO2 pair stands on its own atom (the bare picture under its centre is not ground), and the
    picture there now holds both near-black ink and white border."""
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
                        show_cavities=False, atom_scale=1.0)
    with tempfile.TemporaryDirectory() as scratch:
        shots = {}
        for name, printed in (("bare", None), ("printed", {0: "C", 1: "a", 2: "b", 3: "3", 4: "β", 5: "$\\alpha$"})):
            page = Path(scratch) / f"{name}.html"
            page.write_text(_page_with_marks(view, atom_text=printed) if printed else view.page_html(), encoding="utf-8")
            with _driven(page, width=600, height=400, scale=1, frames=None) as (tab, _):
                shots[name] = np.asarray(Image.open(io.BytesIO(_still(tab, transparent=False))).convert("RGB")).astype(int)
                if printed:
                    painted = tab.evaluate("window.cavitas.atomText('painted')")
    assert sorted(mark["site"] for mark in painted["texts"]) == [0, 1, 2, 3, 4, 5] and not painted["omitted"], painted
    for mark in painted["texts"]:
        x, y = (round(v) for v in mark["at"])
        assert np.abs(shots["bare"][y, x] - 255).sum() > 24, mark
        patch = shots["printed"][y - 6 : y + 7, x - 6 : x + 7]
        assert (patch.max(axis=2) < 60).any() and (patch.min(axis=2) > 240).any(), mark
