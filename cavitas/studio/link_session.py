"""One scene mounted on the link hub: the name it answers under, its page, its peers and the routes it serves.

See :mod:`cavitas.studio.session` for the hub these sessions share and the
routes as a whole.
"""

from __future__ import annotations

import json
import queue
import threading
from collections.abc import Callable, Iterable, Sequence
from hashlib import blake2s
from http.server import BaseHTTPRequestHandler
from itertools import count
from time import time_ns
from typing import TYPE_CHECKING, Any
from urllib.parse import unquote

from .serving import ALLOWED_ORIGIN, read_body, send_empty, send_json

if TYPE_CHECKING:
    from .session import LinkHub


#: How long a quiet stream waits before sending a comment to keep itself open.
#: Well under the minute an idle proxy or a forwarded port tends to allow.
HEARTBEAT = 15.0

#: Readings held for a peer that has stopped collecting them. A camera in motion
#: fills this in about two seconds, after which the oldest are dropped: the peer
#: draws where the camera is, so a stale queue is worth less than a short one.
BACKLOG = 64

#: The two halves of a link, as the session names them. The window served from
#: here joins as ``linked``; ``source`` is the notebook it was opened from, which
#: in a host with a strict content policy is represented by Python rather than by
#: a connection of its own. See :func:`relay`.
SOURCE_PEER = "source"
LINKED_PEER = "linked"


#: How many hex digits name one scene on the hub. Ten is short enough to read
#: out over a call and to type from a screenshot, and 2**40 names is far more
#: than the handful a session mounts -- collisions are refused outright rather
#: than made unlikely, so the number only has to make the refusal rare enough
#: never to be met. See :func:`session_token`.
TOKEN_DIGITS = 10

#: What every name starts with, so the address says it is cavitas's: the app knows a link to a linked view by it
#: (``spec/desktop/app.md``, "Notebook links open in the app"; user, 2026-11-04: "can u also change it so that if its
#: cavitas-<10-hex>?").
TOKEN_PREFIX = "cavitas-"


_TOKEN_SEQUENCE = count()


