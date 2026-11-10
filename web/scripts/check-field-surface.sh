#!/usr/bin/env bash
# Complete reference gate. Invoke on a test host, from any directory.
set -euo pipefail
cd "$(dirname "$0")/../.."
python web/scripts/prepare-region-webgpu.py
node web/scripts/prepare-periodic-surface.mjs web/artifacts/region-webgpu/alf.json web/artifacts/region-webgpu/periodic.json
node web/scripts/prepare-periodic-surface.mjs web/artifacts/region-webgpu/alf.json web/artifacts/region-webgpu/acute.json --acute
export FIELD_SURFACE_DOCUMENTS="$PWD/web/artifacts/region-webgpu"
export FIELD_SURFACE_PREPARED="$PWD/web/artifacts/field-surface/prepared"
(
  cd web
  pnpm exec vitest run --no-file-parallelism scripts/field-surface.test.ts scripts/field-surface-fixtures.test.ts
  node scripts/engine-boundary.mjs
)
python -m pytest -q tests/test_field_surface.py tests/test_component_boundaries.py tests/test_region_periodic.py
