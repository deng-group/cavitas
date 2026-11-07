"""``cavitas device test``: the device test on a page of its own, apart from any scene.

The page draws generated scenes only (``spec/rendering/device-profile.md``), so it can be
opened on any machine to measure that machine's browser and GPU. Its profile comes back
here and is kept for every viewer opened afterwards.
"""

from __future__ import annotations

import json
import threading
import webbrowser
from typing import Any

from ..devices import boot_script, device_request
from . import reach
from .bundle import _SCENE_MARKER, bundle_html
from .present import auto_mode, serve


def device_test_page() -> str:
    """The application, told to run the device test and to send its profile back where it was fetched from."""
    page = bundle_html()
    cut = page.index(_SCENE_MARKER) + len(_SCENE_MARKER)
    flags = '<script>window.__CAVITAS_DEVICE_TEST__=true;window.__CAVITAS_RETURN__="state";</script>'
    return page[:cut] + flags + boot_script() + page[cut:]


def profile_table(profile: dict[str, Any]) -> str:
    """One line a view kind and fill: the batch and the writer chosen, and the points pass's median behind each."""
    lines = [f"device: {profile['device']}", f"measured: {profile['measured']}"]
    if not profile["entries"]:
        lines.append("no entries: this browser cannot time GPU passes, so every frame keeps the default layout")
    for entry in profile["entries"]:
        batches = " ".join(f"{key}:{cost['median']:.2f}" for key, cost in entry.get("batches", {}).items())
        writers = " ".join(f"{key}:{cost['median']:.2f}" for key, cost in entry.get("writers", {}).items())
        lines.append(f"{entry['view']:<17} fill {entry['fill']:5.1f}  batch {entry['batch']:>2} ({batches} ms)  "
                     f"writer {entry['writer']} ({writers} ms)")
    return "\n".join(lines)


def test_device(port: int = 0) -> int:
    """Serve the page, open it where a browser can be reached, and wait for its profile or Ctrl-C."""
    kept = threading.Event()
    answers: list[dict[str, Any]] = []
    profiles: list[dict[str, Any]] = []

    def on_device(body: bytes) -> dict[str, Any]:
        request = json.loads(body.decode("utf-8"))
        answer = device_request(request)
        answers.append(answer)
        if answer["ok"]:
            profiles.append(request["profile"])
        kept.set()
        return answer

    # Loopback always: a browser offers WebGPU only to a secure page, which over plain HTTP means localhost, so the
    # direct route's address on the network would measure nothing. From another machine the ssh -L line printed reaches it.
    link = reach.EDITOR if reach.route() == reach.EDITOR else reach.TUNNEL
    handle = serve(device_test_page(), port=port, link=link, on_device=on_device)
    if link == reach.TUNNEL and auto_mode() == "popup":
        webbrowser.open_new(handle.url)
    print(f"Open {handle.url} in the browser to measure; it reports back here. Ctrl-C to quit.", flush=True)
    try:
        while not kept.wait(0.5):
            pass
    except KeyboardInterrupt:
        pass
    handle.stop()
    if not answers:
        print("no profile came back", flush=True)
        return 1
    if not answers[-1]["ok"]:
        print(f"the profile was not kept: {answers[-1]['error']}", flush=True)
        return 1
    print(profile_table(profiles[-1]), flush=True)
    print(f"kept in {answers[-1]['path']}", flush=True)
    return 0
