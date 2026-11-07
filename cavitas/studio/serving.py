"""The one loopback HTTP server the three ways of showing a viewer share.

Cavitas puts a page in front of somebody in three situations, and until this
module existed each of them had grown a small server of its own. A one-use page
handed to a local browser, a page served over an SSH tunnel, and the session
behind the synchronised second window are all the same act: bind loopback,
answer a handful of routes with bytes that are already built, and stop again.
They differ only in which routes they answer, so they differ only in what they
hand to :class:`LoopbackServer`.

Having three of them meant three copies of the start-up and shut-down dance,
and it meant the copies drifted: the session server learnt HTTP keep-alive, an
idle timeout and the cross-origin headers a sandboxed notebook frame needs,
while the other two did not, and nobody fixing a header in one of them had any
reason to know the other two existed. One class ends that.

This is stdlib only, deliberately. Nothing here needs a framework: there are
four routes, no database, and the traffic at its busiest is a camera being
dragged, which is about sixteen small requests a second over one kept-alive
connection.
"""

from __future__ import annotations

import gzip
import json
import socket
import threading
from collections import OrderedDict
from collections.abc import Callable, Mapping
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

#: How often the serving thread looks up to see whether it was told to stop.
#: The standard library's half second is how long every ``stop`` waited.
SHUTDOWN_POLL_S = 0.01

#: How long a kept-alive connection may sit idle before its thread is given
#: back. Persistent connections are worth having and worth reclaiming: a window
#: reloaded a dozen times should not leave a dozen threads waiting on sockets
#: nobody is going to write to again.
IDLE_TIMEOUT = 60

#: The most a request body may carry, in bytes. Every route here takes small
#: JSON -- a camera reading, a save request, a structure the panel is handing
#: back -- and the largest of those is a structure, which is kilobytes. A
#: ``Content-Length`` is a claim by the client, so reading one without a limit
#: means a stranger can ask this process to allocate whatever they say.
MAX_BODY = 8 * 1024 * 1024

#: How long one request body may take to arrive. The idle timeout above covers
#: a connection nobody is using; this covers a connection somebody is using
#: one byte at a time, which holds a thread for as long as they care to.
BODY_TIMEOUT = 15

#: The port a loopback viewer asks for before it settles for whatever is free.
#:
#: A browser files everything a page remembers under that page's *origin*, and
#: an origin is the scheme, the host **and** the port. Binding port 0 asks the
#: kernel for whatever is going spare, which gave every run a fresh origin -- so
#: the settings somebody left the panel in were written to an address the next
#: run never visited. ``remember_settings`` was true, the write succeeded, and
#: the viewer opened on its defaults anyway. One stable port is the whole fix:
#: the second run reads what the first one wrote.
#:
#: It is a preference and never a requirement. Anything already holding it -- a
#: second interpreter's hub, an unrelated program, a socket still in
#: ``TIME_WAIT`` -- falls straight through to the kernel's own choice, which is
#: what every release before this one used. A viewer that loses the race loses
#: its memory of earlier sessions and nothing else.
#:
#: It is also the port an ``ssh -L`` set up once keeps working on, which is the
#: same argument from the other side: a forward is only worth setting up if the
#: address it forwards is the address the next session is at.
#:
#: The number is in the IANA dynamic range and clear of the ports these users
#: already have something on: 8000 and 8080 for a stray ``http.server``, 8888
#: for Jupyter, 8501 for Streamlit, 5000 and 5173 for the dev servers.
PREFERRED_PORT = 8731

#: The address a page fetched from here is allowed to answer on. A notebook
#: frame is sandboxed without ``allow-same-origin``, so its origin is opaque and
#: it sends ``Origin: null``; only a wildcard matches that, and a wildcard is
#: safe precisely because it forbids credentials.
ALLOWED_ORIGIN = "*"

#: What one route does with one request. It is handed the live request handler
#: rather than a description of the request, because some routes answer with a
#: body and one of them holds the connection open for as long as a window is
#: watching it.
Route = Callable[[BaseHTTPRequestHandler], None]


