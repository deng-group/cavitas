"""A streamed run played in a real JupyterLab notebook, its pieces over the widget's comm with the served route blocked.

The pytest case plays a small run. Run as a script, it is the million-site gate and prints one JSON line a measurement:

    python tests/test_transport_notebook.py RUN_DIR [PORT]

RUN_DIR holds ``coords.npy`` (frames x sites x 3, float32) and ``cell.npz`` (``matrix``, ``species``). JupyterLab binds
PORT (default 9200) and the served page PORT + 1.
"""

from __future__ import annotations

import json
import math
import os
import random
import statistics
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Any

import pytest

REPO = Path(__file__).resolve().parents[1]
KERNEL = "cavitas-transport"
SWIFTSHADER = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]

SMALL_RUN = """
import numpy as np
from pymatgen.core import Lattice, Structure
chain = Structure(Lattice.cubic(9.0), ["Ni", "O"] * 3, [[1.5 * at, 2.0, 2.0] for at in range(6)], coords_are_cartesian=True)
coords = chain.cart_coords[None] + 0.05 * np.sin(0.4 * np.arange(300)[:, None, None] + np.arange(6)[None, :, None])
structure = chain
"""

LARGE_RUN = """
import numpy as np
from pymatgen.core import Lattice, Structure
cell = np.load({run!r} + "/cell.npz")
coords = np.load({run!r} + "/coords.npy", mmap_mode="r")
structure = Structure(Lattice(cell["matrix"]), list(cell["species"]), np.asarray(coords[0], float), coords_are_cartesian=True)
"""

#: The panel's picture is republished as each cell ends, which redraws the widget's frame and reloads the page in it
#: (`cavitas/studio/preview.py`); held back here so a measurement is not a reload, and restored by the last cell.
SHOW = """
import json, cavitas
from cavitas.studio import preview
kept_flush = preview.PreviewKeeper.flush
preview.PreviewKeeper.flush = lambda self: None
view = cavitas.View(cavitas.Trajectory(structure, coords, stream=True), cavities=[], title="run")
stream = view.stream
open({meta!r}, "w").write(json.dumps({{"token": stream.token, "groups": len(stream.group_sites),
    "chunk": stream.chunk_frames, "count": stream.count}}))
view
"""

CELLS = {
    "sleep": "import time\nprint('started', flush=True)\ntime.sleep({seconds})",
    "spin": "import time\nprint('started', flush=True)\nbegan = time.time()\nwhile time.time() - began < {seconds}:\n    pass",
    "serve": "served = view.serve(port={port})\nopen({meta!r}, 'w').write(json.dumps({{'url': view.url}}))",
}


class Lab:
    """A headless JupyterLab on one port, with a kernel that imports this checkout's cavitas."""

    def __init__(self, root: Path, port: int, cells: list[str], subshells: bool = True) -> None:
        self.root, self.port = root, port
        if not subshells:
            settings = root / "settings" / "@jupyterlab" / "apputils-extension"
            settings.mkdir(parents=True)
            (settings / "kernels-settings.jupyterlab-settings").write_text(json.dumps({"commsOverSubshells": "disabled"}))
        spec = root / "share" / "kernels" / KERNEL
        spec.mkdir(parents=True)
        (spec / "kernel.json").write_text(json.dumps({
            "argv": [sys.executable, "-m", "ipykernel_launcher", "-f", "{connection_file}"],
            "display_name": KERNEL, "language": "python", "env": {"PYTHONPATH": str(REPO)},
        }))
        notebook = {
            "nbformat": 4, "nbformat_minor": 5,
            "metadata": {"kernelspec": {"name": KERNEL, "display_name": KERNEL, "language": "python"}},
            "cells": [{"cell_type": "code", "id": f"c{at}", "metadata": {}, "source": source, "outputs": [],
                       "execution_count": None} for at, source in enumerate(cells)],
        }
        (root / "gate.ipynb").write_text(json.dumps(notebook))

    def __enter__(self) -> "Lab":
        env = {**os.environ, "JUPYTER_PATH": str(self.root / "share"), "JUPYTER_RUNTIME_DIR": str(self.root / "runtime"),
               "JUPYTER_CONFIG_DIR": str(self.root / "config")}
        self.process = subprocess.Popen(
            [sys.executable, "-m", "jupyterlab", "--no-browser", "--ip=127.0.0.1", f"--port={self.port}",
             "--ServerApp.port_retries=0", "--IdentityProvider.token=", "--ServerApp.password=",
             f"--ServerApp.root_dir={self.root}", "--LabApp.expose_app_in_browser=True",
             f"--LabApp.user_settings_dir={self.root / 'settings'}", f"--LabApp.workspaces_dir={self.root / 'ws'}"],
            env=env, stdin=subprocess.DEVNULL, stdout=open(self.root / "lab.log", "w"), stderr=subprocess.STDOUT,
        )
        began = time.time()
        while time.time() - began < 120:
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/status", timeout=2)
                return self
            except OSError:
                time.sleep(0.5)
        raise RuntimeError(f"JupyterLab did not start on {self.port}: {(self.root / 'lab.log').read_text()[-2000:]}")

    def __exit__(self, *_: Any) -> None:
        self.process.terminate()
        try:
            self.process.wait(30)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(30)


