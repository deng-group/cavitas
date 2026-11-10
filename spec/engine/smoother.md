# Engine: one smoother under Motion damping

## Demand

- One Whittaker smoother serves the cell, tracked items and labels. Every
  smoothed path obeys Motion damping. Labels keep a fixed heavier factor.
  *(user, 2026-11-08, engine specification request)*
- TypeScript is the engine implementation. Rust remains only where the desktop
  app builds frame documents. Both pass `tests/data/smoother-vectors.json`
  to `1e-9`.
  *(user, 2026-11-08, engine specification request)*

Source: [Eilers, A Perfect Smoother, 2003](https://doi.org/10.1021/ac034173t).
The damping-in-frames parameterisation and label factor are project contracts.

## Behaviour

For values `y`, weights `w` and second-difference matrix `D`, the fit minimises

`sum_i w_i (y_i - z_i)^2 + lambda * sum_i (z_i - 2*z_(i+1) + z_(i+2))^2`.

The fit uses the five-band normal matrix. It costs linear time in the number
of samples. A whole track is fitted when its data or damping changes;
playback reads the result. Constants and steady linear drift are preserved
within the shared numerical tolerance.

For numerical stability the solve subtracts an affine path and applies two
residual corrections using the same factors. This leaves the objective
unchanged and keeps linear work outside playback, including at large penalties.

For Motion damping `d` frames, `lambda = (d / (2*pi))^4`.
Turning smooth motion off draws raw paths. Labels derive their stronger
penalty from this same setting with the existing fixed factor of 40 on
`lambda` (not on `d`). They cannot
keep smoothing when the setting is off. A feature cannot leave a hidden fixed
damping on a path presented as controlled by Motion damping.

The cell is fitted component by component. Atoms retain their own fractional
coordinates in each frame, then are placed in the fitted cell. Neither atoms
nor molecule centres are averaged over time. A growing or shrinking cell
continues to change. See [trajectory motion](../rendering/trajectories.md).

Tracked items and their label anchors use the same engine service. Periodic
paths must be made continuous before fitting and placed back into the drawn
cell afterwards. Scientific unwrapping remains a feature operation; a diffusion
analysis uses [Kulke & Vermaas 2022](https://doi.org/10.1021/acs.jctc.2c00327)
for a changing cell, rather than treating display wrapping as scientific data.

Optional robust rounds use Huber residual reweighting. They do not create a
second fitting algorithm. TypeScript and Rust receive the same inputs and
options and return values within absolute `1e-9` of the shared expected values.
The vector file includes the options and expected outputs, not just the raw
series. Each implementation is checked independently against it.

The engine takes finite samples, finite nonnegative damping, an optional
positive finite penalty multiplier and optional positive finite observation
weights (one per sample). Invalid input is refused, including while disabled;
missing values are not inferred. Empty, one- and two-sample series return a
copy. Zero damping returns a copy; positive damping, including below one,
uses the formula. The desktop transport retains its existing `d <= 1` sentinel
for frame documents drawn as read; this is not the engine's small-damping rule.

Robust fitting is optional, off by default. It uses the existing Huber policy:
an initial weighted fit, then at most three reweightings for at least five
samples. The scale is `1.4826 * median(abs(y - z))`, using the mean of the two
middle residuals for even lengths. Stop at scale at most `1e-9`; otherwise
the new weight is `baseWeight * min(1, 1.345 * scale / abs(y - z))`.
Hampel preprocessing is not part of the engine fit.
Cavity keeps its Hampel filter and enables robust fits; cell fits remain
non-robust. Disabling Smooth motion bypasses preprocessing as well as fitting.
Markers and labels are fitted independently from the same continuous raw path.

Rust has no separate viewer smoothing policy. It uses the common mathematical
contract only when constructing desktop frame documents. The TypeScript engine
owns smoothing of public layers. The original file and scientific values remain
available; smoothing is a drawing operation.

## Never

- Fit on every present or scan atoms when a cached cell fit suffices.
- Pin a changing cell to its first frame.
- Average away an atom's own motion.
- Give labels or tracked items a fixed damping unrelated to Motion damping.
- Treat Huber reweighting, a Hampel spike filter and interpolation as the same
  operation.

## Status

The shared finite-series contract is implemented in TypeScript and in the
desktop frame-document module, including weights and optional Huber rounds.
Both read `tests/data/smoother-vectors.json`, produced independently by a dense
Gaussian solve with partial pivoting at 70 decimal digits. The checked cases
include short and long series, constants, linear drift, steps with outliers,
small/zero/typical/large damping and robust fits on and off.

Cell fits, tracked marker centres/radii and independent label anchors now
follow Motion damping. Labels retain the 40-times lambda factor. Switching
Smooth motion off restores raw paths without Hampel preprocessing. Fits are
cached by track and damping, shared across drawings; playback reads prepared
timelines. Changing-cell frame documents carry the independently fitted label
anchor into the drawn cell. Shared marker, label and mapping services are implemented separately; the accepted worker, extension and mesh contracts remain later work.

## Where it lives

- Public TypeScript fit: `web/src/engine/smoother.ts`, exported by
  `web/src/index.ts` from `@cavitas/studio` as `smoother` and `SmootherOptions`.
- Cavity-owned preprocessing: `web/src/viewer/cavity-smooth.ts`.
- Tracked centre/radius and label fit preparation: `web/src/engine/marker-smoothing.ts`,
  called and cached by the Cavity adapter in `web/src/state/cavity-track.ts`.
  Drawing anchors: `web/src/state/cavity-label-anchor.ts`.
  Prepared timeline: `web/src/engine/tracked-markers.ts`, adapted by
  `web/src/viewer/cavity-band.ts`; setting invalidation:
  `web/src/viewer/gl/cavity-layer.ts` and `web/src/viewer/viewport-state.ts`.
- Current desktop fit and fractional re-placement:
  `rust/cavitas-desktop/src/smooth_frames.rs`.
- Current Motion damping bridge: `web/src/lib/cell-damping.ts`.
- Shared fixture: `tests/data/smoother-vectors.json`; independent generator:
  `tests/data/generate_smoother_vectors.py`. Readers: `web/scripts/smoother.test.ts`
  and the tests in `rust/cavitas-desktop/src/smooth_frames.rs`.
- Setting response, changing-cell anchors, caching and atom-access guards:
  `web/scripts/motion-damping.test.ts`. Real settings-to-timeline updates:
  `web/scripts/motion-damping.check.mjs` (five browsers, five mounts each).

## Checks

- Required: TypeScript and Rust independently pass every shared vector to
  absolute `1e-9`, with ordinary and robust options where supported by the
  agreed contract. Include constants, ramps, spikes and short sequences.
- Required: change Motion damping while viewing a changing-cell run; cell,
  tracked items and labels all respond. Off restores the unsmoothed paths.
- Required: a static cell retains atoms' own motion; fractional coordinates
  are preserved; periodic tracked paths do not jump at a face.
- Required: review the intended change from fixed cavity penalties once.
  Fitting is absent from steady playback; atom frame cost does not increase.
- Existing baselines: `web/scripts/cavity-band.test.ts` and the tests inside
  `rust/cavitas-desktop/src/smooth_frames.rs`.
