"""The lattice window and the anchor that names its corner (`cavitas/studio/cell_origin.py`)."""

from __future__ import annotations

import pytest

pytest.importorskip("pymatgen")

from pymatgen.core import Lattice, Structure  # noqa: E402

from cavitas.studio.web import _split_style  # noqa: E402


def _structure() -> Structure:
    return Structure(Lattice.cubic(10.0), ["C", "H", "O"], [[0.5, 0.76, 0.74], [0.5, 0.70, 0.82], [0.95, 0.10, 0.5]])


def _window(structure: Structure | None = None, **options: object) -> dict:
    return _split_style(dict(options), structure)["window"]


def test_an_atom_anchors_the_corner_as_ases_origo() -> None:
    assert _window(_structure(), window={"origo": 1}) == {"origin": [0.5, 0.70, 0.82], "offset": [0.0, 0.0, 0.0], "tolerance": 1.0}


def test_a_set_anchors_the_corner_at_its_lowest_coordinate_on_each_axis() -> None:
    # Made whole from atom 0 (0.5, 0.76, 0.74): atom 2 at y 0.10 is nearer as 1.10.
    window = _window(_structure(), window={"origo": [0, 1, 2]})
    assert window["origin"] == pytest.approx([0.5, 0.70, 0.5])


def test_a_tuple_is_a_point_and_offset_and_tolerance_pass_through() -> None:
    window = _window(_structure(), window={"origo": (0.1, 0.2, 0.3), "offset": (0.05, 0, -0.1), "tolerance": 0.5})
    assert window == {"origin": [0.1, 0.2, 0.3], "offset": [0.05, 0.0, -0.1], "tolerance": 0.5}


def test_a_resolved_window_is_taken_as_given() -> None:
    given = {"origin": [0.1, 0.2, 0.3], "offset": [0.0, 0.1, 0.0], "tolerance": 1.0}
    assert _window(window=given) == given


def test_center_on_is_the_retired_spelling() -> None:
    assert _window(center_on="cell")["origin"] == [0.0, 0.0, 0.0]
    assert _window(center_on="corner")["origin"] == [-0.5, -0.5, -0.5]
    assert _window(center_on=(0.5, 0.2, 0.5))["origin"] == pytest.approx([0.0, -0.3, 0.0])


def test_the_window_is_refused_by_name() -> None:
    with pytest.raises(ValueError, match="center_on by sites and a face is retired"):
        _window(_structure(), center_on={"sites": [0], "face": "ac"})
    with pytest.raises(IndexError, match="does not have"):
        _window(_structure(), window={"origo": [9]})
    with pytest.raises(ValueError, match="needs the one structure"):
        _window(window={"origo": 0})
    with pytest.raises(ValueError, match="not 'face'"):
        _window(_structure(), window={"origo": 0, "face": "ac"})
    with pytest.raises(ValueError, match="names atoms by index"):
        _window(_structure(), window={"origo": [0.1, 0.2, 0.3]})
    with pytest.raises(ValueError, match="tolerance is in angstroms"):
        _window(_structure(), window={"origo": 0, "tolerance": 5})
    with pytest.raises(ValueError, match="'extend' is retired"):
        _window(_structure(), window={"origo": 0, "extend": 1.05})
    with pytest.raises(ValueError, match="the same setting"):
        _window(_structure(), window={"origo": 0}, center_on="corner")
