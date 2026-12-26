"""The widget channel: one ``anywidget`` carrying the page, and the panel's questions answered over its comm.

See :mod:`cavitas.studio.transport` for why it is the default channel and when
the loopback one is used instead.
"""

from __future__ import annotations

import json
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, Mapping, Sequence

from .comm_pieces import carry_pieces
from .preview import png_payload
from .panel_messages import _settings_message, _validate
from .widget_script import _WIDGET_JS


_searchers: ThreadPoolExecutor | None = None
_starting = threading.Lock()


def searchers() -> ThreadPoolExecutor:
    """The threads a notebook's cavity searches are answered on.

    One pool for the interpreter rather than one per widget: twenty viewers in a
    notebook are twenty widgets, and twenty pools would be twenty times the
    parallelism the machine was asked to give. It is sized to match
    :data:`cavitas.queries.SEARCH_LIMIT`, which is already the process's one
    opinion about how many searches run at once, so the pool never becomes a
    second and disagreeing one.

    Only the cavity search runs here. The other three questions the panel asks --
    an export, a directory listing, one member of a set -- are file and
    dictionary work measured in milliseconds, and taking them off the thread that
    delivers comm messages would buy nothing and give up the guarantee that they
    are answered in the order they were asked.

    Not daemon threads. A search interrupted halfway through numpy leaves
    nothing useful behind, so the interpreter waits for one that is running
    rather than killing it; the wait is the length of a single search.
    """
    global _searchers
    with _starting:
        if _searchers is None:
            from ..queries import SEARCH_LIMIT

            _searchers = ThreadPoolExecutor(
                max_workers=SEARCH_LIMIT, thread_name_prefix="cavitas-search"
            )
    return _searchers


def widget_supported() -> bool:
    """Whether a live Jupyter kernel and ``anywidget`` are both present."""
    ipython = sys.modules.get("IPython")
    if ipython is None or ipython.get_ipython() is None:
        return False
    try:
        import anywidget  # noqa: F401
    except ImportError:
        return False
    return True


def build_widget(html: str, style: str, *, caption: str = "") -> Any:
    """One ``anywidget`` carrying a built page and whatever the page reports back.

    The arguments are named apart from the traits they fill on purpose. A class
    body is not a closure over the function around it, so ``page =
    traitlets.Unicode(page)`` reads the trait it is in the middle of defining
    rather than the argument, and raises before the widget exists.

    ``caption`` names the scene for a reader who has neither the kernel nor the
    picture — a plain-text renderer, or a viewer whose panel never reported one.
    """
    import anywidget
    import traitlets

    class CavitasPanel(anywidget.AnyWidget):
        _esm = _WIDGET_JS
        page = traitlets.Unicode(html).tag(sync=True)
        frame_style = traitlets.Unicode(style).tag(sync=True)
        state = traitlets.Dict({}).tag(sync=True)
        pull = traitlets.Int(0).tag(sync=True)
        # A settings patch from Python for the page on screen (`View.move_box`),
        # numbered so the same patch sent twice is still two changes.
        settings_in = traitlets.Unicode("").tag(sync=True)
        # What the panel asked to have written, and where it ended up. Two
        # traits rather than one so the answer can be watched for by id.
        request = traitlets.Dict({}).tag(sync=True)
        result = traitlets.Dict({}).tag(sync=True)
        # The same pair again for the save panel walking this machine's
        # directories. Apart from the export because a listing asked for while a
        # file is being written is a second question, not a second answer.
        browse_request = traitlets.Dict({}).tag(sync=True)
        browse_result = traitlets.Dict({}).tag(sync=True)
        # And again for one member of a set. A page carrying ten thousand
        # structures would be two hundred megabytes, so it carries the list and
        # asks for a structure when somebody looks at it.
        item_request = traitlets.Dict({}).tag(sync=True)
        item_result = traitlets.Dict({}).tag(sync=True)
        # And once more for a cavity search over the scene on screen, which is
        # the one question in the panel whose answer is a fresh scene.
        search_request = traitlets.Dict({}).tag(sync=True)
        search_result = traitlets.Dict({}).tag(sync=True)
        # A press of the linked-window button, the reading it was pressed at,
        # and what Python did about it. A counter rather than a flag for the
        # same reason `pull` is one: only the change carries meaning.
        link_request = traitlets.Int(0).tag(sync=True)
        link_state = traitlets.Unicode("").tag(sync=True)
        link_reply = traitlets.Unicode("").tag(sync=True)
        # The linked window's conversation with the frame, carried over this
        # socket because the frame is not allowed to carry it itself. Each batch
        # is numbered so that two identical readings are still two notifications.
        link_in = traitlets.Unicode("").tag(sync=True)
        link_out = traitlets.Unicode("").tag(sync=True)
        # The panel's photograph of itself, as the data URI the page sends, and
        # the same picture as the base64 a mime bundle carries. The second is
        # not synced: the page has the picture already, and it is only wanted
        # here, at the moment the output is written. See `preview.py`.
        preview = traitlets.Unicode("").tag(sync=True)
        png = traitlets.Unicode("")

        @traitlets.observe("preview")
        def _keep_picture(self, change: Any) -> None:
            """Take the newest usable picture, and keep the last one otherwise.

            A page from an older wheel, or one whose canvas the browser refused
            to read back, sends something that is not a PNG. Replacing a good
            picture with that would empty the output the notebook saves, so the
            picture that is already here stands.
            """
            payload = png_payload(change["new"])
            if payload:
                self.png = payload

        def _repr_mimebundle_(self, **kwargs: Any) -> Any:
            """The widget view, and a picture of it for anyone who cannot run it.

            The view is what a frontend with a kernel behind it draws. The image
            is what everything else falls through to — a reopened notebook, a
            diff on a review page, a rendered copy on the web — and it is the
            whole point of the widget carrying one. See `preview.py`.
            """
            # Both shapes the base classes return: ``anywidget`` answers with a
            # bundle and its metadata, ``ipywidgets`` with the bundle alone, and
            # either says None where there is no view to name.
            answer = super()._repr_mimebundle_(**kwargs)
            data, metadata = answer if isinstance(answer, tuple) else (answer, None)
            bundle = dict(data or {})
            bundle["text/plain"] = _plain_text(caption)
            if self.png:
                bundle["image/png"] = self.png
            return (bundle, dict(metadata)) if metadata is not None else bundle

    return CavitasPanel()


