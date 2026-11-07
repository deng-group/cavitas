"""The verbs reach the cavitas app's panes through its socket, with the hub's own routes (spec/agent/channel.md)."""

import json
import os
import shutil
import socket
import sys
import tempfile
import threading
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="the stand-in app listens on a Unix socket")


@pytest.fixture
def app(monkeypatch):
    """A stand-in app: a record of kind app and a socket answering views, call and events as the app does."""
    from cavitas.agent.hub import host_name

    folder = Path(tempfile.mkdtemp(prefix="cv-", dir="/tmp"))
    path = str(folder / "app.sock")
    heard = []
    listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    listener.bind(path)
    listener.listen(4)

    def answer(body):
        heard.append(body)
        if body.get("secret") != "s3cret":
            return {"ok": False, "error": "wrong secret", "fix": "read the descriptor"}
        if body["route"] == "views":
            return {"host": host_name(), "pid": os.getpid(), "views": [
                {"view": "p1", "title": "ALF.cif", "run": "a" * 64, "frames": 1, "sites": 104, "pages": []}]}
        if body["route"] == "call":
            return {"ok": True, "view": body["view"], "result": {"method": body["method"], "params": body["params"]}}
        return {"ok": False, "error": "no route", "fix": "-"}

    def serve():
        while True:
            try:
                connection, _ = listener.accept()
            except OSError:
                return
            with connection, connection.makefile("rwb", buffering=0) as stream:
                for line in stream:
                    stream.write((json.dumps(answer(json.loads(line))) + "\n").encode())

    threading.Thread(target=serve, daemon=True).start()
    (folder / f"{host_name()}-app-{os.getpid()}.json").write_text(json.dumps(
        {"kind": "app", "host": host_name(), "pid": os.getpid(), "socket": path, "secret": "s3cret", "title": "app"}))
    monkeypatch.setenv("CAVITAS_AGENT_DIR", str(folder))
    yield heard
    listener.close()
    shutil.rmtree(folder, ignore_errors=True)


def test_viewing_lists_the_apps_panes_and_set_reaches_one(app):
    from cavitas.agent import cli

    session, view = cli.find("p1")
    assert session["kind"] == "app" and view["title"] == "ALF.cif"
    result = cli.call("p1", "view.set", {"options": {"stick_radius": 0.2}})
    assert result == {"method": "view.set", "params": {"options": {"stick_radius": 0.2}}}
    assert app[-1] == {"route": "call", "view": "p1", "method": "view.set",
                       "params": {"options": {"stick_radius": 0.2}}, "secret": "s3cret"}
