"""Run-dependent validation and atomic Python layer operations."""
from copy import deepcopy
import json
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from cavitas.studio.layer_binding import bind
from cavitas.studio.layers import Layers
from cavitas.studio.records import SiteRecords

FIXTURE = json.loads((Path(__file__).parents[1] / "web/scripts/layers-schema.fixture.json").read_text())["description"]


def test_bind_preserves_serializable_source():
    source = deepcopy(FIXTURE)
    assert bind(source, 1, 2) == FIXTURE
    assert source == FIXTURE


@pytest.mark.parametrize("path,value,field", [
    (("time", "data", "primitives", 0, "centers", 0, "site"), 1, "site"),
    (("time", "data", "primitives", 0, "radii"), [], "radii"),
    (("time", "data", "primitives", 5, "triangles"), [0, 1, 9], "triangles"),
    (("time", "data", "primitives", 1, "sampleFrames"), [1, 0], "sampleFrames"),
    (("time", "data", "primitives", 8, "field", "values"), [0], "field.values"),
    (("charts", 0, "points", 1, "x"), 0, "points.x"),
    (("settings", "values", "draw"), 1, "settings.values"),
])
def test_bad_run_data_names_the_field(path, value, field):
    source = deepcopy(FIXTURE)
    node = source
    for key in path[:-1]:
        node = node[key]
    node[path[-1]] = value
    with pytest.raises(ValueError, match=field):
        bind(source, 1, 2)


def test_atom_ownership_is_atomic():
    empty = {"engineApi": "0.1.0", "periodicity": "cell", "time": {"mode": "static", "data": {
        "primitives": [], "atomChannels": [{"target": "opacity", "values": [0.5], "range": [0, 1], "output": [0, 1]}]}}}
    view = SimpleNamespace(document={"sites": [{}]}, selection=None, agent=SimpleNamespace(_live_pages=lambda: {}))
    layers = Layers(view)
    layers.set("a", empty)
    before = deepcopy(view.document)
    with pytest.raises(ValueError, match="already owned by layer a"):
        layers.set("b", empty)
    assert before == view.document
    with pytest.raises(ValueError):
        layers.update("a", {"engineApi": "0.1.0", "time": None})
    assert before == view.document
    layers.update("a", {"engineApi": "0.1.0", "visible": False})
    assert layers["a"]["visible"] is False
    layers.remove("a")
    layers.remove("a")
    assert not layers


def test_a_layer_is_set_on_a_scene_whose_sites_are_columns():
    sites = SiteRecords.of(["Al", "O"], np.zeros((2, 3)), np.zeros((2, 3)))
    layers = Layers(SimpleNamespace(document={"sites": sites}, selection=None, agent=SimpleNamespace(_live_pages=lambda: {})))
    values = {"engineApi": "0.2.0", "periodicity": "cell", "time": {"mode": "static", "data": {"primitives": [], "atomChannels": [{"target": "opacity", "values": [0.5, 1.0], "range": [0, 1], "output": [0, 1]}]}}}
    layers.set("a", values)
    assert list(layers) == ["a"]
