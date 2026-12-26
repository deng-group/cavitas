"""A feature's Python reached from a page of the process that runs it: the questions the page asks, and the run it is given."""

import io
import json
import threading
import time
import urllib.request

import numpy as np
import pytest

import cavitas
from cavitas import feature
from cavitas.feature import command
from cavitas.studio import stream_serving

pytestmark = pytest.mark.heavy


@pytest.fixture(autouse=True)
def commands(monkeypatch):
    monkeypatch.setattr(feature, "_commands", {})

    @command
    def about(run, job, scale=1):
        job.progress(1, 2)
        return {
            "values": {
                "frames": list(run.frames),
                "symbols": run.symbols,
                "run": [run.id, run.snapshot],
            },
            "arrays": {
                "positions": scale * run.positions,
                "cells": run.cells,
            },
        }

    @command
    def slow(run, job):
        while True:
            job.progress(1, 3)
            time.sleep(0.01)


def atoms(shift=0.0, edge=4.0):
    from ase import Atoms

    return Atoms("OH", positions=[[1 + shift, 1, 1], [2 + shift, 1, 1]], cell=[edge] * 3, pbc=True)


def ask(view, op, work="w", **more):
    return view.compute_request({"id": "1", "compute": {"op": op, "work": work, **more}})


def finished(view, work="w"):
    seen = 0
    while True:
        told = ask(view, "wait", work, seen=seen)
        assert told["ok"], told
        if told["end"] is not None:
            return told["end"]
        seen = told["seen"]


def run(view, name, first=0, last=0, **more):
    started = ask(view, "run", command=name, first=first, last=last, run="r", snapshot=3, **more)
    assert started == {"ok": True, "work": "w"}
    return finished(view)


def array(end, name):
    status, body = stream_serving.answer(f"frames/{end['token']}/compute/{end['arrays'][name]}/0")
    assert status == 200
    return np.load(io.BytesIO(body))


def test_a_structure_with_what_the_page_moved():
    view = cavitas.View(atoms(), cavities=False)
    end = run(view, "about", parameters={"scale": 2}, moved=[{"frame": 0, "sites": [1], "positions": [3.0, 3.0, 3.5]}])
    assert end["values"] == {"frames": [0], "symbols": ["O", "H"], "run": ["r", 3]}
    assert np.allclose(array(end, "positions"), [[[2, 2, 2], [6, 6, 7]]])
    assert ask(view, "release")["ok"]
    assert stream_serving.answer(f"frames/{end['token']}/compute/{end['arrays']['cells']}/0")[0] == 404


@pytest.mark.parametrize("stream", [False, True])
def test_the_frames_of_a_run_both_ends_included(stream):
    frames = [atoms(0.1 * step) for step in range(5)]
    view = cavitas.View(cavitas.Trajectory(frames[0], np.stack([frame.positions for frame in frames]), stream=stream), cavities=False)
    assert bool(view.document["frames"].get("stream")) is stream
    end = run(view, "about", 1, 3)
    assert end["values"]["frames"] == [1, 2, 3]
    assert np.allclose(array(end, "positions")[:, 0, 0], [1.1, 1.2, 1.3], atol=1e-6)
    ask(view, "release")
    assert run(view, "about", 3, 5)["error"] == "ValueError: frames 3 to 5 are not in this run (0 to 4)"


def test_a_run_whose_cell_changes_is_given_each_frames_cell():
    view = cavitas.View([atoms(edge=4.0 + step) for step in range(3)], cavities=False)
    end = run(view, "about", 0, 2)
    assert np.allclose(array(end, "cells")[:, 0, 0], [4, 5, 6])


def test_a_cancelled_work_ends_at_once_and_an_unknown_command_names_the_others():
    view = cavitas.View(atoms(), cavities=False)
    assert ask(view, "run", command="slow", first=0, last=0)["ok"]
    assert ask(view, "wait", seen=0)["progress"] == (1.0, 3.0)
    began = time.monotonic()
    ask(view, "cancel")
    assert finished(view) == {"error": "cancelled"}
    assert time.monotonic() - began < 1
    ask(view, "release")
    assert run(view, "msd")["error"] == 'there is no command "msd" here; the commands are: about, slow'


def test_a_work_let_go_before_it_ended_stops_though_its_cancel_comes_after():
    """A page that gives up sends both at once, and over a served route either may be answered first."""
    started, stopped = threading.Event(), threading.Event()

    @command
    def endless(run, job):
        started.set()
        try:
            while True:
                job.check()
                time.sleep(0.005)
        finally:
            stopped.set()

    view = cavitas.View(atoms(), cavities=False)
    assert ask(view, "run", command="endless", first=0, last=0)["ok"]
    assert started.wait(5)
    ask(view, "release")
    ask(view, "cancel")
    assert stopped.wait(5), "the function runs on with nobody waiting for it"


