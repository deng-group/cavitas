"""numpy arrays in a layer: accepted in place, served a frame at a time, written only when saved."""
import gzip
import json
import re
from pathlib import Path

import numpy as np
import pytest

import cavitas
from cavitas import shapes
from cavitas.studio.document_codec import packed
from cavitas.studio.layer_arrays import holds_arrays, written
from cavitas.studio.layer_binding import ENGINE_API, bind
from cavitas.studio.stream_serving import answer

OLDER = json.loads((Path(__file__).parents[1] / "web/scripts/layers-0.1.0.fixture.json").read_text())
CURRENT = json.loads((Path(__file__).parents[1] / "web/scripts/layers-schema.fixture.json").read_text())["description"]
FRAMES, SITES = 5, 3


@pytest.fixture
def view():
    from ase import Atoms

    atoms = Atoms("AuCuO", positions=[[2, 2, 2], [5, 5, 5], [8, 3, 6]], cell=np.diag([10.0, 10.0, 10.0]), pbc=True)
    return cavitas.View(cavitas.Trajectory(atoms, np.repeat(atoms.positions[None], FRAMES, axis=0)), cavities=())


def test_a_ribbon_takes_two_widths_a_point() -> None:
    points = np.array([[0, 0, 0], [1, 0, 0], [2, 0, 0]], dtype=float)
    layer = bind(shapes.ribbon(points, points + [0, 0, 1], width=[[2, 2], [3, 0.5], [0.5, 0.5]], square=[1, 1, 0]), SITES, FRAMES)
    assert layer["time"]["data"]["primitives"][0]["widths"].tolist() == [2, 2, 3, 0.5, 0.5, 0.5]


def test_an_array_is_held_as_it_is_and_never_copied(view):
    values = np.random.default_rng(0).random(SITES)
    view.layers["colours"] = shapes.atom_colors(values)
    held = view.layers["colours"]["time"]["data"]["atomChannels"][0]["values"]
    assert np.shares_memory(held, values) and not held.flags.writeable
    view.layers["path"] = shapes.tube([[0, 0, 0], [1, 1, 1]])
    assert np.shares_memory(view.layers["colours"]["time"]["data"]["atomChannels"][0]["values"], values)


def test_a_saved_layer_holds_bytes_and_binds_to_the_same(view):
    points = np.arange(12.0).reshape(4, 3)
    description = bind(shapes.tube(points, values=[1, 2, 3, 4], label="Time"), SITES, FRAMES)
    saved = json.loads(json.dumps(written(description)))
    assert not holds_arrays(saved) and saved["engineApi"] == ENGINE_API
    assert bind(saved, SITES, FRAMES) == saved
    view.layers["path"] = description
    assert json.loads(json.dumps(packed(view.document)["layers"]["path"])) == saved


def test_a_live_page_asks_for_each_frame(view, tmp_path):
    values = np.lib.format.open_memmap(tmp_path / "values.npy", mode="w+", dtype="<f8", shape=(FRAMES, SITES))
    values[:] = np.arange(FRAMES * SITES).reshape(FRAMES, SITES)
    view.layers["colours"] = shapes.atom_colors(values, range=[0, 15])
    assert view.layers["colours"]["time"]["mode"] == "perFrame"
    view._fetching_page(urls=["frames"], live=True)
    pieces = view._pieces[1]
    status, body = answer(f"/frames/{pieces.token}/layer/0/3")
    assert status == 200 and np.array_equal(np.frombuffer(gzip.decompress(body), "<f4"), values[3])
    assert answer(f"/frames/{pieces.token}/layer/0/{FRAMES}")[0] == answer(f"/frames/{pieces.token}/layer/1/0")[0] == 404
    # The page that is open keeps its arrays when the view's layers change.
    view.layers["path"] = shapes.tube([[0, 0, 0], [1, 1, 1]])
    view._fetching_page(urls=["frames"], live=True)
    assert answer(f"/frames/{pieces.token}/layer/0/3")[0] == 200


