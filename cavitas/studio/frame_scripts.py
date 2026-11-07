"""The scripts written beside a viewer's frame in the notebook's own document: the shared record, its relay, and the height grip."""

from __future__ import annotations

import json

from .frame_store_host import FRAME_STORE_HOST
from .panel_messages import STATE_KEY


#: The one thing a viewer cannot do for itself: reach the viewer in the next cell.
#:
#: The panel is set up once and shown in as many frames as a notebook has cells,
#: so a slider moved in one of them is an instruction to all of them. A frame
#: cannot see another frame — each is sandboxed with an opaque origin — and the
#: document holding them is the only thing they have in common, so the record
#: one of them writes is handed on from here. Every frame on the page is
#: written to and left to recognise its own key; a frame that is not a viewer
#: ignores a message it has no listener for, and looking one up by name would
#: be a registry to keep in step for no gain.
#:
#: Installed once per document under a name both halves look for -- the storage
#: bridge below and the widget's front end in `widget_script` -- because a
#: notebook can hold widget viewers and plain-HTML viewers at the same time and
#: the relay has to reach across the two.
_RELAY = r"""
  // Every window that has spoken to this document about the record, beside the
  // frames a walk over the document finds. A host that keeps its outputs in
  // shadow roots or containers of its own hides their frames from the walk,
  // and a viewer there heard nothing another cell changed; a frame says
  // `hello` as it starts, so it is heard however it was put on the page.
  if (!window.__cavitasHeard) {
    window.__cavitasHeard = new Set();
    window.addEventListener("message", function (event) {
      const kind = event.data && event.data.cavitas;
      if (event.source && (kind === "hello" || kind === "recall" || kind === "storage")) {
        window.__cavitasHeard.add(event.source);
      }
    });
  }
  window.__cavitasRelay = window.__cavitasRelay || function (key, value, from) {
    const message = { cavitas: "memory", key, value };
    const targets = new Set(window.__cavitasHeard);
    for (const frame of document.querySelectorAll("iframe")) targets.add(frame.contentWindow);
    for (const target of targets) {
      if (!target || target === from) continue;
      if (target.closed) {
        window.__cavitasHeard.delete(target);
        continue;
      }
      try { target.postMessage(message, "*"); } catch {}
    }
  };
  // The viewer's other browser tab. `localStorage` belongs to the origin and
  // not to the page, and the browser raises `storage` in every document on it
  // except the one that wrote -- so this is the whole of what makes the record
  // device-wide rather than page-wide. Without it the relay walked this
  // document's own frames and stopped there, and two JupyterLab tabs of the
  // same notebook were two devices that happened to share a disk.
  //
  // Guarded separately from the relay and by the document rather than by the
  // widget, because a notebook holds one viewer per cell: twenty widgets each
  // adding a listener would relay every arriving record twenty times. A null
  // `newValue` is the key being cleared, which is somebody's opt-out and
  // carries nothing to hand on.
  if (!window.__cavitasTabs) {
    window.__cavitasTabs = true;
    window.addEventListener("storage", function (event) {
      if (!event.key || event.newValue === null) return;
      window.__cavitasRelay(event.key, event.newValue, null);
    });
  }
"""


_STORAGE_BRIDGE = r"""
(function () {
  const key = "__CAVITAS_STATE_KEY__";
  if (window.__cavitasStorageBridge) return;
  window.__cavitasStorageBridge = true;
  const read = () => {
    try { return window.localStorage.getItem(key); } catch { return null; }
  };
__CAVITAS_RELAY__
__CAVITAS_FRAME_STORE__
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data) return;
    // A frame shown as plain HTML has no kernel behind it, so there is nothing
    // here that could serve a second view. Saying so lets the panel name the
    // reason instead of waiting out a request nobody is going to answer.
    if (data.cavitas === "cavitas:link-host" && data.kind === "request") {
      event.source?.postMessage(
        { cavitas: "cavitas:link-host", kind: "unavailable", reason: "__CAVITAS_LINK_REASON__" },
        "*",
      );
      return;
    }
    if (data.key !== key) return;
    if (data.cavitas === "recall") {
      event.source?.postMessage({ cavitas: "memory", key, value: read() }, "*");
      return;
    }
    if (data.cavitas === "storage") {
      try { window.localStorage.setItem(key, data.value); } catch {}
      window.__cavitasRelay(key, data.value, event.source);
    }
  });
})();
"""


