# Panel: the Density fold

## Demand

- First version (approved 2026-10-29): on and off, the mode and the opacity, no level or plane editing.

## Behaviour

- Structure tab, a **Density** fold after Polyhedra, shown only when the document carries a `volume`. Its header
  toggle is `showVolume` (default on). Inside: **Mode** (Cloud, Surfaces, Contours; a mode the record does not hold
  is disabled), **Opacity** (`volumeOpacity`, 0 to 1), **Colour** (`volumeColor`).
- Readouts, as a note: the cloud's source ("N samples" or "N samples from smoothed density"), each surface level as
  "10% of peak encloses 63.2%", and "darkness of a projection is not a density".
- Python's spellings are `show_volume`, `volume_mode`, `volume_opacity`, `volume_color`; `volume_style`'s `mode`,
  `opacity` and `color` set the same three.

## Checks

`tests/test_viewer_settings_sync.py` (each setting has its control); `web/scripts/volume.test.ts` (the fold's modes
against the record).

## Status

Controls retain their existing meanings. Enclosed probability now integrates the drawn six-tetrahedron field.

## Where it lives

`web/src/panels/tabs/VolumeSettings.tsx`, `cavitas/studio/volume_layer.py`, `cavitas/volume_tetra.py`.
