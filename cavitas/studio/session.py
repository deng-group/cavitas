"""Every scene this interpreter serves, on one loopback port between them.

The panel can open a second copy of itself in a browser window, and where the
host hands out windows the two copies talk to each other directly and none of
this is involved. VS Code is not such a host: it sandboxes every notebook output
without ``allow-popups``, and that restriction accumulates down the frame tree,
so neither the viewer's frame nor the webview around it can open a window at
all. What VS Code *will* do is follow a link, by handing the address to the
operating system's browser — tunnelling the port first when the kernel is on the
far end of a Remote-SSH connection.

So the second view becomes a page served here, beside the kernel, and the two
copies stop being an opener and a popup: they are two browsing contexts in
different applications whose only shared name is one address.

**A notebook draws more than one scene, and a port is not the thing to tell
them apart by.** Each viewer used to claim a port of its own out of a band of
four, which made the fifth scene in a notebook unreachable and the first scene
in the fifth notebook unreachable with it: nothing forwards these ports for the
user, so a number outside the band that was set up once in ``~/.ssh/config`` is
a window that never loads. The band also made the address of a scene an
accident of the order the buttons were pressed in.

One port per interpreter and one name per scene is the arrangement that has
neither problem. :class:`LinkHub` binds once, and every scene is mounted under
``cavitas-`` and ten hex digits of its own — :func:`session_token` — so the address says which
scene it is and any number of them share the forward. The routes are therefore
all under that name:

``GET /``
    Every scene this interpreter is serving, as a list to pick from. What a
    browser lands on when the digits are forgotten or mistyped.

``GET /<token>/``
    The application, told in its bootstrap that it is the linked half of the
    scene mounted at ``<token>``.

``GET /<token>/events``
    One peer's messages, as they arrive, over a stream held open. Server-sent
    events rather than a socket because the stdlib serves them in nine lines and
    a browser reconnects a dropped one by itself.

``POST /<token>/publish``
    A batch of messages from one peer, fanned out to every other peer.

``POST /<token>/state``
    What the panel currently holds, for :meth:`View.to_pymatgen`. This is
    the same route and the same body :mod:`cavitas.studio.present` already
    serves, so a linked window reports home exactly as a served page does.

``POST /<token>/export``
    A file the panel wants written, written here beside the kernel and answered
    with the path it landed at — the same route a served page saves through. See
    :mod:`cavitas.studio.panel_export`.

``POST /<token>/browse``
    What is in one directory on this machine, for the save dialog the panel
    draws itself. See :mod:`cavitas.studio.panel_browse`.

``POST /<token>/item``
    One member of a set whose structures did not travel inside the page. See
    :meth:`cavitas.studio.web.View.item_request`.

``POST /<token>/search``
    The cavities of the scene on screen. See
    :meth:`cavitas.studio.web.View.search_request`.

The last four are the questions a panel asks and then waits on, and the linked
window asks them exactly as a served page does: same route, same envelope, same
answer. A session given no handler for one of them answers 404, which the page
reads as a session that cannot do it.

**Nothing in the browser had to learn about the token.** Every address the page
builds is relative to the base it was handed — ``web/src/link/http-channel.ts``
resolves ``publish`` against it, ``web/src/lib/bridge.ts`` resolves ``state``
and ``pull`` against the document's own URL — so mounting the page at
``/<token>/`` and writing that base into its bootstrap moves the whole
conversation under the name. See :func:`linked_page`.

Nothing here knows what a message means. The vocabulary lives in
``web/src/link/protocol.ts`` and both halves of it are in the browser.

This is stdlib only, for the reason :mod:`cavitas.studio.serving` is: there are
eight routes, no database, and the busiest traffic is a camera being dragged.
A framework would add a dependency to a package whose viewer is meant to be
``pip install cavitas`` and nothing else, and would not answer a question this
module has.
"""

from __future__ import annotations

import socket
import threading
from collections.abc import Callable, Sequence
from html import escape
from http.server import BaseHTTPRequestHandler
from typing import Any

