"""What every viewer page shares: being drawn in a notebook, a popup, or a served page.

A :class:`~cavitas.studio.web.View` and a :class:`~cavitas.studio.split.Split`
differ in what their page carries and in how its questions are answered, and in
nothing about how it reaches a reader. That half lives here, once — the
synchronized window a notebook opens included. A subclass supplies
:meth:`Page.page_html`, the four ``*_request`` answers, and — where it needs
more than those — an override of :meth:`Page._bind` and :meth:`Page._state_sink`.
"""

from __future__ import annotations

from html import escape
from pathlib import Path
from typing import Any, Mapping

from ..devices import device_request
from .session import SOURCE_PEER, LinkSession, linked_page, relay, serve_link, session_token
from .transport import (
    LoopbackTransport,
    NO_WIDGET,
    NOT_SHOWN,
    WidgetTransport,
    height_grip,
    storage_bridge,
    widget_supported,
)

#: The questions a page asks the Python that drew it, each answered by the
#: method ``<question>_request``.
QUESTIONS = ("export", "browse", "item", "search", "agent", "compute", "device")

#: What a person can do when neither address a window was sent to was reached,
#: most direct first.
#:
#: Written as whole instructions rather than names of things to go and look at,
#: because this is read in a tooltip on a button by somebody who has just been
#: given a window that does not work.
UNREACHABLE_ADVICE = (
    "Remove the forwarded port in the editor's Ports panel, then press this again.",
    "Or run the ssh -L line printed under this viewer, then reload the window.",
    "A Remote-SSH reconnection leaves its forwards behind; reloading the editor window clears them.",
)


