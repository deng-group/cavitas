#!/usr/bin/env bash
# Run on the chosen test host after building the frontend; all servers bind loopback and close themselves.
set -euo pipefail
cd "$(dirname "$0")/../.."
python web/scripts/prepare-density.py
python -m pytest -q tests/test_density_tetra.py tests/test_volume.py tests/test_volume_controls.py
python web/scripts/check-density-integral.py
export BASELINE="${BASELINE:-$PWD/cavitas/studio/assets}"
export DOCUMENTS="$PWD/web/artifacts/density/fixtures"
cd web
node scripts/check-density-wgsl.mjs
node scripts/density-march.check.mjs
node scripts/density-oit.check.mjs
node scripts/density-cache.check.mjs
node scripts/density-capture.check.mjs
node scripts/density-rest.check.mjs
