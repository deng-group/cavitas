"""Serve the existing packed-frame protocol for the paired million-site marker benchmark."""
import json
from pathlib import Path
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
from pymatgen.core import Lattice

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root))
from cavitas.studio import stream_serving, stream_whole, streams
from cavitas.studio.streams import FrameStream

for module in (stream_serving, stream_whole, streams):
    module.WHOLE_FROM_SITES = 0
base = json.loads((root / "web/scripts/contacts.fixture.json").read_text())["document"]
repeat = 22
matrix = np.array(base["lattice"]["matrix"]) * repeat
cells = np.stack(np.meshgrid(*[np.arange(repeat)] * 3, indexing="ij"), -1).reshape(-1, 3)
fractional = ((cells[:, None, :] + np.array([site["fractional"] for site in base["sites"]])) / repeat).reshape(-1, 3)
reference = (fractional[:, 0, None] * matrix[0] + fractional[:, 1, None] * matrix[1] + fractional[:, 2, None] * matrix[2]).astype(np.float32).astype(float)
coordinates = np.broadcast_to(reference, (4, *reference.shape))
stream = FrameStream(Lattice(matrix), coordinates, reference, ())
stream_serving.register(stream)
stop = threading.Event()

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/frames/"):
            stream_serving.route(self)
        else:
            self.send_error(404)
    def log_message(self, *_):
        pass

server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()
threading.Thread(target=lambda: (sys.stdin.buffer.read(), stop.set()), daemon=True).start()
print(json.dumps({"port": server.server_address[1], "stream": stream.document(["/frames"])}), flush=True)
try:
    stop.wait()
finally:
    server.shutdown()
    server.server_close()
