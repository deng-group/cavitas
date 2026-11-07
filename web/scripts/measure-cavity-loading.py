"""Fresh-process A/B measurement: unchanged searches, prefix-link cost, final-track digest."""
from pathlib import Path
from time import perf_counter
import argparse
import hashlib
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root))

import numpy as np
from pymatgen.core import Structure

import cavitas
from cavitas.studio import cavity_partial, cavity_track

parser = argparse.ArgumentParser()
parser.add_argument("mode", choices=["baseline", "preview"])
args = parser.parse_args()
structure = Structure.from_file(root / "tests/data/Al_0co2_empty.cif")
coordinates = np.stack([structure.cart_coords + [0.1 * np.sin(frame / 5), 0, 0] for frame in range(48)])
view = cavitas.View(cavitas.Trajectory(structure, coordinates, stream=False), cavity_accuracy="low")
assert view.search_request({"opening": True})["ok"]
searched = 0
link_seconds = 0.0
original_search = cavity_track.search_frames
original_preview = cavity_partial.partial_track


def search(search, structures, guests):
    global searched
    searched += len(structures)
    return original_search(search, structures, guests)


def preview(*values, **options):
    global link_seconds
    if args.mode == "baseline":
        return None
    start = perf_counter()
    result = original_preview(*values, **options)
    link_seconds += perf_counter() - start
    return result


cavity_track.search_frames = search
cavity_partial.partial_track = preview
start = perf_counter()
batch_seconds = []
with ThreadPoolExecutor(1) as pool:
    pending = pool.submit(view.search_request, {"prefetch": [0, 16], "opening": True})
    for end in (16, 32, 48):
        answer = pending.result()
        assert answer["ok"], answer
        batch_seconds.append(perf_counter() - start)
        if end < 48:
            pending = pool.submit(view.search_request, {"prefetch": [end, end + 16], "opening": True})
            if args.mode == "preview":
                interim = view.search_request({"cachedTrack": end, "opening": True})
                assert interim["ok"], interim
final = view.search_request({"track": True, "opening": True})
assert final["ok"], final
elapsed = perf_counter() - start
track = final["document"]["frames"]["cavityTrack"]
digest = hashlib.sha256(json.dumps(track, sort_keys=True).encode()).hexdigest()
if args.mode == "preview":
    (root / ".scratch/cavity-loading-final.json").write_text(json.dumps(final["document"]))
print(json.dumps({"mode": args.mode, "base": subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=root, text=True).strip(),
                  "machine": os.uname().nodename, "load": os.getloadavg(), "frames": 48, "sites": len(structure),
                  "searches": searched, "seconds": elapsed, "batch_seconds": batch_seconds,
                  "prefix_link_seconds": link_seconds, "track_sha256": digest}), flush=True)
