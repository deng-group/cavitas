"""Compare every RGBA pixel of matching PNG/raw captures; any changed pixel fails."""
import json
from pathlib import Path
import sys
import numpy as np
from PIL import Image

before, after, output = map(Path, sys.argv[1:])
files = lambda folder: {path.name for path in folder.iterdir() if path.suffix in {".png", ".rgba"}}
if files(before) != files(after):
    raise RuntimeError(f"capture sets differ: {sorted(files(before) ^ files(after))}")
results = []
for name in sorted(files(before)):
    if name.endswith(".png"):
        a = np.asarray(Image.open(before / name).convert("RGBA"))
        b = np.asarray(Image.open(after / name).convert("RGBA"))
    else:
        a = np.fromfile(before / name, dtype=np.uint8).reshape(-1, 4)
        b = np.fromfile(after / name, dtype=np.uint8).reshape(-1, 4)
    if a.shape != b.shape:
        raise RuntimeError(f"{name}: dimensions differ: {a.shape} vs {b.shape}")
    changed = int(np.count_nonzero(np.any(a != b, axis=-1)))
    maximum = int(np.abs(a.astype(np.int16) - b).max(initial=0))
    result = dict(name=name, pixels=int(a.size // 4), changed=changed, maximum=maximum)
    results.append(result)
    print(json.dumps(result), flush=True)
report = dict(comparisons=len(results), pixels=sum(row["pixels"] for row in results),
              changed=sum(row["changed"] for row in results), results=results)
output.write_text(json.dumps(report, indent=2))
if not results:
    raise RuntimeError("no captures compared")
print(json.dumps({key: value for key, value in report.items() if key != "results"}), flush=True)
sys.exit(bool(report["changed"]))
