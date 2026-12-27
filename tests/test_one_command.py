"""One command, `cavitas`, answered alike by both implementations (spec/desktop/cloud-link.md, "One command").

Each verb runs through the Python package's `cavitas` and through the app's own client (`rust/cavitas-agent`, built
here with cargo) against one stand-in app socket, and both must send the app the same requests, print the same
answer and exit the same way. Also: the manual the package carries is the app's, and the app's client refuses what
only the package does.
"""

from __future__ import annotations

import base64
import io
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
PNG = b"\x89PNG\r\n\x1a\nstand-in picture"
SECRET = "s3cret"
VIEWS = [
    {"view": "p1", "title": "ALF.cif", "run": "a" * 64, "frames": 1, "sites": 104, "pages": []},
    {"view": "p2", "title": "md.extxyz", "run": "b" * 64, "frames": 40, "sites": 3000, "pages": []},
]
unix_only = pytest.mark.skipif(sys.platform == "win32", reason="the stand-in app listens on a Unix socket")


class StandIn:
    """An app as its socket answers: views, call, app and events, every request heard kept (its secret left out)."""

    def __init__(self, folder: Path, kind: str = "app") -> None:
        from cavitas.agent.hub import host_name

        self.folder, self.heard, self.pid = folder, [], os.getpid()
        self.path = str(folder / f"app-{self.pid}.sock")
        self.listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.listener.bind(self.path)
        self.listener.listen(16)
        threading.Thread(target=self._accept, daemon=True).start()
        (folder / f"{host_name()}-{kind}-{self.pid}.json").write_text(json.dumps(
            {"kind": kind, "host": host_name(), "pid": self.pid, "socket": self.path, "secret": SECRET,
             "title": "cavitas"}))

    def _accept(self) -> None:
        while True:
            try:
                connection, _ = self.listener.accept()
            except OSError:
                return
            threading.Thread(target=self._serve, args=(connection,), daemon=True).start()

    def _serve(self, connection: socket.socket) -> None:
        with connection, connection.makefile("rwb", buffering=0) as stream:
            for line in stream:
                body = json.loads(line)
                if body.pop("secret", None) != SECRET:
                    stream.write(b'{"ok": false, "error": "wrong secret", "fix": "read the descriptor"}\n')
                    continue
                self.heard.append(body)
                if body["route"] == "events":
                    view = body.get("view") or "p1"
                    stream.write((json.dumps({"event": "selection.changed", "view": view, "frame": 0,
                                              "picked": [{"site": 3, "image": [0, 0, 0]}]}) + "\n").encode())
                    return
                stream.write((json.dumps(self.answer(body)) + "\n").encode())

    @staticmethod
    def answer(body: dict) -> dict:
        ok = lambda result: {"ok": True, "result": result}  # noqa: E731
        method, params = body.get("method"), body.get("params", {})
        if body["route"] == "views":
            return {"host": "", "pid": 0, "views": VIEWS}
        if body["route"] == "call":
            view = body.get("view") or "p1"
            if method == "view.state":
                return {**ok({"frame": 0, "camera": {"zoom": 1}, "settings": {}, "picked": [],
                              "card": f"{view} card\nframe 0 of its run"}), "view": view}
            if method == "view.keywords":
                return ok({"keywords": [{"python": "stick_radius", "annotation": "float", "kind": "setting",
                                         "help": "the stick radius"}, {"python": "title", "kind": "scene"}]})
            if method == "view.capture":
                return ok({"png": base64.b64encode(PNG).decode()})
            if method == "checks.run":
                return {"ok": False, "error": "the app runs no checks yet", "fix": "cavitas check PATH"}
            if method == "signoff.record":
                return ok({"path": "/signed/one.json"})
            return {**ok({"heard": method, "view": view, "params": params}), "view": view}
        if body["route"] == "app":
            if method == "app.state":
                return ok({"tabs": [{"pane": "p1"}, {"pane": "p2"}], "focused": "p1"})
            if method == "app.capture":
                return ok({"png": base64.b64encode(PNG).decode()})
            if method == "app.present":
                return ok({"present": params.get("mode")})
            if params.get("pane") == "p9":
                return {"ok": False, "error": "no pane is called p9", "fix": "cavitas viewing"}
            return ok({"heard": method, "params": params})
        return {"ok": False, "error": f"no route is called {body['route']}", "fix": "cavitas help"}

    def close(self) -> None:
        self.listener.close()


