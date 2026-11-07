"""The agent channel without a browser: a page played by a thread, the hub over real loopback HTTP, the verbs."""

import json
import os
import threading
import time
import urllib.error
import urllib.request

import pytest

pytestmark = pytest.mark.heavy

from cavitas.agent import Refused, Selection
from cavitas.agent import cli, hub
from cavitas.agent.channel import ViewAgent
from cavitas.studio import session

BAND = 9170


@pytest.fixture
def fresh(monkeypatch, tmp_path):
    """A fresh interpreter registry, its records under tmp_path, its hub on this suite's own ports (9170-9199)."""
    worker = int(os.environ.get("PYTEST_XDIST_WORKER", "gw0")[2:] or 0)
    monkeypatch.setattr(session, "DEFAULT_LINK_PORT", BAND + 4 * (worker % 7))
    monkeypatch.setenv("CAVITAS_AGENT_DIR", str(tmp_path / "agent"))
    monkeypatch.setenv("CAVITAS_SIGNOFFS", str(tmp_path / "signoffs"))
    interpreter = hub.Interpreter()
    monkeypatch.setattr(hub, "_INTERPRETER", interpreter)
    yield interpreter
    interpreter.stop()


class FakeView:
    def __init__(self, tmp_path, name="cavitas-0123456789abcdef"):
        source = tmp_path / f"{name}.cif"
        source.write_bytes(name.encode())
        self.instance_id, self.title, self.selection, self.structure = name, "ALF", None, None
        self.document = {"source": {"path": str(source)}, "sites": [{}] * 104}
        self.transports = []

    @property
    def agent(self):
        from cavitas.agent import agent_of

        return agent_of(self)


class Bell:
    name = "widget"

    def __init__(self):
        self.rung = threading.Event()

    def send(self, message):
        assert message == {"kind": "pull"}
        self.rung.set()


def play_page(agent, channel="loopback", bell=None, picked=()):
    """A page that says hello, then carries out whatever it is asked, as `web/src/lib/agent.ts` does."""
    page = f"page-{channel}"
    after = agent.answer({"kind": "hello", "page": page, "channel": channel, "frame": 0})["after"]
    carried = []

    def loop():
        nonlocal after
        while True:
            if bell is not None:
                bell.rung.wait()
                bell.rung.clear()
            for command in agent.answer({"kind": "poll", "page": page, "channel": channel, "after": after,
                                         "hold": 0 if bell else 2})["commands"]:
                after = command["seq"]
                carried.append(command)
                result = {"frame": 0, "camera": {"angles": [0, 0, 0], "offset": [0, 0, 0], "zoom": 1},
                          "settings": {}, "picked": list(picked), "card": "cavitas frame v1"}
                agent.answer({"kind": "reply", "page": page, "channel": channel, "for": command["id"],
                              "result": result})

    threading.Thread(target=loop, daemon=True).start()
    return carried


def off_main(work):
    box = {}

    def run():
        try:
            box["value"] = work()
        except Exception as failure:  # noqa: BLE001
            box["error"] = failure

    thread = threading.Thread(target=run)
    thread.start()
    thread.join(20)
    if "error" in box:
        raise box["error"]
    return box["value"]


def test_a_command_with_no_page_open_is_refused_with_the_fix(fresh, tmp_path):
    with pytest.raises(Refused, match="no page of view") as refused:
        view = FakeView(tmp_path)
        ViewAgent(view).set(frame=1)
    assert "cavitas show" in refused.value.fix


def test_a_served_page_carries_out_a_set_and_the_state_names_selections(fresh, tmp_path):
    view = FakeView(tmp_path)
    carried = play_page(view.agent, picked=[{"site": 7, "image": [1, 0, 0]}])
    assert view.agent.set(frame=0, settings={"stickRadius": 0.2})["frame"] == 0
    state = view.agent.state()
    assert state["selection"] == [Selection(view.agent.run, 0, 7, (1, 0, 0)).to_json()]
    assert [command["method"] for command in carried] == ["view.set", "view.state"]


def test_show_refuses_another_run_two_frames_isolate_and_an_unknown_setting(fresh, tmp_path):
    view = FakeView(tmp_path)
    agent = view.agent
    play_page(agent)
    with pytest.raises(Refused, match="name run"):
        agent.show([Selection("0" * 64, 0, 1)])
    with pytest.raises(Refused, match="one frame at a time"):
        agent.show(["1@0", "2@1"])
    with pytest.raises(Refused, match="isolate"):
        agent.show(["1"], mode="isolate")
    with pytest.raises(Refused, match="no setting is called notASetting"):
        agent.set(settings={"notASetting": 1})


