"""How the panel's state gets back to the interpreter that opened it.

A guest is placed by a search and then adjusted by hand, and the adjusted
structure is what the next calculation needs. Saving a CIF does not deliver it:
the file lands beside the *browser*, which over an SSH tunnel is a different
machine from the one holding the interpreter. The panel therefore has to speak
back, and how it speaks depends on where it is being shown.

That is why this is an interface with two implementations rather than one
mechanism. :func:`select_transport` picks between them at run time and
``View.to_pymatgen`` never learns which was chosen.

widget
    The default. Every Jupyter frontend already holds one websocket to the
    kernel, and Comm messages ride it, so a kernel reached through a plain
    ``ssh -L`` needs no extra configuration — which is the case this feature
    exists for. ``anywidget`` builds on that protocol and covers JupyterLab,
    VS Code, Colab and marimo. Its rough edge is VS Code, where a render can
    fire only once a cell scrolls into view, which is one reason not to depend
    on it alone.

loopback
    The fallback, for a browser session with no kernel behind it at all. It
    needs a port of its own, and over SSH that port needs its own forward that
    nothing sets up — but the served path already asks the user to forward one
    deliberately, so this is exactly the situation where it is the right answer.
    It must never be what a notebook silently lands on.

Both are push rather than request-and-answer. The page reports its state
whenever it changes, so by the time a later cell asks for the structure the
answer is already here; a kernel cannot pump its own Comm channel from inside
the cell that is blocking it, and a transport that pretended otherwise would
work in a script and hang in a notebook.

One more channel runs the other way and has nothing to do with the kernel. The
viewer remembers how it was left — settings, hidden cavities, poses, camera —
and the frame it is shown in is sandboxed without ``allow-same-origin``, so it
has no storage of its own to remember them in. :func:`storage_bridge` keeps that
record on the notebook's own origin instead, for the widget and the plain frame
alike. See ``web/src/state/storage.ts`` for the half inside the page.

The widget carries one more thing the kernel never asks for: a picture the panel
takes of itself, which the widget offers as ``image/png`` beside its view so a
notebook reopened without a kernel shows the scene rather than an object
address. See :mod:`cavitas.studio.preview`.
"""

from __future__ import annotations

import json
from typing import Any, Mapping, Protocol, Sequence, runtime_checkable

from .frame_scripts import NO_WIDGET, NOT_SHOWN, height_grip, storage_bridge  # noqa: F401 - re-exported for the split module's API
from .panel_messages import PANEL_STATE_VERSION, STATE_KEY, _settings_message, _validate  # noqa: F401 - re-exported for the split module's API
from .widget_script import _WIDGET_JS  # noqa: F401 - re-exported for the split module's API
from .widget_transport import WidgetTransport, build_widget, searchers, widget_supported  # noqa: F401 - re-exported for the split module's API


#: Preference order, most capable first. See the module docstring for why.
TRANSPORT_ORDER = ("widget", "loopback")


@runtime_checkable
class PanelTransport(Protocol):
    """A two-way channel between one panel and the session that opened it."""

    name: str

    def available(self) -> bool:
        """Whether this channel can carry state in the environment as it stands."""

    def send(self, message: Mapping[str, Any]) -> None:
        """Push one message towards the page. Never blocks on an answer."""

    def receive(self) -> dict[str, Any] | None:
        """The most recent state the page reported, or None if it has said nothing."""

    def bind_export(self, handler: Any) -> None:
        """Take the callable that writes what the page asks to have written."""

    def bind_browse(self, handler: Any) -> None:
        """Take the callable that answers what the page asks about the filesystem."""

    def bind_item(self, handler: Any) -> None:
        """Take the callable that hands over one member of a set on request."""

    def bind_search(self, handler: Any) -> None:
        """Take the callable that finds the cavities of the scene on request."""

    def bind_agent(self, handler: Any) -> None:
        """Take the callable that answers the agent channel's messages (`spec/agent/channel.md`)."""

    def bind_compute(self, handler: Any) -> None:
        """Take the callable that runs a feature's Python (`spec/engine/workers.md`)."""

    def bind_device(self, handler: Any) -> None:
        """Take the callable that keeps the device profile the page measured (`spec/rendering/device-profile.md`)."""


def select_transport(candidates: Sequence[PanelTransport]) -> PanelTransport:
    """The most capable available channel, or an error naming every candidate.

    Returning a structure that quietly omitted the user's edits would be worse
    than failing, so the failure names both routes and how to reach each.
    """
    ranked = sorted(candidates, key=lambda item: _rank(item.name))
    for candidate in ranked:
        if candidate.available():
            return candidate
    raise RuntimeError(
        "the panel has no way to return its state. In a notebook, install "
        "anywidget (pip install 'cavitas[widget]') and display the viewer "
        "before asking for the structure. Outside one, serve the page with "
        "viewer.serve() and keep the "
        "handle it returns."
    )


