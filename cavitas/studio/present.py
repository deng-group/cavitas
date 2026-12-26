"""Putting a viewer in front of you: inline, in a popup, or over an SSH tunnel.

A Cavitas viewer is a WebGL scene, so wherever it is shown a browser draws it.
Which browser, and how the page reaches it, is all that separates the three
modes here, and one page serves all of them:

notebook
    What Cavitas has always done: the scene displayed inline by IPython.

popup
    Running a script on your own machine, on Windows, macOS or a Linux desktop.
    A one-use loopback server hands the already-built page to ``webbrowser``
    directly from memory, then closes. No HTML file is written.

serve
    Running on a server you reached by SSH. The page is served on the server's
    loopback interface and ``ssh -L`` carries that port to your laptop, where
    the browser draws the scene at full speed. Only the page crosses the link,
    once, which is what makes this the mechanism to reach for rather than
    forwarding a whole browser's window over X11.

``View.show`` picks between them by looking at where it is running, and takes
the choice by name when the guess is wrong.
"""

from __future__ import annotations

import os
import secrets
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler
from typing import Any

from ..features.page import LOOKED_AT, changes_features
from .serving import LoopbackServer, read_body, send_html, send_json
from .tunnels import (
    LAST_PORT,  # noqa: F401 - re-exported for the split module's API
    _nearby_port,  # noqa: F401 - re-exported for the split module's API
    batch_job,
    login_host,  # noqa: F401 - re-exported for the split module's API
    open_reverse_tunnel,
    over_ssh,
    renumbered_advice,
    reverse_tunnel_command,  # noqa: F401 - re-exported for the split module's API
    tunnel_command,
    tunnel_host,
)


#: The interfaces a page is reachable on from this machine alone.
LOOPBACK = frozenset({"127.0.0.1", "::1", "localhost", ""})

#: Addresses that mean "every interface" and are not themselves connectable.
WILDCARD = frozenset({"0.0.0.0", "::"})


def is_loopback(host: str) -> bool:
    """Whether binding ``host`` keeps the page on this machine."""
    return str(host) in LOOPBACK