def _plain_text(caption: str) -> str:
    """What a renderer with neither a kernel nor pictures is left with.

    Better than the object address it would otherwise print: it says what the
    output is and what to do to get it back.
    """
    scene = f" of {caption}" if caption else ""
    return f"Cavitas viewer{scene} — run this cell to open the panel"


class WidgetTransport:
    """State over the websocket the notebook has already opened."""

    name = "widget"

    def __init__(self, page: str, frame_style: str, *, caption: str = "") -> None:
        self.widget = build_widget(page, frame_style, caption=caption) if widget_supported() else None
        self.pieces = carry_pieces(self.widget) if self.widget is not None else None
        self._delivered = 0

    def available(self) -> bool:
        return self.widget is not None

    def send(self, message: Mapping[str, Any]) -> None:
        if self.widget is None:
            return
        # The only message the page understands is "say where you are now", and
        # a counter is enough to carry it: the value is never read, only its
        # having changed, which is what a trait notification already means.
        if message.get("kind") == "pull":
            self.widget.pull += 1
        elif message.get("kind") == "settings":
            previous = json.loads(self.widget.settings_in or "{}")
            self.widget.settings_in = json.dumps({"n": previous.get("n", 0) + 1, **_settings_message(message)}, allow_nan=False)

    def receive(self) -> dict[str, Any] | None:
        return None if self.widget is None else _validate(self.widget.state)

    def bind_export(self, handler: Any) -> None:
        """Write what the page asks for, as soon as the kernel is free to.

        A Comm message is delivered while the kernel is idle, so a request made
        during a running cell is answered when that cell finishes rather than
        being lost. Nothing here blocks: the panel is told the file's path by
        the answer travelling back over the same channel.
        """
        self._bind_question("request", "result", handler)

    def bind_browse(self, handler: Any) -> None:
        """Answer what the save panel asks about this machine's directories."""
        self._bind_question("browse_request", "browse_result", handler)

    def bind_item(self, handler: Any) -> None:
        """Hand over one member of a set the page carries the list of."""
        self._bind_question("item_request", "item_result", handler)

    def bind_search(self, handler: Any) -> None:
        """Find the cavities of the scene on screen when the panel asks.

        The one question here that is answered off the kernel's own thread. See
        :func:`searchers` for why this one and not the others.
        """
        self._bind_question("search_request", "search_result", handler, threaded=True)

    def bind_agent(self, handler: Any) -> None:
        """Answer the agent channel's messages, each on a thread of its own, since a poll may be held open."""
        self._bind_message("agent", handler)

    def bind_compute(self, handler: Any) -> None:
        """Run a feature's Python, each question on a thread of its own, since one may be held until there is news."""
        self._bind_message("compute", handler)

    def bind_device(self, handler: Any) -> None:
        """Keep the device profile the page measured."""
        self._bind_message("device", handler)

    def _bind_message(self, route: str, handler: Any) -> None:
        """Answer the page's ``route`` questions, sent as custom messages, each on a thread of its own."""
        widget = self.widget
        if widget is None:
            return

        def reply(request: Mapping[str, Any]) -> None:
            try:
                answer = {"id": str(request["id"]), **handler(request)}
            except Exception as failure:  # noqa: BLE001 - the page is waiting on this
                answer = {"id": str(request["id"]), "ok": False, "error": f"{type(failure).__name__}: {failure}"}
            widget.send({"cavitas": f"{route}-result", "result": answer})

        def hear(_widget: Any, content: Any, _buffers: Any) -> None:
            request = content.get("request") if isinstance(content, Mapping) and content.get("cavitas") == route else None
            if isinstance(request, Mapping) and request.get("id"):
                threading.Thread(target=reply, args=(request,), name=f"cavitas-{route}", daemon=True).start()

        widget.on_msg(hear)

    def _bind_question(self, asked: str, answered: str, handler: Any, *, threaded: bool = False) -> None:
        """Watch one request trait and write the answer to its own reply trait.

        The id is stamped here, on the way out, exactly as the loopback route
        stamps it on the way back: the page recognises an answer by nothing else,
        and a handler that forgot to carry one would be answering into silence.
        It is also what makes each answer a new value -- a trait set to what it
        already holds notifies nobody, so the same directory listed twice, or the
        same structure searched twice, would otherwise be heard once.

        A ``threaded`` question is handed to a worker and the observer returns at
        once. An observer runs on the thread that delivers comm messages, which
        is the thread that runs cells, so a question answered inline holds up
        every other message and every cell in the session for as long as it
        takes -- and twenty frames asking together made that twenty times over.
        """
        if self.widget is None:
            return

        def reply(request: Mapping[str, Any]) -> None:
            try:
                answer = {"id": str(request["id"]), **handler(request)}
            except Exception as failure:  # noqa: BLE001 - the page is waiting on this
                # A handler that raised would otherwise leave the panel waiting
                # for its own timeout with nothing to show. This is the same
                # shape the handlers report their own failures in.
                answer = {"id": str(request["id"]), "ok": False, "error": f"{type(failure).__name__}: {failure}"}
            setattr(self.widget, answered, answer)

        def observe(change: Any) -> None:
            request = change["new"]
            if not (isinstance(request, Mapping) and request.get("id")):
                return
            if threaded:
                searchers().submit(reply, request)
            else:
                reply(request)

        self.widget.observe(observe, names=asked)

    def on_preview(self, handler: Callable[[str], None]) -> None:
        """Hand on each picture the panel takes of itself, as base64 PNG.

        Only usable pictures arrive here: the widget keeps the last good one and
        ignores anything that is not a PNG, so a handler is never asked to put
        an empty image into an output. See :mod:`cavitas.studio.preview`.
        """
        widget = self.widget
        if widget is None:
            return

        def observe(change: Mapping[str, Any]) -> None:
            handler(str(change["new"]))

        widget.observe(observe, names="png")

    def preview(self) -> str:
        """The newest picture of the panel, as base64 PNG, or "" if it has none."""
        return "" if self.widget is None else str(self.widget.png)

    def on_link_request(self, open_link: Callable[[Any], dict[str, Any]]) -> None:
        """Answer the panel when it asks for a window this host will not open.

        The reply carries the press it answers so that two presses producing the
        same address are still two distinct values: a trait that is set to what
        it already held notifies nobody, and the second press would go unheard.
        """
        widget = self.widget
        if widget is None:
            return

        def answer(change: Mapping[str, Any]) -> None:
            try:
                state = json.loads(widget.link_state or "null")
            except ValueError:
                state = None
            try:
                reply = dict(open_link(state))
            except Exception as error:  # noqa: BLE001 - reported to the panel, not raised
                reply = {"kind": "unavailable", "reason": str(error)}
            reply["request"] = int(change["new"])
            widget.link_reply = json.dumps(reply)

        widget.observe(answer, names="link_request")

    def push_link(self, messages: Sequence[Any], session: str = "") -> None:
        """Hand the frame what its linked window said.

        Called from the relay thread rather than from the kernel's own, which is
        what lets a window keep the notebook in step while the notebook is not
        running anything. The counter is what makes two identical readings two
        notifications; a trait set to the value it already holds tells nobody.

        ``session`` names which link the batch came off, so the frame can refuse
        one that is not its own rather than applying it on the strength of having
        arrived.
        """
        if self.widget is None or not messages:
            return
        self._delivered += 1
        self.widget.link_in = json.dumps(
            {"n": self._delivered, "session": session, "messages": list(messages)}
        )

    def on_link_relay(self, deliver: Callable[[list[Any], str], None]) -> None:
        """Pass on what the frame says to its linked window.

        The session the frame stamped its batch with travels through, so the
        far end can tell a reading meant for the link it is serving from one
        left over by a link that has been replaced.
        """
        widget = self.widget
        if widget is None:
            return

        def forward(_change: Mapping[str, Any]) -> None:
            try:
                payload = json.loads(widget.link_out or "null")
            except ValueError:
                return
            messages = (payload or {}).get("messages")
            if isinstance(messages, list) and messages:
                deliver(messages, str((payload or {}).get("session") or ""))

        widget.observe(forward, names="link_out")
