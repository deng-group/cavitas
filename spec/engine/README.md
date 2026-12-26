# Engine: shared visual machinery

## Demand

- Developers build features on the same engine as the built-in Cavity feature.
  The public names describe drawing and timing without cavity vocabulary.
  *(user, 2026-11-08, engine specification request)*
- Nothing may cost frame time on the million-atom path.
  *(user, 2026-11-08, engine specification request)*

## Behaviour

The engine lives under `web/src/engine/` and is exported by `cavitas`.
Cavity ships built in and is always present. It uses the public API that an
outside feature uses. Runtime, renderer objects and private stores stay private.

| Engine name | Contract | Spec and source |
| --- | --- | --- |
| `smoother` | One Whittaker fit under Motion damping | [Smoother](smoother.md); [Eilers 2003](https://doi.org/10.1021/ac034173t) |
| `correspondence` | Item ids and parent ids across frames | [Correspondence](correspondence.md); project contract derived from the existing tracker |
| `tracked-markers` | Build markers once; move them with atom interpolation | [Correspondence](correspondence.md); project contract derived from the existing marker layer |
| `labels` | Text on any layer element, clear of other text | [Layers](layers.md); existing text planner, with [MolViewSpec label primitives](https://molstar.org/mol-view-spec-docs/primitives/) as vocabulary precedent |
| `colormaps` / `legend` | Named maps and their keys, including captures | [Layers](layers.md); project contract derived from existing paint and legend code |
| `field-surface` | Draw a scalar or labelled periodic field with the march; CPU reference for export | [Field surfaces](field-surface-and-mesh.md); [Doi & Koide 1991](https://global.ieice.org/en_transactions/information/10.1587/e74-d_1_214/_p) |
| `mesh` | Draw triangles on both backends | [Layers](layers.md); [MolViewSpec mesh primitive](https://molstar.org/mol-view-spec-docs/primitives/) |

[Layers](layers.md) defines the public description and its three surfaces.
[Workers](workers.md) defines scientific work outside the drawing loop.
[Extensions](extensions.md) defines installation and activation.

### The boundary

A JavaScript lint error forbids any file under `web/src/engine/` from importing
a cavity module. This includes type imports, re-exports and dynamic imports.
CI treats the rule as an error. The same dependency rule is added to
`tests/test_component_boundaries.py`; its present Python checks remain.
The new check must inspect the JavaScript boundary, not merely Python imports.

**Features are kept apart the same way, on both sides.** No file outside
`web/src/features/` imports a feature cavitas comes with, but
`web/src/features/index.ts`, which names them. Such a feature imports its own
files, packages, `web/src/feature/public.ts`, which outside features get from
`cavitas`, and `web/src/feature/ui.ts`, which is `api.ui`: its private
imports are none. Outside the features no code
names cavities, except where it reads the names a saved scene, Python and an
agent use; the lint lists those files with how many of their lines do, and the
numbers may fall and never rise.

The boundary is about dependencies, not filenames alone. A generic name must
not hide an import of cavity search, tracking policy or settings.

Cavity keeps its search, symmetry families, tolerance ladder, guest placement
and overlap rule. Its panels, settings and document adapter stay in the feature.
The engine receives their results as public layer data.

An idle or absent layer adds no per-atom work. Moving generic machinery must
preserve pictures and frame cost. Compare the existing and extracted paths on
spheres, regions, Channels and a followed run. Include dense triclinic and
disordered scenes, split panes, captures and offline pages.
The intended damping, event-fade and density-interpolant changes are called out
in their specs. Review those changes separately; they do not relax picture
checks for moving otherwise unchanged machinery.

## Never

- Import feature science into the engine, including through a generic facade.
- Give built-in Cavity a private shortcut unavailable to outside features.
- Drawing field surfaces as instanced extracted meshes was built, measured
  and rejected: repeated cells redraw all triangles per copy; per-change
  extraction cannot fit a playback frame. Do not restore this mesh path.
- Add native `title` tooltips. Controls use `aria-label`; dragged objects
  follow the cursor.
- Claim a speed win from one noisy measurement, or trade atom frame time for
  an abstraction.

## Status

Accepted. The shared smoother, chronological correspondence service, tracked
marker timelines and retained placement, element text planner, colour maps and
legend bars and categorical keys now live in the engine and are exported by `cavitas`.
Cavity supplies its scientific policy, document conversion and presentation
choices through those same services. The extraction preserves the original picture in its own commit. A separate
change crossfades every parent and child at splits and merges, using fresh
identities independently of visible names.

The public exports in this step are preparation and drawing services. They do
not freeze the deferred serializable layer payload, patches, resource encoding,
windows or channel precedence; `handle.layers` came with the layer contract (`layers.md`). Workers and
extensions remain later work. Field surfaces keep the WebGPU march and the
WebGL fallback. Plain CPU references in TypeScript and numpy define the common
six-tetrahedron export geometry with shared independent vectors. Density now uses
the WebGPU scalar march, with prepared reference triangles on WebGL. The independent
`mesh` layer vocabulary remains available for triangle payloads such as hulls.

The earlier dependency survey says 29 outside importers of 37 specialised files.
At `f79f0487`, a reproducible filename survey finds the same 37 files but **33**
outside importers: 16 in `viewer`, 4 in `panels`, 3 in `lib`, 2 each in `link`,
`shell` and `state`, and 1 each in `settings`, `workspace`, `App.tsx` and `types.ts`.
The survey selects `.ts`/`.tsx` basenames containing `cavit`, `region` or
`channel`, case-insensitively. It resolves direct relative imports and
re-exports, including index modules. It excludes those 37 files as importers.
This is a census, not the definition of the future dependency boundary.

The dependency error is enforced by both the JavaScript lint and the Python
component suite. Neither check's cavity-module definition is narrowed.

## Where it lives

- Shared services: `web/src/engine/correspondence.ts`, `tracked-markers.ts`,
  `marker-follower.ts`, `marker-transitions.ts`, `marker-copies.ts`, `marker-arrival.ts`,
  `marker-smoothing.ts`, `marker-types.ts`, `labels.ts`, `colormaps.ts` and
  `legend.ts`. The smoother remains in `smoother.ts`.
- What a feature draws through: `scene-layers.ts` and `mark-moves.ts` beside them,
  `web/src/viewer/mark-band.ts`, `marks.ts`, `mark-text.ts`, `region-volume.ts`,
  and `gl/marker-layer.ts` under `web/src/viewer/`. Python search, overlap and event persistence
  remain in `cavitas/studio/cavity_track.py` and `cavitas/cavity/tracking.py`.
- Public exports: `web/src/index.ts`, `web/src/library/types.ts` and
  `web/scripts/build-packages.mjs`.
- Feature-owned code: `cavitas/cavity/`,
  `cavitas/studio/document_cavities.py`, and `web/src/features/cavity/`. Its
  settings stay in the viewer's schema, `web/src/settings/schema-cavities.ts`.
- Target: `web/src/engine/`. Boundary checks extend
  `tests/test_component_boundaries.py` and the web lint/CI entry points.
- Boundary lint: `web/scripts/engine-boundary.mjs` (`pnpm lint:engine`) and
  `tests/test_component_boundaries.py::test_the_engine_never_imports_a_cavity_module`.

## Checks

- Required: reject direct, type-only, dynamic and re-export imports of cavity
  modules from an engine fixture; accept the reverse feature-to-engine edge.
  Enforced by `web/scripts/engine-boundary.mjs` and
  `tests/test_component_boundaries.py::test_the_engine_never_imports_a_cavity_module`.
- Required: a feature's import of anything private, an import of a feature from
  elsewhere, and a new line outside the features that names cavities are refused
  by `web/scripts/engine-boundary.mjs`.
- Required: unchanged fixed-scene captures after extraction; no added frame
  cost on the million-atom path, including when no feature layer is active.
- Existing baselines: `web/scripts/gpu-parity.mjs`,
  `web/scripts/cavity-track.test.mjs`, `web/scripts/region-webgpu.check.mjs`,
  `web/scripts/lib-mount.test.mjs`, `web/scripts/static-export.test.mjs` and
  `tests/test_component_boundaries.py`.
- New browser checks pass five runs of five. Implementation must pass the
  existing suites as well as the focused checks in these specs.

## Decisions at acceptance

The user accepted this spec on 2026-11-08 with these choices *(user, 2026-11-08)*:

1. The payload schemas (patches, windows, channel conflicts, resource encoding, contribution payloads) get their own review before code depends on them.
2. The default matcher takes a caller-supplied distance limit, breaks ties deterministically, gives a split or merge new identities and records many-to-many links.
3. Split and merge are drawn as a full crossfade, a declared change from today's picture.
4. Labels smooth with `lambda` multiplied by 40; Hampel preprocessing stays feature-owned and Huber rounds are optional; defaults and edge cases are frozen in the vectors.
5. Workers use cavitas's own protocol, with no MCP dependency; the cancellation rules learned from MCP are written out in `workers.md`. The host owns the Arrow files until their consumers release them *(user, 2026-11-08: "I dont want mcp, but we can learn the rule")*.
6. An extension update installs a new version beside the old and rolls back if activation fails; the author field is optional and shown as absent when missing.
7. Field-surface triangles are subdivided at region-vote boundaries, so categorical boundaries are kept.
8. Caps use seeded occupancy for periodic solids and complements; the existing field filters stay in the Cavity adapter.
9. The coarse field uses conservative projected bounds with explicit odd-size and tie rules; captures, movies and model exports always use the finest level; running out of capacity is refused explicitly.
10. Shared transparency keeps today's far-side and overlay styling; any compositing change is reviewed on its own.
11. All grid evaluation and sampling of density moves to the new interpolant; raw samples are kept.

12. On 2026-11-08, the user chose to retain the WebGPU march for every field
    surface, move density onto it later, and remove GPU field extraction and
    its triangle drawer after performance acceptance failed. The CPU reference
    and shared vectors remain for export; the `field-surface` and independent
    `mesh` layer primitives keep their names. This supersedes the extracted
    rendering, stencil, coarse-pyramid and shared-mesh transparency proposals
    in decisions 7–11. The reference categorical partition contract remains;
    density evaluation and sampling changes await the later migration.

13. On 2026-11-08, density moves onto the retained march. Grid evaluation,
    sampling, enclosed probability and Python surface export use the conforming
    six-tetrahedron interpolant. Raw observations stay unchanged. Density uses
    all crossings in weighted OIT; WebGL retains reference triangles where the
    march is unavailable. This completes the density migration in decision 12.

14. Interactive marches may use periodic box-averaged scalar fields and
    majority-voted region fields only when their source detail is provably
    smaller than one device pixel. Conservative projected bounds cover the
    full displayed block. Odd axes wrap their final pair, larger labels win
    ties, and halving stops at the first level reaching a pixel. Captures,
    movies and model exports keep the exact finest prepared field; complete
    level reservations are accounted and capacity failures are explicit.
    *(user, 2026-11-09)*