def session_token() -> str:
    """``cavitas-`` and ten hex digits naming one scene, unique for the life of this interpreter.

    Time and a counter rather than :mod:`secrets`, because this is a name and
    not a password: everything the hub serves is on loopback, and a viewer that
    wants an address a stranger cannot guess is asking for
    :func:`cavitas.studio.present.serve`, which mounts the whole page behind a
    ``secrets.token_urlsafe``. What this has to be is *stable* while a window is
    open and *different* from its neighbours, and the counter is what guarantees
    the second for two scenes built inside the same nanosecond.
    """
    seed = f"{time_ns()}:{next(_TOKEN_SEQUENCE)}".encode("ascii")
    return TOKEN_PREFIX + blake2s(seed, digest_size=TOKEN_DIGITS // 2).hexdigest()


def is_token(text: str) -> bool:
    """Whether a path segment is shaped like a name the hub hands out."""
    digits = text.removeprefix(TOKEN_PREFIX)
    return (
        text.startswith(TOKEN_PREFIX)
        and len(digits) == TOKEN_DIGITS
        and all(digit in "0123456789abcdef" for digit in digits)
    )


#: Where a served page is told it is the linked half, and where to answer. The
#: name is agreed with ``web/src/link/protocol.ts`` and nothing else reads it.
_BOOTSTRAP_MARKER = "<head>"


def linked_page(page: str, *, session: str, state: Any | None = None, base: str = "/") -> str:
    """Mark one built page as the linked half of a session served from here.

    The reading is written in rather than fetched, so the window's first drawn
    frame already holds the turn the source camera was at instead of snapping to
    it once a stream connects.

    ``base`` is where on this server the scene is mounted, and it is a path
    rather than a whole address because the page answers wherever it was fetched
    from, which over a forwarded port is not the address this process knows
    itself by. It is written down rather than left to the browser to work out
    from the document's own URL: a window reloaded at ``/<token>`` without the
    trailing slash would resolve a relative base one segment too high and post
    its camera at the hub rather than at its scene.
    """
    bootstrap: dict[str, Any] = {"session": session, "base": base}
    if state is not None:
        bootstrap["state"] = state
    encoded = json.dumps(bootstrap, separators=(",", ":")).replace("</", "<\\/")
    index = page.find(_BOOTSTRAP_MARKER)
    if index < 0:
        raise ValueError("the Cavitas viewer bundle has no <head> to attach the link to")
    cut = index + len(_BOOTSTRAP_MARKER)
    return page[:cut] + f"<script>window.__CAVITAS_LINKED__={encoded};</script>" + page[cut:]


class _Peers:
    """Every open stream in one session, by the peer name that holds it."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._streams: dict[str, list[queue.Queue]] = {}

    def join(self, peer: str) -> queue.Queue:
        stream: queue.Queue = queue.Queue(maxsize=BACKLOG)
        with self._lock:
            self._streams.setdefault(peer, []).append(stream)
        return stream

    def leave(self, peer: str, stream: queue.Queue) -> None:
        with self._lock:
            streams = self._streams.get(peer, [])
            if stream in streams:
                streams.remove(stream)
            if not streams:
                self._streams.pop(peer, None)

    def publish(self, sender: str, messages: Iterable[Any]) -> None:
        """Give every peer but the sender a copy, dropping the oldest if it must."""
        with self._lock:
            targets = [
                stream
                for name, streams in self._streams.items()
                if name != sender
                for stream in streams
            ]
        for stream in targets:
            for message in messages:
                _offer(stream, message)


def _offer(stream: queue.Queue, message: Any) -> None:
    """Add one reading, making room for it by discarding the stalest."""
    try:
        stream.put_nowait(message)
        return
    except queue.Full:
        pass
    try:
        stream.get_nowait()
    except queue.Empty:
        pass
    try:
        stream.put_nowait(message)
    except queue.Full:
        # Another thread refilled it in between. The next reading replaces this
        # one anyway, so there is nothing here worth blocking a request over.
        pass


class LinkSession:
    """One scene on the hub: one page, one name, and the peers watching it.

    ``page`` is asked for its text on every request rather than captured once,
    so a window opened a second time carries the state as it stands now rather
    than as it stood when the session started.

    A session is not a server. It is mounted on one — :class:`LinkHub`, which
    owns the socket every scene in this interpreter shares — and it knows its
    own address only once it has been. Until then ``url`` is empty and ``port``
    is zero, which is the honest reading of a scene nobody can reach yet.
    """

    def __init__(
        self,
        page: Callable[[], str],
        *,
        session: str,
        token: str | None = None,
        title: str = "",
        on_state: Callable[[bytes], None] | None = None,
        pulls: Callable[[], dict[str, Any]] | None = None,
        on_export: Callable[[bytes], dict[str, Any]] | None = None,
        on_browse: Callable[[bytes], dict[str, Any]] | None = None,
        on_item: Callable[[bytes], dict[str, Any]] | None = None,
        on_search: Callable[[bytes], dict[str, Any]] | None = None,
        on_agent: Callable[[bytes], dict[str, Any]] | None = None,
        on_compute: Callable[[bytes], dict[str, Any]] | None = None,
        on_device: Callable[[bytes], dict[str, Any]] | None = None,
        data: Callable[[], dict[str, Any] | None] | None = None,
    ) -> None:
        self.session = session
        #: The scene itself, for the cavitas app to draw with its own: the ``data`` route.
        self._data = data
        self.token = session_token() if token is None else str(token)
        #: What the scene is called, for the list the hub serves at its root.
        self.title = str(title)
        self._page = page
        self._peers = _Peers()
        self._on_state = on_state
        self._pulls = pulls
        self._asked: dict[str, Callable[[bytes], dict[str, Any]] | None] = {
            "export": on_export,
            "browse": on_browse,
            "item": on_item,
            "search": on_search,
            "agent": on_agent,
            "compute": on_compute,
            "device": on_device,
        }
        self._hub: "LinkHub | None" = None
        #: Set the moment a browser pulls this scene's page, and the only honest
        #: answer to whether the address handed out is reachable. Everything else
        #: available here is a proxy: the socket is bound by this process and so
        #: always answers, and an editor asked to open the address reports that
        #: it issued the request rather than that any byte arrived. A forward
        #: standing in front of this port can accept a connection and relay
        #: nothing, which looks identical from both. See :meth:`fetched_within`.
        self._fetched = threading.Event()
        self.host = ""
        self.port = 0
        self.url = ""

    # ----------------------------------------------------------- mounting ---

    def mounted_on(self, hub: "LinkHub") -> None:
        """Take the address the hub gave this scene. Called by :meth:`LinkHub.mount`."""
        self._hub = hub
        self.host, self.port = hub.host, hub.port
        self.url = f"{hub.url}{self.token}/"

    def expect_fetch(self) -> None:
        """Forget that this page was ever fetched, before handing its address out.

        A scene fetched an hour ago says nothing about whether the address works
        now: a window can be open and in step, and the forward in front of the
        port can die under it while both ends go on believing. So the reading is
        cleared before each press and :meth:`fetched_within` then answers about
        that press rather than about the life of the session -- and about the
        port handed out with it: a window still open on an earlier port the hub
        keeps serving says nothing about this one, so only a fetch on
        :attr:`port` counts.
        """
        self._fetched.clear()

    def fetched_within(self, seconds: float) -> bool:
        """Whether a browser pulled this page inside ``seconds``.

        The wait is on the page actually being served, so it ends the instant
        the window loads rather than after a fixed delay. It is generous on
        purpose: a working forward answers in well under a second, and what the
        remaining seconds buy is not patience with the network but patience with
        a browser that has to start up first. Mistaking a cold browser for a
        dead forward would move this scene to another port while the window was
        still on its way to this one.
        """
        return self._fetched.wait(seconds)

    def stop(self) -> None:
        """Take this scene off the hub, closing the port if it was the last one.

        Streams already open are daemons and go with the process.
        """
        if self._hub is not None:
            self._hub.unmount(self.token)
            self._hub = None

    # ------------------------------------------------------------- routes ---

    def handle_get(self, route: str, handler: BaseHTTPRequestHandler) -> None:
        """Answer one GET already stripped of this scene's name.

        Anything that is not a route of its own serves the page, so a window
        reloaded at a path the browser remembers still gets the application.
        """
        if route == "events":
            fields = _query(handler.path.partition("?")[2])
            self.deliver_stream(handler, fields.get("session", ""), fields.get("peer", ""))
            return
        if route == "data":
            # The scene as the cavitas app takes it (`spec/desktop/app.md`, "Notebook links open in the app").
            data = self._data() if self._data is not None else None
            if data is None:
                handler.send_error(404)
                return
            send_json(handler, data, cors=True)
            return
        if route == "pull":
            reply = self.pull_reply()
            if reply is None:
                handler.send_error(404)
                return
            send_json(handler, reply, cors=True)
            return
        self.deliver_page(handler)

    def handle_post(self, route: str, handler: BaseHTTPRequestHandler) -> None:
        """Answer one POST already stripped of this scene's name."""
        if route == "publish":
            self.accept_publish(_body(handler))
            send_empty(handler, 204, cors=True)
            return
        if route == "state":
            if self.accept_state(_body(handler)):
                send_empty(handler, 204, cors=True)
                return
            handler.send_error(404)
            return
        if route in self._asked:
            answer = self.answer(route, _body(handler))
            if answer is None:
                handler.send_error(404)
                return
            send_json(handler, answer, cors=True)
            return
        handler.send_error(404)

    # -------------------------------------------------------------- peers ----

    def subscribe(self, peer: str) -> queue.Queue:
        """Join this session as a peer that is not a browser. See :func:`relay`."""
        return self._peers.join(peer)

    def unsubscribe(self, peer: str, stream: queue.Queue) -> None:
        self._peers.leave(peer, stream)

    def publish_from(self, peer: str, messages: Iterable[Any]) -> None:
        """Speak into the session as one of its peers, from Python."""
        self._peers.publish(peer, list(messages))

    # -------------------------------------------------------------- bodies ---

    def deliver_page(self, handler: BaseHTTPRequestHandler) -> None:
        if handler.server.server_address[1] == self.port:
            self._fetched.set()
        encoded = self._page().encode("utf-8")
        handler.send_response(200)
        handler.send_header("Content-Type", "text/html; charset=utf-8")
        handler.send_header("Content-Length", str(len(encoded)))
        handler.send_header("Cache-Control", "no-store, max-age=0")
        handler.end_headers()
        handler.wfile.write(encoded)

    def deliver_stream(self, handler: BaseHTTPRequestHandler, session: str, peer: str) -> None:
        if session != self.session:
            handler.send_error(404)
            return
        stream = self._peers.join(peer)
        handler.send_response(200)
        handler.send_header("Content-Type", "text/event-stream; charset=utf-8")
        handler.send_header("Cache-Control", "no-store, max-age=0")
        handler.send_header("Connection", "close")
        # Named for proxies that would otherwise hold a stream in a buffer and
        # deliver a live camera in bursts of several seconds.
        handler.send_header("X-Accel-Buffering", "no")
        handler.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
        handler.end_headers()
        try:
            handler.wfile.write(b": open\n\n")
            handler.wfile.flush()
            while True:
                try:
                    message = stream.get(timeout=HEARTBEAT)
                except queue.Empty:
                    handler.wfile.write(b": ping\n\n")
                else:
                    body = json.dumps(message, separators=(",", ":")).encode("utf-8")
                    handler.wfile.write(b"data: " + body + b"\n\n")
                handler.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError, ValueError):
            # The peer closed the window, reloaded, or lost the tunnel. The
            # browser reopens the stream by itself; this thread is simply done.
            pass
        finally:
            self._peers.leave(peer, stream)

    def accept_publish(self, body: bytes) -> None:
        try:
            payload = json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return
        if not isinstance(payload, dict) or payload.get("session") != self.session:
            return
        messages = payload.get("messages")
        if not isinstance(messages, Sequence) or isinstance(messages, (str, bytes)):
            return
        self._peers.publish(str(payload.get("peer") or ""), list(messages))

    def accept_state(self, body: bytes) -> bool:
        if self._on_state is None:
            return False
        self._on_state(body)
        return True

    def answer(self, question: str, body: bytes) -> dict[str, Any] | None:
        """Reply to one question the window posted, or None if this session takes none.

        A file to write, a directory to look inside, one member of a set and the
        cavities of the scene are one act here: the window waits, and whoever
        started the session either handed over something that answers or did not.
        """
        handler = self._asked.get(question)
        return None if handler is None else handler(body)

    def pull_reply(self) -> dict[str, Any] | None:
        """What the page's poll reads (`LoopbackTransport.poll`), or None if nobody asks."""
        return None if self._pulls is None else dict(self._pulls())


def _query(text: str) -> dict[str, str]:
    """The query string as plain fields. Small enough not to want urllib here."""
    fields = {}
    for part in text.split("&"):
        name, _, value = part.partition("=")
        if name:
            fields[name] = unquote(value)
    return fields


def _body(handler: BaseHTTPRequestHandler) -> bytes:
    """Everything the request carried, capped. See :func:`serving.read_body`."""
    return read_body(handler)