@pytest.mark.parametrize("description,message", [
    (shapes.spheres(np.array([[0, 0, np.nan]])), "finite"),
    (shapes.spheres({"sites": [9]}), "a site from 0 to 2"),
    (shapes.tube(np.zeros((3, 3)), paths=[0, 2]), "at least two points a path"),
    (shapes.ribbon(np.zeros((3, 3)), np.ones((2, 3))), "one guide a point"),
    (shapes.ribbon(np.zeros((3, 3)), np.ones((3, 3)), width=np.ones(3)), "two positive lengths a point"),
    (shapes.ribbon(np.zeros((3, 3)), np.ones((3, 3)), square=[0, 1, 2]), "a 0 or a 1 a point"),
    (shapes.ribbon(np.zeros((3, 3)), np.ones((3, 3)), smooth=[0, 1, 1.5]), "a number in .0,1. a point"),
    (shapes.spheres([[0, 0, 0]], values=[3], palette=[{"value": 1, "color": "#ffffff", "label": "one"}]), "an entry for every value"),
    (shapes.atom_colors(np.zeros((FRAMES + 1, SITES))), f"the values of {FRAMES} frames"),
    (shapes.tube([[0, 0, 0], [1, 0, 0]], radius=shapes.setting("missing")), "missing to be a declared setting"),
    ({**shapes.tube([[0, 0, 0], [1, 0, 0]]), "engineApi": "0.3.0"}, "version 0.2.0 or older; this layer was written by version 0.3.0"),
])
def test_refusals_name_the_field(description, message):
    with pytest.raises(ValueError, match=message):
        bind(description, SITES, FRAMES)


def test_a_charts_points_are_left_as_they_are_however_many():
    chart = {"id": "a", "label": "A", "xLabel": "Frame", "yLabel": "a", "points": [{"x": x, "y": x if x % 7 else None} for x in range(400)]}
    layer = {**shapes.spheres([[0, 0, 0]]), "charts": [chart]}
    assert bind(layer, SITES, 400)["charts"] == [chart]
    assert written(layer)["charts"] == [chart]
    lines = {**chart, "lines": [{"label": "one", "points": chart["points"]}, {"label": "two", "color": "#112233", "points": chart["points"]}]}
    del lines["points"]
    assert bind({**layer, "charts": [lines]}, SITES, 400)["charts"] == [lines]


@pytest.mark.parametrize("chart,message", [
    ({"points": [{"x": x, "y": x} for x in range(400)], "bars": True}, None),
    ({"lines": [{"label": "one", "points": [{"x": x, "y": x} for x in range(400)]}], "frames": None}, None),
    ({}, "points for one line, or lines for several"),
    ({"bars": True, "lines": [{"label": "one", "points": [{"x": 0, "y": 0}]}]}, "points for its bars"),
    ({"bars": True, "points": [{"x": 0, "y": 0}], "frames": [0]}, "bars belong to no frame"),
    ({"lines": [{"label": "one", "points": [{"x": 0, "y": 0}]}, {"label": "two", "points": [{"x": 1, "y": 0}]}]}, 'every line at the same x; "two" is not at those of the first'),
    ({"points": [{"x": x, "y": x} for x in range(FRAMES + 1)]}, "or null where they belong to none, not 5 at 5"),
])
def test_a_chart_holds_one_line_several_or_bars(chart, message):
    layer = {**shapes.spheres([[0, 0, 0]]), "charts": [{"id": "a", "label": "A", "xLabel": "x", "yLabel": "y", **chart}]}
    if message is None:
        bind(layer, SITES, FRAMES)
    else:
        with pytest.raises(ValueError, match=message):
            bind(layer, SITES, FRAMES)


def test_texts_and_their_places_follow_the_frame():
    moving = np.arange(FRAMES * 6, dtype=float).reshape(FRAMES, 2, 3)
    layer = bind(shapes.labels(moving, ["a", "b"]), SITES, FRAMES)
    entries = layer["time"]["data"]["primitives"][0]["entries"]["frames"]
    assert layer["time"]["mode"] == "perFrame" and entries[3][1] == {"at": {"cartesian": moving[3, 1].tolist()}, "text": "b"}
    said = [[f"{frame} Å"] for frame in range(FRAMES)]
    following = bind(shapes.labels({"sites": [1]}, said), SITES, FRAMES)
    assert following["time"]["data"]["primitives"][0]["entries"]["frames"][4] == [{"at": {"site": 1}, "text": "4 Å"}]
    with pytest.raises(ValueError, match="one text a place, not 1 for 2"):
        shapes.labels([[0, 0, 0], [1, 1, 1]], ["a"])
    with pytest.raises(ValueError, match=f"the texts of {FRAMES} frames, not {FRAMES - 1}"):
        bind(shapes.labels(moving[1:], ["a", "b"]), SITES, FRAMES)


