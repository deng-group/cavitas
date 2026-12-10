"""``panel_place=``: the page the settings panel opens on, its refusals, and the ``panelPlace`` it writes (`spec/panel/python-parameters.md`)."""

import re
from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas
from cavitas.studio.panel_place import PANEL_PLACES

REPO = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="module")
def molecule():
    return Structure(Lattice.cubic(8), ["C", "O", "O"], [[0.5, 0.5, 0.5], [0.5, 0.5, 0.645], [0.5, 0.5, 0.355]])


def test_the_places_are_the_panels_own_without_cloud():
    source = (REPO / "web/src/state/store.ts").read_text(encoding="utf-8")
    listed = re.search(r"export const PANEL_PLACES[^=]*= \[(.*?)\];", source, re.S).group(1)
    assert set(re.findall(r'"([a-z]+)"', listed)) == set(PANEL_PLACES) | {"cloud"}


def test_a_place_is_written_into_the_scene_and_opens_the_panel(molecule):
    view = cavitas.View(molecule, cavities=(), panel_place="scene")
    assert view.document["panelPlace"] == "scene"
    assert view.document["style"]["panelOpen"] is True


def test_no_place_writes_nothing(molecule):
    assert "panelPlace" not in cavitas.View(molecule, cavities=()).document


def test_properties_opens_on_a_run_that_carries_energies(molecule):
    coordinates = []
    for step in range(3):
        coordinates.append(molecule.cart_coords + [0.1 * step, 0.0, 0.0])
    run = cavitas.Trajectory(molecule, np.asarray(coordinates))
    view = cavitas.View(run, cavities=(), properties={"energy": [0.0, 0.4, 0.1]}, panel_place="properties")
    assert view.document["panelPlace"] == "properties"


@pytest.mark.parametrize(
    ("options", "said"),
    [
        ({"panel_place": "Properties"}, "one of home, cavities, structure"),
        ({"panel_place": "tab"}, "widgets"),
        ({"panel_place": "cloud"}, "links servers"),
        ({"panel_place": "scene", "panel_open": False}, "leave one of them out"),
        ({"panel_place": "properties"}, "carries none"),
    ],
)
def test_refusals_name_what_is_accepted(molecule, options, said):
    with pytest.raises(ValueError, match=said):
        cavitas.View(molecule, cavities=(), **options)