def open_notebook(page: Any, port: int) -> None:
    page.goto(f"http://127.0.0.1:{port}/lab/tree/gate.ipynb?reset", timeout=120_000)
    page.wait_for_function(
        "() => window.jupyterapp?.shell?.currentWidget?.sessionContext?.session?.kernel?.status === 'idle'",
        timeout=180_000, polling=500,
    )


def run_cell(page: Any, index: int, wait: bool = True) -> None:
    page.evaluate(
        """async ([index, wait]) => {
          const panel = window.jupyterapp.shell.currentWidget;
          panel.content.activeCellIndex = index;
          const done = window.jupyterapp.commands.execute("notebook:run-cell");
          if (wait) await done;
        }""",
        [index, wait],
    )


def cell_started(page: Any) -> None:
    """Wait until the active cell has printed, so the kernel is inside it."""
    page.wait_for_function(
        "() => window.jupyterapp.shell.currentWidget.content.activeCell.outputArea.model.length > 0",
        timeout=60_000, polling=50,
    )


def kernel_idle(page: Any, timeout: float = 600) -> None:
    """Wait until no cell runs. The kernel's status alone is not that: a comm message on a subshell sets it idle."""
    page.wait_for_function(
        """() => window.jupyterapp.shell.currentWidget.content.widgets.every((cell) =>
             cell.model.type !== "code" || (cell.model.executionState !== "running" && !cell.promptNode?.textContent?.includes("*")))""",
        timeout=timeout * 1000, polling=100,
    )


def viewer(page: Any, timeout: float = 900) -> Any:
    """The viewer's frame inside the notebook, once its stream exists."""
    began = time.time()
    while time.time() - began < timeout:
        for frame in page.frames:
            try:
                if frame.evaluate("() => Boolean(window.cavitas?.frameStream?.())"):
                    return frame
            except Exception:  # noqa: BLE001 - a frame still loading, or one that is not ours
                pass
        time.sleep(0.5)
    raise TimeoutError("no viewer frame with a stream appeared")


#: What the frontend and the kernel say about subshells, for a failure to name.
KERNEL_SUBSHELLS = """() => {
  const kernel = window.jupyterapp.shell.currentWidget.sessionContext.session?.kernel;
  return { supportsSubshells: kernel?.supportsSubshells ?? null, commsOverSubshells: kernel?.commsOverSubshells ?? null };
}"""

SEEK = """async ([frame, limit]) => {
  const stream = window.cavitas.frameStream();
  const already = stream.exact(frame);
  const began = performance.now();
  window.cavitas.setFrame(frame);
  while (!stream.exact(frame)) {
    if (performance.now() - began > limit) return { frame, already, exactMs: null };
    await new Promise((done) => setTimeout(done, 5));
  }
  return { frame, already, exactMs: performance.now() - began };
}"""

