"""A view's link group and the control page: what the page is handed, and what is refused."""

import json

import pytest
from pymatgen.core import Structure

import cavitas
from cavitas.studio.link_group import group_document


@pytest.fixture(scope="module")
def structure():
    return Structure.from_file("tests/data/Al_0co2_empty.cif")


def test_a_view_in_a_group_carries_its_name_scope_and_channels(structure):
    view = cavitas.View(structure, cavities=(), link_group="board", link_scope="page-7", link=("rotation", "playhead"))
    assert view.document["linkGroup"] == {"name": "board", "scope": "page-7", "channels": ["rotation", "playhead"]}
    assert cavitas.View(structure, cavities=(), link_group="board").document["linkGroup"]["channels"] == ["rotation", "pan", "zoom", "playhead"]


def test_a_view_with_no_group_carries_none(structure):
    assert "linkGroup" not in cavitas.View(structure, cavities=()).document


@pytest.mark.parametrize("arguments,said", [
    ({"link": ("rotation",)}, "name the group with link_group="),
    ({"link_scope": "page"}, "name the group with link_group="),
    ({"link_group": ""}, "non-empty name"),
    ({"link_group": "board", "link": ("spin",)}, "'spin'; a link carries rotation, pan, zoom, playhead"),
])
def test_wrong_link_arguments_are_refused_by_name(structure, arguments, said):
    with pytest.raises(ValueError, match=said):
        cavitas.View(structure, cavities=(), **arguments)


def test_link_takes_the_names_split_takes():
    assert group_document("board", link=False)["channels"] == []
    assert group_document("board", link="zoom")["channels"] == ["zoom"]


def test_the_control_page_exports_with_no_structure(tmp_path):
    folder = cavitas.Controls("board", link_scope="page-7").export(tmp_path / "controls")
    manifest = json.loads((folder / "manifest.json").read_text())
    assert manifest["kind"] == "controls" and manifest["frameCount"] == 1
    assert json.loads((folder / "document.json").read_text()) == {"controls": {"name": "board", "scope": "page-7", "channels": ["rotation", "pan", "zoom", "playhead"]}}
    assert repr(cavitas.Controls("board", link=("rotation",))) == "Controls(link_group='board', link=('rotation',))"