class Served:
    """A running viewer page, and how to reach it from another machine."""

    def __init__(
        self,
        server: LoopbackServer,
        *,
        path: str = "/",
        link: str = "",
        fetched: threading.Event | None = None,
    ) -> None:
        self._server = server
        #: Set the first time a browser pulls this page on :attr:`port`, and the
        #: only evidence on this side that the address handed out reaches
        #: anything: the socket is bound here and so always answers, and an
        #: editor asked to open the address reports that it issued the request.
        self._fetched = fetched if fetched is not None else threading.Event()
        self.host, self.port = server.host, server.port
        # `0.0.0.0` is what a socket binds to and not an address anything can
        # connect to, so the URL handed out names this machine instead.
        reachable = tunnel_host() if server.host in WILDCARD else server.host
        self.path = path
        self.url = f"http://{reachable}:{server.port}{path}"
        self.tunnel = tunnel_command(self.port)
        # Which of :mod:`cavitas.studio.reach`'s three ways this page was asked
        # to travel, or "" for a caller that asked for none and gets the
        # instructions cavitas has always printed.
        self.link = link
        #: Set once the editor was asked, said yes, and the page was still never
        #: pulled -- by either address. It changes only what is printed: the
        #: routes a person works themselves are the same ones as always, and
        #: this is why they are being offered.
        self.unreached = False
        # Only inside a batch job, and only then because a laptop cannot reach
        # a compute node. See `open_reverse_tunnel`.
        reverse, self.reverse = open_reverse_tunnel(self.port) if batch_job() else (None, "")
        self._reverses = [reverse] if reverse is not None else []

    @property
    def open_url(self) -> str:
        """The address to put in a browser, which is not always the bind address.

        A page on this machine's loopback is reached through a forward that
        carries the same port, so ``localhost`` is the one spelling that is
        correct at both ends of a tunnel and on a machine with no tunnel at all.
        A page bound anywhere else is already at an address that means something
        elsewhere, and is handed over as it stands.
        """
        return self.url.replace("127.0.0.1", "localhost")

    def instructions(self) -> str:
        lines = []
        if self.unreached:
            # The editor was asked and answered yes, twice, and neither address
            # was ever pulled. Said plainly, because the alternative is somebody
            # reading a forward instruction while wondering what happened to the
            # window they were told had opened.
            lines.append("Your editor said it opened the address, on two ports, and nothing")
            lines.append("fetched either. Forward it yourself instead:")
        lines.append(f"cavitas is serving on {self.url}")
        if self.reverse:
            lines.append(f"Reverse forward:   {self.reverse}")
        lines.append(f"From your laptop:  {self.tunnel}")
        # The path as well as the port: off loopback the address is the secret,
        # and a line that dropped it would send somebody to a 404.
        lines.append(f"Then open:         http://localhost:{self.port}{self.path}")
        if self.unreached:
            lines.append("")
            lines.append("If that says 'Address already in use', the port is taken on your own")
            lines.append("machine -- most often by a forward an editor left behind. Either free")
            lines.append("it, or carry this one to a different number:")
            lines.extend(renumbered_advice(self.port))
        return "\n".join(lines)

    def offer(self) -> str:
        """Put the address where the user will find it, and say how it got there.

        The editor route is the only one that does anything rather than saying
        something, and it is tried rather than assumed: an editor whose window
        has closed leaves its variable behind on the processes it started, so
        the answer to "did it open" is the attempt's and not the environment's.
        A refusal falls through to the address, which is what the other two
        routes are.
        """
        from .reach import DIRECT, EDITOR

        if self.link == EDITOR:
            opened = self._offer_by_editor()
            if opened is not None:
                return opened
        address = self.open_url
        if self.link == DIRECT:
            return "\n".join(
                [
                    f"Open this: {address}",
                    "",
                    "It is served on the address your ssh came in on, so it should open as it",
                    "stands. The page is read-only and the address is the secret, so treat it",
                    "as one. If nothing answers -- a jump host between you and here, or a",
                    "firewall that passes 22 and nothing else -- forward the port instead:",
                    f"  {self.tunnel}",
                    f"  then open http://localhost:{self.port}{self.path}",
                ]
            )
        return self.instructions()

    def _offer_by_editor(self) -> str | None:
        """Ask the editor to open the page, held to its word, and say how it went.

        The waiting and the moves to fresh ports are
        :func:`cavitas.studio.reach.deliver_checked`'s; this words the outcome
        for a terminal, naming the port the page is on once they are done. ``None`` hands the caller back to the routes a person
        can work themselves.
        """
        from .reach import deliver_checked

        delivery = deliver_checked(
            self, asked=lambda url: print(f"cavitas asked your editor to open {url}; waiting for it", flush=True)
        )
        if not delivery.delivered:
            return None
        if delivery.moved:
            return (
                f"cavitas opened {self.open_url} in your browser.\n"
                f"The port it was first served on was forwarded but reached nothing, "
                f"so the page moved to {self.port}."
            )
        if delivery.reachable:
            return f"cavitas opened {self.open_url} in your browser."
        self.unreached = True
        return None

    @property
    def address(self) -> str:
        return self.open_url

    def fetched_within(self, seconds: float) -> bool:
        return self.reached(seconds)

    def move(self) -> bool:
        self.rebind()
        return True

    def reached(self, seconds: float) -> bool:
        """Whether a browser pulled this page inside ``seconds``.

        Ends on the fetch rather than on the clock, so a working route costs
        only what the browser costs. The wait is generous because the two
        mistakes are not symmetric: calling a live route dead moves the page out
        from under a window that is still on its way to it.
        """
        return self._fetched.wait(seconds)

    def expect_fetch(self) -> None:
        """Forget that this page was ever pulled, before handing an address out."""
        self._fetched.clear()

    def rebind(self) -> None:
        """Serve the same page on one more port, one nothing has stood on.

        The repair for a forward that accepts and relays nothing: the fault is
        the number, not this process, so what changes is the number. A port is
        asked for rather than chosen, because the band this tool prefers is
        exactly where forwards left behind accumulate -- the same number every
        run is the same number to be squatted. The ports before it stay open
        until :meth:`stop`, so an address already handed out keeps its page.
        """
        self._server.listen()
        self.port = self._server.port
        reachable = tunnel_host() if self.host in WILDCARD else self.host
        self.url = f"http://{reachable}:{self.port}{self.path}"
        self.tunnel = tunnel_command(self.port)
        self.expect_fetch()
        if batch_job():
            reverse, self.reverse = open_reverse_tunnel(self.port)
            if reverse is not None:
                self._reverses.append(reverse)

    def wait(self) -> bool:
        """Block until Ctrl-C, on every port the page is served on.

        Asked of the handle, which holds every port the page is served on.
        """
        return self._server.wait()

    def stop(self) -> None:
        for reverse in self._reverses:
            reverse.terminate()
        self._reverses.clear()
        self._server.stop()

    def __enter__(self) -> "Served":
        return self

    def __exit__(self, *_exception: Any) -> None:
        self.stop()


