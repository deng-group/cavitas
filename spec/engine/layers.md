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
agent channel validate against that schema. A refusal names the invalid field,
what it should be and what it is, in the same words from JavaScript and Python. Validation happens when data changes, not on each draw.

The description carries `engineApi`, now `0.2.0`. This version is independent of
the package version. The `0.x` API is experimental. Saved data keeps the version
it was written with. A description from an older version is converted when it is
read, in JavaScript and in Python, and drawn; one from a newer version is refused
with both versions named. A saved example of every older version is a test
fixture. [Extensions](extensions.md) defines manifest compatibility ranges.

### Primitives

| Name | What it describes |
| --- | --- |
| `spheres` | Centres and radii |
| `tube` | A path, or several, with a drawn radius; it may carry time colouring |
| `ribbon` | A path, or several, as a flat band whose wide side turns towards a guide |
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

### Pieces

Spheres, tubes, lines, arrows, boxes, ellipsoids and meshes are drawn the way
atoms are, by both renderers.

- **A row a piece.** A sphere, a stretch of a path, an arrow or a triangle is one
  row of sixteen numbers in a texture, written when the data changes. The
  graphics card draws one quad a piece and finds the shape in it a pixel at a
  time. A sphere layer at the atoms' own places and sizes is the atoms' picture.
- **What a change sends.** Turning the camera sends nothing. Moving the playhead
  sends a few numbers. So do a range, a map, an opacity, a radius shared by the
  whole shape, and hiding or showing a layer.
- **Ends fixed to atoms read the atoms' own positions** on the card, between two
  frames as at one, so nothing is sent for them in a played run.
- **A path has no seams.** A tube's and a line's stretches are cylinders with
  round ends that meet inside each other.
- **A cut shape is closed.** The part of the shape a pixel looks through is
  shortened to what the cut leaves before the shape is found, so the cut plane
  and a cell's faces show a flat face, lit as one.
- **A see-through layer blends its nearest surface only.** Pieces behind another
  of the same shape do not show through it.
- A layer whose rows are still on their way to the card appears when they are
  there; the rest of the picture is drawn meanwhile. A saved picture waits for
  them.

### Ribbons

A `ribbon` is a band along `points`, a width across and a thickness deep: a
polymer's backbone, a strip through a framework, a belt of a surface.

- **`guides`** has a point beside each stretch, the one between a point and the
  next: the wide side lies towards it, across the line between the two. A guide
  and its opposite are the same section, so a ribbon turns the short way from
  one stretch to the next, whichever side of it their guides are on.
- **`widths` and `thicknesses`** are one length, or two a point: what the stretch
  after it begins and ends with. A step between two stretches is closed by a flat
  face; so are a path's ends.
- **`square`** says which stretches have flat faces and square edges; the others
  are round, an ellipse across. A round one swells and shrinks smoothly, a square
  one tapers straight.
- **`smooth`** draws a point towards the 1:2:1 mean of itself and its neighbours,
  by a share from 0 to 1.