from .serving import LoopbackServer, send_html
from .link_relay import LAST_WINS, RELAY_INTERVAL, coalesce, relay  # noqa: F401 - re-exported for the split module's API
from .link_session import (
    BACKLOG,  # noqa: F401 - re-exported for the split module's API
    HEARTBEAT,  # noqa: F401 - re-exported for the split module's API
    LINKED_PEER,  # noqa: F401 - re-exported for the split module's API
    SOURCE_PEER,  # noqa: F401 - re-exported for the split module's API
    TOKEN_DIGITS,  # noqa: F401 - re-exported for the split module's API
    TOKEN_PREFIX,  # noqa: F401 - re-exported for the split module's API
    LinkSession,
    is_token,
    linked_page,  # noqa: F401 - re-exported for the split module's API
    session_token,  # noqa: F401 - re-exported for the split module's API
)


#: The port this interpreter's hub claims first, one above the ``cavitas show``
#: default in :mod:`cavitas.__main__`, and how many consecutive numbers it will
#: settle for.
#:
#: A fixed number is the whole point, and here it matters more than it does for
#: the command line. Nothing forwards this port for the user: a link clicked in a
#: notebook output is handed to VS Code's opener without ``allowTunneling``, so
#: the loopback address reaches the browser exactly as it was written and no
#: tunnel is made. An ephemeral port could therefore never be reached at all,
#: because the number to forward would be new on every kernel restart. With a
#: band, four lines in ~/.ssh/config are configured once and cover every notebook
#: afterwards.
#:
#: A band rather than a single number because one kernel per notebook is normal.
#: It is a band of *interpreters* now and not of scenes: every scene a notebook
#: draws is mounted on that notebook's one port under a name of its own, so four
#: numbers cover four notebooks drawing as many scenes as they like, where they
#: used to cover four scenes altogether. The band is short so that it stays
#: memorable, and running past its end is not an error; see :func:`link_hub`.
DEFAULT_LINK_PORT = 8766
LINK_PORT_BAND = 4


def link_ports(first: int | None = None, band: int | None = None) -> tuple[int, ...]:
    """The ports the hub tries, in order, ending in whatever is free.

    The trailing zero is the promise that the button always opens something. A
    fifth notebook lands on a port nobody forwarded and its windows will not load
    until somebody does, which is why the address they need is reported rather
    than assumed; see :meth:`cavitas.studio.web.View._link_reply`.

    The band is read here rather than captured as a default argument, which is
    what makes the two constants above the band — a default argument is bound
    once, when this module is imported, and would go on naming 8766 after
    anything moved it. See ``tests/conftest.py``, which moves it so that a
    parallel test run does not have four workers fighting over one port.
    """
    first = DEFAULT_LINK_PORT if first is None else int(first)
    band = LINK_PORT_BAND if band is None else int(band)
    return (*range(first, first + band), 0)