def read_body(handler: BaseHTTPRequestHandler) -> bytes:
    """Everything a request carried, or nothing if it claimed too much.

    Shared by every route that reads a body, so the cap is one number rather
    than one per caller. A request over the cap is answered 413 and its body is
    never read: refusing after allocating it would be no refusal at all.
    """
    declared = int(handler.headers.get("Content-Length") or 0)
    if declared < 0 or declared > MAX_BODY:
        send_empty(handler, 413)
        return b""
    previous = handler.connection.gettimeout()
    handler.connection.settimeout(BODY_TIMEOUT)
    try:
        return handler.rfile.read(declared)
    except OSError:
        return b""
    finally:
        handler.connection.settimeout(previous)


def send_bytes(
    handler: BaseHTTPRequestHandler,
    encoded: bytes,
    content_type: str,
    *,
    status: int = 200,
    cors: bool = False,
    encoding: str = "",
) -> None:
    """Send an already-built body without letting a browser retain it as a cache.

    Every response carries a ``Content-Length``, which is what a persistent
    connection needs in order to know where one ends. The single exception is
    the event stream, which cannot have one and says ``Connection: close``
    instead; it is written by its own route rather than through here.
    """
    handler.send_response(status)
    handler.send_header("Content-Type", content_type)
    if encoding:
        handler.send_header("Content-Encoding", encoding)
    handler.send_header("Content-Length", str(len(encoded)))
    handler.send_header("Cache-Control", "no-store, max-age=0")
    handler.send_header("Pragma", "no-cache")
    if cors:
        handler.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
    handler.end_headers()
    handler.wfile.write(encoded)


#: A page this large goes gzipped to a browser that accepts it: a million-site scene is hundreds of megabytes of
#: text, and over a link of a few megabytes a second it is minutes; gzip keeps a fifth of it.
COMPRESS_FROM = 1 << 20
#: The pages compressed so far, by the bytes they were compressed from: a page is built once and fetched again.
_compressed: OrderedDict[int, tuple[bytes, bytes]] = OrderedDict()


def _gzipped(encoded: bytes) -> bytes:
    held = _compressed.get(id(encoded))
    if held is None or held[0] is not encoded:
        held = (encoded, gzip.compress(encoded, compresslevel=1, mtime=0))
        _compressed[id(encoded)] = held
        while len(_compressed) > 4:
            _compressed.popitem(last=False)
    return held[1]


def send_html(handler: BaseHTTPRequestHandler, encoded: bytes, *, cors: bool = False) -> None:
    """Send one built page, gzipped when it is large and the browser takes gzip."""
    if len(encoded) >= COMPRESS_FROM and "gzip" in handler.headers.get("Accept-Encoding", ""):
        send_bytes(handler, _gzipped(encoded), "text/html; charset=utf-8", cors=cors, encoding="gzip")
        return
    send_bytes(handler, encoded, "text/html; charset=utf-8", cors=cors)


def send_json(handler: BaseHTTPRequestHandler, payload: Any, *, cors: bool = False) -> None:
    """Send one small answer the page asked a question to get."""
    encoded = json.dumps(payload).encode("utf-8")
    handler.send_response(200)
    handler.send_header("Content-Type", "application/json")
    handler.send_header("Content-Length", str(len(encoded)))
    handler.send_header("Cache-Control", "no-store, max-age=0")
    if cors:
        handler.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
    handler.end_headers()
    handler.wfile.write(encoded)


def send_empty(handler: BaseHTTPRequestHandler, status: int, *, cors: bool = False) -> None:
    """Acknowledge something posted, with nothing to say back about it."""
    handler.send_response(status)
    handler.send_header("Content-Length", "0")
    handler.send_header("Cache-Control", "no-store, max-age=0")
    if cors:
        handler.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
    handler.end_headers()


