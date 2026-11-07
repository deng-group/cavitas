"""What building a large scene costs in Python, stage by stage: `scene-build.profile.py STRUCTURE [PAGE.html]`.

Reads STRUCTURE with cavitas_native, builds `cavitas.View(structure, cavities=[])` and its whole page, and prints
each stage's seconds, the process's resident MB after it and its peak so far. Run under `/usr/bin/time -v` for the
process's own peak. The cavitas imported is the one on the path (`PYTHONPATH=<checkout>`).
"""
import functools, json, resource, sys, time
from pathlib import Path

import cavitas
import cavitas.files as files
import cavitas.studio.document as document
import cavitas.studio.web as web
import cavitas.studio.document_codec as codec

rows = []
depth = [0]

def rss_mb():
    return int(Path("/proc/self/statm").read_text().split()[1]) * 4096 / 2**20

def peak_mb():
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024

def timed(module, name, label):
    original = getattr(module, name)
    @functools.wraps(original)
    def wrapper(*args, **kwargs):
        depth[0] += 1
        start = time.perf_counter()
        try:
            return original(*args, **kwargs)
        finally:
            depth[0] -= 1
            rows.append((depth[0], label, time.perf_counter() - start, rss_mb(), peak_mb()))
            print(f"{'  ' * depth[0]}{label:28s} {rows[-1][2]:8.2f} s  rss {rows[-1][3]:8.0f} MB  peak {rows[-1][4]:8.0f} MB", flush=True)
    setattr(module, name, wrapper)

timed(files, "load_structure", "read")
for name, label in [("periodic_topology", "topology/bonds"), ("native_contacts", "native contacts"), ("molecule_geometry", "geometry"),
                    ("declined_contacts", "declined contacts"), ("coordination_polyhedra", "polyhedra"),
                    ("_bond_documents", "bond records"), ("resolve_parts", "parts"),
                    ("check_perceived_bonds", "bond check"), ("_bond_order_map", "bond orders"),
                    ("element_radii", "radii")]:
    if hasattr(document, name):
        timed(document, name, label)
timed(web, "build_scene_document", "build_scene_document")
timed(web, "packed", "packing")
timed(codec, "packed", "packing (codec)")

path = sys.argv[1]
import cavitas_native
from cavitas.studio.readers import _native_structure
start = time.perf_counter()
structure = _native_structure(cavitas_native.io, Path(path))
print(f"read {time.perf_counter()-start:.2f} s rss {rss_mb():.0f} MB peak {peak_mb():.0f} MB", flush=True)
start = time.perf_counter()
view = cavitas.View(structure, cavities=[])
built = time.perf_counter() - start
print(f"View built {built:.2f} s rss {rss_mb():.0f} MB peak {peak_mb():.0f} MB", flush=True)
start = time.perf_counter()
page = view.page_html()
paged = time.perf_counter() - start
print(f"page_html {paged:.2f} s, {len(page)/2**20:.1f} MB text, rss {rss_mb():.0f} MB peak {peak_mb():.0f} MB", flush=True)
if len(sys.argv) > 2:
    Path(sys.argv[2]).write_text(page)