class Page:
    """A built page, and the ways to put it in front of someone."""

    #: What a screen reader announces for the notebook frame.
    frame_title = "Cavitas viewer"

    title: str | None
    width: int | str
    height: int
    instance_id: str
    transports: list[Any]

    def _open_page(self, *, height: int, width: int | str, instance_id: str) -> None:
        self.height, self.width = height, width
        self.instance_id = instance_id
        self.transports = []
        self._deliveries: list[Any] = []
        # Whether a display has just happened, so the cell value it leaves
        # behind is not drawn a second time. See :meth:`_ipython_display_`.
        self._echoed = False
        self.mode: str | None = None
        self.url = self.tunnel = self.reverse = ""
        self.page_bytes = 0
        # The session behind the synchronized window, started only if the page
        # ever asks for one, and the reading it last asked from.
        self._link: LinkSession | None = None
        self._link_state: Any | None = None
        # The widget this page was drawn in, kept because it is the only route
        # a notebook frame has to the session; see :meth:`open_link`.
        self._widget: WidgetTransport | None = None

    def page_html(self, *, return_url: str | None = None) -> str:
        raise NotImplementedError

    def export(self, path: str | Path, player: str | Path | None = None, *, features: bool = False) -> Path:
        """Freeze this scene or split for offline viewing; a `.html` path selects one small inline file. `player`, an existing folder, holds the player that many folder exports served from one HTTP server share, so the browser fetches it once for all of them. The layers a scene holds always go in; `features=True` puts in the scripts of the features this view runs too, without their Python."""
        from .static_export import export_page

        return export_page(self, path, player, features)

    def _fetching_page(self, *, return_url: str | None = None, urls: list[str], live: bool = False) -> str:
        """The page for a delivery that can fetch from this kernel at ``urls``; whole unless a subclass leaves its
        large columns to be fetched (`View._fetching_page`). ``live`` is a page that may ask for more later."""
        return self.page_html(return_url=return_url)

    def _widget_page(self) -> str:
        """The page a notebook widget draws, which fetches over the widget's comm and this kernel's own route."""
        from .stream_serving import standalone_url

        return self._fetching_page(urls=["frames", standalone_url()], live=True)

    @property
    def page_bytes(self) -> int:
        """The page's length in characters; ``None`` was set to have it measured when first read, since measuring
        it writes the whole page."""
        if self._page_bytes is None:
            self._page_bytes = len(self.page_html())
        return self._page_bytes

    @page_bytes.setter
    def page_bytes(self, value: int | None) -> None:
        self._page_bytes = value

    def device_request(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Keep the device profile the page measured, for every page opened on this machine after it."""
        return device_request(dict(request))

    def _caption(self) -> str:
        return self.title or ""

    def link_data(self, urls: list[str]) -> dict[str, Any] | None:
        """This page as the cavitas app takes it from a linked session's ``data`` route, or None where it has no one
        scene to hand over (a split page); `View.link_data` gives one."""
        return None

    def _bind(self, transport: Any) -> None:
        """Answer the page's questions over ``transport``, and keep it.

        A widget carries two more things the page cannot do for itself in a host
        like VS Code: asking for a window, and then reaching the session that
        window is served from. See :mod:`cavitas.studio.session`.
        """
        for question in QUESTIONS:
            getattr(transport, f"bind_{question}")(getattr(self, f"{question}_request"))
        self.transports.append(transport)
        if isinstance(transport, WidgetTransport):
            self._widget = transport
            transport.on_link_request(self._link_reply)
            transport.on_link_relay(self._relay_from_notebook)

    def _state_sink(self, transport: LoopbackTransport) -> Any:
        """Where a served page's posted state goes."""
        return transport.record

    # ------------------------------------------------------------ delivery ----

    @property
    def open_url(self) -> str:
        return self.url.replace("127.0.0.1", "localhost") if self.url else ""

    def show(
        self,
        *,
        mode: str = "auto",
        host: str = "127.0.0.1",
        port: int = 0,
        block: bool = False,
        link: str = "",
    ) -> Any:
        """Present this page in a notebook, popup, or served browser page."""
        from .present import auto_mode, popup

        if mode == "auto":
            mode = auto_mode()
        if mode == "notebook":
            self._display_inline()
            self._record_delivery(mode)
            return self
        if mode == "serve":
            return self.serve(host=host, port=port, block=block, link=link)
        if mode == "popup":
            page = self.page_html()
            self._record_delivery(mode, popup(page), len(page))
            return self
        raise ValueError("unknown display mode; use auto, notebook, popup, or serve")

    def serve(
        self,
        *,
        host: str = "127.0.0.1",
        port: int = 0,
        block: bool = False,
        link: str = "",
    ) -> Any:
        """Serve this page over HTTP, with the panel able to answer back.

        The page posts what it currently has to the same port it was fetched
        from, so the one forward the user already set up to see the scene is the
        one the structure comes home on.
        """
        from .present import is_loopback, serve as _serve

        transport = LoopbackTransport()
        self._bind(transport)
        # Off loopback the page is only looked at, and nothing is mounted to take its reports (`present.serve`).
        page = self._fetching_page(return_url="state" if is_loopback(host) else ".", urls=["frames"], live=True)
        handle = _serve(
            page,
            host=host,
            port=port,
            block=block,
            on_state=self._state_sink(transport),
            pulls=transport.poll,
            on_export=transport.export,
            on_browse=transport.browse,
            on_item=transport.item,
            on_search=transport.search,
            on_agent=transport.agent,
            on_compute=transport.compute,
            on_device=transport.device,
            link=link,
        )
        transport.bind()
        self._record_delivery("serve", handle, len(page))
        return self

    def wait(self) -> bool:
        """Block until Ctrl-C on the server this page was last served on, answering ``True`` for one."""
        return self._deliveries[-1].wait()

    def stop(self) -> None:
        """Stop every server this page started, its window's included, and clear delivery state."""
        for handle in self._deliveries:
            stop = getattr(handle, "stop", None)
            if callable(stop):
                stop()
        self._deliveries.clear()
        if self._link is not None:
            self._link.stop()
            self._link = None
        self.mode = None
        self.url = self.tunnel = self.reverse = ""

    def _record_delivery(self, mode: str, handle: Any | None = None, size: int | None = None) -> None:
        """Note how and where the page went; ``size`` is the length of the page delivered, measured when first read
        if not given, since measuring writes the whole page."""
        self.mode = mode
        self.url = handle if isinstance(handle, str) else getattr(handle, "url", "")
        self.tunnel = getattr(handle, "tunnel", "")
        self.reverse = getattr(handle, "reverse", "")
        if size is not None:
            self.page_bytes = size
        if handle is not None and callable(getattr(handle, "stop", None)):
            self._deliveries.append(handle)

    def _display_inline(self) -> None:
        """Draw the page inline, in the notebook this is running in.

        Where ``anywidget`` and a live kernel are both present the page is drawn
        inside a widget rather than as loose HTML. It is the same iframe either
        way; the widget adds the channel the panel answers on.
        """
        from IPython.display import display as ipython_display

        page = self._widget_page()
        transport = WidgetTransport(page, self._frame_style(), caption=self._caption())
        if transport.available():
            self._bind(transport)
            self.page_bytes = len(page)
            ipython_display(transport.widget, display_id=self.instance_id)
        else:
            # Displayed as its own HTML rather than as `self`, because `self` is
            # what IPython would ask to display itself, and that is this method.
            loose = self._repr_html_()
            self.page_bytes = len(loose)
            ipython_display({"text/html": loose}, raw=True, display_id=self.instance_id)
        self._echoed = True

    def _ipython_display_(self) -> None:
        """Draw this page whenever a notebook is asked to show the object.

        Without this, a page that arrives as a cell's value is rendered through
        :meth:`_repr_html_`, which is loose HTML with no kernel behind it: it
        draws the scene and cannot do anything that needs Python. A call to
        :meth:`show` also leaves the object as the cell's value, so the first
        echo after a deliberate display is swallowed; typing the name in a later
        cell draws it again, as it should.
        """
        if self._echoed:
            self._echoed = False
            return
        self._display_inline()

    def _frame_style(self) -> str:
        width = self.width if isinstance(self.width, str) else f"{self.width}px"
        document = getattr(self, "document", None) or {}
        if document.get("style", {}).get("showBackground") is False:
            return f"width:{width};height:{self.height}px;border:0;background:transparent"
        return (
            f"width:{width};height:{self.height}px;border:1px solid #eaeaea;"
            "border-radius:8px;background:#fbfbfa"
        )

    def _repr_html_(self) -> str:
        """Isolate the application from the notebook's own page.

        A notebook is one document, and this application styles headings, sets a
        font and installs keyboard shortcuts. Inside an iframe none of that
        reaches the cells around it, and the notebook's own stylesheet does not
        reach in.

        That isolation is also what puts the viewer's memory out of its own
        reach, because the sandbox gives the frame an opaque origin with no
        storage of its own. The script beside it holds that memory on the
        notebook's origin and hands it over when the frame asks; see
        :func:`cavitas.studio.transport.storage_bridge`. The frame is written
        first and in full, so a page that never runs the script still shows the
        scene.

        The second script is the grip under the frame, which is the only way its
        height can be changed once the cell has run: a notebook output is as tall
        as whatever produced it said, and the frame cannot resize itself from
        inside. See :func:`cavitas.studio.transport.height_grip`.
        """
        # Why this frame cannot serve a linked window, as advice: a frame
        # written as plain HTML has no channel to the kernel, and which remedy to
        # name depends on whether the package that makes it a widget is there.
        reason = NOT_SHOWN if widget_supported() else NO_WIDGET
        return (
            f'<iframe id="{self.instance_id}" name="{self.instance_id}" '
            f'srcdoc="{escape(self.page_html(), quote=True)}" '
            f'style="{self._frame_style()}" '
            'sandbox="allow-scripts allow-downloads allow-popups '
            'allow-popups-to-escape-sandbox allow-modals" '
            # Delegated so the frame may reach the loopback session behind a
            # linked window. A cross-origin frame does not inherit it, and this
            # one is cross-origin by construction: the sandbox above gives it an
            # opaque origin. Hosts that do not know the feature ignore the name.
            'allow="local-network-access" '
            f'title="{self.frame_title}"></iframe>'
            f"<script>{storage_bridge(reason)}</script>"
            f"<script>{height_grip(self.instance_id)}</script>"
        )

    # ------------------------------------------------- synchronized window ----

    def open_link(self, state: Any | None = None) -> str:
        """Serve this page for a second window, and say where to reach it.

        One session per page: pressing the button again reuses the address and
        the name, so the window the host already opened is raised rather than
        replaced. ``state`` is the reading the page was at when it asked, and
        is written into the page every request serves from then on.

        Every page in this interpreter is served from one port, under ten hex
        digits of its own, so a notebook that draws six scenes needs the same one
        forward the first of them did. The page has to be built knowing those
        digits — its bootstrap carries the address it answers at — so the name is
        drawn first and the page is built around it. See
        :mod:`cavitas.studio.session`.
        """
        from .web import _new_instance_id

        if state is not None:
            self._link_state = state
        if self._link is None:
            # The window reports home exactly as a served page does, which is
            # what keeps `to_pymatgen` working once the panel has moved there.
            transport = LoopbackTransport()
            session = _new_instance_id()
            token = session_token()
            mount = f"/{token}/"
            self._bind(transport)
            self._link = serve_link(
                lambda: linked_page(
                    # Absolute rather than relative, so a window reloaded at the
                    # address without its trailing slash still reports to this
                    # page rather than to the hub. See `viewer/session.py`. Its
                    # large columns are fetched from the session's own route.
                    self._fetching_page(return_url=f"{mount}state", urls=[f"{mount}frames"]),
                    session=session,
                    state=self._link_state,
                    base=mount,
                ),
                session=session,
                token=token,
                title=self._caption(),
                # What the cavitas app draws with its own, its frames fetched from this session's absolute address.
                data=lambda: self.link_data([f"{self._link.url}frames"]) if self._link is not None else None,
                on_state=self._state_sink(transport),
                pulls=transport.poll,
                on_export=transport.export,
                on_browse=transport.browse,
                on_item=transport.item,
                on_search=transport.search,
                on_agent=transport.agent,
                on_compute=transport.compute,
                on_device=transport.device,
            )
            transport.bind()
            # The notebook's own frame cannot reach this port — a webview content
            # policy of `connect-src https:` forbids it — so Python joins the
            # session in its place and carries both directions over the kernel.
            if self._widget is not None:
                relay(self._link, self._relay_to_notebook)
        return self._link.url

    def _link_reply(self, state: Any | None) -> dict[str, Any]:
        """What the page is told when it asks this host for a window.

        Three answers, in the order of how little the user has to do about them.

        The editor opened it. Asked through its own command line, VS Code
        forwards the port before opening the address, which is the one thing that
        makes a served window work over SSH without anything being configured.
        ``delivered`` then tells the widget not to follow the link a second time
        and put up a second window; see :mod:`cavitas.studio.editor`. It is held
        to its word by :func:`cavitas.studio.reach.deliver_checked`, and a window
        that reached nothing on either port says so, with what to do.

        Nobody opened it and the browser is elsewhere. The address alone reaches
        nothing, so the ``ssh -L`` line that would make it reachable travels with
        it and the widget prints it under the link, rather than leaving somebody
        with a blank tab and no reason for it.

        Nobody opened it and the browser is here. The address is enough, and the
        widget follows it.

        ``reachable`` and ``moved`` are absent rather than true on the good
        path, so a widget or a panel built before the check reads the reply
        exactly as it used to.
        """
        from .present import over_ssh, tunnel_command
        from .reach import deliver_checked

        self.open_link(state)
        delivery = deliver_checked(_LinkWindow(self))
        reply: dict[str, Any] = {"kind": "opened", "url": self._link.url, "session": self._link.session}
        if delivery.delivered:
            reply["delivered"] = True
            if delivery.moved:
                reply["moved"] = True
            if not delivery.reachable:
                reply["reachable"] = False
                reply["tunnel"] = tunnel_command(self._link.port)
                reply["advice"] = list(UNREACHABLE_ADVICE)
        elif over_ssh():
            reply["tunnel"] = tunnel_command(self._link.port)
        return reply

    def relink(self) -> str:
        """Serve this page on a port no forward is standing on, and say where.

        The page keeps its name and its peers, and every scene in the notebook
        gains the same new number; the numbers before it keep answering. See
        :func:`cavitas.studio.session.rehome_hub`.
        """
        from .session import rehome_hub

        rehome_hub(host=self._link.host)
        return self._link.url

    def _relay_to_notebook(self, messages: list[Any]) -> None:
        """Hand the frame what the window said, saying which link said it."""
        if self._widget is not None and self._link is not None:
            self._widget.push_link(messages, self._link.session)

    def _relay_from_notebook(self, messages: list[Any], session: str = "") -> None:
        """Speak into the session for the frame, which cannot speak to it.

        A batch naming a session this page is no longer serving is dropped
        rather than published. It is the same rule the window's own channel
        already applies to what arrives there, and the direction that matters
        more: this one writes into the session rather than reading from it.
        """
        if self._link is None:
            return
        if session and session != self._link.session:
            return
        self._link.publish_from(SOURCE_PEER, messages)


class _LinkWindow:
    """A page's window session, as :func:`cavitas.studio.reach.deliver_checked` sees it."""

    def __init__(self, page: Page) -> None:
        self.page = page

    @property
    def address(self) -> str:
        return self.page._link.url

    def expect_fetch(self) -> None:
        self.page._link.expect_fetch()

    def fetched_within(self, seconds: float) -> bool:
        return self.page._link.fetched_within(seconds)

    def move(self) -> bool:
        self.page.relink()
        return True
