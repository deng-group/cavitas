"""A built page driven in headless Chromium: the browser each thread draws with, the page opened bare and settled, a frame stepped to and a still taken."""

from __future__ import annotations

import atexit
import base64
import json
import os
import sys
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterable, Iterator


def _still(tab: Any, *, transparent: bool, crop: bool = False, margin: float = 8, room: float = 0.0,
           part: str = "all") -> bytes:
    """One frame, captured by the page itself rather than by the driver.

    The alpha is solved inside the page from two opaque captures, which only
    the renderer can take; see ``web/src/viewer/screenshot.ts``. A single still
    asks the page to crop it, which places the axis display beside what it
    keeps; a sequence is trimmed afterwards instead, because it needs one box.

    Taken at scale one: the page is already drawn at the picture's density
    (:func:`_driven`), so nothing is enlarged and put back for every still.
    """
    request = (
        f"window.cavitas.capture({{scale: 1, transparent: {str(bool(transparent)).lower()}, "
        f"crop: {str(bool(crop)).lower()}, margin: {float(margin)}, room: {float(room)}, part: {json.dumps(part)}}})"
    )
    uri = tab.evaluate(f"async () => {{ if (!window.cavitas.capture) return ''; return await {request}; }}")
    if not uri:
        raise RuntimeError(
            "this page cannot hand back a still: its viewer bundle predates window.cavitas.capture. "
            "Use save_movie for numbered canvas frames, or reinstall cavitas"
        )
    return base64.b64decode(uri.split(",", 1)[-1])


@contextmanager
def _driven(
    page: Path,
    *,
    width: int,
    height: int,
    scale: int,
    frames: Iterable[int] | None,
) -> Iterator[tuple[Any, list[int]]]:
    """The page open, settled, stripped of its controls, and the frames to take.

    Shared because both verbs need exactly this and differ only in what they
    grab once it is standing: a page drawn at the picture's own density, every
    control taken off the canvas and steps set to cut, then one wait for the
    scene to build itself before anything is captured.
    """
    # A picture is not an interface, so nothing on its page moves: under a
    # reduced-motion preference every step cuts and nothing fades in or out
    # (`motionWanted` in web/src/viewer/blend.ts), so no still can catch a
    # scene part way through an animation.
    context = _browser().new_context(
        viewport={"width": width, "height": height}, device_scale_factor=scale, reduced_motion="reduce"
    )
    try:
        tab = context.new_page()
        tab.goto(page.as_uri(), wait_until="load")
        tab.wait_for_function("Boolean(window.cavitas)", timeout=30_000)
        count = int(tab.evaluate("window.cavitas.frames"))
        if tab.evaluate(_OPENED_BARE):
            tab.evaluate("async () => await window.cavitas.ready()")
        else:
            # Every control off before the first settle rather than after it:
            # the opening framing centres the structure beside an open panel,
            # and setChrome frames it again for a canvas with no panel, so one
            # wait covers both. A step is a cut, not the viewer's morph: a
            # picture of frame k is frame k, not the way there from k - 1.
            tab.evaluate("window.cavitas.setChrome(false)")
            tab.evaluate("window.cavitas.setSettings({transition: 'cut'})")
            _settle(tab, OPENING_WAIT_MS)
        yield tab, list(frames) if frames is not None else list(range(count))
    finally:
        context.close()


#: The headless Chromium this process draws with, one a thread, started on
#: first use and closed at exit. Playwright's sync objects belong to the thread
#: that made them, so a call from another thread gets a browser of its own.
_BROWSERS: dict[int, tuple[Any, Any]] = {}


def _browser() -> Any:
    """This thread's browser, launched if it has none or the one it had has gone."""
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as missing:
        raise ImportError(
            "writing a picture needs playwright, which cavitas does not depend on. "
            "Install it with: pip install playwright && playwright install chromium"
        ) from missing

    thread = threading.get_ident()
    held = _BROWSERS.get(thread)
    if held is not None and held[1].is_connected():
        return held[1]
    if held is not None:
        _close(thread)
    driver = sync_playwright().start()
    browser = driver.chromium.launch(args=_browser_arguments())
    if not _BROWSERS:
        atexit.register(_close_all)
    _BROWSERS[thread] = (driver, browser)
    return browser


def _browser_arguments() -> list[str]:
    """ANGLE on the machine's GPU, or on SwiftShader on a Linux machine with no display to open.

    There ANGLE's default backend needs an X display: the first GPU process exits
    at start, the next one falls back to SwiftShader, and the first page's
    context is lost and comes back about a second later, so a still taken in
    between is blank. Asked for SwiftShader at once, the page draws on it from the start.
    """
    headless_linux = sys.platform.startswith("linux") and not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))
    return ["--use-angle=swiftshader" if headless_linux else "--use-gl=angle", "--enable-unsafe-swiftshader"]


def _close(thread: int) -> None:
    driver, browser = _BROWSERS.pop(thread)
    try:
        browser.close()
    finally:
        driver.stop()


def _close_all() -> None:
    for thread in list(_BROWSERS):
        try:
            _close(thread)
        except Exception:  # noqa: BLE001 - a browser that already went is closed
            pass


#: Whether the page opened as :data:`BARE` asks, with a bundle that can say when it is ready.
_OPENED_BARE = (
    "() => { const c = window.cavitas; if (!c.ready) return false; const s = c.settings();"
    " return !s.panelOpen && !s.showPanelToggle && !s.showChrome && s.transition === 'cut'; }"
)

#: How long a page without ``window.cavitas.settled`` (a bundle from before it) is given to settle.
OPENING_WAIT_MS = 2500


def _settle(tab: Any, fallback_ms: int) -> None:
    """Wait until the page says its picture has stopped changing, or the old fixed time."""
    if tab.evaluate("Boolean(window.cavitas && window.cavitas.settled)"):
        tab.evaluate("async () => await window.cavitas.settled()")
    else:
        tab.wait_for_timeout(fallback_ms)


#: A step set to cut is drawn on the next frame once that frame's coordinates
#: are here. A streamed run may still be fetching them, so it waits for them,
#: then two animation frames for the draw to land.
_STEP = """async (index) => {
  const page = window.cavitas;
  const frame = () => new Promise((done) => requestAnimationFrame(done));
  page.setFrame(index);
  const stream = page.frameStream();
  while (stream && !stream.exact(index)) await frame();
  await frame();
  await frame();
}"""


def _step(tab: Any, index: int) -> None:
    """Put the playhead on one frame and let the draw land."""
    tab.evaluate(_STEP, int(index))