@pytest.fixture(scope="module")
def native() -> Path:
    """The app's own client, built from this checkout."""
    cargo = shutil.which("cargo")
    built = ROOT / "rust" / "target" / "debug"
    if cargo:
        subprocess.run([cargo, "build", "-q", "-p", "cavitas-agent", "--bin", "cavitas"],
                       cwd=ROOT / "rust", check=True)
    elif os.environ.get("CAVITAS_NATIVE"):
        built = Path(os.environ["CAVITAS_NATIVE"]).parent
    if not (built / "cavitas").exists():
        pytest.skip("cargo is not installed and no CAVITAS_NATIVE names a built cavitas")
    return built


@pytest.fixture
def app(monkeypatch):
    folder = Path(tempfile.mkdtemp(prefix="cv-", dir="/tmp"))  # a Unix socket's path is short
    work = folder / "work"
    work.mkdir()
    agent = folder / "agent"
    agent.mkdir(mode=0o700)
    stand_in = StandIn(agent)
    monkeypatch.setenv("CAVITAS_AGENT_DIR", str(agent))
    monkeypatch.chdir(work)
    yield stand_in
    stand_in.close()
    shutil.rmtree(folder, ignore_errors=True)


def outcome(code, out: str, err: str, heard: list) -> dict:
    def line(text):
        try:
            return json.loads(text)
        except ValueError:
            return text
    return {"exit": code, "out": [line(text) for text in out.splitlines()], "err": err, "heard": list(heard)}


def through_python(app: StandIn, arguments: list[str]) -> dict:
    from cavitas.__main__ import main

    app.heard.clear()
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        try:
            code = main(arguments)
        except SystemExit as stopped:
            code = stopped.code
    return outcome(code, out.getvalue(), err.getvalue(), app.heard)


def through_native(app: StandIn, native: Path, arguments: list[str]) -> dict:
    app.heard.clear()
    ran = subprocess.run([str(native / "cavitas"), *arguments], capture_output=True, text=True, timeout=60,
                         env={**os.environ, "HOME": str(app.folder.parent)})
    return outcome(ran.returncode, ran.stdout, ran.stderr, app.heard)


#: Every verb, its aliases and its refusals, as an agent would type them.
CASES = [
    ["viewing", "--json"], ["viewing"], ["state"], ["viewing", "--view", "md.extxyz", "--json"],
    ["viewing", "--view", "p", "--json"],
    ["watch", "--once"], ["watch", "--view", "p2", "--once"],
    ["set", "stick_radius=0.2", "--option", "camera_view=z", "--frame", "3", "--camera-angles", "30", "-20", "0",
     "--camera-zoom", "1.5", "--settings", '{"atomScale": 0.4}'],
    ["set", "--pane", "p2", "atom_scale=0.45", 'cavity_overrides={"A": {"opacity": 0.4}}'],
    ["set", "--view", "p2", "nothing"],
    ["keywords"], ["keywords", "--json"],
    ["select", "12", "40+1,0,0"], ["select", "--view", "p2", "--mode", "frame", "12@3", "40@3+1,0,-1"],
    ["select", "1@2", "3@4"], ["select", "--mode", "isolate", "1"], ["select", "x1"], ["select"],
    ["selection"], ["selection", "--pane", "p2"],
    ["annotate", "--atom-text", '{"sites": [1]}', "--arrows", '[{"from": 1, "to": 2}]'], ["annotate"],
    ["covering", "--target", '[1, 2, {"shape": "all"}]', "--margin", "2"], ["covering", "--target", "7"],
    ["shot", "-o", "out.png"], ["shot", "--window", "window.png"], ["shot", "--view", "p2", "--size", "800x600", "p2.png"],
    ["shot"],
    ["layers", "set", "glow"], ["layers", "remove", "glow", "--view", "p1"],
    ["check"], ["signoff", "--decision", "accept", "--note", "pose 3 is sound"],
    ["call", "view.state", "--view", "p1"], ["call", "app.windows"],
    ["call", "group.set", '{"distribution": "normalize"}'],
    ["launch"], ["--present", "hidden", "launch"], ["apps"], ["present", "pop"],
    ["open", "ALF.cif"], ["open", "md.xtc", "--topology", "md.pdb", "--split", "right", "--group", "g1"],
    ["close", "p2"], ["close", "p9"], ["focus", "p1"], ["window", "p2"], ["windows"], ["split", "p1", "down"],
    ["group", "--frames", "normalize", "rotation=on", "zoom=off"], ["group", "playhead=false"], ["group", "--frames", "leading"],
    ["group"], ["group", "spin=on"], ["group", "rotation=maybe"],
    ["graphics"], ["issue"], ["issue", "--title", "A pane turns grey", "--text", "Steps: open, switch"], ["measure"], ["measure", "--view", "p1", "--frames", "60", "--density", "1.5", "--gesture", "rotate"],
    ["manual"], ["skill", "install", "--dir", "skills"],
    ["sessions"], ["link", "cluster"],
    ["--present", "quiet", "set", "atom_scale=0.4"], ["--app", "1", "apps"], ["viewing", "--app", "1"],
]