PLAY = """async ([count, fps]) => {
  const stream = window.cavitas.frameStream();
  let shownExact = 0;
  const began = performance.now();
  for (let frame = 0; frame < count; frame += 1) {
    window.cavitas.setFrame(frame);
    await new Promise((done) => setTimeout(done, 1000 / fps));
    if (stream.exact(frame)) shownExact += 1;
  }
  const played = performance.now() - began;
  while (!Array.from({ length: count }, (_, at) => at).every((at) => stream.exact(at) || at < count - 8)) {
    if (performance.now() - began > 120000) break;
    await new Promise((done) => setTimeout(done, 20));
  }
  return { frames: count, fps, shownExact, playedMs: played, tailExactMs: performance.now() - began - played };
}"""

FRAME_BYTES = """(frame) => {
  const bytes = new Uint8Array(new Float32Array(window.cavitas.frameStream().coordinates(frame).flat()).buffer);
  let text = "";
  for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768));
  return btoa(text);
}"""


def drawn(frame: Any, at: int) -> Any:
    """The coordinates the page draws at one frame, once it is exact."""
    import base64

    import numpy as np

    assert frame.evaluate(SEEK, [at, 120_000])["exactMs"] is not None
    return np.frombuffer(base64.b64decode(frame.evaluate(FRAME_BYTES, at)), dtype=np.float32).reshape(-1, 3)


def off_by(drawn_at: Any, truth: Any, matrix: Any) -> float:
    """The largest distance, by the minimum image, between what is drawn and the trajectory."""
    import numpy as np

    fractional = (drawn_at.astype(float) - truth) @ np.linalg.inv(matrix)
    return float(np.abs((fractional - np.round(fractional)) @ matrix).max())


RAW_COMM = """async ([token, paths, tag]) => {
  const want = new Map(paths.map((path, at) => [`${tag}-${at}`, path]));
  let wire = 0;
  const inflating = [];
  const began = performance.now();
  await new Promise((done) => {
    const hear = (event) => {
      const data = event.data;
      if (data?.cavitas !== "pieces" || !data.ids) return;
      data.ids.forEach((id, at) => {
        if (!want.delete(id) || data.status[at] !== 200) return;
        wire += data.bytes[at].byteLength;
        const inflated = new Blob([data.bytes[at]]).stream().pipeThrough(new DecompressionStream("gzip"));
        inflating.push(new Response(inflated).arrayBuffer());
      });
      if (!want.size) (window.removeEventListener("message", hear), done());
    };
    window.addEventListener("message", hear);
    window.parent.postMessage({ cavitas: "pieces", ask: [...want].map(([id, path]) => [id, `${token}/${path}`]) }, "*");
  });
  const arrived = performance.now() - began;
  const plain = (await Promise.all(inflating)).reduce((sum, bytes) => sum + bytes.byteLength, 0);
  const ms = performance.now() - began;
  return { pieces: paths.length, wireMB: wire / 1e6, plainMB: plain / 1e6, arrivedMs: arrived, ms, MBps: wire / 1e3 / ms };
}"""

RAW_SERVED = """async ([base, token, paths]) => {
  let wire = 0;
  let next = 0;
  const began = performance.now();
  const lane = async () => {
    while (next < paths.length) {
      const path = paths[next++];
      const response = await fetch(`${base}/${token}/${path}`);
      wire += Number(response.headers.get("Content-Length"));
      await response.arrayBuffer();
    }
  };
  await Promise.all(Array.from({ length: 64 }, lane));
  const ms = performance.now() - began;
  return { pieces: paths.length, wireMB: wire / 1e6, ms, MBps: wire / 1e3 / ms };
}"""


