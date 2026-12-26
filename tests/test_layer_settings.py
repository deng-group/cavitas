"""The settings a layer declares are keywords of ``View`` and reach every layer that shares them."""
import pytest
from ase import Atoms

import cavitas

SCHEMA = {
    "type": "object",
    "properties": {
        "pathRadius": {"type": "number", "default": 0.1, "minimum": 0.02, "maximum": 1, "label": "Path radius", "help": "", "scope": "figure", "place": "scene"},
        "shown": {"type": "boolean", "default": True, "label": "Path shown", "help": "", "scope": "figure", "place": "scene"},
    },
}


def path(schema=SCHEMA):
    tube = {"id": "path", "primitive": "tube", "points": [{"cartesian": [0, 0, 0]}, {"cartesian": [1, 1, 1]}], "radius": 0.1}
    return {
        "engineApi": "0.1.0",
        "periodicity": "none",
        "time": {"mode": "static", "data": {"primitives": [tube]}},
        "settings": {"namespace": "org.example.paths", "schema": schema, "values": {"pathRadius": 0.1}},
    }


def atoms():
    return Atoms("Cu", positions=[[0, 0, 0]], cell=[4, 4, 4], pbc=True)


def test_a_layers_setting_is_a_keyword_of_the_view_in_every_layer_that_shares_it():
    view = cavitas.View(atoms(), layers={"one": path(), "two": path()}, org_example_paths_path_radius=0.4)
    for layer in ("one", "two"):
        assert view.layers[layer]["settings"]["values"]["pathRadius"] == 0.4


def test_a_value_the_schema_refuses_and_a_keyword_no_layer_declares_are_refused():
    with pytest.raises(ValueError, match="settings.values"):
        cavitas.View(atoms(), layers={"one": path()}, org_example_paths_path_radius=9)
    with pytest.raises((TypeError, ValueError), match="org_example_paths_width"):
        cavitas.View(atoms(), layers={"one": path()}, org_example_paths_width=1)


def test_one_namespace_with_two_schemas_is_refused():
    other = {"type": "object", "properties": {"shown": SCHEMA["properties"]["shown"]}}
    with pytest.raises(ValueError, match="namespace distinct"):
        cavitas.View(atoms(), layers={"one": path(), "two": path(other)})