- The curve passes through the points. Between two it is a cubic whose end
  tangents have the length that follows a circle
  ([Goldapp 1991](https://doi.org/10.1016/0167-8396(91)90007-X)), so equally
  spaced points on a circle or a helix give one, to the path's very ends; the wide side is a quadratic
  B-spline of the stretches' directions
  ([Carson & Bugg 1986](https://doi.org/10.1016/0263-7855(86)80010-8)). Two
  stretches meet in the same place, direction and section.
- **A row a point.** The strip of triangles between two points is the same for
  every stretch and its corners are placed on the graphics card, from the
  positions the atoms are drawn from where the points are atoms: a played run
  sends nothing. A ribbon a few pixels wide is drawn in fewer triangles.
- `values` colours the points; a palette changes colour half way between two. The
  number a click gives is that of the nearer point.
- A cut closes it with a flat face, found from the section at the far wall.

### Arrays

- **A typed array, a numpy array or a memmap may stand wherever a list of numbers
  may.** It is held as it was given. A change to a layer copies no array, and an
  array that is the same object, or carries the same digest, is not sent again.
- **An array that holds every frame** has the run's frames on its first axis:
  `{frames: array}`, or in Python an array with one axis more than its place
  asks for. JavaScript may give a function that returns one frame. The frame
  under the playhead and the next ones the way it moves are read; frames far from
  it are let go when they take too much memory. Python serves such an array a
  frame at a time over the route that serves a run's frames, to the page it opens
  and to a page already open when `view.layers` changes; a large array that is
  the same in every frame is served the same way, whole.
- **A key of the Source always names the same bytes**, so an array of the same key
  is not read again.
- **Bytes are written only on save and export**, as base64 with their SHA-256. A
  page without `crypto.subtle` works the digest out itself. Saving reads every
  frame of an array that is read live.
- **A playing run and its layers are always of one frame.** A frame in hand, from an array or from a function that answers at
  once, is there in the very draw that asks for it. One still on its way holds the playhead before it, as a fetched run's
  frames do (`../rendering/trajectories.md`, "Playing waits while buffering"), in every pane together; a frame that was
  refused holds nothing.
- **Off that clock, while a frame is read, the layer stands as it was last drawn**, its shapes, field surfaces, text, atom channels, key and
  what a click reads alike, and a layer set again stands as the one it replaces until it can be drawn. So a jump
  to a frame not yet read shows the last one that came, never nothing. A frame that comes after the playhead has gone on
  is kept, so the next pass has it.
- A browser that remembers a structure keeps the layers whose arrays are small and all in hand, but none a feature drew
  ([Features](extensions.md)).
- A long array is checked by one loop, never by the schema's validator. A chart's points are no array, however many.

### Layers worked out from the scene

`api.layers.follow(id, describe)` draws a layer that is a function of the scene.
`describe({ document, settings, overrides })` is asked before a picture is drawn,
and again when the scene, a setting or something set by hand changes, or when the
function `follow` answered with is called. The same object in the answer means the
same marks, regions or shapes, and costs nothing. A layer that throws is said once by its
error and draws nothing. Nothing of it is saved: it is worked out again from the
scene that is. It holds any of:

| Part | What it is |
| --- | --- |
| `marks` | Spheres of space rather than bodies: unlit, washed in one colour (`blur`, `acrylic` or `solid`), with an outline, a badge and copies across faces and in other cells |
| `regions` | Parts of a labelled grid, each the surface round it, or the solid left when they are taken out of the cell; outlined on the screen |
| `shapes` | A layer description like any other, as `api.shapes` makes them, with its place among the viewer's layers under the feature's id: hit, coloured and shown as one that was set. A new one that comes while the last is being drawn waits for it with those after it, so a slider is never behind by more than one |
| `legend` | Entries of the scene's key, drawn by the layer that knows what its colours mean |
| `waiting` | An answer is on its way: the marks last held stay until it comes |
| `passing` | It comes and goes with the pointer, and has no row on the feature's page |

- **Marks are known by name.** Text, a label's target and a covering report use the
  name. A step between two scenes carries a mark across where one, and only one, of
  the scene before stands within half its radius.
- **A run's marks are a series**: each frame's, and which is which of the next. They
  are placed on the card on the atoms' own curve and clock, one that splits or
  merges crossfades, and each is built once.
- **`standsFor` names the searched frame** whose marks or regions stand for a frame
  that has none; the framework carries them from there.
- **A click goes through a mark** to what stands behind it, as a mark is no body.
- What only a function can say has no saved form, so these layers are JavaScript's
  alone. A layer Python, an agent or a file describes uses the primitives above.

### Anchors and periodicity

Every positioned element uses one of three anchors:

- `{site, image}`: `site` is a zero-based site index in file order; `image` is
  an integer lattice shift.
- Fractional coordinates in the cell.
- A fixed Cartesian point in Å.

Site and fractional anchors follow the drawn interpolation and smoothed cell.
A Cartesian anchor stays at its given point.

**A site with no image stands in the copy that is in the lattice box on each frame**, which is always drawn, so a mark
stays on its atom across a face with nothing more to say *(user, 2026-12-26)*. The rule is `imagesInBox`
([Lattice window](../rendering/lattice-window.md)), the one `run.images(frame)` answers by. The copy of the frame left is
held until the next is reached: both ends of what follows the atom move together, and none slides across the cell. Points
joined into one piece, a path, a line, an arrow or a connected mesh, take the copy of the first of them. An image that is
given names one copy for good, in the box or out of it.
 The layer's scene supplies the
run identity; a site index cannot be reinterpreted in another run.

`periodicity` says how a layer is repeated and cut:

| Kind | Repeated | Cut by |
| --- | --- | --- |
| `cell` | Every lattice image that reaches into the displayed cells | The displayed cells' outer faces and the cut plane |
| `unwrapped` | The whole shape, once in each displayed cell | The cut plane alone |
| `none` | Never | The cut plane alone |

A path that leaves its cell is therefore drawn whole unless it is of kind `cell`.
A piece is moved whole; its ends are never wrapped apart. Internal cell faces
create neither cracks nor caps. Changing the cell also moves the lattice shifts.

Scientific unwrapping belongs to the feature. For the Diffusion Paths example, use
[Kulke & Vermaas 2022](https://doi.org/10.1021/acs.jctc.2c00327), which accounts
for a changing cell. Display wrapping is not a diffusion calculation.

### Time

| Mode | Meaning |
| --- | --- |
| `static` | One description for the run |
| `perFrame` | A payload a frame, or one payload whose arrays hold every frame |
| `series` | Items in each frame with `id` and `parents`; the engine animates their correspondence |

An optional `window` limits visible time. It can show a tube only up to the
current frame. It does not change the source values. All modes read the same
playhead as the atoms, including reverse playback and a linked split.
[Correspondence](correspondence.md) defines identity and events.
[Smoother](smoother.md) defines Motion damping for smoothed paths.

### Atom channels, labels, maps and charts

An atom channel supplies colour, size, opacity or visibility by site. A value
becomes a colour in one of two ways, the same for atoms and for pieces:

- a **mapping**: a range and a map, which is `viridis`, `turbo`, `plasma` or a
  list of colours read as one;
- a **palette**: a value, a colour and a label an entry, every value of the data
  having one. Its legend is a swatch and a label an entry.

The key uses the same scale, range, units and colour mapping as the drawn data,
including in captures. On screen it stands at the bottom left, past the frame rail and
the axes where those stand there, and is moved once more when they have come to rest;
taking a picture never moves it. The feature supplies the scientific values and meanings.
The engine does not infer a cavity radius or family from a generic channel.

`labels` attaches text to any layer element. In the data of `perFrame` its entries may
be a list a frame, for words, places or a number of texts that change as the run plays. The common planner keeps text clear
of other text. Labels share the element's time and periodic placement. Their
smoothed paths use the fixed heavier damping factor in [smoother](smoother.md).
Text drawing and accessibility names are separate: controls use `aria-label`.

### Values on atoms

A channel's values are read on the graphics card, by the atoms' and bonds' own
shaders.

- **Two bytes an atom.** Each channel of a drawn frame is one number an atom:
  its place between the array's lowest and highest value, or a number set apart
  for a site a sparse channel leaves alone. A logarithmic colour is placed by
  its logarithm. A value that is not a number leaves its site alone.
- **Everything else is a few numbers a channel.** The range, output, threshold,
  window and map are not in the atoms' numbers, so changing one sends no atom.
  Turning a colour's scale from linear to logarithmic places the values again.
  A map or a list of colours is a strip of 256 colours, read between its steps;
  a palette is a strip of its own colours, read at them.
- **Two frames are held, and the next is made ready.** A frame's numbers are
  sent when it is first drawn. Between frames only the playhead moves. Drawn
  alike in both frames, a value moves between them; drawn differently, what it
  draws does; a site only one of them has fades in or out.
- **A bond takes each end's colour**, the lesser opacity of the two, and is
  hidden inside each end at the size that end is drawn.
- **Solid and see-through are two passes over the same rows.** An atom or bond a
  channel owns and light passes through is blended after the solid ones and
  hides nothing. A hidden one is in neither pass.
- **Every pass sees the same atom.** Outlines, ambient occlusion, periodic
  copies, the pixels laid for atoms too small to draw, culling and the points
  path use the drawn size and visibility. An outline is drawn round the solid
  atoms alone, and arrows at the atoms keep their own places.
- **No channel, no cost.** The shaders that read values are compiled apart from
  the ones a scene without them draws with.
- WebGL reads the numbers in the vertex shader, from an integer texture WebGL2
  reads with no extension. WebGPU works each atom's look out once, where the
  values or the playhead moved, and every pass reads it.

Charts supply series of `{x, y}` to the existing `PropertyPlot`, adapted to
generic series data: one line of `points`, several named `lines` at the same `x`, or
`bars` from zero, one a point and as wide as the way to the next. Points belong to
frames unless `frames` is null; bars belong to none. Its guide follows the shared playhead; seeking from a
chart follows the existing split seek route. No charting library is added.

### What is under a point

`hitAt` answers what a pixel shows: an atom with its site, its lattice image, the
point on its surface, the radius it is drawn with and the values the layers give
it, in full; or a piece with its layer, its shape and its number in the data; or
nothing.

- The atoms and pieces are drawn once more, into that pixel alone, as numbers in
  place of colours, so the answer is what is drawn: cut, hidden, moved or resized
  as it is there. Nothing is drawn and nothing is held until a point is asked for.
- An atom a visibility channel hides is not found, there or by a click that
  selects.
- A ribbon's number is that of the nearer of a stretch's two points.
- A tube's, a line's and an arrow's number is that of the stretch or the arrow; a
  mesh's is that of the triangle.
- A level surface is one piece, number 0. It is marched, not made of pieces, so it
  is found where the line of sight first crosses the level in the grid as it is
  drawn: in the cells on screen, between two frames, and past the cut plane. A solid
  one hides what is behind it; an atom or a piece seen through one that lets light
  pass is the answer, so a density does not take the atoms away from the pointer.
- On a points scene the atom is found from the sites, and the pieces by the same
  drawing; the nearer of the two is the answer.

### Settings and the three surfaces

A layer or a feature declares settings as JSON Schema. The layers of one
feature share its namespace and one schema; any other two layers with one
namespace are refused. A setting is saved with the layer at the value on
screen, and moving it binds nothing again. They join the settings registry,
so validation, searchable rows, `View(...)` keywords, `cavitas set` options and
generated documentation agree. See [settings](../settings/component.md) and
[settings rows](../panel/settings-rows.md). The extension interface follows
the existing theme and has no native `title` tooltips.

`{setting: name}` may stand where a layer takes a number, a colour or on/off: a
radius, a width, an opacity, a colour, a range's end, an output's end, a threshold,
a window's end, a label's size or a field's level. It is read as the layer is
drawn, from the feature that owns the setting, or else from the layer's own
`settings`, so moving it sends a few numbers. A name no setting has, or a value of
the wrong kind, is refused with the field's path.

The public surfaces all accept the same description:

- JavaScript: `handle.layers.set(id, description)`, `.update(...)` and
  `.remove(id)`.
- Python: `View(layers=...)` and `view.layers`.
- The agent channel, with the same layer operations and validation.

**Shapes in one call.** `tube`, `ribbon`, `spheres`, `lines`, `arrows`, `mesh`, `labels`,
`atomColors` and `field` each return one description, in JavaScript from the
engine's `shapes` and in Python from `cavitas.shapes` (`atom_colors` there), with
the same arguments and defaults. Points go in as triples in Å, or as anchors.
`values` with `map` and `range`, or with `palette`, colours the shape; left out,
the range is the values' own.

```python
view.layers.set("path", cavitas.shapes.tube(points, radius=0.2, values=time, map="plasma", label="Time", unit="ps"))
```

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
  and ellipsoids as "Pieces" says on WebGL and WebGPU, labels through the shared
  text planner, field surfaces on the march, and atom channels as "Values on
  atoms" says. With no layer the viewer adds no object and does no per-atom work.
- Layers travel in captures, frame cards (a `layers` line read back by
  `cavitas.View(card)`), remembered sessions and offline pages. A run of
  documents (a changing cell) keeps the view's layers on every member.
- An atom or bond whose opacity is zero draws nothing on either backend, so an
  atom hidden by a visibility channel hides nothing behind it.

A page that imports only `cavitas` draws on the library's own WebGL
canvas until its WebGPU device starts, and with WebGPU from then on, as an HTML
page does; the WebGPU drawing of layers is checked on HTML and offline pages. The public `mount` takes one scene, so a changing-cell run reaches the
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
| Arrays in place while live, hashed inline or Source-owned when saved | Carry large data without renderer objects or wire paths |
| Declarative command/panel/layer contributions | Separate saved data from activation code |
| Existing plot and settings adapters | Keep one playhead, one plotter and one registry |

The accepted contract is:

The user additionally chose option 1 on 2026-11-09: Workspace `command` may
return a Promise for layer operations, existing synchronous operations retain
their behavior, and arbitrary-method dispatchers await the result. Resource
reads and binding finish before atomic success is reported.

1. **Explicit shapes and version.** A description requires `engineApi:
   "0.2.0"`, `periodicity` and `time`. A frame holds `primitives` and optional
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
   the run; `perFrame` may carry one `data` instead, whose arrays hold every
   frame and whose shapes are the same in all of them. A `null` entry is pending, distinct from answered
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
   and wraps geometry crossing faces by translating and clipping whole pieces,
   never wrapping vertices independently. Anchor images and fractional values
   specify winding; the engine does not guess a minimum-image path.
   `unwrapped` keeps the supplied continuous path and translates the whole of it
   by each displayed cell's shift. `none` draws only the supplied geometry. The
   displayed cells clip `cell` alone; the cut plane clips all three. All lattice
   shifts read the drawn smoothed cell. Cartesian source points stay fixed;
   their periodic copies move by those lattice shifts. Explicit policy avoids
   silently destroying the winding of a scientific path.
5. **Conflicts are refused.** Atom channels are dense in file order or sparse
   with explicit `sites`. Two simultaneously mounted declarations may not own
   the same target on overlapping sites, even when hidden/windowed. Reject the
   entire conflicting operation and name both layer ids, the target and first
   overlapping site. Disjoint sites and different targets compose. Removal
   restores the underlying atom style. There is no insertion-order priority.
   Colour uses an explicit map (`viridis`, `turbo`, `plasma` or a list of
   colours), range, linear/log scale and optional map window, or a palette; numeric size/opacity use clamped linear range-to-output
   mapping; visibility is `value >= threshold`. Equal range ends select the
   lower output/map endpoint; descending ranges and nonpositive log inputs are
   refused. Legends read the identical transfer, label and unit. A missing
   sparse site inherits its atom style. No layer means no channel work.
6. **Arrays in place, inline JSON or owned typed resources.** Numeric columns are
   flattened arrays, typed arrays or `{resource: id}`. Bulk anchors supply
   Cartesian/fractional triples, or site indices with integer image triples.
   Saved, a typed array is a resource: dtype, shape and SHA-256 of raw C-order
   little-endian bytes. Encodings are padded standard `base64`, or `source` with
   an opaque mount-local resource key. No wire paths or implicit network fetches
   are accepted, and typed arrays and functions never reach the wire.
   Source reads use the mount's existing `Source`/cancellation lifetime, with
   the new resource kind `layer`: `Source.read({kind: "layer", id:
   key}, signal)`; the key of an array that holds every frame is followed by `/` and
   the frame's number.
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
   and ordered `{x, y}` points, or `lines` of them with a label and a colour each;
   `y: null` is a gap. `frames` optionally maps each point to a run frame, otherwise
   point i belongs to frame i; null, and for `bars` always, points belong to no frame,
   may be more than the frames, and have no guide and no seeking. Both axes
   of this correspondence are strictly increasing and use the existing plot's
   linear frame/x conversion. The generic adapter must widen the existing
   property quantity's units without adding a plotter. Settings carry
   `namespace`, an object JSON Schema and `values`. The schema is draft 2020-12,
   with local references only. A page reads it without compiling it into code, which the app's policy
   and some sites refuse; conditions (`if`, `dependentSchemas`) and `unevaluated` keywords are refused there by name.
   Each property carries the registry's label, and a value or a default; help,
   scope and place are optional.
   Namespaces use lowercase dotted identifiers; property names are valid
   registry identifiers, so a keyword can be generated without punctuation.
   Registry keys are `<namespace>.<property>`; Python names replace dots with
   underscores and apply the existing camel-to-snake conversion. Any collision
   (including normalized keyword collisions) is refused. Settings values are
   validated by that schema; registering/removing a layer updates its owned
   rows and generated keyword documentation as one operation.

Primitive geometry is explicit: spheres have centers/radii; tubes have ordered
points/radius and optional per-point time/paint, and `paths`, the first point of
each path where they hold several; lines have points and packed
index pairs; arrows have paired starts/ends and shaft/head dimensions; labels
have text entries anchored directly or to a named element's point; meshes have
vertices and packed index triples; boxes have a corner and three edge vectors
in the declared space; ellipsoids have a center, three Cartesian unit axes and
three positive extents. Label element references are local to the same frame
and cannot target another label. Paint values are per center, tube point or
mesh vertex, line point or arrow. `style` omission reads the mount theme's drawing colour and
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
- Layers worked out from the scene: `web/src/engine/scene-layers.ts` (what they
  hold), `web/src/state/scene-layers.ts` (a viewer's own); marks
  `web/src/viewer/marks.ts`, `gl/markers.ts`, `gl/marker-layer.ts` and
  `gl/marker-layers.ts`; regions `web/src/viewer/region-volume.ts` and
  `region-stage.ts`. Scientific filters stay with Cavity.
- Shared element text planner: `web/src/engine/labels.ts`; words on marks:
  `web/src/viewer/mark-text.ts`, common labels: `web/src/viewer/labels.ts`
  and `web/src/viewer/live-text.ts`.
- Shared colour mapping, legend bars and categorical keys: `web/src/engine/colormaps.ts` and
  `legend.ts`. Radius/family policy stays in `web/src/features/cavity/paint.ts`
  and `legend.ts` beside it. Radius rank quantization and the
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
- Runtime: the layer set and binding `web/src/engine/layers/{set,binding,payload,checks,resources,sample,tracks}.ts`;
  arrays `arrays.ts`, `frames.ts` and `sha256.ts` beside them; older versions `migrate.ts`;
  the shapes in one call `shapes.ts` and `cavitas/shapes.py`;
  the pieces' rows and renderer `web/src/engine/layers/{points,rows,renderer,paint,atom-paint}.ts`;
  their shaders `web/src/viewer/gl/{pieces,piece-spans}.ts` and
  `web/src/viewer/gpu/{pieces,shader-pieces,shader-piece-spans}.ts`, a ribbon's
  `web/src/viewer/{ribbon-strip,gl/ribbon,gpu/shader-ribbon}.ts`;
  what is under a point `web/src/viewer/hit.ts` with `gl/number-pass.ts` and `gpu/number-pass.ts`;
  the viewer adapter `web/src/viewer/layers-adapter.ts` with `layer-atoms.ts`,
  `layer-fields.ts`, `layer-field-shader.ts` and `layer-decoration.ts`; the values
  on atoms `web/src/viewer/{atom-values,atom-values-shader}.ts`,
  `web/src/viewer/gpu/{atom-looks,atom-looks-wgsl}.ts` and
  `web/src/viewer/points/{values,wgsl-values}.ts`; a mount's
  layers `web/src/state/layers.ts`; charts `web/src/panels/tabs/LayerCharts.tsx`.
- Checks of the values on atoms: `web/scripts/atom-paint.test.ts` against the
  values themselves, `atom-values.test.ts` for what is sent,
  `check-atom-values-wgsl.mjs` with naga, and in a browser
  `atom-values.check.mjs`: both renderers, the points path (`POINTS=1`), another
  build's pictures, and the page's time a played step (`SITES=`).
- Python: `cavitas/studio/layers.py`, `layer_binding.py` and `layer_arrays.py`;
  a live array's frames are served by `cavitas/studio/stream_serving.py`; the verb
  `cavitas/agent/layers_cli.py`.
- Shared structural fixtures: `web/scripts/layers-schema.fixture.json`, and a
  layer saved by each older version, `layers-0.1.0.fixture.json`;
  Zod consumer/freshness assertions: `web/scripts/layers-schema.test.ts`;
  independent JSON Schema consumer: `tests/test_layer_schema_review.py`.
  The Python test extra includes `jsonschema`; it is not a runtime dependency.

## Checks

- Required: schema round trips and the same invalid-field refusal through all
  three surfaces. A saved description retains `engineApi` and its data.
- Required: an embed importing only `cavitas` draws an atom-anchored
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
- `web/scripts/layers-pieces.check.mjs`, in both renderers: a redraw of a long
  tube and of many spheres sends nothing and costs the page what the scene alone
  does; a sphere layer, and values on atoms, are the atoms' picture; a path
  through three cells has no seam and its cut is a flat face; a `cell` layer stays
  inside the cells; what `hitAt` answers is what the picture shows.
- `web/scripts/layer-pieces.test.ts` (rows, windows, cuts and anchors against a
  plain computation), `layer-arrays.test.ts` and `tests/test_layer_arrays.py`
  (arrays), and `check-pieces-wgsl.mjs` with naga.
- Existing baselines: `web/scripts/volume.test.ts`,
  `web/scripts/library-dispose.test.ts`, `web/scripts/lib-mount.test.mjs`,
  `web/scripts/static-export.test.mjs` and `web/scripts/settings-boundary.test.ts`.