def seeks(frame: Any, order: list[int], limit: float = 30_000) -> dict[str, Any]:
    results = []
    for at in order:
        results.append(frame.evaluate(SEEK, [at, limit]))
        print(json.dumps(results[-1]), file=sys.stderr, flush=True)
    fetched = [result["exactMs"] for result in results if not result["already"] and result["exactMs"] is not None]
    return {
        "seeks": len(results), "fetched": len(fetched), "neverExact": sum(r["exactMs"] is None for r in results),
        "p50Ms": round(statistics.median(fetched), 1) if fetched else None,
        "p95Ms": round(sorted(fetched)[math.ceil(0.95 * len(fetched)) - 1], 1) if fetched else None,
    }


def seek_order(count: int, chunk: int, seeks_wanted: int, seed: int = 60) -> list[int]:
    """Frames to seek to, each in a different chunk from the one before."""
    frames = list(range(count))
    random.Random(seed).shuffle(frames)
    order: list[int] = []
    for at in frames:
        if not order or at // chunk != order[-1] // chunk:
            order.append(at)
    return order[:seeks_wanted]


def chunk_paths(meta: dict, index: int) -> list[str]:
    return [f"chunk/{index}/{group}" for group in range(meta["groups"])]


def settle(frame: Any, timeout: float = 300) -> None:
    """Wait until the stream asks for nothing more."""
    frame.wait_for_function(
        "() => { const r = window.cavitas.frameStream().requests; return r.inFlight === 0 && r.queued === 0; }",
        timeout=timeout * 1000, polling=100,
    )


def notebook_cells(run_source: str, root: Path, port: int, seconds: int) -> list[str]:
    return [
        run_source + SHOW.format(meta=str(root / "meta.json")),
        CELLS["sleep"].format(seconds=seconds),
        CELLS["spin"].format(seconds=seconds),
        CELLS["serve"].format(port=port + 1, meta=str(root / "served.json")),
        "preview.PreviewKeeper.flush = kept_flush",
    ]


def block_served(context: Any) -> list[int]:
    blocked = [0]

    def refuse(route: Any) -> None:
        blocked[0] += 1
        route.abort()

    context.route("**/frames/**", refuse)
    return blocked


@pytest.mark.slow
@pytest.mark.parametrize("subshells", [True, False], ids=["comms-on-subshells", "comms-on-main"])
def test_a_streamed_run_plays_over_the_comm_with_the_served_route_blocked(chromium, own_driver, tmp_path, subshells) -> None:
    """Seeks become exact over the comm alone; while a cell runs, they do too where the frontend sends comms to a
    subshell, and otherwise once the cell ends."""
    from playwright.sync_api import sync_playwright

    port = 9240 if subshells else 9242
    with Lab(tmp_path, port, notebook_cells(SMALL_RUN, tmp_path, port, 10), subshells), sync_playwright() as driver:
        browser = driver.chromium.launch(args=SWIFTSHADER)
        context = browser.new_context(viewport={"width": 1200, "height": 900})
        blocked = block_served(context)
        page = context.new_page()
        open_notebook(page, port)
        run_cell(page, 0)
        frame = viewer(page, 120)
        meta = json.loads((tmp_path / "meta.json").read_text())
        for at in (0, 150, 299):
            assert frame.evaluate(SEEK, [at, 20_000])["exactMs"] is not None
        drawn = frame.evaluate("(at) => window.cavitas.frameStream().coordinates(at)", 150)
        wobble = [0.05 * math.sin(0.4 * 150 + site) for site in range(6)]
        expected = [[1.5 * site + wobble[site], 2.0 + wobble[site], 2.0 + wobble[site]] for site in range(6)]
        assert all(abs(a - b) < 2e-3 for row, want in zip(drawn, expected) for a, b in zip(row, want))
        assert blocked[0] == 0
        run_cell(page, 1, wait=False)
        cell_started(page)
        seek = frame.evaluate(SEEK, [77, 2_000])
        during = frame.evaluate(RAW_COMM, [meta["token"], ["chunk/3/0"], "busy"])
        kernel = page.evaluate(KERNEL_SUBSHELLS)
        if subshells:
            assert seek["exactMs"] is not None and during["arrivedMs"] < 2000, (seek, during, blocked[0], kernel)
        else:
            assert seek["exactMs"] is None and during["arrivedMs"] > 2000 and blocked[0] > 0
            kernel_idle(page)
            assert frame.evaluate(SEEK, [77, 20_000])["exactMs"] is not None
        browser.close()