def test_show_frame_moves_the_playhead_and_selection_get_reads_the_page(fresh, tmp_path):
    view = FakeView(tmp_path)
    agent = view.agent
    carried = play_page(agent)
    agent.show(["3@0", "5@0+1,0,0"], mode="frame")
    assert carried[-1]["params"] == {"picked": [{"site": 3, "image": [0, 0, 0]}, {"site": 5, "image": [1, 0, 0]}],
                                     "frame": 0}
    assert [atom.site for atom in agent.selection()] == [3, 5]


def test_a_notebook_page_is_rung_and_answers_from_another_thread(fresh, tmp_path):
    view = FakeView(tmp_path)
    bell = Bell()
    view.transports.append(bell)
    play_page(view.agent, channel="widget", bell=bell)
    assert off_main(lambda: view.agent.set(frame=0))["frame"] == 0


def test_inside_a_running_cell_a_notebook_page_queues_and_refuses_to_be_waited_on(fresh, tmp_path):
    view = FakeView(tmp_path)
    view.agent.answer({"kind": "hello", "page": "p", "channel": "widget", "frame": 0})
    assert view.agent.set(frame=0) == {"queued": True}
    with pytest.raises(Refused, match="only after the running cell ends") as refused:
        view.agent.state()
    assert refused.value.fix.startswith("run it from a shell")


def test_the_humans_pick_becomes_an_event_carrying_selections(fresh, tmp_path):
    view = FakeView(tmp_path)
    view.agent.answer({"kind": "hello", "page": "p", "channel": "loopback", "frame": 0})
    view.agent.answer({"kind": "event", "page": "p", "event": "selection.changed", "frame": 0,
                       "picked": [{"site": 12, "image": [0, -1, 0]}]})
    [event] = fresh.events.after(0, view.instance_id)
    assert event["event"] == "selection.changed"
    assert event["selections"] == [{"run": view.agent.run, "frame": 0, "site": 12, "image": [0, -1, 0]}]


def test_the_hub_answers_only_with_the_secret_and_the_verbs_reach_the_view(fresh, tmp_path, capsys):
    view = FakeView(tmp_path)
    play_page(view.agent)
    [record] = cli.sessions()
    assert record["pid"] == os.getpid()
    if os.name == "posix":
        assert oct((tmp_path / "agent" / f"{hub.host_name()}-{os.getpid()}.json").stat().st_mode)[-3:] == "600"
    with pytest.raises(urllib.error.HTTPError, match="403"):
        urllib.request.build_opener(urllib.request.ProxyHandler({})).open(record["url"] + "views", timeout=5)
    assert off_main(lambda: cli.call(None, "view.set", {"frame": 0}))["frame"] == 0
    options = cli_options("select", view=None, atoms=["1"], mode="isolate")
    assert off_main(lambda: cli.run(options)) == cli.REFUSED
    assert "isolate" in capsys.readouterr().err


def test_watch_prints_the_humans_pick_and_signoff_writes_one_record(fresh, tmp_path, capsys):
    view = FakeView(tmp_path)
    play_page(view.agent, picked=[{"site": 2, "image": [0, 0, 0]}])

    def pick_soon():
        time.sleep(0.5)
        view.agent.answer({"kind": "event", "page": "page-loopback", "event": "selection.changed", "frame": 0,
                           "picked": [{"site": 2, "image": [0, 0, 0]}]})

    threading.Thread(target=pick_soon, daemon=True).start()
    assert off_main(lambda: cli.run(cli_options("watch", view=None, once=True, timeout=10))) == 0
    event = json.loads(capsys.readouterr().out)
    assert event["selections"][0]["site"] == 2
    out = tmp_path / "decided.json"
    off_main(lambda: cli.run(cli_options("signoff", view=None, decision="accept", note="ok", out=out)))
    record = json.loads(out.read_text())
    assert record["decision"] == "accept" and record["run"] == view.agent.run
    assert record["view"]["selection"][0]["site"] == 2


def test_check_on_a_view_with_nothing_to_check_is_refused_by_name(fresh, tmp_path, capsys):
    view = FakeView(tmp_path)
    play_page(view.agent)
    assert off_main(lambda: cli.run(cli_options("check", view=None, path=None, names=None))) == cli.REFUSED
    assert capsys.readouterr().err.strip()


def test_every_verb_has_help_that_names_its_example_or_shape():
    import argparse

    parser = argparse.ArgumentParser(prog="cavitas")
    cli.add_verbs(parser.add_subparsers(dest="command"))
    for verb in cli.VERBS:
        text = parser._subparsers._group_actions[0].choices[verb].format_help()
        assert "--view" in text and len(text) > 300, verb


def cli_options(command, **values):
    import argparse

    return argparse.Namespace(command=command, **values)
