"""Integrate every browser fixture's actual prepared field independently of its readout."""
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from cavitas.studio.codec_blocks import _values
from density_oracle import reference_integral

rows = []
for name in ["closed", "triclinic", "periodic", "thin", "disordered", "plateau"]:
    record = json.loads((ROOT / f"web/artifacts/density/fixtures/{name}.json").read_text())["volume"]
    grid = _values(record["field"], tuple(record["grid"]))
    for surface in record["surfaces"]:
        integral = reference_integral(grid, record["cell"], surface["value"], record["origin"])
        error = abs(integral - surface["enclosed"])
        rows.append({"fixture": name, "level": surface["fraction"], "integral": integral,
                     "readout": surface["enclosed"], "error": error})
        assert error <= 2e-12, rows[-1]
output = ROOT / "web/artifacts/density/integrals.json"
output.write_text(json.dumps(rows, indent=2))
print(f"Prepared-field probability: {len(rows)} levels; worst absolute error {max(r['error'] for r in rows):.3g}")