def serve(
    page: str,
    *,
    host: str = "127.0.0.1",
    port: int = 0,
    block: bool = False,
    on_state: Any | None = None,
    pulls: Any | None = None,
    on_export: Any | None = None,
    on_browse: Any | None = None,
    on_item: Any | None = None,
    on_search: Any | None = None,
    on_agent: Any | None = None,
    on_compute: Any | None = None,
    on_device: Any | None = None,
    allow_writeback: bool | None = None,
    link: str = "",
) -> Served:
    """Serve one page over HTTP, on the loopback interface by default.

    Loopback is the default because the tunnel is what reaches this port: a
    scene bound to a public interface would be readable by anyone who can reach
    the machine. ``host`` is there for someone who knowingly wants otherwise,
    and off loopback two things change, because on a shared cluster "anyone
    who can reach the machine" is everybody with an account:

    **The page is read-only.** ``/export`` writes a file under this user's uid
    at a directory the request names, ``/browse`` lists directories, and
    ``/state`` is the channel a structure comes back on. None of the three is
    mounted off loopback unless ``allow_writeback=True`` says so in as many
    words. Looking at a scene needs none of them.

    **Every route moves under a one-use secret path.** One
    ``secrets.token_urlsafe`` per server start, and the page is served only at
    that path, so knowing the host and the port is not knowing the address. The
    page's own requests are relative, so they follow it with no change: a page
    at ``/<token>/`` asking for ``state`` asks ``/<token>/state``.

    ``on_state`` makes the link two-way: the page posts what it currently has to
    ``/state`` and this receives it, which is what lets the structure on screen
    be asked for from Python. ``pulls`` returns what the page polls at
    ``/pull`` to learn that a fresh report has been asked for. ``on_export`` takes
    one export request the page posts to ``/export`` and answers where the file
    it wrote landed — the panel's Save runs here, on this machine, rather than in
    the browser's download folder on some other one. ``on_browse`` answers what
    the panel's save dialog asks at ``/browse`` about the directories here, which
    is how the person at the panel picks that place. ``on_search`` answers the
    panel's request at ``/search`` for the cavities of the scene it is showing,
    which is the one question in the panel that needs geometry rather than a
    file. All of them are left out for a page that is only being looked at, and the server then answers exactly one
    route, as it always did.

    ``link`` names which of :mod:`cavitas.studio.reach`'s routes the address is
    travelling by, and decides what is printed once the page is up -- and, on
    the editor route, that the editor is asked to open it. It changes nothing
    about what is served: the route settled ``host`` before this was called,
    because an interface is chosen before a socket is bound and not after.
    """
    encoded = page.encode("utf-8")
    local = is_loopback(host)
    writeback = local if allow_writeback is None else bool(allow_writeback)
    mount = "" if local else f"/{secrets.token_urlsafe(24)}"

    from .stream_serving import route as frames

    # A long sequence's frames, fetched beside the page rather than riding in
    # it (see `viewer/stream_serving.py`). Reading only, and answered by a token only
    # its own page carries.
    routes: dict[tuple[str, str], Any] = {("GET", f"{mount}/frames"): frames}
    if pulls is not None:
        routes[("GET", f"{mount}/pull")] = lambda handler: send_json(handler, pulls())
    if on_item is not None:
        # Reading, so it is mounted off loopback as well: handing over a member
        # of a set somebody was already shown gives away nothing the page they
        # are looking at does not already have.
        routes[("POST", f"{mount}/item")] = lambda handler: send_json(handler, on_item(_body(handler)))
    if on_search is not None:
        # Reading too: the cavities of a structure somebody is already looking
        # at are a property of that structure, not of this machine.
        routes[("POST", f"{mount}/search")] = lambda handler: send_json(
            handler, on_search(_body(handler))
        )
    if on_agent is not None:
        # The agent channel's messages (`spec/agent/channel.md`), mounted where the item route is.
        routes[("POST", f"{mount}/agent")] = lambda handler: send_json(handler, on_agent(_body(handler)))
    if on_compute is not None:
        # A feature's Python, by the names its functions were given (`spec/engine/workers.md`), mounted where the search is. The
        # same questions turn installed features off and remove them, which a page that is only looked at may not.
        def compute(handler: Any) -> None:
            body = _body(handler)
            send_json(handler, LOOKED_AT if not writeback and changes_features(body) else on_compute(body))

        routes[("POST", f"{mount}/compute")] = compute
    if writeback:
        if on_export is not None:
            routes[("POST", f"{mount}/export")] = lambda handler: send_json(
                handler, on_export(_body(handler))
            )
        if on_device is not None:
            # A write to this user's ~/.config, so only where the page may write back.
            routes[("POST", f"{mount}/device")] = lambda handler: send_json(handler, on_device(_body(handler)))
        if on_browse is not None:
            routes[("POST", f"{mount}/browse")] = lambda handler: send_json(
                handler, on_browse(_body(handler))
            )
        if on_state is not None:
            routes[("POST", f"{mount}/state")] = lambda handler: _accept_state(handler, on_state)

    # Whether the page ever reached a browser, which is the only thing on this
    # side that can tell a forwarded port from one that merely accepted the
    # connection. Every route that sends the page records it, so the reading is
    # about the page and not about one way of asking for it.
    fetched = threading.Event()
    reached_from: list[str] = []
    handle: Served | None = None

    def send_page(handler: BaseHTTPRequestHandler) -> None:
        reached_from.append(handler.client_address[0])
        # Only a fetch on the port handed out last says that address works; a
        # window still open on an earlier one is no evidence about it.
        if handle is None or handler.server.server_address[1] == handle.port:
            fetched.set()
        send_html(handler, encoded)

    def build(on_port: int) -> LoopbackServer:
        if local:
            # Any address serves the page, because a viewer served to this
            # machine is reached at whatever path the browser or the tunnel
            # asks for.
            return LoopbackServer(
                routes, fallback=send_page, host=host, port=on_port
            )
        # Only the secret path serves it, and there is no fallback: an address
        # that is not the one handed out is a 404 rather than the scene.
        routes[("GET", mount)] = send_page
        return LoopbackServer(routes, host=host, port=on_port)

    server = build(port)
    handle = Served(server, path=f"{mount}/", link=link, fetched=fetched)
    if not local and not link:
        # A caller travelling by a named route was told this by the route it
        # chose; this is for the one who passed a host by hand.
        print(
            f"cavitas is bound to {host}, which is not loopback, so the page is read-only and "
            "lives at a secret path. Pass allow_writeback=True to mount the write-back routes.",
            flush=True,
        )
    print(handle.offer(), flush=True)
    if block:
        # A terminal that has printed a forward instruction and then gone quiet
        # cannot tell a tunnel that works from one that silently bound nothing,
        # and that is the question the person sitting in front of it has. One
        # line the first time the page is actually pulled answers it, and costs
        # a thread that does nothing else.
        def say_when_reached() -> None:
            if fetched.wait():
                where = reached_from[0] if reached_from else "somewhere"
                print(f"cavitas: the page was fetched from {where}", flush=True)

        threading.Thread(target=say_when_reached, daemon=True).start()
        # The accept loop runs in the server's own thread either way; blocking
        # is this thread waiting for a Ctrl-C rather than serving requests.
        if handle.wait():
            # Ctrl-C leaves the cursor after the shell's own ^C; the blank line
            # is what puts the next prompt at the start of one.
            print("", flush=True)
        handle.stop()
    return handle