def test_a_command_on_the_view_comes_before_one_on_the_run_and_needs_no_coordinates(monkeypatch):
    monkeypatch.setattr(feature, "_view_commands", {})
    monkeypatch.setattr("cavitas.studio.feature_requests.run_on_screen", lambda *_: pytest.fail("no coordinates are wanted"))

    @command(view=True)
    def about(view, job, scale=1):
        if scale > 1:
            raise feature.Refused("one scale only")
        return {"values": {"sites": len(view.document["sites"])}}

    view = cavitas.View(atoms(), cavities=False)
    assert run(view, "about")["values"] == {"sites": 2}
    ask(view, "release")
    assert run(view, "about", parameters={"scale": 2}) == {"error": "one scale only"}


def test_a_page_finds_and_follows_the_cavities_of_the_view_that_drew_it():
    from pathlib import Path

    import ase.io

    frames = [ase.io.read(Path(__file__).parents[1] / "sample_data/Al_0co2-1.cif") for _ in range(2)]
    frames[1].positions += 0.05
    first = frames[0]
    from pymatgen.io.ase import AseAtomsAdaptor

    run_of_two = cavitas.Trajectory(AseAtomsAdaptor.get_structure(first), np.stack([frame.positions for frame in frames]))
    view = cavitas.View(run_of_two, cavities=False)
    asked = {"feature": "cavitas.cavity", "parameters": {"frame": 0, "member": None, "min_radius": None, "min_separation": None, "accuracy": "low", "opening": False}}
    found = run(view, "search", **asked)["values"]["document"]
    assert [cavity["label"] for cavity in found["cavities"]] == [cavity["label"] for cavity in view.cavities]
    assert found["cavities"]
    ask(view, "release")
    del asked["parameters"]["frame"]
    asked["parameters"].update(start=0, end=2)
    assert run(view, "follow", **asked)["values"] == {"kept": 1}  # the other frame was searched already
    ask(view, "release")
    del asked["parameters"]["start"], asked["parameters"]["end"]
    linked = run(view, "link", **asked)["values"]
    assert len(linked["cavityTrack"]["frames"]) == 2
    assert linked["document"]["frames"]["cavityTrack"] == linked["cavityTrack"]


def test_a_served_page_asks_over_its_own_route():
    view = cavitas.View(atoms(), cavities=False).serve()

    def post(question):
        body = json.dumps({"id": "q", "compute": question}).encode()
        with urllib.request.urlopen(urllib.request.Request(f"{view.url}compute", body, {"Content-Type": "application/json"})) as answer:
            return json.loads(answer.read())

    try:
        assert post({"op": "run", "work": "w", "command": "about", "first": 0, "last": 0}) == {"id": "q", "ok": True, "work": "w"}
        told = {"end": None, "seen": 0}
        while told["end"] is None:
            told = post({"op": "wait", "work": "w", "seen": told["seen"]})
        with urllib.request.urlopen(f"{view.url}frames/{told['end']['token']}/compute/{told['end']['arrays']['cells']}/0") as answer:
            assert answer.headers["Content-Encoding"] is None
            assert np.load(io.BytesIO(answer.read())).shape == (1, 3, 3)
    finally:
        view.stop()


def test_a_notebook_asks_over_its_widget_off_the_thread_that_delivers_messages():
    import threading

    from cavitas.studio.transport import _WIDGET_JS, WidgetTransport

    class Widget:
        def __init__(self):
            self.sent, self.arrived = [], threading.Event()

        def on_msg(self, hear):
            self.hear = hear

        def send(self, content):
            self.sent.append(content)
            self.arrived.set()

    transport = WidgetTransport.__new__(WidgetTransport)
    transport.widget = Widget()
    transport.bind_compute(cavitas.View(atoms(), cavities=False).compute_request)
    transport.widget.hear(transport.widget, {"cavitas": "compute", "request": {"id": "q", "compute": {"op": "cancel", "work": "w"}}}, [])
    assert transport.widget.arrived.wait(5)
    assert transport.widget.sent == [{"cavitas": "compute-result", "result": {"id": "q", "ok": True, "work": "w"}}]
    assert 'data?.cavitas === "compute"' in _WIDGET_JS and 'content?.cavitas === "compute-result"' in _WIDGET_JS