class LinkHub:
    """One loopback port for this interpreter, and every scene mounted on it.

    The hub has no opinion about scenes beyond where they are: a request is
    split into the name at the front of its path and the route behind it, and
    the session mounted under that name is handed the rest. A name nobody
    mounted is a 404 rather than somebody else's scene, which is the one thing
    that must not happen when a notebook has six of them open.
    """

    def __init__(self, *, host: str = "127.0.0.1", port: int = 0, prefer: bool = True) -> None:
        self._sessions: dict[str, LinkSession] = {}
        self._lock = threading.Lock()
        self._server = LoopbackServer(
            # One route claims every POST -- see :func:`cavitas.studio.serving._claims`,
            # where a route mounted at the root claims everything -- because what
            # a POST reaches is decided by the name in its path and not by a
            # table fixed when the socket was bound.
            {("POST", "/"): self._post},
            fallback=self._get,
            host=host,
            port=port,
            # The window is fetched from here but posts from an opaque origin;
            # see the module docstring and :data:`cavitas.studio.serving.ALLOWED_ORIGIN`.
            cors=True,
            prefer=prefer,
        )
        self.host = self._server.host
        self.port = self._server.port
        self.url = self._server.url

    def listen(self) -> int:
        """Serve every scene on one more port nothing has stood on, and hand that one out.

        The ports before it stay open until :meth:`stop`; see :func:`rehome_hub`.
        """
        self.port = self._server.listen()
        self.url = self._server.url
        for session in self.sessions:
            session.mounted_on(self)
        return self.port

    # ----------------------------------------------------------- mounting ---

    def mount(self, session: LinkSession) -> LinkSession:
        """Put one scene on this hub under its own name, and tell it where it is."""
        with self._lock:
            held = self._sessions.get(session.token)
            if held is not None and held is not session:
                raise ValueError(f"two scenes cannot share the name {session.token}")
            self._sessions[session.token] = session
        session.mounted_on(self)
        return session

    def unmount(self, token: str) -> None:
        """Take one scene off, and close the port once the last one has gone.

        A hub with nothing on it is a port held for no reason, and on a compute
        node a port held for no reason is one the next kernel cannot have.
        """
        with self._lock:
            self._sessions.pop(str(token), None)
            empty = not self._sessions
        if empty:
            self.stop()

    def stop(self) -> None:
        """Stop accepting, on every port. Streams already open are daemons and go with the process."""
        global _HUB
        with _HUB_LOCK:
            if _HUB is self:
                _HUB = None
        self._server.stop()

    @property
    def sessions(self) -> tuple[LinkSession, ...]:
        """Every scene on this hub, in the order they were mounted."""
        with self._lock:
            return tuple(self._sessions.values())

    def session_at(self, token: str) -> LinkSession | None:
        with self._lock:
            return self._sessions.get(str(token))

    # ------------------------------------------------------------ routing ---

    def _get(self, handler: BaseHTTPRequestHandler) -> None:
        token, route = _mount_point(handler.path)
        if route.startswith("frames/") and self.session_at(token) is not None:
            # A long sequence's frames, which ride beside the page rather than
            # in it; see `viewer/stream_serving.py`. The stream answers by its own
            # token, so a scene can only ask for what its page names.
            from .stream_serving import route as frames

            frames(handler)
            return
        if not token:
            # The root, and only the root: an address that names no scene is a
            # 404 rather than a list, so a browser asking for a favicon is not
            # answered with a page and a mistyped name is not answered at all.
            if handler.path.partition("?")[0].strip("/"):
                handler.send_error(404)
                return
            send_html(handler, index_page(self.sessions).encode("utf-8"), cors=True)
            return
        session = self.session_at(token)
        if session is None:
            handler.send_error(404)
            return
        session.handle_get(route, handler)

    def _post(self, handler: BaseHTTPRequestHandler) -> None:
        token, route = _mount_point(handler.path)
        session = self.session_at(token) if token else None
        if session is None:
            handler.send_error(404)
            return
        session.handle_post(route, handler)


def _mount_point(path: str) -> tuple[str, str]:
    """One request path as the scene it names and the route under it.

    ``/cavitas-1a2b3c4d5e/publish`` is that scene and ``publish``; ``/cavitas-1a2b3c4d5e`` and
    ``/cavitas-1a2b3c4d5e/`` are that scene and its page. A first segment that is not
    shaped like a name the hub hands out names no scene at all, which is what
    the root and a mistyped address have in common.
    """
    first, _, rest = path.partition("?")[0].lstrip("/").partition("/")
    return (first, rest.strip("/")) if is_token(first) else ("", "")


def index_page(sessions: Sequence[LinkSession]) -> str:
    """Every scene this interpreter is serving, as a page to pick one from.

    The address of a scene is ten digits, and ten digits are exactly the kind of
    thing that gets truncated in a chat message or lost when a tab is closed.
    The port is the part somebody has already forwarded, so the port on its own
    is the address worth remembering: this is what it answers with.
    """
    rows = "\n".join(
        f'<li><a href="/{session.token}/">{escape(session.title or "untitled scene")}</a>'
        f" <code>{session.token}</code></li>"
        for session in sessions
    )
    body = (
        f"<ul>{rows}</ul>"
        if rows
        else "<p>No scene is being served from this interpreter yet. Press "
        "<em>Open in a window</em> in a viewer's panel.</p>"
    )
    return (
        "<!doctype html>\n<html>\n<head>\n<meta charset='utf-8'>\n<title>Cavitas</title>\n"
        "</head>\n<body style='margin:0;padding:24px;background:#fff;"
        "font:14px/1.5 system-ui,sans-serif'>\n"
        "<h1 style='font-size:16px;font-weight:600'>Scenes served from this session</h1>\n"
        f"{body}\n</body>\n</html>\n"
    )