@pytest.mark.parametrize("description,message", [
    (shapes.spheres([[0, 0, 0], [1, 0, 0]], values=[1, 7], palette=[{"value": 1, "color": "#ffffff", "label": "one"}]), "an entry for every value; there is none for 7, and there are 1"),
    (shapes.atom_colors(np.zeros(5)), "one value per unique in-range site, not 5 values for 3 sites"),
    (shapes.atom_colors(np.zeros(2), sites=[0, 9]), "one value per unique in-range site, 0 to 2, not 9 at 1"),
    (shapes.field(np.zeros(9), shape=(2, 2, 2), level=0.5), "grid shape product samples, 2 x 2 x 2 = 8, not 9"),
    (shapes.spheres([[0, 0, 0]], radius=[-1.0]), "one positive radius per center, not -1 at 0"),
    (shapes.spheres([[0, 0, 0]], values=[1.0], range=(3, 2)), "an ascending range, not 3 to 2"),
    (shapes.tube([[0, 0, 0], [1, 0, 0]], frames=[0, 99]), "one in-range frame per point, 0 to 4, not 99 at 1"),
])
def test_a_refusal_says_what_it_got(description, message):
    with pytest.raises(ValueError, match=re.escape(message)):
        bind(description, SITES, FRAMES)


def test_a_place_that_is_no_point_is_refused():
    for places, message in (([[1, 2]], "places.0: expected x, y and z, not"), ([[1, 2, 3], [1, 2]], "places.1: expected x, y and z"), ([1.0, 2.0, 3.0, 4.0], "expected x, y and z for each place")):
        with pytest.raises(ValueError, match=message):
            shapes.spheres(places)


def test_an_option_no_shape_takes_is_refused_with_those_there_are():
    for make in (lambda: shapes.spheres([[0, 0, 0]], colour="#ffffff"), lambda: shapes.atom_colors([1.0, 2.0, 3.0], colour="#ffffff")):
        with pytest.raises(TypeError, match="layers.colour: expected one of .*, color, opacity"):
            make()


def test_a_layer_saved_by_0_1_0_is_converted():
    assert bind(OLDER, 1, 2) == CURRENT


def test_a_setting_stands_for_a_value():
    schema = {"type": "object", "properties": {"radius": {"type": "number", "default": 0.4, "label": "Radius"}}}
    layer = {**shapes.tube([[0, 0, 0], [1, 0, 0]], radius=shapes.setting("radius")), "settings": {"namespace": "demo", "schema": schema, "values": {}}}
    assert bind(layer, SITES, FRAMES)["time"]["data"]["primitives"][0]["radius"] == {"setting": "radius"}
    schema["properties"]["radius"]["default"] = -1
    with pytest.raises(ValueError, match="positive number"):
        bind(layer, SITES, FRAMES)


def test_an_open_page_is_told_where_to_ask_for_a_large_array(view, monkeypatch):
    from cavitas.studio import layers

    clock, sent = [0.0], []
    monkeypatch.setattr(layers.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(type(view.agent), "_live_pages", lambda self: {"page": {}})
    monkeypatch.setattr(type(view.agent), "send", lambda self, method, params: sent.append(json.loads(json.dumps(params))))
    values = np.arange(FRAMES * SITES, dtype=float).reshape(FRAMES, SITES)

    def asked(message):
        (resource,) = message["description"]["resources"].values()
        token, number = resource["key"].split(":")
        assert "data" not in resource and token == message["source"]["token"]
        return answer(f"/frames/{token}/layer/{number}/2")[0]

    view.layers["colours"] = shapes.atom_colors(values, range=[0, 15])
    view.layers["colours"] = shapes.atom_colors(values, range=[0, 9])
    assert sent[0]["description"]["resources"] == sent[1]["description"]["resources"]
    view.layers["colours"] = shapes.atom_colors(values + 1, range=[0, 9])
    assert asked(sent[0]) == asked(sent[2]) == 200
    clock[0] = 60.0
    view.layers["path"] = shapes.tube([[0, 0, 0], [1, 1, 1]])
    assert asked(sent[0]) == 404 and asked(sent[2]) == 200
    del view.layers["colours"]
    clock[0] = 120.0
    del view.layers["path"]
    assert asked(sent[2]) == 404