def _body(handler: BaseHTTPRequestHandler) -> bytes:
    """Everything the request carried, capped. See :func:`serving.read_body`."""
    return read_body(handler)


def _accept_state(handler: BaseHTTPRequestHandler, on_state: Any) -> None:
    """Take what the page currently holds and say nothing back about it."""
    on_state(_body(handler))
    handler.send_response(204)
    handler.send_header("Content-Length", "0")
    handler.end_headers()


def popup(page: str, *, timeout: float = 30.0) -> str:
    """Hand one in-memory page to a local browser without writing an HTML file.

    The unique URL and ``no-store`` response prevent an earlier scene from being
    reused. The handler sends the supplied bytes; it never rebuilds the viewer.
    Once the browser has received them, the one-use loopback server closes.
    """
    encoded = page.encode("utf-8")
    delivered = threading.Event()
    route = f"/{secrets.token_urlsafe(18)}"

    def deliver(handler: BaseHTTPRequestHandler) -> None:
        try:
            send_html(handler, encoded)
        finally:
            delivered.set()

    # No fallback: the page lives at one unguessable address and nothing else
    # here answers, so a stray request is a 404 rather than a second copy.
    server = LoopbackServer({("GET", route): deliver})
    url = f"http://127.0.0.1:{server.port}{route}"
    try:
        if webbrowser.open_new(url) is False:
            raise RuntimeError("the system browser did not accept the Cavitas page")
        if not delivered.wait(timeout=timeout):
            raise TimeoutError(f"the browser did not request the Cavitas page within {timeout:g} seconds")
    finally:
        server.stop()
    return url


def _in_notebook() -> bool:
    ipython = sys.modules.get("IPython")
    return ipython is not None and ipython.get_ipython() is not None


def auto_mode() -> str:
    """Where this process is running, expressed as the mode that suits it."""
    if _in_notebook():
        return "notebook"
    if over_ssh():
        return "serve"
    # A Linux box with no display server has no browser to pop up, whether or
    # not this session arrived over SSH.
    if sys.platform.startswith("linux") and not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")):
        return "serve"
    return "popup"