def answering(host: str, port: int, timeout: float = 0.2) -> bool:
    """Whether something is already serving there.

    Asked outright rather than inferred from a bind that failed, because the two
    are not the same question on every system. The stdlib's HTTP server sets
    ``SO_REUSEADDR``, and on Windows that option means a second server may bind a
    port another is still listening on; the bind succeeds, and which of the two
    sockets a request reaches is then the kernel's choice. A hub that quietly
    shared a number with the notebook next door would hand out windows showing
    the wrong scene, so the port is asked before it is claimed.
    """
    with socket.socket() as probe:
        probe.settimeout(timeout)
        return probe.connect_ex((host, port)) == 0


#: This interpreter's hub, started when the first scene asks for a window and
#: dropped when the last one goes. One rather than one per viewer is the whole
#: of the fix: see the module docstring.
_HUB: LinkHub | None = None
_HUB_LOCK = threading.RLock()


def link_hub(*, host: str = "127.0.0.1", ports: Sequence[int] | None = None) -> LinkHub:
    """This interpreter's hub, started on the first of ``ports`` that is free.

    A port already in use is an ordinary outcome — the notebook next door has one
    — rather than something to report, so it is simply the next number's turn.
    :func:`link_ports` ends in a zero, which is not a port to be asked about but
    a request for any free one, so the last turn always succeeds and the button
    always opens something.
    """
    global _HUB
    with _HUB_LOCK:
        if _HUB is not None and _HUB.host == host:
            return _HUB
        refused: OSError | None = None
        for port in link_ports() if ports is None else ports:
            if port and answering(host, int(port)):
                continue
            try:
                _HUB = LinkHub(host=host, port=int(port))
            except OSError as busy:
                refused = busy
            else:
                return _HUB
        if refused is not None:
            raise refused
        raise ValueError("no port was offered to the link hub")


def rehome_hub(*, host: str = "127.0.0.1") -> LinkHub:
    """Give every scene on this interpreter's hub one more port, and make it theirs.

    The repair for a forward that accepts and relays nothing. Nothing in this
    process is wrong when that happens -- the socket is bound and answering --
    so there is nothing here to restart. What is wrong is the number: something
    on the other machine is already listening on it and piping to a session that
    has gone, and an editor asked to forward a port that already has a listener
    considers the job done. Asked for a number nobody is listening on, it builds
    the forward afresh.

    The number is asked of the system rather than taken from the band this hub
    prefers, because that band is exactly where stale forwards accumulate: the
    same four numbers are asked for every session, so they are the four most
    likely to be squatted. Since 2026-10-14 this runs on every window opened
    through an editor, before it is asked (``spec/reach/fresh-port.md``).

    Every scene gains the port, because one hub serves them all, and every port
    before it stays open: an address is a port and a name, and one already
    handed out keeps its page until the hub stops. The scenes themselves are
    untouched, so a scene that moves is the same scene at one more address.
    """
    with _HUB_LOCK:
        standing = _HUB
        if standing is None:
            return link_hub(host=host)
        standing.listen()
        return standing


def serve_link(
    page: Callable[[], str],
    *,
    session: str,
    token: str | None = None,
    title: str = "",
    host: str = "127.0.0.1",
    ports: Sequence[int] | None = None,
    **handlers: Any,
) -> LinkSession:
    """Mount one scene on this interpreter's hub, and say where to reach it.

    ``handlers`` are :class:`LinkSession`'s own keyword arguments, passed through
    untouched. ``token`` is the name the scene answers under, and is worth
    passing when the page has to be built knowing its own address — which it
    does, because the bootstrap carries that address; see
    :meth:`cavitas.studio.web.View.open_link`.

    Finding the hub and mounting on it are one act under the lock, so a scene
    cannot be mounted on a hub that the last scene closed in between.
    """
    with _HUB_LOCK:
        return link_hub(host=host, ports=ports).mount(
            LinkSession(page, session=session, token=token, title=title, **handlers)
        )