def _rank(name: str) -> int:
    return TRANSPORT_ORDER.index(name) if name in TRANSPORT_ORDER else len(TRANSPORT_ORDER)


# -------------------------------------------------------------- loopback ----


class LoopbackTransport:
    """State posted back to the same loopback server that handed out the page.

    The page is served over HTTP, so it can answer over the same origin without
    any cross-origin arrangement, and the port the user already forwarded to see
    the scene is the port the answer comes back on.
    """

    name = "loopback"

    def __init__(self) -> None:
        self._state: dict[str, Any] | None = None
        self._pulls = 0
        self._settings: dict[str, Any] | None = None
        self._bound = False
        self._export: Any | None = None
        self._browse: Any | None = None
        self._item: Any | None = None
        self._search: Any | None = None
        self._agent: Any | None = None
        self._compute: Any | None = None
        self._device: Any | None = None

    def bind(self) -> None:
        """Mark the server as running. Called once the page is actually served."""
        self._bound = True

    def record(self, body: bytes) -> None:
        """Take one posted state. Malformed bodies are dropped, never raised on."""
        try:
            payload = json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return
        state = _validate(payload)
        if state is not None:
            self._state = state

    def pulls(self) -> int:
        """How many times a fresh report has been asked for, for the page to poll."""
        return self._pulls

    def poll(self) -> dict[str, Any]:
        """What the page's poll reads: the pull counter, and the last settings patch with its number."""
        return {"pull": self._pulls, **({"settings": self._settings} if self._settings else {})}

    def available(self) -> bool:
        return self._bound

    def send(self, message: Mapping[str, Any]) -> None:
        if message.get("kind") == "pull":
            self._pulls += 1
        elif message.get("kind") == "settings":
            number = (self._settings or {}).get("n", 0) + 1
            self._settings = {"n": number, **_settings_message(message)}

    def receive(self) -> dict[str, Any] | None:
        return self._state

    def bind_export(self, handler: Any) -> None:
        self._export = handler

    def bind_browse(self, handler: Any) -> None:
        self._browse = handler

    def bind_item(self, handler: Any) -> None:
        self._item = handler

    def bind_search(self, handler: Any) -> None:
        self._search = handler

    def bind_agent(self, handler: Any) -> None:
        self._agent = handler

    def bind_compute(self, handler: Any) -> None:
        self._compute = handler

    def bind_device(self, handler: Any) -> None:
        self._device = handler

    def device(self, body: bytes) -> dict[str, Any]:
        """Keep one posted device profile, on the server's own thread."""
        return self._answer(self._device, body, "device", "keep a device profile for")

    def agent(self, body: bytes) -> dict[str, Any]:
        """Answer one agent channel message, on the server's own thread."""
        return self._answer(self._agent, body, "agent", "talk to the agent from")

    def compute(self, body: bytes) -> dict[str, Any]:
        """Answer one question about a feature's Python, on the server's own thread, held while there is no news."""
        return self._answer(self._compute, body, "compute", "run Python for")

    def export(self, body: bytes) -> dict[str, Any]:
        """Answer one posted export request, on the server's own thread.

        The page waits for this reply, which is the whole point of the route:
        there is no kernel here to notice a trait changing, and the answer says
        where the file landed on this machine.
        """
        return self._answer(self._export, body, "export", "save from")

    def browse(self, body: bytes) -> dict[str, Any]:
        """Answer one posted question about the filesystem, on the server's thread."""
        return self._answer(self._browse, body, "browse", "browse")

    def item(self, body: bytes) -> dict[str, Any]:
        """Hand over one member of a set, on the server's own thread."""
        return self._answer(self._item, body, "item", "read a member from")

    def search(self, body: bytes) -> dict[str, Any]:
        """Find the scene's cavities, on the server's own thread.

        The one route here that holds the thread for as long as the geometry
        takes -- a few hundred milliseconds for a framework of a hundred-odd
        atoms -- rather than for as long as a file takes to write. The page is
        waiting on it and shows that it is.
        """
        return self._answer(self._search, body, "search", "search the cavities of")

    def _answer(self, handler: Any, body: bytes, noun: str, job: str) -> dict[str, Any]:
        """One posted question answered here rather than pushed.

        The page is waiting on the reply, which is the whole point of these
        routes: there is no kernel on this channel to notice a trait changing.
        The id goes back on every answer, readable request or not -- a window
        waiting on one recognises its own by nothing else.
        """
        if handler is None:
            return {"ok": False, "error": f"this viewer has no session to {job}"}
        try:
            request = json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return {"ok": False, "error": f"the {noun} request was not readable JSON"}
        if not isinstance(request, Mapping):
            return {"ok": False, "error": f"a {noun} request is an object"}
        return {"id": str(request.get("id", "")), **handler(request)}
