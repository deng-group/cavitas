"""A streamed run's pieces carried over the notebook widget's own comm, as binary buffers.

A page in a notebook on a remote kernel cannot reach the kernel's loopback port without a forward nobody set up, but
it already holds one websocket to the kernel. The page asks for pieces by the same paths the served ``/frames``
route answers (:func:`cavitas.studio.stream_serving.answer`), and the same bytes come back as comm buffers, several
to a message, never as base64 or JSON. The batch shape is nglview's ``binary_single`` (MIT, see
``rust/THIRD-PARTY.md``): one content dict naming each buffer, and the buffers beside it.

Messages, all ``{"cavitas": "pieces", ...}``:

- page to kernel: ``ask: [[id, "<token>/<kind>/<a>/<b>"], ...]``, ``cancel: [id, ...]``, ``ack: batch`` (every batch up
  to that number);
- kernel to page: ``batch, ids, status`` with one buffer per id (empty for a status other than 200), and
  ``busy: true|false`` as a cell starts and ends.

A comm message reaches the kernel's main thread only between cells. A frontend that sends comms to a kernel subshell
(JupyterLab 4.4 and later, with ipykernel 7) has them answered on the subshell's thread while a cell runs; one that
does not leaves them waiting for the cell. So while a cell runs, a carrier whose messages arrive on the main thread
tells the page ``busy``, and the page asks the served route as well until the cell ends.
"""

from __future__ import annotations

import sys
import threading
import time
import weakref
from collections import OrderedDict
from typing import Any, Callable

#: Bytes sent that the page has not yet acknowledged, beyond which the kernel stops sending.
WINDOW = 16 * 2**20
#: Bytes of pieces in one comm message, at most, so a seek's hundreds of pieces are tens of messages: the Jupyter
#: server drops iopub messages beyond a thousand a second.
BATCH_BYTES = 2**20
#: Seconds a batch's bytes count against the window without an acknowledgement, in case its message was dropped.
CREDIT_SECONDS = 10.0
#: Seconds a batch waits for more asks before it goes, so pieces asked one at a time still share messages.
LINGER_SECONDS = 0.004
#: Seconds the sending thread waits for work before it ends; the next ask starts another.
IDLE_SECONDS = 30.0

Send = Callable[[dict[str, Any], list[bytes]], None]


def lane(path: str) -> str:
    """Which line a piece is built in: chunks and frames one after another, as the served route builds them, and a
    pyramid or gaps block, seconds of work at a million sites, beside them rather than in front of them."""
    return "line" if "/chunk/" in path or "/frame/" in path else "beside"


