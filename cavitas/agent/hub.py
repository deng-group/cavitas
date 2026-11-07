"""Every view in this interpreter, reachable from a shell through the interpreter's one link port.

The agent channel adds no port. It mounts one more scene-shaped session on the hub that already serves this
interpreter's linked windows (:mod:`cavitas.studio.session`), under a name of its own, and writes where it is to a
record a shell can find: ``$CAVITAS_AGENT_DIR``, else ``~/.cache/cavitas/agent``, one file per interpreter. The
record carries a secret, readable by this user alone, that every request must present: the hub listens on a
loopback port that every account on the machine, and every page in the browser, can reach.

Routes, under ``/<token>/``: ``GET views`` (the views and their pages), ``POST call`` (one message of the set, for
one view) and ``GET events?after=N&view=V`` (the human's picks and frame changes as server-sent events).
"""

from __future__ import annotations

import atexit
import json
import os
import secrets
import socket
import threading
import time
import weakref
from collections import deque
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs

from .errors import Refused
from .target import need

SECRET_HEADER = "X-Cavitas-Agent"


def read_body(handler: BaseHTTPRequestHandler) -> bytes:
    return need("read_body")(handler)


def send_json(handler: BaseHTTPRequestHandler, payload: Any) -> None:
    need("send_json")(handler, payload)


def send_empty(handler: BaseHTTPRequestHandler, status: int) -> None:
    need("send_empty")(handler, status)
HEARTBEAT = 15.0
EVENTS_KEPT = 1000


def records_directory() -> Path:
    """Where interpreters say where they listen: ``$CAVITAS_AGENT_DIR``, else ``~/.cache/cavitas/agent``."""
    named = os.environ.get("CAVITAS_AGENT_DIR")
    return Path(named).expanduser() if named else Path.home() / ".cache" / "cavitas" / "agent"


def host_name() -> str:
    return socket.gethostname().split(".")[0]


class Events:
    """What the humans did, numbered, the last :data:`EVENTS_KEPT` of them."""

    def __init__(self) -> None:
        self._log: deque[dict[str, Any]] = deque(maxlen=EVENTS_KEPT)
        self._number = 0
        self._changed = threading.Condition()

    @property
    def last(self) -> int:
        return self._number

    def publish(self, event: dict[str, Any]) -> None:
        with self._changed:
            self._number += 1
            self._log.append({"seq": self._number, **event})
            self._changed.notify_all()

    def after(self, number: int, view: str | None = None, hold: float = 0.0) -> list[dict[str, Any]]:
        """Events past ``number`` for ``view`` (every view when None), waiting up to ``hold`` seconds for one."""
        deadline = time.monotonic() + hold
        with self._changed:
            while True:
                found = [event for event in self._log
                         if event["seq"] > number and (view is None or event["view"] == view)]
                left = deadline - time.monotonic()
                if found or left <= 0:
                    return found
                self._changed.wait(left)


class Interpreter:
    """The views this interpreter has open, and the session a shell reaches them through."""

    def __init__(self) -> None:
        self._views: dict[str, weakref.ref] = {}
        self._lock = threading.RLock()
        self.events = Events()
        self.session: AgentSession | None = None

    def add(self, view: Any) -> None:
        with self._lock:
            self._views[view.instance_id] = weakref.ref(view)
            if self.session is None:
                self.session = AgentSession(self)
                need("link_hub")().mount(self.session)

    def views(self) -> list[Any]:
        with self._lock:
            live = {name: ref() for name, ref in self._views.items()}
            self._views = {name: self._views[name] for name, view in live.items() if view is not None}
            return [view for view in live.values() if view is not None]

    def find(self, name: str | None) -> Any:
        """The view ``name`` names (an id, a prefix of one, or a title); the only view when None."""
        views = self.views()
        if name:
            matched = [view for view in views if view.instance_id == name] or [
                view for view in views if view.instance_id.startswith(name) or (view.title or "") == name]
            if len(matched) == 1:
                return matched[0]
            if matched:
                raise Refused(f"{name!r} names {len(matched)} views", "cavitas viewing  # then pass --view with an id")
            raise Refused(f"no view named {name!r} is open here", "cavitas viewing  # lists the open views")
        if len(views) == 1:
            return views[0]
        if not views:
            raise Refused("no view is open", "cavitas show PATH  # or view.show() in a notebook")
        raise Refused(f"{len(views)} views are open and none was named", "cavitas viewing  # then pass --view ID")

    def stop(self) -> None:
        with self._lock:
            if self.session is not None:
                self.session.stop()
                self.session = None