class LoopbackServer:
    """A threaded HTTP server bound to loopback, answering the routes it is given.

    ``routes`` is keyed by the method and the path that reaches it, for example
    ``("GET", "/pull")``. A route claims that path exactly, and the segments
    under it: ``/state`` answers ``/state`` and ``/state/detail`` and does
    *not* answer ``/state-anything``. Prefix matching alone did answer the
    last one, and a prefix is not a boundary -- anything that ever gates a
    route on its name needs the name to mean only itself. The longest matching
    route wins, so a route added later at ``/state/detail`` cannot be shadowed
    by ``/state``. A ``GET`` that matches nothing falls through to
    ``fallback``, which is how the page itself is served from ``/`` and from
    any address a window was reloaded at; without one, an unmatched request is
    a 404.

    ``cors`` turns on the answers a page from an opaque origin needs: the
    wildcard on every response, and the preflight a JSON POST sends first. It is
    off unless a caller says otherwise, because only the session server is
    spoken to from another origin.
    """

    def __init__(
        self,
        routes: Mapping[tuple[str, str], Route],
        *,
        fallback: Route | None = None,
        host: str = "127.0.0.1",
        port: int = 0,
        cors: bool = False,
        prefer: bool = True,
    ) -> None:
        # Longest prefix first, so matching is the first entry that fits.
        self._routes = sorted(
            (((str(method).upper(), str(path)), route) for (method, path), route in routes.items()),
            key=lambda entry: len(entry[0][1]),
            reverse=True,
        )
        self._fallback = fallback
        self._cors = bool(cors)
        self._stopped = threading.Event()

        self.host = str(host)
        self._listeners: list[tuple[ThreadingHTTPServer, threading.Thread]] = []
        self.listen(port, prefer=prefer)

    def listen(self, port: int = 0, *, prefer: bool = False) -> int:
        """Answer the same routes on one more port, and make it this server's address.

        The ports before it stay open until :meth:`stop`, so an address already
        handed out keeps its page: a move to a fresh port adds a number rather
        than trading one. ``port=0`` asks the system for one nothing has stood
        on, which is what a move wants and so the default here.
        """
        server = _bound(self.host, port, _request_handler(self), prefer=prefer)
        server.daemon_threads = True
        thread = threading.Thread(
            target=server.serve_forever, kwargs={"poll_interval": SHUTDOWN_POLL_S}, daemon=True
        )
        thread.start()
        self._listeners.append((server, thread))
        self.port = int(server.server_address[1])
        self.url = f"http://{self.host}:{self.port}/"
        return self.port

    # ------------------------------------------------------------ routing ----

    def dispatch(self, handler: BaseHTTPRequestHandler, method: str) -> None:
        """Give one request to the route that claims it, or answer 404."""
        path = handler.path.partition("?")[0]
        for (route_method, mounted), route in self._routes:
            if route_method == method and _claims(mounted, path):
                route(handler)
                return
        if method == "GET" and self._fallback is not None:
            self._fallback(handler)
            return
        handler.send_error(404)

    @property
    def cors(self) -> bool:
        return self._cors

    # ------------------------------------------------------------ lifetime ---

    def stop(self) -> None:
        """Stop accepting on every port. Streams already open are daemons and go with the process."""
        self._stopped.set()
        for server, thread in self._listeners:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)

    def wait(self) -> bool:
        """Hold the calling thread until the server stops or the user interrupts.

        The server itself always runs in its own daemon thread, so a caller that
        wants to stay up — the command line, which exists to serve a page until
        Ctrl-C — waits here rather than running the accept loop itself. A
        keyboard interrupt is how that caller is meant to finish, so it returns
        normally rather than raising, and says so by answering ``True``.
        """
        try:
            while not self._stopped.wait(timeout=0.5):
                pass
        except KeyboardInterrupt:
            return True
        return False

    def __enter__(self) -> "LoopbackServer":
        return self

    def __exit__(self, *_exception: Any) -> None:
        self.stop()