#: A command of this kernel, and a page whose feature calls it: the page is given the feature as an installed one would be.
FEATURE = """
from cavitas.feature import command

@command
def reach(run, job, scale):
    for frame in range(len(run.frames)):
        job.progress(frame + 1, len(run.frames))
    return {{"arrays": {{"reach": scale * run.positions[:, :, 0].max(axis=1)}}, "values": {{"frames": [run.frames[0], run.frames[-1]]}}}}

script = '''<head><script>window.__CAVITAS_FEATURES__ = [{{id: "org.example.reach", name: "Reach", engineApi: ">=0.2 <0.3",
  async activate(api) {{
    const {{ arrays, values }} = await api.compute("reach", {{ scale: 2 }}, {{ first: 10, last: 299 }});
    window.outcome = {{ reach: [...arrays.reach.data], values }};
  }} }}];</script>'''
view = cavitas.View(cavitas.Trajectory(structure, coords, stream=True), cavities=[])
plain_page = view._widget_page
view._widget_page = lambda: plain_page().replace("<head>", script, 1)
view
"""


@pytest.mark.slow
def test_a_features_python_runs_in_the_kernel_over_the_comm(chromium, own_driver, tmp_path) -> None:
    from playwright.sync_api import sync_playwright

    with Lab(tmp_path, 9244, [SMALL_RUN + "import cavitas\n" + FEATURE.format()]), sync_playwright() as driver:
        browser = driver.chromium.launch(args=SWIFTSHADER)
        context = browser.new_context(viewport={"width": 1200, "height": 900})
        blocked = block_served(context)
        page = context.new_page()
        open_notebook(page, 9244)
        run_cell(page, 0)
        frame = viewer(page, 120)
        outcome = frame.wait_for_function("() => window.outcome", timeout=60_000).json_value()
        assert outcome["values"] == {"frames": [10, 299]} and len(outcome["reach"]) == 290
        assert abs(outcome["reach"][0] - 2 * max(1.5 * site + 0.05 * math.sin(4 + site) for site in range(6))) < 1e-3
        assert blocked[0] == 0
        browser.close()


def busy_cell(page: Any, cell: int) -> float:
    """Start a cell and return once it is running, with the seconds that took."""
    kernel_idle(page)
    began = time.time()
    run_cell(page, cell, wait=False)
    cell_started(page)
    return round(time.time() - began, 1)


