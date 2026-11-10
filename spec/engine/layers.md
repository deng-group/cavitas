# Engine: layer descriptions

## Demand

- A feature describes what to draw as data. The same description works in
  JavaScript, Python and the agent channel, and survives saving and export.
  *(user, 2026-11-08, engine specification request)*
- Primitives are `spheres`, `tube`, `lines`, `arrows`, `labels`, `mesh`, `box`,
  `ellipsoid` and `field-surface`. A field may be scalar or labelled.
  *(user, 2026-11-08, engine specification request)*

The shape vocabulary borrows from [MolViewSpec primitives](https://molstar.org/mol-view-spec-docs/primitives/).
Plural spellings, anchors, time, periodicity and the field primitive are project
contracts. This does not adopt the MolViewSpec grammar.

## Behaviour

### Description and version

The description is serializable data. It contains no renderer objects or
callbacks. It travels in a frame card, session, capture, model export and offline
page. Each consumer reads the same units, identity and time semantics.

Its schema is written once in zod and published as JSON Schema. Python and the
agent channel validate against that schema. A refusal names the invalid field
and how to supply it. Validation happens when data changes, not on each draw.

The description carries `engineApi`, beginning at `0.1.0`. This version is
independent of the package version. The `0.x` API is experimental. Saved data
must retain its version; the host cannot silently read a future contract as its
own. [Extensions](extensions.md) defines manifest compatibility ranges.

### Primitives

| Name | What it describes |
| --- | --- |
| `spheres` | Centres and radii |
| `tube` | A path with a drawn radius; it may carry time colouring |
| `lines` | Line segments |
| `arrows` | Directed marks |
| `labels` | Text attached to layer elements |
| `mesh` | Triangle geometry and its style |
| `box` | A box and its placement |
| `ellipsoid` | A centre, axes and extents |
| `field-surface` | A scalar or labelled grid and the surface to extract |

`field-surface` uses [the periodic march](field-surface-and-mesh.md).
WebGPU draws the field directly. The CPU extractor is a reference for model
export; it does not supply retained rendering meshes.

### Anchors and periodicity

Every positioned element uses one of three anchors:

- `{site, image}`: `site` is a zero-based site index in file order; `image` is
  an integer lattice shift.
- Fractional coordinates in the cell.
- A fixed Cartesian point in Å.

Site and fractional anchors follow the drawn interpolation and smoothed cell.
A Cartesian anchor stays at its given point. The layer's scene supplies the
run identity; a site index cannot be reinterpreted in another run.

A feature describes one cell. The engine draws periodic context from that data
and wraps elements crossing a cell face. Repeated copies use lattice shifts;
they do not require the feature to duplicate its arrays. The displayed lattice
window and cut plane crop the repeated material. Internal cell faces create
neither cracks nor caps. Changing the cell must also move the periodic shifts.

A windowed unwrapped path needs an explicit periodic-copy policy before its
wire schema is frozen; see Status. Scientific unwrapping belongs to the
feature. For the Diffusion Paths example, use
[Kulke & Vermaas 2022](https://doi.org/10.1021/acs.jctc.2c00327), which accounts
for a changing cell. Display wrapping is not a diffusion calculation.

### Time

| Mode | Meaning |
| --- | --- |
| `static` | One description for the run |
| `perFrame` | Values indexed by frame |
| `series` | Items in each frame with `id` and `parents`; the engine animates their correspondence |

An optional `window` limits visible time. It can show a tube only up to the
current frame. It does not change the source values. All modes read the same
playhead as the atoms, including reverse playback and a linked split.
[Correspondence](correspondence.md) defines identity and events.
[Smoother](smoother.md) defines Motion damping for smoothed paths.

### Atom channels, labels, maps and charts

An atom channel supplies colour, size, opacity or visibility by site. A value
can be mapped through a named `colormaps` map and accompanied by a `legend`.
The key uses the same scale, range, units and colour mapping as the drawn data,
including in captures. The feature supplies the scientific values and meanings.
The engine does not infer a cavity radius or family from a generic channel.

`labels` attaches text to any layer element. The common planner keeps text clear
of other text. Labels share the element's time and periodic placement. Their
smoothed paths use the fixed heavier damping factor in [smoother](smoother.md).
Text drawing and accessibility names are separate: controls use `aria-label`.

Charts supply series of `{x, y}` to the existing `PropertyPlot`, adapted to
generic series data. Its guide follows the shared playhead; seeking from a
chart follows the existing split seek route. No charting library is added.

### Settings and the three surfaces

A feature declares settings as JSON Schema. They join the settings registry,
so validation, searchable rows, `View(...)` keywords, `cavitas set` options and
generated documentation agree. See [settings](../settings/component.md) and
[settings rows](../panel/settings-rows.md). The extension interface follows
the existing theme and has no native `title` tooltips.

The public surfaces all accept the same description:

- JavaScript: `handle.layers.set(id, description)`, `.update(...)` and
  `.remove(id)`.
- Python: `View(layers=...)` and `view.layers`.
- The agent channel, with the same layer operations and validation.

An operation addresses one mounted view. Two mounts cannot share mutable layer
state accidentally. Removing a layer and disposing a mount release its owned
resources. Captures wait for the layer at the captured time to be ready.

## Never

- Publish callbacks or private renderer objects as a saved layer description.
- Add per-frame validation or per-atom feature work when a layer is absent.
- Let Python, JavaScript and the agent channel accept different descriptions.
- Introduce a second charting library, native tooltips or a private Cavity API.

## Status

The user accepted all eight payload choices below on 2026-11-09 ("yes").
Accepted Zod definitions and generated JSON Schemas exist, with shared valid
and invalid fixtures read by Zod and an independent Python JSON Schema consumer.
The runtime follows the accepted contract on every surface:

- `handle.layers.set(id, description)`, `.update(id, patch)` and `.remove(id)`
  on the viewer handle, which resolve once the description is bound and drawn;
  the Workspace's `command` routes `view.layers` and may answer with a Promise.
- `View(layers=...)` and `view.layers` in Python, which bind and validate as the
  page does, and the `cavitas layers` verb over the agent channel.
- The engine layer renderer draws spheres, tubes, lines, arrows, meshes, boxes
  and ellipsoids as retained triangles through the surface imposter on WebGL and
  WebGPU, labels through the shared text planner, field surfaces on the march,
  and atom channels by replacing only the atom rows they own. With no layer the
  viewer adds no object and does no per-atom work.
- Layers travel in captures, frame cards (a `layers` line read back by
  `cavitas.View(card)`), remembered sessions and offline pages. A run of
  documents (a changing cell) keeps the view's layers on every member.
- An atom or bond whose opacity is zero draws nothing on either backend, so an
  atom hidden by a visibility channel hides nothing behind it.

A page that imports only `@cavitas/studio` draws on the library's own canvas,
which is WebGL whatever backend the page asks for; the WebGPU drawing of layers
is checked on HTML and offline pages, where a lone viewer may draw through
WebGPU. The public `mount` takes one scene, so a changing-cell run reaches the
viewer as an HTML page's run of documents, and that is where the anchored tube
is checked across a changing cell.

The borrowed primitive vocabulary is not an exact name match. MolViewSpec uses
`sphere`, `arrow` and `label`, among other names; the public names here are
`spheres`, `arrows` and `labels`. `field-surface` is a project name.

`PropertyPlot` follows the playhead. A layer's `{x, y}` charts reach it through
the adapter in `web/src/panels/tabs/LayerCharts.tsx`.

### Payload schema review — accepted 2026-11-09

The user accepted all eight choices in this review on 2026-11-09 ("yes").
This satisfies decision 1 in [the engine acceptance](README.md#decisions-at-acceptance):
runtime binding, drawing and public APIs may now depend on these payloads.

The accepted choices, in brief:

| Accepted choice | Why |
| --- | --- |
| Exact version and strict discriminated objects | Refuse future contracts and spelling mistakes |
| Atomic replacement of named top-level members | Avoid ambiguous nested/list merges |
| Dense time, explicit pending frames, inclusive windows | Keep seeks, captures and endpoint behavior consistent |
| Explicit cell/unwrapped/none periodic policies | Preserve scientific winding without guessing |
| Reject overlapping atom-channel ownership | Avoid hidden insertion-order precedence |
| Hashed inline or Source-owned typed arrays | Carry large data without renderer objects or wire paths |
| Declarative command/panel/layer contributions | Separate saved data from activation code |
| Existing plot and settings adapters | Keep one playhead, one plotter and one registry |

The accepted contract is:

The user additionally chose option 1 on 2026-11-09: Workspace `command` may
return a Promise for layer operations, existing synchronous operations retain
their behavior, and arbitrary-method dispatchers await the result. Resource
reads and binding finish before atomic success is reported.

1. **Explicit shapes and version.** A description requires `engineApi:
   "0.1.0"`, `periodicity` and `time`. A frame holds `primitives` and optional
   `atomChannels`; charts, settings and resources belong to the layer. Every
   primitive has an `id` and a `primitive` discriminant using the nine accepted
   names. Unknown fields and future versions are refused, so spelling mistakes
   cannot silently change a saved picture. Anchors retain the existing strict
   `{site, image}`, `{fractional}` and `{cartesian}` shapes. Units are Å except
   fractional coordinates, label size/halo width (CSS pixels), and times
   (zero-based, possibly fractional frame indices). Line width is a diameter
   in Å. Sphere/tube/arrow radii and ellipsoid extents are in Å; atom-channel
   size is a dimensionless multiplier of the atom's configured radius.
2. **Atomic shallow patches.** `update(id, patch)` requires the same
   `engineApi`; it replaces only named top-level members. Arrays, `time`,
   resources and settings are replaced whole, never merged by offset or id.
   `null` removes an optional member; `[]` is an explicit empty collection.
   There is no nested patch language. Validate the entire resulting description
   and its binding before publishing it; failure leaves the previous layer
   intact. Updating an absent id is refused; `set` replaces or creates one
   layer and `remove` of an absent id is an idempotent no-op. This avoids
   ambiguous list merges and permits one transaction across data/resources.
3. **Dense chronological time and closed windows.** `static` carries `data`.
   `perFrame` and `series` carry dense `frames`, indexed from zero and covering
   the run. A `null` entry is pending, distinct from answered
   `{primitives: []}`. Capture waits for pending data at its requested time.
   Every `series` item additionally requires `parents`, referring to the
   preceding chronological frame; the first frame has empty parents.
   Continuations retain ids; splits/merges use fresh ids and every parent.
   Explicit links go to `correspondence`; no matcher is run during drawing.
   `perFrame` pairs equal ids, interpolating compatible geometry and channels;
   unmatched items fade and incompatible topology crossfades. `series` uses
   the accepted full event crossfade. Empty/pending frames never invent links.
   Windows are either `{mode: "absolute", start, end}` or
   `{mode: "playhead", before, after}`. Bounds are inclusive; `null` before
   or after means unbounded in that direction. An absolute window hides the
   layer outside its interval. Within it, or for a playhead window, tube
   `sampleFrames` select a path interval with interpolated cut endpoints.
   A playhead window without `sampleFrames` does not create trails or change
   the current-frame contribution. Time clipping does not alter source arrays.
4. **Three explicit periodic policies.** `cell` repeats the one-cell feature
   and wraps geometry crossing faces, preserving connected segments by
   clipping/translating whole elements, never wrapping vertices independently.
   Anchor images and fractional values specify winding; the engine does not
   guess a minimum-image path. `unwrapped` keeps the supplied continuous path,
   translates the entire windowed geometry by each context lattice shift and
   clips at the displayed outer window/cut. It neither folds each vertex into
   a cell nor performs scientific unwrapping. `none` draws only the supplied
   geometry, with the normal outer crop/cut and no periodic copies. All lattice
   shifts read the drawn smoothed cell. Cartesian source points stay fixed;
   their periodic copies move by those lattice shifts. Explicit policy avoids
   silently destroying the winding of a scientific path.
5. **Conflicts are refused.** Atom channels are dense in file order or sparse
   with explicit `sites`. Two simultaneously mounted declarations may not own
   the same target on overlapping sites, even when hidden/windowed. Reject the
   entire conflicting operation and name both layer ids, the target and first
   overlapping site. Disjoint sites and different targets compose. Removal
   restores the underlying atom style. There is no insertion-order priority.
   Colour uses an explicit `viridis`/`turbo` map, range, linear/log scale and
   optional map window; numeric size/opacity use clamped linear range-to-output
   mapping; visibility is `value >= threshold`. Equal range ends select the
   lower output/map endpoint; descending ranges and nonpositive log inputs are
   refused. Legends read the identical transfer, label and unit. A missing
   sparse site inherits its atom style. No layer means no channel work.
6. **Inline JSON or owned typed resources.** Numeric columns are flattened
   arrays or `{resource: id}`. Bulk anchors supply Cartesian/fractional triples,
   or site indices with integer image triples. Resources declare dtype, shape
   and SHA-256 of raw C-order little-endian bytes. Encodings are padded standard
   `base64`, or `source` with an opaque mount-local resource key. No wire paths,
   callbacks, typed-array objects or implicit network fetches are accepted.
   Source reads use the mount's existing `Source`/cancellation lifetime, with
   the new resource kind `layer`: `Source.read({kind: "layer", id:
   key}, signal)`. Adding that kind to the public core resource union belongs
   to the runtime implementation.
   Resolved dtypes must fit their consumer: floating columns use float32/64,
   indices use uint32, images int32. Repeated uses borrow one owned buffer.
   Save/export embeds or copies every referenced resource, preserving its
   digest; a frame card must retain the bytes or an explicitly resolvable
   resource in its source, never a live-only key. Failure to resolve is a
   refusal, never an omitted layer. Arrow worker results are converted at the
   host boundary; Arrow does not become a renderer dependency.
7. **Typed contribution envelopes.** Commands declare id/label and optional
   parameter JSON Schema; activation registers their executable handlers by id.
   Panels declare id/label and a bundle-relative module entry, registered and
   torn down through activation. Layer contributions declare id/label and a
   complete initial description, not private renderer objects. The existing
   manifest's optional `settings` remains a bundle-relative schema path.
   No callback is serialized and no installer or activation lifecycle is added
   by this schema change. Duplicate contribution ids are refused before any
   activation; ids are namespaced by their owning feature, not array order.
8. **Existing plot and settings machinery.** Charts carry ids, labels, units
   and ordered `{x, y}` points; `y: null` is a gap. `frames` optionally maps
   each point to a run frame, otherwise point i belongs to frame i. Both axes
   of this correspondence are strictly increasing and use the existing plot's
   linear frame/x conversion. The generic adapter must widen the existing
   property quantity's units without adding a plotter. Settings carry
   `namespace`, an object JSON Schema and `values`. The schema is draft 2020-12,
   with local references only, and must pass its metaschema before registration.
   Each property carries the registry's label/help/scope/place metadata.
   Namespaces use lowercase dotted identifiers; property names are valid
   registry identifiers, so a keyword can be generated without punctuation.
   Registry keys are `<namespace>.<property>`; Python names replace dots with
   underscores and apply the existing camel-to-snake conversion. Any collision
   (including normalized keyword collisions) is refused. Settings values are
   validated by that schema; registering/removing a layer updates its owned
   rows and generated keyword documentation as one operation.

Primitive geometry is explicit: spheres have centers/radii; tubes have ordered
points/radius and optional per-point time/paint; lines have points and packed
index pairs; arrows have paired starts/ends and shaft/head dimensions; labels
have text entries anchored directly or to a named element's point; meshes have
vertices and packed index triples; boxes have a corner and three edge vectors
in the declared space; ellipsoids have a center, three Cartesian unit axes and
three positive extents. Label element references are local to the same frame
and cannot target another label. Paint values are per center, tube point or
mesh vertex. `style` omission reads the mount theme's drawing colour and
opacity 1; `visible` omission means true. Label halo omission is the existing
white border, `null` disables it. Field surfaces supply prepared scalar samples,
shape and level; labelled fields add labels, optional strengths and a palette.
They use the fixed half-grid convention, periodic six-tetrahedron interpolant
and march, including zero-label exclusion. No extraction is added to drawing.

**Validation has two phases, at mutation/resource arrival only.** Generated
JSON Schemas enforce JSON structure, exact fields, discriminants and local
numeric/string bounds. They cannot express cross-array lengths or run identity.
Before any public surface accepts a description, the shared binding contract
must also check site/frame/index bounds; unique ids and parent topology;
reference existence; compatible topology; array shapes/counts/dtypes; positive
radii; finite decoded numbers; ordered sample times/ranges; label references;
orthonormal ellipsoid axes and nonsingular box edges; grid count/strengths/
palette coverage; resource byte count/hash; channel ownership; chart frame
mapping; settings metaschema/values and normalized-key conflicts. Diagnostics
name the full field path, what was expected and the conflicting id when any.
The structural parser is separate from the run-dependent binding validator. The implementation review must demonstrate both phases through all
three surfaces; these fixtures do not claim that requirement passes today.

Sources checked 2026-11-09: [MolViewSpec primitive vocabulary](https://molstar.org/mol-view-spec-docs/primitives/)
and [Zod's built-in JSON Schema conversion](https://zod.dev/json-schema).
The existing Zod dependency generates the wire schemas without another schema
library. The payload layout, patch/window/copy/conflict/resource policies and
contribution envelopes above are accepted project contracts, not borrowed standards.

## Where it lives

- Public handle: `web/src/library/types.ts`; mount: `web/src/library/engine.tsx`;
  exports: `web/src/index.ts`.
- Feature marker placement adapter and scientific filtering: `web/src/viewer/shape-markers.ts`
  and `web/src/viewer/shape-arrival.ts`. Scientific filters stay with Cavity.
- Shared element text planner: `web/src/engine/labels.ts`; feature text adapter:
  `web/src/viewer/cavity-text.ts`, common labels: `web/src/viewer/labels.ts`
  and `web/src/viewer/live-text.ts`.
- Shared colour mapping, legend bars and categorical keys: `web/src/engine/colormaps.ts` and
  `legend.ts`. Radius/family policy stays in `web/src/viewer/cavity-paint.ts`
  and `web/src/viewer/legend/cavities.ts`. Radius rank quantization and the
  logarithmic display floor are supplied by the feature; small positive scalar
  ranges have no inherited radius cutoff.
- Current chart: `web/src/panels/PropertyPlot.tsx` and
  `web/src/state/properties.ts`.
- Settings: `web/src/settings/`; Python view: `cavitas/studio/`;
  channel: `cavitas/agent/` and `web/src/lib/agent.ts`.
- Target: public data types and generic services under `web/src/engine/`.
- Accepted wire schemas: `web/src/engine/layers/{values,primitives,presentation,schema,contributions,json}.ts`;
  generated description/patch/operation/contribution schemas in
  `cavitas/studio/assets/layers*.schema.json`. Generation: `pnpm schema:layers`;
  freshness check: `pnpm check:layers-schema`, independent of a UI build.
- Runtime: the layer set and binding `web/src/engine/layers/{set,binding,resources,sample,tracks}.ts`;
  the renderer `web/src/engine/layers/{renderer,geometry,periodic-geometry,paint,atom-paint}.ts`;
  the viewer adapter `web/src/viewer/layers-adapter.ts` with `layer-atoms.ts`,
  `layer-fields.ts`, `layer-field-shader.ts` and `layer-decoration.ts`; a mount's
  layers `web/src/state/layers.ts`; charts `web/src/panels/tabs/LayerCharts.tsx`.
- Python: `cavitas/studio/layers.py` and `layer_binding.py`; the verb
  `cavitas/agent/layers_cli.py`.
- Shared structural fixtures: `web/scripts/layers-schema.fixture.json`;
  Zod consumer/freshness assertions: `web/scripts/layers-schema.test.ts`;
  independent JSON Schema consumer: `tests/test_layer_schema_review.py`.
  The Python test extra includes `jsonschema`; it is not a runtime dependency.

## Checks

- Required: schema round trips and the same invalid-field refusal through all
  three surfaces. A saved description retains `engineApi` and its data.
- Required: an embed importing only `@cavitas/studio` draws an atom-anchored
  tube through a changing-cell run. The Python layer produces the same picture.
- Required: static, per-frame, series and windowed layers agree during seeks,
  reverse play, split play, captures, frame-card restore and offline export.
- Required: channel and legend agree; labels avoid each other; two mounts and
  remove/dispose cycles retain no layer state or GPU resources.
- Checks in place: `web/scripts/layers-anchor.check.mjs` (a tube anchored to two
  atoms follows them on every frame of a changing cell, on both backends, its
  pixels within its half-width of the line between the atoms as drawn);
  `web/scripts/layers-surfaces.check.mjs` (the handle and the notebook give one
  capture on a Studio-only page; the offline page and a reopened session draw the
  same); the frame card round trip in `web/scripts/frame-card.test.ts`; binding in
  `web/scripts/layer-binding.test.ts` and `tests/test_layer_binding.py`.
- Existing baselines: `web/scripts/volume.test.ts`,
  `web/scripts/library-dispose.test.ts`, `web/scripts/lib-mount.test.mjs`,
  `web/scripts/static-export.test.mjs` and `web/scripts/settings-boundary.test.ts`.