def _bound(
    host: str, port: int, handler: type[BaseHTTPRequestHandler], *, prefer: bool = True
) -> ThreadingHTTPServer:
    """Bind the socket, preferring one stable port where the caller named none.

    ``port=0`` means "anything free", which is the right answer for the socket
    and the wrong one for the browser: see :data:`PREFERRED_PORT`. The
    preference is tried first and the kernel's answer taken when it fails, which
    makes this a hint rather than a requirement -- the server always comes up,
    on some port, exactly as it did before.

    A caller who named a port meant it, and gets it or the error.

    ``prefer=False`` asks for the kernel's choice and nothing else. It is for
    the one caller that is moving a page *off* a number nothing could reach:
    a stable port is what makes a forward worth setting up once, and it is for
    exactly that reason the number a forward gets left behind on, so the repair
    for a squatted port cannot be another port everybody squats.
    """
    if port == 0 and prefer:
        try:
            return _OwnPortServer((host, PREFERRED_PORT), handler)
        except OSError:
            pass
    return _OwnPortServer((host, port), handler)


class _OwnPortServer(ThreadingHTTPServer):
    """A server whose bind fails where another socket already holds the port.

    The stdlib's server sets ``SO_REUSEADDR``. On Windows that lets a second socket
    bind a port another is listening on -- ``0.0.0.0:8731`` beside a
    ``127.0.0.1:8731`` -- and a request to the port then reaches whichever the
    kernel picks, so the preferred port never fell through to a free one. There it
    binds with ``SO_EXCLUSIVEADDRUSE`` instead; elsewhere ``SO_REUSEADDR`` already
    refuses a port in use and only lets a closed one in ``TIME_WAIT`` be bound again.
    """

    allow_reuse_address = not hasattr(socket, "SO_EXCLUSIVEADDRUSE")

    def server_bind(self) -> None:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def _claims(mounted: str, path: str) -> bool:
    """Whether a route mounted at ``mounted`` answers ``path``.

    The mounted path itself, and anything below it as a path segment. ``/``
    claims everything, which is what a route mounted at the root means.
    """
    if mounted == "/":
        return True
    if path == mounted:
        return True
    return path.startswith(mounted.rstrip("/") + "/")


def _request_handler(core: LoopbackServer) -> type[BaseHTTPRequestHandler]:
    """One request handler bound to one server, without a module-level global."""

    class Handler(BaseHTTPRequestHandler):
        #: Keep-alive, which the stdlib default of HTTP/1.0 does not offer. A
        #: camera being dragged posts about sixteen times a second, and without
        #: this each one is a fresh TCP connection and a fresh thread — on
        #: Windows, a fresh entry in the ephemeral port table for minutes
        #: afterwards.
        protocol_version = "HTTP/1.1"

        #: The headers and the body go out as two writes, and on a kept-alive connection Nagle held the body until
        #: the page acknowledged the headers, which its delayed ACK did 40 ms later: every answer took 40 ms.
        disable_nagle_algorithm = True

        #: How long a kept-alive connection may sit idle before its thread is
        #: given back. See :data:`IDLE_TIMEOUT`.
        timeout = IDLE_TIMEOUT

        def handle(self) -> None:
            """Serve the connection until the page hangs up, which a page cancelling a request it no longer
            wants does mid-answer, and which is not an error."""
            try:
                super().handle()
            except (BrokenPipeError, ConnectionResetError):
                pass

        def do_GET(self) -> None:  # noqa: N802 - the name http.server dispatches on
            core.dispatch(self, "GET")

        def do_POST(self) -> None:  # noqa: N802 - the name http.server dispatches on
            core.dispatch(self, "POST")

        def do_OPTIONS(self) -> None:  # noqa: N802 - the name http.server dispatches on
            """Answer the preflight a JSON POST from an opaque origin sends first."""
            if not core.cors:
                self.send_error(404)
                return
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            # A page outside the machine's own network asking something on
            # loopback is exactly the shape private-network protection stops.
            # This is that request, and the answer it needs to be allowed.
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Max-Age", "600")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def log_message(self, *_arguments: Any) -> None:
            """Keep a camera's worth of requests out of the session doing the science."""

    return Handler