def gate(run: str, port: int, subshells: bool) -> None:
    from playwright.sync_api import sync_playwright

    root = Path(tempfile.mkdtemp(prefix="cavitas-transport-", dir=os.environ.get("CAVITAS_GATE_DIR")))
    mode = "comms-on-subshells" if subshells else "comms-on-main"
    say = lambda **fields: print(json.dumps({"mode": mode, **fields}), flush=True)  # noqa: E731
    cells = notebook_cells(LARGE_RUN.format(run=run), root, port, 30)
    with Lab(root, port, cells, subshells), sync_playwright() as driver:
        browser = driver.chromium.launch(args=[*SWIFTSHADER, "--js-flags=--max-old-space-size=16000"])
        context = browser.new_context(viewport={"width": 1200, "height": 900})
        blocked = block_served(context)
        page = context.new_page()
        open_notebook(page, port)
        began = time.time()
        run_cell(page, 0, wait=False)
        frame = viewer(page)
        shown = time.time() - began
        frame.wait_for_function("() => window.cavitas.frameStream().exact(0)", timeout=600_000, polling=100)
        say(case="open", firstStreamS=round(shown, 1), firstExactS=round(time.time() - began, 1))
        kernel_idle(page)
        meta = json.loads((root / "meta.json").read_text())
        token, groups = meta["token"], meta["groups"]
        settle(frame)
        last = meta["count"] // meta["chunk"] - 1
        say(case="comm-cold", **frame.evaluate(RAW_COMM, [token, chunk_paths(meta, last), "cold"]))
        say(case="comm-warm", **frame.evaluate(RAW_COMM, [token, chunk_paths(meta, last), "warm"]))
        order = seek_order(meta["count"], meta["chunk"], 30)
        say(case="comm-seeks", **seeks(frame, order))
        frame.evaluate(SEEK, [0, 120_000])
        settle(frame)
        say(case="comm-play", **frame.evaluate(PLAY, [meta["count"], 12]))
        import numpy as np

        coords = np.load(run + "/coords.npy", mmap_mode="r")
        matrix = np.load(run + "/cell.npz")["matrix"]
        checked = (5, 37, 60)
        over_comm = {at: drawn(frame, at) for at in checked}
        say(case="comm-oracle", maxOffA={at: off_by(over_comm[at], coords[at], matrix) for at in checked},
            servedRouteRequestsRefused=blocked[0])

        spare = [at for at in range(meta["count"]) if at not in order]
        random.Random(61).shuffle(spare)
        for cell, name in ((1, "sleep"), (2, "spin")):
            settle(frame)
            asked_at = busy_cell(page, cell)
            alone = spare.pop()
            raw = frame.evaluate(RAW_COMM, [token, [f"frame/{alone}/{group}" for group in range(groups)], f"busy-{name}"])
            say(case=f"busy-{name}-raw-comm", cellS=30, askedAtS=asked_at, **raw)
            asked_at = busy_cell(page, cell)
            say(case=f"busy-{name}-seek-served-blocked", askedAtS=asked_at, **seeks(frame, [spare.pop()], 60_000))
        kernel_idle(page)

        run_cell(page, 3)
        url = json.loads((root / "served.json").read_text())["url"]
        tab = browser.new_context(viewport={"width": 1200, "height": 900})
        served = tab.new_page()
        served.goto(url, timeout=600_000)
        served.wait_for_function("() => window.cavitas?.frameStream?.()?.exact(0)", timeout=600_000, polling=200)
        settle(served.main_frame)
        base = url.split("?")[0].rstrip("/") + "/frames"
        say(case="served-cold", **served.evaluate(RAW_SERVED, [base, token, chunk_paths(meta, last - 1)]))
        say(case="served-warm", **served.evaluate(RAW_SERVED, [base, token, chunk_paths(meta, last - 1)]))
        say(case="served-seeks", **seeks(served.main_frame, order))
        over_served = {at: drawn(served.main_frame, at) for at in checked}
        say(case="served-oracle", maxOffA={at: off_by(over_served[at], coords[at], matrix) for at in checked},
            commAgainstServedMaxA={at: float(np.abs(over_comm[at] - over_served[at]).max()) for at in checked},
            bitIdentical={at: bool(np.array_equal(over_comm[at], over_served[at])) for at in checked})
        tab.close()

        context.unroute("**/frames/**")
        for cell, name in ((1, "sleep"), (2, "spin")):
            asked_at = busy_cell(page, cell)
            say(case=f"busy-{name}-seek-served-open", askedAtS=asked_at, **seeks(frame, [spare.pop(), spare.pop()], 60_000))
        kernel_idle(page)

        began = time.time()
        run_cell(page, 4, wait=False)
        reloaded = None
        while time.time() - began < 180:
            fresh = viewer(page)
            if fresh != frame:
                fresh.wait_for_function("() => window.cavitas.frameStream().exact(0)", timeout=600_000, polling=100)
                reloaded = round(time.time() - began, 1)
                break
            time.sleep(1)
        say(case="preview-redraw-at-cell-end", reloadedToExactS=reloaded)
        browser.close()


if __name__ == "__main__":
    flags = [arg for arg in sys.argv[1:] if arg.startswith("--")]
    given = [arg for arg in sys.argv[1:] if not arg.startswith("--")]
    gate(given[0], int(given[1]) if len(given) > 1 else 9200, "--comms-on-main" not in flags)