@pytest.mark.heavy
@unix_only
@pytest.mark.parametrize("arguments", CASES, ids=[" ".join(case) for case in CASES])
def test_both_implementations_answer_each_verb_alike(app, native, arguments):
    python, rust = through_python(app, arguments), through_native(app, native, arguments)
    assert rust == python


def test_the_cases_name_every_verb():
    from cavitas.agent.app_cli import ALIASES, APP_VERBS, RESERVED
    from cavitas.agent.cli import VERBS

    named = {word for case in CASES for word in case if not word.startswith("-")}
    assert set(VERBS) | set(APP_VERBS) | set(RESERVED) | set(ALIASES) <= named


def test_the_package_carries_the_apps_manual():
    """`cavitas manual` from Python prints what the app's own `cavitas manual` prints."""
    assert (ROOT / "cavitas/agent/assets/SKILL.md").read_bytes() == (ROOT / "skill/SKILL.md").read_bytes()


@pytest.mark.heavy
@unix_only
def test_the_apps_cavitas_refuses_what_only_python_does_and_names_the_install(app, native):
    for arguments in (["show", "ALF.cif"], ["batch", "."], ["check", "ALF.cif"]):
        ran = through_native(app, native, arguments)
        assert ran["exit"] == 2 and "pip install cavitas" in ran["err"] and not ran["heard"], arguments


class CloudStandIn(StandIn):
    """Cloud cavitas as its socket answers the app's messages: its fields beside ``ok``, not under ``result``."""

    @staticmethod
    def answer(body: dict) -> dict:
        if body["route"] != "app":
            return {"ok": False, "error": f"the cloud service has no route {body['route']}", "fix": "routes: app"}
        return {"ok": True, "pane": "cloud:cluster#1", "heard": body.get("method")}


@unix_only
def test_with_no_app_here_the_app_verbs_reach_the_cloud_cavitas_and_open_takes_a_served_views_address(monkeypatch):
    folder = Path(tempfile.mkdtemp(prefix="cv-", dir="/tmp"))
    agent = folder / "agent"
    agent.mkdir(mode=0o700)
    cloud = CloudStandIn(agent, kind="cloud")
    monkeypatch.setenv("CAVITAS_AGENT_DIR", str(agent))
    try:
        address = "http://127.0.0.1:8766/cavitas-0a1b2c3d4e/"
        opened = through_python(cloud, ["open", address])
        assert opened["exit"] == 0, opened
        assert opened["heard"] == [{"route": "app", "method": "tab.open", "params": {"path": address}}]
        assert opened["out"] == [{"pane": "cloud:cluster#1", "heard": "tab.open"}]
    finally:
        cloud.close()
        shutil.rmtree(folder, ignore_errors=True)



@unix_only
def test_state_lists_what_answers_and_names_a_session_that_does_not(app):
    from cavitas.agent.hub import host_name

    stale = {"kind": "python", "host": host_name(), "pid": os.getpid(), "url": "http://127.0.0.1:9/0123456789/", "secret": "x"}
    (app.folder / f"{host_name()}-stale.json").write_text(json.dumps(stale))
    listed = through_python(app, ["state"])
    assert listed["exit"] == 0, listed
    answer = listed["out"][0]
    assert [view["view"] for view in answer["views"]] == ["p1", "p2"]
    assert answer["unreachable"] == [{"pid": os.getpid(), "url": stale["url"], "error": answer["unreachable"][0]["error"]}]
    assert "did not answer" in answer["unreachable"][0]["error"]