class PieceCarrier:
    """One widget's piece requests: asked in order in each lane, cancelled while still waiting, sent within the
    window."""

    def __init__(self, send: Send, build: Callable[[str], tuple[int, bytes]] | None = None) -> None:
        self._send = send
        self._build = build or _served
        self._asked: dict[str, OrderedDict[Any, str]] = {"line": OrderedDict(), "beside": OrderedDict()}
        self._unacked: dict[int, tuple[float, int]] = {}
        self._batches = 0
        self._changed = threading.Condition()
        self._senders: dict[str, threading.Thread] = {}
        self.closed = False
        #: Whether the page's messages reach this kernel only between cells, as far as the last one showed.
        self.held_by_cells = True

    def take(self, content: Any, on_main_thread: bool = True) -> bool:
        """Handle one message from the page; whether it was a piece message."""
        if not (isinstance(content, dict) and content.get("cavitas") == "pieces"):
            return False
        with self._changed:
            self.held_by_cells = on_main_thread
            for asked in content.get("ask") or ():
                piece, path = asked
                if isinstance(path, str):
                    self._asked[lane(path)][piece] = path
            for piece in content.get("cancel") or ():
                for waiting in self._asked.values():
                    waiting.pop(piece, None)
            if "ack" in content:
                for batch in [batch for batch in self._unacked if batch <= int(content["ack"])]:
                    del self._unacked[batch]
            for name, waiting in self._asked.items():
                sender = self._senders.get(name)
                if waiting and (sender is None or not sender.is_alive()):
                    self._senders[name] = threading.Thread(target=self._run, args=(name,), name=f"cavitas-pieces-{name}", daemon=True)
                    self._senders[name].start()
            self._changed.notify_all()
        return True

    def say(self, **content: Any) -> None:
        """Tell the page something that is not a piece, such as whether a cell is running."""
        self._send({"cavitas": "pieces", **content}, [])

    def close(self) -> None:
        with self._changed:
            self.closed = True
            for waiting in self._asked.values():
                waiting.clear()
            self._changed.notify_all()

    def in_flight(self) -> int:
        """Bytes sent and not yet acknowledged, less what has outlived its credit."""
        now = time.monotonic()
        for batch in [batch for batch, (sent, _) in self._unacked.items() if now - sent > CREDIT_SECONDS]:
            del self._unacked[batch]
        return sum(size for _, size in self._unacked.values())

    def _next(self, name: str) -> tuple[Any, str] | None:
        """The oldest piece still asked for in a lane, once the window has room; None when there has been nothing
        to do."""
        waiting = self._asked[name]
        with self._changed:
            waited = time.monotonic()
            while not self.closed:
                if waiting and self.in_flight() < WINDOW:
                    return waiting.popitem(last=False)
                if not waiting and time.monotonic() - waited > IDLE_SECONDS:
                    del self._senders[name]
                    return None
                self._changed.wait(0.5)
            return None

    def _run(self, name: str) -> None:
        ids: list[Any] = []
        status: list[int] = []
        buffers: list[bytes] = []
        while (asked := self._next(name)) is not None:
            piece, path = asked
            code, body = self._build(f"frames/{path}")
            ids.append(piece)
            status.append(code)
            buffers.append(body if code == 200 else b"")
            with self._changed:
                more = bool(self._asked[name]) or self._changed.wait_for(lambda: bool(self._asked[name]), LINGER_SECONDS)
            if not more or sum(map(len, buffers)) >= BATCH_BYTES:
                self._flush(ids, status, buffers)
                ids, status, buffers = [], [], []

    def _flush(self, ids: list[Any], status: list[int], buffers: list[bytes]) -> None:
        with self._changed:
            self._batches += 1
            batch = self._batches
            self._unacked[batch] = (time.monotonic(), sum(map(len, buffers)))
        self._send({"cavitas": "pieces", "batch": batch, "ids": ids, "status": status}, buffers)


def _served(path: str) -> tuple[int, bytes]:
    """The bytes the served ``/frames`` route answers this path with."""
    from .stream_serving import answer

    return answer(path)


_carriers: "weakref.WeakSet[PieceCarrier]" = weakref.WeakSet()
_hooked = False


def carry_pieces(widget: Any) -> PieceCarrier:
    """A carrier answering this widget's piece requests over its comm, told when each cell starts and ends."""
    carrier = PieceCarrier(lambda content, buffers: widget.send(content, buffers=buffers))
    widget.on_msg(lambda _widget, content, _buffers: carrier.take(content, threading.current_thread() is threading.main_thread()))
    _carriers.add(carrier)
    _hook_cells()
    return carrier


def _hook_cells() -> None:
    global _hooked
    ipython = sys.modules.get("IPython")
    shell = ipython.get_ipython() if ipython is not None else None
    if _hooked or shell is None or not hasattr(shell, "events"):
        return
    shell.events.register("pre_run_cell", lambda *_: _tell_all(busy=True))
    shell.events.register("post_run_cell", lambda *_: _tell_all(busy=False))
    _hooked = True


def _tell_all(busy: bool) -> None:
    """Say a cell started to each page whose messages wait for it, and that it ended to every page."""
    for carrier in list(_carriers):
        if not carrier.closed and (carrier.held_by_cells or not busy):
            carrier.say(busy=busy)
