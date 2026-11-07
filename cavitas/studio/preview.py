"""The picture a notebook keeps once the kernel behind the panel is gone.

A widget is a live view onto a running kernel and nothing else. Its output holds
a reference to a model, the model lives in the kernel, and when the kernel stops
so does the only thing that knew how to draw it — so a notebook saved with a
viewer in it reopens showing the widget's bare ``repr`` where the scene was.
Nothing was lost; there is simply nothing left to render.

Embedded documents have had this problem for as long as one application has been
able to hold another's, and they all answer it the same way: the embedded object
carries a rendered picture of itself beside the live one, and the picture is what
is drawn whenever the live thing cannot be. A chart pasted into a slide keeps
looking like the chart on a machine with no spreadsheet on it.

That is what this is. The panel photographs its own canvas and sends it to the
kernel (see ``web/src/lib/preview.ts``); the widget carries it as ``image/png``
in the bundle it offers the frontend, beside the widget view. A frontend with a
kernel draws the live panel and never looks at the picture. A reopened notebook
cannot, falls through to the image, and shows the scene as it was left.

The picture only reaches the saved file if it is in the *output*, and an output
is written once, when the display happens. So the display has to be re-issued
when a newer picture arrives — which re-renders the widget, and re-rendering the
widget reloads its frame. Doing that while somebody is turning the scene would
be a viewer that flinches every few seconds, so :class:`PreviewKeeper` picks its
moments:

* The first picture is published as it arrives. The output holds no image at
  all at that point, and the panel has been on screen for about a second, so
  there is nothing to interrupt and everything to gain.
* Every later one waits for the end of the next cell the notebook runs. That is
  the moment the panel is demonstrably not what is being looked at, and it is
  also the rhythm of the work the viewer is part of: place, adjust, run the next
  cell. A picture taken between two cells is the state the notebook is saved
  with.

The cost of that choice is a viewer that is opened, turned, and then saved
without running anything else, which keeps the picture from a second after it
opened. The alternative was a panel that reloads under the hands that are
adjusting it, which is worse.
"""

from __future__ import annotations

import base64
import binascii
import sys
import weakref
from typing import Any, Callable

#: What the page sends: a PNG data URI and nothing else. Anything else is a page
#: from another wheel, or something that is not a picture, and is dropped.
_PNG_PREFIX = "data:image/png;base64,"

#: The largest picture worth keeping, in bytes of encoded PNG. A preview is a
#: thumbnail of a canvas; anything past this is going into every copy of the
#: notebook for no gain, so the old picture is kept instead.
MAX_PREVIEW_BYTES = 4 * 1024 * 1024


def png_payload(uri: str) -> str | None:
    """The base64 body of one PNG data URI, or None if it is not usable as one.

    A mime bundle carries an image as base64 text, which is what the URI already
    holds, so this is a validating slice rather than a re-encoding. Nothing here
    raises: it is called from a trait notification, where the alternative to
    returning None is an exception crossing a comm handler.
    """
    if not isinstance(uri, str) or not uri.startswith(_PNG_PREFIX):
        return None
    payload = uri[len(_PNG_PREFIX) :]
    if not payload or len(payload) > MAX_PREVIEW_BYTES:
        return None
    try:
        base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError):
        return None
    return payload


class PreviewKeeper:
    """Decides when the picture in the output is replaced by a newer one.

    Constructed with the one thing it can do — re-issue the display — and told
    about pictures as they arrive. See the module docstring for why the first is
    published immediately and the rest wait for a cell to finish.
    """

    def __init__(self, publish: Callable[[], None]) -> None:
        self._publish = publish
        #: The picture the output currently holds, as far as this knows.
        self.published = ""
        #: A newer one, waiting for a moment when publishing it is not rude.
        self.pending = ""

    def offer(self, image: str) -> None:
        """Take one freshly captured picture from the panel."""
        if not image or image == self.published:
            return
        self.pending = image
        if not self.published:
            self.flush()

    def flush(self) -> None:
        """Publish whatever is waiting. Does nothing if nothing is."""
        if not self.pending or self.pending == self.published:
            self.pending = ""
            return
        self.published, self.pending = self.pending, ""
        self._publish()


#: Every keeper waiting for a cell to end. Weak because a viewer that has gone
#: out of scope in the notebook must not be kept alive by a hook it registered,
#: and its output is not going to be redisplayed either way.
_WAITING: weakref.WeakSet[PreviewKeeper] = weakref.WeakSet()

#: Whether the shell has been asked to tell us about cell ends. Once is enough:
#: the hook walks the set above rather than being registered per viewer, so a
#: notebook with twenty viewers in it still has one callback on the shell.
_HOOKED = False


def _cell_ended(_result: Any = None) -> None:
    for keeper in list(_WAITING):
        try:
            keeper.flush()
        except Exception:  # noqa: BLE001 - a picture is never worth breaking a cell over
            continue


def publish_between_cells(keeper: PreviewKeeper) -> None:
    """Have this keeper's pictures published at the end of the notebook's cells.

    Quietly does nothing outside IPython, which is also what the caller wants
    there: with no shell to run cells there are no cell boundaries to wait for,
    and the first picture — the one that is published as it arrives — is the
    only one such a session was ever going to take.
    """
    global _HOOKED

    ipython = sys.modules.get("IPython")
    shell = ipython.get_ipython() if ipython is not None else None
    if shell is None or not hasattr(shell, "events"):
        return
    _WAITING.add(keeper)
    if _HOOKED:
        return
    shell.events.register("post_run_cell", _cell_ended)
    _HOOKED = True
