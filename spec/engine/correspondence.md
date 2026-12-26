# Engine: correspondence and tracked markers

## Demand

- Items have ids and parent ids per frame. The engine animates splits, merges,
  appearances and disappearances. It offers a nearest-position matcher, and a
  feature may supply its own rule.
  *(user, 2026-11-08, engine specification request)*
- Markers are built once and move with the atoms during interpolation.
  *(user, 2026-11-08, engine specification request)*

`correspondence` and `tracked-markers` are project contracts derived from the
existing tracker and marker layer. No outside tracking algorithm is claimed.
The shape data uses the [layer vocabulary](layers.md), borrowed in part from
[MolViewSpec primitives](https://molstar.org/mol-view-spec-docs/primitives/).

## Behaviour

### Identity

A `series` supplies items for each frame. Every item has an `id`, `parents`
and its layer values, including an anchor. Identity belongs to the layer and
run, not to a displayed label or an array offset.

Within a frame, ids are unique. Parent references identify items in the
preceding frame in chronological order. The adapter normalises a tracker that
walks outwards from a reference frame into this order. Reverse playback reads
the same links backwards; it does not rerun the matcher.

| Relation across adjacent frames | Meaning |
| --- | --- |
| One parent, one child | Continuation |
| One parent, several children | Split |
| Several parents, one child | Merge |
| Child with no parent | Appear |
| Parent with no child | Vanish |

A continuation retains its identity. A split or merge records every parent
needed to explain the event. A visible name is feature data and need not encode
lineage in its spelling. Missing or unfinished frame data is distinct from an
answered empty frame. It cannot manufacture a disappearance.

### Matching and a feature's rule

The default matcher links by nearest position, respecting periodic geometry
and the drawn cell. It runs when frame data arrives, not on every present.
It returns the same id/parent representation as a feature's own matcher.

A feature can supply explicit correspondence in its result, from JavaScript
or Python, or invoke a registered matching rule before making the serializable
description. A function is not stored in the description. The engine animates
the resulting links without replacing them by a distance guess.

Cavity supplies its overlap, symmetry and event-persistence policy. These are
scientific rules and stay outside the generic nearest-position service.
The default matcher is not a claim that geometric proximity proves identity.

### Drawing events

Continued markers follow the common atom interpolation phase and their
[smoothed path](smoother.md). Periodic copies use lattice shifts and share
the item's identity, style and presence.

Across a split, the parent fades out as its children fade in and travel from
the shared parent. A merge is the reverse. An item appearing or vanishing on
its own retains its size and shape through the step and changes opacity.
Its text follows the same presence. Endpoints show exactly the items belonging
to that endpoint frame.

`tracked-markers` prepares geometry and lineage data when the track or style
changes. Interpolation updates placement and presence on the card. A new
periodic image during playback must not force a marker rebuild each frame.
All readers, including a capture and a linked pane, use the same drawn time.

## Never

- Match again during camera motion, infer identity from a text suffix, or put
  Cavity's overlap thresholds in the engine.
- Interpret a pending search as an empty frame.
- Shrink an isolated birth or death to zero instead of fading it.
- Rebuild marker geometry on every interpolation tick or add work to an
  atom-only million-atom frame.

## Status

Accepted; implemented as data preparation services and a retained marker
controller. `correspondence` requires a finite nonnegative physical distance
limit. It uses the union of each side's nearest admissible edge; equal distances
choose the lexical id, independently of array order. Connected split/merge
relations retain every edge and allocate fresh ids. A caller may supply a rule
returning explicit edges instead; no distance veto is then applied. A caller
matching batches supplies its allocated id set to prevent reuse across the run.

The Cavity adapter consumes the existing Python overlap/persistence answer and
normalizes reference-directed links into chronological `parents`. The engine
never reads a label suffix to determine scientific lineage. Split and merge endpoints now each own a fading marker: parents fade out in
their own styles and all children fade in from the linked parent positions.
A many-to-many event averages its linked positions in the nearest periodic
images. Isolated births/deaths retain size and change opacity. Marker labels
read the same prepared presence texels. A visible name reused after an event
receives a fresh identity; saved scientific labels and sources stay unchanged.
The full event crossfade is a declared picture change after the independently
checked extraction. No branch receives a special opacity or name preference.

Services accept prepared elements and frame sources rather than the deferred
wire-layer description. Geometry and label anchors are prepared outside
presentation; repeated draws read cached slots and retained companion textures.

## Where it lives

- Current science: `cavitas/cavity/tracking.py`; document construction and
  additional region following: `cavitas/studio/cavity_track.py`.
- Cavity document and reference-direction adapters: `web/src/features/cavity/track.ts`;
  a run's marks in the service: `web/src/viewer/mark-band.ts`.
- Generic identity and geometry: `web/src/engine/correspondence.ts`,
  `marker-types.ts` and `periodic.ts`.
- Cached slots and periodic timelines: `web/src/engine/tracked-markers.ts`;
  fit preparation: `marker-smoothing.ts`; retained GPU companion/lifetime:
  `marker-follower.ts`; independent answer transitions: `marker-transitions.ts`;
  copies and arrival presence: `marker-copies.ts` and
  `marker-arrival.ts`.
- Drawing: `web/src/viewer/gl/marker-layer.ts`; the cavities' style:
  `web/src/features/cavity/marks.ts`. Search, filtering, symmetry and overlap
  policy remain feature-owned.
- Public exports: `web/src/index.ts`; focused service fixtures:
  `web/scripts/engine.test.ts`; retained event endpoint/reverse/allocation checks:
  `web/scripts/engine-events.mjs`; exact extraction pictures:
  `engine-picture-fixtures.py`, `engine-pictures.mjs`, `engine-pixel-diff.py`;
  paired frame costs: `engine-frame-times.mjs` with the existing packed-frame
  transport served by `engine-stream-fixture.py`, all under `web/scripts/`.

## Checks

- Required: fixtures for continuation, split, merge, appear and vanish; exact
  endpoint presence, smooth intermediate motion and fades, including labels.
- Required: reverse playback, a reference in the middle, out-of-order seeks,
  pending versus empty frames, cell-face crossing and a changing triclinic cell.
- Required: explicit feature links win over the default matcher. Once its
  policy is accepted, tie and unmatched-item fixtures fix its answer.
- Required: no marker geometry allocation on ordinary interpolation ticks;
  unchanged atom-only frame cost.
- Existing baselines: `web/scripts/cavity-band.test.ts`,
  `web/scripts/cavity-track.test.mjs`, `tests/test_cavity_tracking.py`
  and `tests/test_viewer_split*.py`.
