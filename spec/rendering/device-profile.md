# The device profile: how this machine draws points fastest

## Demand

Cut views draw their points one tile a workgroup. Learn the batch per device, during the loading stage, not while the user works. *(user, 2026-10-27:
"learn per device, consider do that during the loading stage")*

Have a tool for testing device performance and the best batch number, separate from the display, so that it can be
shared. *(user, 2026-10-27)* The profile is kept per machine and reused by every viewer on it; the test measures
generated scenes, independent of the user's data; it runs automatically the first time cavitas draws on a machine and
again on demand. *(user, 2026-10-27, choosing among options)*

## Behaviour

- **What is measured.** A device test draws generated point scenes (no user data) spanning tile fills (mean sites a
  tile) and view kinds: orthographic and perspective, whole view and cut. For each, it times the points pass at every
  legal tile batch and pixel writer, interleaved and repeated as the existing measured choice does, and keeps the
  fastest that separates from the baseline; overlapping costs keep the baseline. The result is a table: view kind ×
  tile fill → batch and writer, with the times behind each entry.
- **Who uses it.** A viewer looks up its scene's own tile fill in the profile (the nearest measured fill, never an
  extrapolation past the measured range) for the view it draws, including a moved cut. Without a profile it draws with
  today's conservative layout (one tile a workgroup on cuts) and runs no trial frames while the user works.
- **Where it is kept.** The page that ran the test sends the profile to the Python side, which keeps every machine's
  profile in `~/.config/cavitas/devices.json`, keyed by the device: adapter vendor, architecture and description, and
  the browser's name and version. Every page Python opens carries the profiles; the page uses the one whose key matches
  the device it runs on. Browser storage keeps a copy, so a page opened without Python finds it too.
- **When it runs.** Automatically the first time a scene is drawn on a device with no profile, behind the loading
  spinner (`spec/panel/loading.md`); again when the device key changes; and on demand, from `cavitas device test`
  (a page of its own that draws only the generated scenes, prints the table and keeps it) and from the Cache tab's
  **This device** row, which names the device, says when it was measured and measures it again with the step shown.
- **Pictures.** A batch or a writer only regroups the same work: every picture is the same, word for word, whatever
  the profile says. A profile can only change speed.

## Never

- Trial frames while the user turns, zooms or moves a cut. *(user, 2026-10-27: the learning belongs to loading)*
- A layout trained at one cut position and extrapolated over a sweep; the profile measures cuts of generated scenes
  across fills instead. *(replaces the earlier rule in `points-kernel.md`)*
- A batch chosen by scene name or tuned on one bench scene.

## Status

Built.

- The generated scenes are 2²³ points (f32 columns), about a 10 M scene's load, on a jittered cubic lattice at fills 8, 16, 32 and 64 a tile, atoms 0.6 px at
  their nearest so every frame is drawn as points, seen fitted from a direction off every lattice axis, the cut
  through the centre facing the camera; the frames are the window's size in device pixels.
- Scenes under the points path's threshold never run the test. A software adapter (SwiftShader, a fallback adapter)
  and a browser without GPU timestamps are not measured: their profile is kept empty, at once, and frames keep the
  default layout.

- The generated scenes were made bigger, from 2²¹ to 2²³ points. *(user, 2026-10-27: "Bigger test
  scene, rerun")*
- *(2026-11-29)* A profile may also carry `effects`, what the shared effects stage may spend (`aoSlices`, `aoSteps`,
  each 1 to 8; `gpu/screen-effects-view.ts` `effectsBudgetOf`, `md60.md`). No test writes it yet, so every device
  draws the default of two slices of four steps a side; the occlusion's cost is bounded by that and by its largest
  reach of 48 pixels, not by the scene.
- *(2026-11-29)* A profile may also carry `splat`, the radius in device pixels at or under which the engine's size bin
  draws a moving frame's atoms by compute (`pixels`, 0 to 4, 0 turning it off; `gpu/splat-engine.ts` `engineSplatPixelsOf`,
  `md60.md`). Absent, the default is 1.5. It changes speed only: the size bin draws the picture its quads draw.

## Where it lives

`web/src/viewer/points/device-profile.ts` (the profile, its key and the lookup), `device-test.ts` (the test),
`device-run.ts` (when it runs, and the send to Python), `frame.ts` (the lookup a frame makes),
`web/src/panels/DeviceRow.tsx`; `cavitas/devices.py` (the file, the boot global, the `device` question),
`cavitas/studio/device_page.py` (`cavitas device test`).

## Checks

`web/scripts/device-profile.test.ts` (lookup, key, generated scene), `tests/test_devices.py` (kept, refused, carried),
`web/scripts/device-test.mjs URL OUT.json` (the test on a real browser and GPU).
