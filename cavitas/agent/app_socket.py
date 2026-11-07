"""The cavitas app's socket, spoken from Python (``spec/agent/channel.md``, "The Mac app as a carrier").

An app's record in ``$CAVITAS_AGENT_DIR`` says ``"kind": "app"`` and names a local socket (a Unix socket, or a named
pipe on Windows) in place of an interpreter's URL. The socket answers the hub's own routes with the same JSON, one line
a request and one a reply, so the verbs reach an app's panes exactly as they reach a notebook's views; only this
transport differs.
"""

from __future__ import annotations

import json
import os
import socket
import sys
from pathlib import Path
from typing import Any, Iterator
from urllib.parse import parse_qs

from ..identity import Refused


def is_app(session: dict[str, Any]) -> bool:
    return session.get("kind") == "app"


def on_socket(session: dict[str, Any]) -> bool:
    """Whether a session answers on a socket file (an app, or cloud cavitas) rather than an interpreter's URL."""
    return session.get("kind") in ("app", "cloud")


def forget(record: dict[str, Any]) -> None:
    """Remove the socket an app that has gone left behind; its descriptor is removed by whoever found it gone."""
    path = record.get("socket")
    if sys.platform != "win32" and isinstance(path, str) and Path(path).name.startswith("app-"):
        try:
            os.unlink(path)
        except OSError:
            pass


class _Line:
    """One connection to an app, read and written a JSON line at a time."""

    def __init__(self, session: dict[str, Any], timeout: float | None) -> None:
        self.session = session
        try:
            if sys.platform == "win32":
                self._file = open(session["socket"], "r+b", buffering=0)  # a named pipe opens as a file
                self._read = self._file.readline
                self._write = self._file.write
            else:
                self._socket = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
                self._socket.settimeout(timeout)
                self._socket.connect(session["socket"])
                self._file = self._socket.makefile("rwb", buffering=0)
                self._read = self._file.readline
                self._write = self._file.write
        except OSError as failure:
            raise Refused(f"the cavitas app (pid {session.get('pid')}) did not answer on its socket: {failure}",
                          "cavitas viewing  # lists the sessions that do") from None

    def send(self, body: dict[str, Any]) -> None:
        self._write((json.dumps({**body, "secret": self.session["secret"]}) + "\n").encode("utf-8"))

    def receive(self) -> Any:
        line = self._read()
        if not line:
            raise Refused(f"the cavitas app (pid {self.session.get('pid')}) closed the connection", "cavitas viewing")
        return json.loads(line.decode("utf-8"))

    def close(self) -> None:
        self._file.close()


def _body(route: str, body: Any, present: str | None = None) -> dict[str, Any]:
    """A hub route (``views``, ``call``, ``events?view=…&after=…``) as the app's request line.

    ``present`` (pop, quiet or hidden) says how the app presents itself while it answers, on every request a command
    sends, as the native client puts it.
    """
    name, _, query = route.partition("?")
    fields = {key: values[-1] for key, values in parse_qs(query).items()}
    return {"route": name, **fields, **(body or {}), **({"present": present} if present else {})}


def ask(session: dict[str, Any], route: str, body: Any = None, timeout: float = 60.0,
        present: str | None = None) -> Any:
    """One hub route's answer from an app, as `cavitas.agent.cli._ask` returns an interpreter's."""
    line = _Line(session, timeout)
    try:
        line.send(_body(route, body, present))
        return line.receive()
    finally:
        line.close()


def follow(session: dict[str, Any], route: str, present: str | None = None) -> Iterator[str]:
    """Each event an app sends on ``events``, as the JSON text an interpreter's stream carries."""
    line = _Line(session, None)
    try:
        line.send(_body(route, None, present))
        while True:
            yield json.dumps(line.receive())
    finally:
        line.close()
