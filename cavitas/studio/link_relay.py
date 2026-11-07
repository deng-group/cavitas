"""Python speaking for a notebook that cannot reach the link's port: readings gathered, reduced and handed on."""

from __future__ import annotations

import queue
import threading
import time
from collections.abc import Callable, Mapping, Sequence
from typing import Any

from .link_session import SOURCE_PEER, LinkSession


#: How long the relay gathers before handing a batch to the notebook. Each batch
#: is a message on the kernel's own socket, and a mirror reads perfectly well at
#: ten a second.
RELAY_INTERVAL = 0.1

#: The readings a later one replaces outright, matching `web/src/link/channel.ts`.
#: A split page's arrangement, playhead and views are readings too; a view is one
#: pane's, so it is replaced only by a later view of the same pane.
LAST_WINS = frozenset({"camera", "scene", "page", "motion", "view"})


def coalesce(messages: Sequence[Any]) -> list[Any]:
    """Drop readings that a later one supersedes, keeping events in order.

    A camera in motion fills a batch with positions the peer will never draw. Only
    the last of them is worth carrying; arriving, leaving and a full state are
    events rather than values and all of them are kept.
    """
    kept: list[Any] = []
    latest: dict[tuple[str, Any], Any] = {}
    for message in messages:
        key = _reading_key(message)
        if key is None:
            kept.append(message)
        else:
            latest[key] = message
    return kept + list(latest.values())


def _reading_key(message: Any) -> tuple[Any, ...] | None:
    """What a reading replaces, or ``None`` for an event; ``readingKey`` in ``web/src/link/channel.ts``.

    A split page carries each pane's own readings wrapped as ``pane``; one is
    replaced only by the same pane's next reading of the same kind.
    """
    if not isinstance(message, Mapping):
        return None
    kind = message.get("kind")
    if kind == "pane":
        inner = _reading_key(message.get("message"))
        return None if inner is None else ("pane", message.get("pane"), *inner)
    if kind in LAST_WINS:
        return (str(kind), message.get("pane"))
    return None


def relay(
    link: LinkSession,
    deliver: Callable[[list[Any]], None],
    *,
    peer: str = SOURCE_PEER,
    interval: float = RELAY_INTERVAL,
) -> threading.Thread:
    """Stand in for a notebook that cannot reach this port, and speak for it.

    VS Code's notebook webview declares ``connect-src https:``, and a frame
    written with ``srcdoc`` inherits its parent's policy, so the viewer inside a
    notebook output is forbidden from opening any connection to a loopback
    address. It can still talk to the page holding it, and that page has the
    kernel's own socket. Python therefore joins the session in the notebook's
    place: this thread takes what the served window says and hands it to
    ``deliver``, which puts it on that socket.

    Batches are gathered for ``interval`` and then reduced, so a camera being
    dragged in the window becomes about ten notebook messages a second rather
    than sixty. The gathering is measured from the last batch handed over rather
    than from the reading that started this one, so a link that has been quiet
    delivers immediately and only a stream of readings is ever paced. This hop
    is the slowest in the chain, and a tenth of a second added to every single
    click of it is the difference between a mirror and a lag.
    """
    stream = link.subscribe(peer)

    def pump() -> None:
        handed_over = 0.0
        while True:
            batch = [stream.get()]
            deadline = handed_over + interval
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                try:
                    batch.append(stream.get(timeout=remaining))
                except queue.Empty:
                    break
            handed_over = time.monotonic()
            try:
                deliver(coalesce(batch))
            except Exception:  # noqa: BLE001 - a notebook that has gone is not an error
                # The session outlives any one notebook, and the next batch is a
                # fresh chance to reach it.
                pass

    thread = threading.Thread(target=pump, daemon=True)
    thread.start()
    return thread
