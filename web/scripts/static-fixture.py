"""Build exports and serve their kernel reference pages for the browser check."""
from __future__ import annotations

import copy
import functools
import http.server
import json
from pathlib import Path
import signal
import sys
import threading

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import cavitas
from cavitas.studio import stream_serving
from cavitas.studio.web import View
from pymatgen.core import Lattice, Structure


def fixtures(folder: Path) -> list[View]:
    document = json.loads((ROOT / "web/scripts/contacts.fixture.json").read_text())["document"]
    document["style"].update(panelOpen=False, showChrome=False)
    document["camera"] = {"angles": [17, 23, 0], "zoom": 1.1}
    view = View._from_document(copy.deepcopy(document))
    other = View._from_document(copy.deepcopy(document))
    split = cavitas.Split(view, other)
    # Construction needs no live route: the fixture mounts its one server below.
    stream_serving.standalone_url = lambda: "/frames"
    structure = Structure(Lattice.cubic(10), ["C", "O", "He"], [[.2, .3, .4], [.31, .3, .4], [.7, .7, .7]])
    coordinates = np.stack([structure.cart_coords + [.18 * np.sin(at / 9), .2 * np.cos(at / 11), 0] for at in range(137)])
    run = cavitas.View(cavitas.Trajectory(structure, coordinates, stream=True), cavities=(), panel_open=False, show_chrome=False)
    run.document["frames"]["stream"]["urls"] = ["/frames"]
    streamed_split = cavitas.Split(run, run)
    grid = Structure(Lattice.cubic(5), ["He"], [[.2, .3, .4]])
    grid.make_supercell((24, 24, 24))
    paged = cavitas.View(grid, cavities=(), bonds=(), panel_open=False, show_chrome=False)
    cases = [("scene", view), ("split", split), ("run", run), ("stream-split", streamed_split), ("paged-scene", paged)]
    for name, page in cases:
        page.export(folder / name)
        (folder / f"kernel-{name}.html").write_text(page._fetching_page(urls=["/frames"]))
    view.export(folder / "inline.html")
    saved = view.write(folder / "saved")
    # Exercise the documented CLI using the same saved document.
    from cavitas.__main__ import main
    main(["static", str(saved), str(folder / "cli-scene")])
    return [view, other, split, run, streamed_split, paged]


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/frames/"):
            stream_serving.route(self)
        else:
            super().do_GET()

    def log_message(self, *_):
        pass


def main():
    folder = Path(sys.argv[1])
    held = fixtures(folder)
    handler = functools.partial(Handler, directory=str(folder))
    for port in range(9650, 9700):
        try:
            server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
            break
        except OSError:
            continue
    else:
        raise RuntimeError("No free static-test port in 9650–9699")
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    print(json.dumps({"port": port}), flush=True)
    try:
        stop.wait()
    finally:
        server.shutdown()
        server.server_close()
        for page in held:
            page.stop()


if __name__ == "__main__":
    main()