class AgentSession:
    """The hub's view of this interpreter's agent channel: a scene-shaped session that serves no page."""

    title = "agent channel"

    def __init__(self, interpreter: Interpreter) -> None:
        self.interpreter = interpreter
        self.token = need("session_token")()
        self.secret = secrets.token_urlsafe(24)
        self.host, self.port, self.url = "", 0, ""
        self._hub: Any = None
        self.record = records_directory() / f"{host_name()}-{os.getpid()}.json"

    def mounted_on(self, hub: Any) -> None:
        self._hub = hub
        self.host, self.port = hub.host, hub.port
        self.url = f"http://{hub.host}:{hub.port}/{self.token}/"
        self._write_record()

    def stop(self) -> None:
        self.record.unlink(missing_ok=True)
        if self._hub is not None:
            self._hub.unmount(self.token)
            self._hub = None

    def _write_record(self) -> None:
        self.record.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        written = {"host": host_name(), "pid": os.getpid(), "url": self.url, "secret": self.secret,
                   "started": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
        partial = self.record.with_suffix(".partial")
        descriptor = os.open(partial, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            json.dump(written, handle)
        partial.replace(self.record)

    def _allowed(self, handler: BaseHTTPRequestHandler) -> bool:
        if secrets.compare_digest(handler.headers.get(SECRET_HEADER, ""), self.secret):
            return True
        send_empty(handler, 403)
        return False

    def handle_get(self, route: str, handler: BaseHTTPRequestHandler) -> None:
        if not self._allowed(handler):
            return
        fields = {key: values[-1] for key, values in parse_qs(handler.path.partition("?")[2]).items()}
        if route == "views":
            send_json(handler, {"host": host_name(), "pid": os.getpid(),
                                "views": [view.agent.describe() for view in self.interpreter.views()]})
        elif route == "events":
            self._stream(handler, fields.get("view") or None, int(fields.get("after", self.interpreter.events.last)))
        else:
            send_empty(handler, 404)

    def handle_post(self, route: str, handler: BaseHTTPRequestHandler) -> None:
        if not self._allowed(handler):
            return
        if route != "call":
            send_empty(handler, 404)
            return
        try:
            request = json.loads(read_body(handler).decode("utf-8") or "{}")
            view = self.interpreter.find(request.get("view"))
            answer = {"ok": True, "view": view.instance_id,
                      "result": view.agent.call(str(request.get("method", "")), dict(request.get("params") or {}))}
        except Refused as refused:
            answer = refused.to_json()
        except (ValueError, TypeError, KeyError) as failure:
            answer = Refused(f"{type(failure).__name__}: {failure}", "cavitas COMMAND --help").to_json()
        send_json(handler, answer)

    def _stream(self, handler: BaseHTTPRequestHandler, view: str | None, after: int) -> None:
        if view is not None:
            try:
                view = self.interpreter.find(view).instance_id
            except Refused as refused:
                send_json(handler, refused.to_json())
                return
        handler.send_response(200)
        handler.send_header("Content-Type", "text/event-stream; charset=utf-8")
        handler.send_header("Cache-Control", "no-store, max-age=0")
        handler.send_header("Connection", "close")
        handler.end_headers()
        try:
            handler.wfile.write(b": open\n\n")
            handler.wfile.flush()
            while True:
                found = self.interpreter.events.after(after, view, HEARTBEAT)
                for event in found:
                    handler.wfile.write(b"data: " + json.dumps(event, separators=(",", ":")).encode() + b"\n\n")
                    after = event["seq"]
                if not found:
                    handler.wfile.write(b": ping\n\n")
                handler.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError, ValueError):
            pass


_INTERPRETER = Interpreter()
atexit.register(_INTERPRETER.stop)


def interpreter() -> Interpreter:
    return _INTERPRETER