#: The one dimension a notebook cell cannot give back: the height of the frame.
#:
#: A cell's output is as tall as whatever produced it says it is, and a viewer
#: shown at 620 px stays 620 px however much of the structure is off the bottom.
#: Re-running the cell with ``height=`` is the whole of the alternative, and it
#: costs the scene on screen. So the frame gets a grip under it -- in the
#: notebook's own document, beside the frame rather than inside it, because a
#: sandboxed frame cannot resize the element that holds it.
#:
#: Only here. The served page and the linked window are windows, and a window is
#: already resized by dragging its edge; this exists because a notebook cell is
#: not.
_GRIP = r"""
  window.__cavitasGrip = window.__cavitasGrip || function (frame) {
    const MIN = 180;
    const grip = document.createElement("div");
    grip.setAttribute("role", "separator");
    grip.setAttribute("aria-orientation", "horizontal");
    grip.setAttribute("aria-label", "Resize the viewer");
    grip.tabIndex = 0;
    grip.style.cssText =
      "display:flex;align-items:center;justify-content:center;height:11px;" +
      "margin:-4px 0 2px;cursor:ns-resize;touch-action:none";
    const line = document.createElement("div");
    line.style.cssText =
      "width:54px;height:3px;border-radius:2px;background:currentColor;opacity:.18;" +
      "transition:opacity .15s";
    grip.appendChild(line);
    const lit = (on) => (line.style.opacity = on ? ".45" : ".18");
    grip.addEventListener("pointerenter", () => lit(true));
    grip.addEventListener("pointerleave", () => lit(Boolean(drag)));
    grip.addEventListener("focus", () => lit(true));
    grip.addEventListener("blur", () => lit(false));
    const resize = (px) => (frame.style.height = Math.max(MIN, Math.round(px)) + "px");
    let drag = null;
    grip.addEventListener("pointerdown", (event) => {
      drag = { y: event.clientY, height: frame.getBoundingClientRect().height };
      // Captured, so the drag survives the pointer crossing the frame: an
      // iframe swallows the moves of a drag that started outside it, and a
      // resize that stops when the pointer passes over what it is resizing is
      // the failure this one line is here to prevent.
      grip.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    grip.addEventListener("pointermove", (event) => {
      if (drag) resize(drag.height + event.clientY - drag.y);
    });
    const release = () => {
      drag = null;
      lit(false);
    };
    grip.addEventListener("pointerup", release);
    grip.addEventListener("pointercancel", release);
    grip.addEventListener("keydown", (event) => {
      const step = event.key === "ArrowDown" ? 40 : event.key === "ArrowUp" ? -40 : 0;
      if (!step) return;
      event.preventDefault();
      resize(frame.getBoundingClientRect().height + step);
    });
    return grip;
  };
"""


def height_grip(frame_id: str) -> str:
    """The grip under a plain-HTML frame, as a script beside it.

    Written as its own script rather than inside :func:`storage_bridge`, which
    installs once per document: every cell holding a viewer gets its own grip,
    and each one resizes the frame it was written for.

    A notebook that has not been trusted strips scripts out of HTML output, and
    then this simply never runs and the frame keeps the height Python gave it.
    """
    return (
        _GRIP
        + f"""
  (function () {{
    const frame = document.getElementById({json.dumps(frame_id)});
    if (frame) frame.insertAdjacentElement("afterend", window.__cavitasGrip(frame));
  }})();
"""
    )


#: Why a frame shown as plain HTML cannot serve a linked window, said in terms of
#: what to do about it. Which one is true is decided in Python, at the moment the
#: frame is written, because only Python can see whether the package that would
#: have served it is installed.
NO_WIDGET = "install anywidget, then display the viewer again"
NOT_SHOWN = "display this viewer with .show() so the kernel can serve it"


def storage_bridge(link_reason: str = NO_WIDGET) -> str:
    """The parent half of the viewer's memory, for a page that holds one frame.

    The viewer is shown in an iframe sandboxed without ``allow-same-origin``, so
    its origin is opaque and it cannot reach ``localStorage`` at all: settings,
    hidden cavities and camera positions would be written into nothing. This is
    the other end of that — it keeps the record on the notebook's own origin, and
    hands it back when the frame asks.

    It is emitted beside the frame rather than being needed by it. A notebook
    that has not been trusted strips scripts out of HTML output, and then this
    simply never runs: the viewer opens on its defaults, exactly as it did
    before any of it existed, rather than failing to open.
    """
    return (
        _STORAGE_BRIDGE.replace("__CAVITAS_RELAY__", _RELAY)
        .replace("__CAVITAS_FRAME_STORE__", FRAME_STORE_HOST)
        .replace("__CAVITAS_STATE_KEY__", STATE_KEY)
        .replace("__CAVITAS_LINK_REASON__", link_reason.replace('"', "'"))
    )
