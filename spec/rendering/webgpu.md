# Rendering: a WebGPU path for large scenes

## Demand

- 60 fps beyond one million atoms on the user's laptop GPU. *(user, 2026-10-20: "The goal is 60
  fps as i wish there wre still some capability beyond 1 million atoms. If refactor is allowed, are there
  solutions?", then "start the port")*
- Hidden atoms may be left out only exactly: buried or out of view (`full-view.md`), and too small (the size rule).
- Memory is the scarce resource: the laptop in normal use, with about 4–5.5 GB free, is the target, and GPU work is
  traded for memory where it can be. *(user, 2026-10-20, relayed by the laptop session: "usually researchers don't
  close apps to render"; "the GPU is mostly idle, but RAM is already taken by VS Code and Chrome")*
- Cached 1.1 M-site MD (M2) at 1000 × 620 CSS px, ratio 2, at 30 presents a second, aiming at 60. Splat atoms of 1.25 device px
  radius or less in a compute pass in the WebGPU drawer behind a boot switch, off by default, with the picture of today's WebGPU
  path. *(coordinator's brief, 2026-10-22)*
- **WebGPU is the default drawing backend for every view** (served, exported, notebook, split, a board's frames), with
  WebGL the fallback only where WebGPU is unavailable or fails to start, and the WebGPU device is shared by the
  same-origin frames of one page. *(user, 2026-11-27: "tell it to apply this to webGPU as well and we default draw in
  webGPU")*

## Behaviour

- **Safari draws with WebGL under `auto`** (`browserGpu` in `viewer/gpu/backend-choice.ts`): in Safari and every iOS browser (`navigator.vendor` "Apple Computer, Inc."), whose WebGPU is on by default since Safari 26, cavitas pages crashed the tab again and again ("A problem repeatedly occurred"), so no WebGPU device is opened there for drawing, cavity-region fields or the points path, and each takes its WebGL or CPU fallback. The macOS app's WebKit view (`__TAURI_INTERNALS__` present) is not Safari and keeps WebGPU; `__CAVITAS_RENDERER__ = "webgpu"` asks for it in Safari too. *(user, 2026-12-10: Safari "always say a problem occured repeatily")*
- **`auto` is WebGPU since 2026-11-27** (`AUTO_USES_WEBGPU` in `viewer/gpu/backend.ts`), for a viewer on its own and
  for a pane of a page's shared canvas alike: WebGL lays the frame and clears the pane's rectangle, WebGPU draws the
  scene on a canvas over it, at the density the page's canvas draws its panes at (`Renderer.drawing()`:
  the pane's box times `Renderer.paneRatio()`), never at the size of the pane's own canvas, which is only what the pane
  is laid out by, or where an embedded viewer's picture is presented. Before 2026-12-10 a split's panes
  were drawn that way, at one device pixel per CSS pixel whatever the screen's or the host's density, beside a page
  canvas at two, and looked blurred on a density-2 screen. *(user, 2026-12-10: "the split view cavitas viewer seems to
  be provided too low resolution; give it high enough resolution for the screen")* A viewer on its own clears its WebGL canvas only after a frame WebGL drew or a change of
  background, and otherwise lays the frame without rendering it (2026-11-29, `md60.md`). A browser with no `navigator.gpu`, no adapter, a device that fails to start or any later
  device error draws with WebGL, as before; `__CAVITAS_RENDERER__ = "webgl"` forces WebGL.
- **One device for the frames of a page** (`viewer/gpu/shared-device.ts`). A page in a same-origin frame takes the
  adapter and device from a plain record on `window.top`, opened by the first frame and destroyed with the last; each
  frame configures its own canvas's `webgpu` context with it, keeps its own buffers and pipelines (the browser
  deduplicates identical modules and pipelines on one device) and adds its own `uncapturederror` listener. A device
  lost is dropped from the record by whichever frame sees it first and the next frame to ask opens another; frames
  already drawing through the lost one draw with WebGL, as for any lost device. A page opened on its own and a frame
  of another origin open a device of their own. The frames' draws are scheduled from one animation frame of the top
  window (`spec/rendering/contexts.md`).

- A second renderer in `web/src/viewer/gpu/`, beside the WebGL one in `gl/`, behind the same `Viewer`, drawing from
  the same rows, position frames and camera.
- **It leaves out exactly what cannot show.** Each frame: last frame's survivors are drawn, in colour; a pyramid of
  the farthest depth over every sample is built; every atom and bond is tested only at the pixels whose centre it
  could shade (a fragment is shaded once there and written to every sample its quad covers), kept unless every such
  pixel already holds something strictly nearer; the rows kept now and not last frame are drawn over the first, in
  row order. The pyramid's finest level is two pixels a side (the farthest of a 2x2 block's samples), so it holds a
  quarter of the frame's pixels; a test reads a pixel's block there, which keeps a row at worst where the pixel beside
  it in the block would. The kept rows are next frame's seeds. The culled frame equals the unculled one pixel for pixel, the
  frame just after a turn included. The kept rows are listed by a count per block of 256 rows, a scan of those counts
  and a scatter; the scan is one workgroup, each lane summing a run of blocks, so its cost does not grow serially with
  the number of blocks (`blockScan` in `gpu/shader-cull.ts`, shared with `gpu/splat-cull.ts`). *(2026-11-29)* An engine
  group is tested block first: the blocks that may show are listed and only their rows are tested and scattered, by
  indirect dispatch (`md60.md`, "Hierarchical culling"); a row's pixels are walked coarse to fine (`keptWalk`), with
  the verdict of a test of every pixel, for boxes up to 256 x 256 pixels. *(2026-11-29)* A block's verdicts are counted by
  their set bits and a kept row's list place is the number of set bits before its own, with no scan in workgroup memory
  (`md60.md`). *(2026-11-29)* A stick's pixels are bounded by
  the capsule round its shown stretch (its back faces, untrimmed, by its quad), and a row wholly behind the camera is
  not kept; such a stick is given no quad (`md60.md`). *(user, 2026-11-20:
  "all features enabled at million object level to have a near 60 fps" on "a random pc")*
- **Culled or whole.** *(user, 2026-12-23: a small framework "is slow"; "performance is important")* Leaving buried rows out
  has a price paid first: last frame's rows drawn into targets that are kept, a pyramid of the whole picture and a test
  of every row. A frame pays it only where that saves more than it costs, and is otherwise drawn whole; the picture is
  the same. What it saves is told without asking the card, from the rows, the area their squares cover, how many are
  atoms, the pixels an ångström spans and the picture's size (`cullingWorth`, `gpu/cull-worth.ts`): what is buried is what
  stands deeper than the few layers of squares the eye reaches through, and the face a block of so many atoms shows,
  over every way it can be turned, is a quarter of its surface
  ([Cauchy's formula](https://en.wikipedia.org/wiki/Crofton_formula)). A porous framework is a few layers deep and nearly
  all of it shows; a metal of the same size is many. A frame turns to culling a little past the break-even and back a
  little short of it, since a change costs a frame its targets.
- Each row's shape is computed by a shape pass only when the positions, the rows or the uniforms it reads change,
  never because the camera moved; the draws and the culling test read it and apply the camera, the size rule and a
  camera-turned lane themselves. Atoms and bonds drawn whole every frame (not culled, not one layer, not markers:
  `Item.computedShapes`, `Group.flags` bit 2) hold no shapes on the card: their draws compute each row's shape from the
  rows and positions with the shape pass's own functions (`SITE_SHAPES`), the same values, so a large repeat's
  translucent copies keep no shape a row. An atom's is one vec4: its centre in the mesh's own space and the radius the size rule
  judges, negative for an atom absent from the frame; its readers widen that radius by `grow`, and its draw reads its
  presence, for its alpha, off its site. A stick's is four: its ends, radius, presence, a guided lane and trim. A quad
  is a four-vertex strip. *(2026-11-29)* A culled engine group's listed draws read each listed row's shape, looks and
  alpha from a record made once a frame in compute (`Group.flags` bit 32, `gpu/listed-shapes.ts`), and under perspective a
  one-sample frame draws a sphere on the rectangle round its silhouette ellipse (`md60.md`). *(2026-11-29)* A culled group whose rows the shared row store holds stores no shape either:
  its culling test computes each row's shape where a block may show (`md60.md`, `gpu/shader-cull-engine.ts`), and a
  tween or curve is read from the shared positions stage's blend.
- A stick's quad reaches 0.71 device px past its radius, the least that covers every sample of a pixel whose centre
  it can shade; its culling test reaches half a pixel's diagonal further at both ends, for a pixel past the quad's
  end that the quad still covers by a sample.
- **Every fragment is shaded at its pixel's centre** (computed from the fragment's pixel, not from what the rasterizer
  interpolates), and an atom's and a bond's ray is solved beside the row, not from the camera plane, so no pixel is
  lit past a row's edge by f32 cancellation. The culling test relies on both.
- **What it draws:** every mesh made with `sphereMaterial` or `cylinderMaterial` (atoms, bonds, cavity markers with
  their blur, acrylic, solid and border profiles, rims as back faces, depth masks, fades and translucent groups) and
  the cavity badges, each with its own material's uniforms, draw policy (blending, depth write, depth test and
  function, colour write) and three's draw order (opaque first; then translucent, back to front). A group's opaque
  atoms and bonds are culled; everything else is drawn whole.
- **Both cameras.** Under perspective it follows `gl/sphere-quad.ts` and `gl/stick-quad.ts` (the exact silhouette
  bound, a stick reaching the camera given the whole screen, nothing trimmed into an atom reaching the camera's
  plane), casts each ray through its pixel's centre and solves it beside the atom or stick; the culling test bounds
  a row by its own quad and keeps anything reaching the camera's plane. Its depth buffer holds a depth linear in
  distance, not GL's clip z / w, so two rows at nearly one distance do not tie and culling stays exact; that depth is
  WebGPU's alone.
- **Edges and contours:** a guest's or part's edge, and a faded or stacked group's contour, are imposter meshes too;
  their stencil marks and cuts carry over (three's stencil function, operations, masks and reference), with a stencil
  beside the depth. *(2026-11-29)* The scene's opaque contour is not drawn as meshes: the shared effects stage draws it
  from the opaque depth (`md60.md`, `gpu/screen-effects.ts`); `__CAVITAS_SCREEN_OUTLINE__ = false` keeps the meshes.
- **A layer's shapes** (`gpu/pieces.ts`, `gpu/shader-pieces.ts`): a quad a piece, its row read by the vertex's number and
  the shape found in each pixel, with the spans WebGL uses. A shape whose rows are still being sent is left out of the
  frame, and the atoms are drawn by WebGPU meanwhile (`engine/layers.md`, "Pieces").
- **What is under a point** (`gpu/number-pass.ts`): the frame's items drawn once more into one pixel, numbers in place of
  colours, read back; made when it is first asked for (`engine/layers.md`).
- **Hulls and the cell:** the coordination polyhedra (`surfaceMaterial`, following the played frame) and the cell's
  wire frame or bars (`lineMaterial`), from their own vertex attributes, with three's face culling; their depth is
  written on WebGPU's own scale. *(2026-11-29)* A followed hull read from its sites goes to the card as its distinct
  corners (8 bytes each: a site and an offset place, `gpu/hull-corners.ts`, packing 4) and three corner indices a
  triangle, drawn indexed, the face's normal taken from screen-space derivatives (`md60.md`); before, 16 bytes a
  triangle and, before that, 76 bytes a vertex. Under an orthographic camera at one sample a pixel the hulls and the
  cell write no fragment depth (the rasteriser's is the same within rounding), and a translucent hull on a culled frame
  is culled triangle by triangle against the pyramid (`gpu/hull-cull.ts`).
- **Mixed occupancy:** a mixed site's sectors, coloured by the angle of each pixel round the atom's centre on the
  screen, as `sphereMaterial` does.
- **Stacked parts** are drawn whole in their stated order, never culled: their paint order is stated, not decided by
  depth.
- **`edge_through="parts"`:** before the frame the edged parts' widened silhouettes are drawn alone into a depth of
  their own, one sample a pixel (`gl/parts-depth.ts`); a border fragment behind it by more than `PARTS_DEPTH_SLACK` is
  dropped. The scene's camera layers are honoured, so those silhouettes are drawn nowhere else.
- **What it refuses, by name, to WebGL:** blending other than normal, any mesh of another kind, and a split's shared
  canvas (a pane is never wrapped). The cut plane's sheet is a hull and is drawn. The coverage pass is drawn
  (`gpu/coverage.ts`, since 2026-11-20); a mixed site's coverage is refused, as "the coverage pass of mixed sites, or
  of rows with no list". *(2026-10-21; 2026-11-20)*
- **A vector uniform is read however the material holds it** (`gpu/uniform-vector.ts`): a three.js vector or colour, a
  list or a typed array. One the material does not have reads as zeros; one that is there and cannot be read stops the
  draw with an error that names it.
- **Memory.** Culling keeps each row's verdict for the last two frames as one bit each, and one list buffer per
  culled group: two lists of kept rows used in turn, and the rows kept now and not before. A group's rows live once:
  when the card holds them as they stand the page lets its own copy go, and when WebGL has to draw them (a frame
  WebGPU refuses) they are read back off the card first; a device lost with them builds the scene again, as a lost
  WebGL context does. An export WebGL draws checks for the rows in the task it draws in, since a WebGPU frame drawn
  while it waited lets them go again. A snapshot is the frame WebGPU draws, copied in the task it was drawn in. A tiled picture is
  WebGPU's too: laid once with the size rule measured on the whole picture, then each tile drawn whole at its own size
  with every pixel shaded and placed as in the whole picture (the tile's origin and extent in the frame), so the tiles
  are the whole picture to the pixel. Its passes keep the whole picture's viewport, moved so the tile lies on the target
  (`gpu/tile-viewport.ts`), so a line crossing the tile's edge is not cut there; a browser that refuses such a viewport,
  and a picture wider than the card's largest texture, move the vertices onto the tile instead, which can round a
  line's edge pixel otherwise. With the screen effects on, each tile is drawn with as much of the picture round it as they
  read, begun where the occlusion's pattern repeats, and only the tile is copied (`gpu/backend-tiles.ts`). An export WebGL still draws (WebGPU refused, or lost) gives WebGL's copies of
  the subject's textures back once it is drawn. `window.cavitas.webGpuBytes()` gives the bytes the drawer holds on the card, by what they hold
  (rows, positions, shapes, culling, colour, depth, pyramid).
- `window.__CAVITAS_RENDERER__`, read once at boot: `"auto"` (default), `"webgl"`, `"webgpu"`. `"auto"` draws with
  WebGPU where the browser has it and WebGL where not (since 2026-11-27); `"webgpu"` asks for it where a scene is eligible.
- `window.__CAVITAS_CULL__ = false`, read once at boot, makes WebGPU draw every row: for a benchmark only.
- A WGSL compile error, or any error the device reports later, is not silent: the viewer draws with WebGL from then
  on and `renderedBy()` names the error. Where a scene
  is not eligible, `renderedBy().reason` lists every reason, not only the first.
- `window.cavitas.webGpuPicture(whole)` draws the last frame again and reads it back: culled from the same seeds it
  was drawn from (the very frame the canvas shows), or every row. `webGpuTime(work)` gives the GPU time of the frame
  `work` draws, in all and per pass (seeds, pyramid, cull, drawn).

### Marker pairs *(user, 2026-11-20: "all features enabled at million object level to have a near 60 fps" on "a random pc", with leave to approximate so long as "it should still look good"; decided the same day)*

- A large repeat's markers are drawn flat (a mesh of `FLAT_MARKERS` or more) as one mesh a style: the hairline border
  (`PROFILE.line`) and the fill. The border is a line at the silhouette, so nearly all of its quad shades nothing.
- **Which meshes pair:** a line-profile border and a later fill of another profile, both translucent, flat, depth
  tested with less-equal and unwritten, colour written, no stencil, sectors, parts cut or rim, as many rows, every
  row's site and offset alike, reading the same position frames (`markerPairs` in `gpu/marker-pair.ts`; the rows are
  compared once a version).
- **What it draws:** one quad a marker, as wide as the wider shell, at the fill's place in the order; the border is not
  drawn apart. Each fragment lights both shells as `atomLit` does, each by its own group's uniforms and rows, and
  writes the fill laid over the border, `alpha = 1 - (1 - fill) (1 - line)` with the colour weighed to match, so one
  blend leaves what the border's draw and then the fill's left on that pixel.
- **What changes:** only where markers overlap: a marker's border now lies under its own fill and over the fills of
  markers drawn before it, where it lay under every fill. On the 963,144-atom block the picture changes at border
  crossings, mean 0.28 of a level, and the borders drawn are one million quads fewer.

### One-layer copies *(user, 2026-11-20, the same goal as "Marker pairs"; decided the same day; behind a boot switch, off by default until it is measured on a weak card)*

- `window.__CAVITAS_ONE_LAYER__ = true`, read once at boot (`gpu/scene-items.ts`), turns it on.
- **Which meshes:** a translucent group of periodic copies (`userData.copies`, every group but the central one): its
  atoms or bonds, depth tested with less-equal and written, colour written, no stencil, not stacked, not an edged
  part's silhouette, not a marker, no rim or marker profile, a group opacity under 1 (`layered` in `Item`).
- **What it draws:** after the opaque items, each such group's depth alone, then its colour blended at its opacity,
  depth tested less-equal against that depth and not written, standing `LAYER_BIAS` (1e-6 of the depth range) nearer
  (`layerBias`, a pipeline constant in `gpu/shader-draw.ts`), so only the nearest copy surface is blended, once a
  sample. The other translucent items follow as before.
- **Culling:** a frame that culls culls these groups in a round of their own after the opaque one: last frame's kept
  rows' depth, a pyramid over the opaque and that depth, the test, the fresh rows' depth, then every kept row's colour
  (`layerRound` in `gpu/drawer-encode.ts`; passes `layer-seeds`, `layer-pyramid`, `layer-cull`, `layer`). The opaque
  items are culled against their own depth only, so a copy layer never hides them.
- **What changes:** where copies stack, only the nearest is seen through, at the group's opacity; before, every
  layer drawn after a farther one blended over it, in row order. A scene with no periodic copies is unchanged.

### A moving frame drawn smaller *(user, 2026-11-20, the same goal; `full-view.md`, Demand)*

- The viewer's governor (`gl/governor.ts`) reads `Renderer.frameCost`, the last finished WebGPU frame's time from
  submission to completion (`Drawer.finishedIn`, from `queue.onSubmittedWorkDone`; since 2026-11-29 the translucent
  pass and the upscale are timed too, so a probed frame's total is the whole frame), and sets `Renderer.drawShare`;
  the backend draws a frame that is not exact at that share of the WebGL canvas's width and height
  (`FrameView.share`) into the top-left rectangle of targets of the canvas's size, and one linear-filtered pass
  stretches it over the WebGPU canvas, which keeps the WebGL canvas's size (`gpu/drawer-present.ts`, 2026-11-29;
  before, the canvas was resized and the browser upscaled it). Neither canvas is resized.
- The size rule is judged in the canvas's own pixels whatever the share: `hideBelow` is written times the share.
- **Far copies drawn lighter** while the share is under 1: a row of a mesh marked `farLod` (periodic copies' bonds;
  a large repeat's markers) whose point lies beyond the home cell's neighbours, a fractional coordinate under -1 or
  at 2 or more along any lattice vector of the cell at the origin (`Frame.farInverse`, from the first item whose mesh
  carries `userData.lattice`), is drawn lighter (`farCopy` in `gpu/shader-common.ts`): its bonds, markers, atom
  contours and arrows not at all, its atoms only from 1.5 drawn pixels of radius, and the coordination hulls' and the
  cell wire frame's fragments there are discarded. At a share of 1 nothing changes.
- `window.__CAVITAS_FAR_POINTS__ = true` (read once at boot; off, for comparing with the far volume) keeps a far copy's
  atom that the moving frame leaves out as a quad of one drawn pixel at its centre (`Group.flags` bit 8), lit by the
  Lambert sphere's phase law at the share of the pixel it covers, as the coverage pass does, at its near surface's
  depth.
- The halved layer's march list (`gpu/surface-resolve.ts`) is sized from the last frame's count scaled by area, so the
  first whole frame after smaller ones has room; a frame whose blocks overflowed the list asks for another frame at
  once, so the picture left on the screen is always a complete one.

### Rows going to the card *(2026-11-20)*

- Rows over a MiB go to the card in pages of a MiB, one texture after another, the queue let drain every 16 MiB, so the
  browser's staging holds no more than that of them (`ROWS_DRAIN_BYTES` in `gpu/drawer-resources.ts`). The first 16 MiB
  of rows written since the last frame are ahead of the next one in the queue, and that frame draws them.
- A frame's float positions are ahead of it too, whatever their size up to the largest scene drawn as meshes (32 MB at
  2,000,000 atoms): a run carried in the page writes them at every step, and neither waits for them nor goes back to
  WebGL. The staging of such a run grows to one frame of it, of the several the page holds already.
- Until larger rows are all on the card, WebGL draws that frame once (`rows uploading`); a moving draw after it keeps
  that picture until the upload lands, and an exact draw (a picture, an export, a check) draws. Drawing every frame
  on WebGL held the card the upload waited on: on a weak card with a density repeat, seconds a frame, and the repeat
  never left WebGL.

### Repeated rows *(user, 2026-11-20: "at least 50% less time and memory")*

- A repeat's atom rows (markers among them) come base-major: each base row's copies one after another, alike but for
  the offset, which differs from the first copy's by one lattice translation a copy. `copiesOf` (`gpu/copy-rows.ts`)
  finds that layout when the rows first go to the card, and sends the translations, one vec4 a copy, then the base
  rows; `Group.copies` says how many copies a base row has, and `atomTexel` reads a row back, its offset the f32 sum
  the card makes. Rows whose offsets are not the base's plus the translation within four f32 steps of the terms, or
  under 4,096 rows, go as they are; so do rows an arrow mesh also reads.
- A decoded offset stands at most a few f32 steps from the row's own (1.1e-5 Å on the 963,144-atom block), which moves
  edge pixels only: about 0.05 % of the picture's pixels there. The shapes are made again when a texture's rows go
  compact. The rows read back for WebGL are decoded on the page the same way (`expandCopies`), so both backends draw
  the same offsets. A splat never takes a group of copies.
- Bonds of a repeat are not laid out so (a copy's bonds join other sites in turn), and are sent as they are.

### The splat path *(coordinator's brief, 2026-10-22; behind a boot switch, off by default)*

- *(2026-11-29)* The shared engine's groups have a size bin of their own, on by default (`gpu/splat-engine.ts`,
  `md60.md` Behaviour): on a moving frame at one sample it splats their small atoms with one word a drawn pixel and
  computed shapes. It is off while this boot path is on, which keeps its four-sample emulation and stored shapes.

- `window.__CAVITAS_SPLAT__`, read once at boot (`gpu/splat.ts`): `true` splats at `SPLAT_RADIUS`, 1.25 device px;
  a positive number splats at that radius instead, for measuring; anything else, or nothing, leaves the path off and
  the frame is drawn as above.
- **Which meshes:** a group's opaque atoms that culling may leave out (`culled` in `backend.ts`: opaque, depth tested
  and written, colour written, not a stacked part), drawn plainly: no sectors, no border cut by the parts depth, no
  stencil mark or test (no guest or part edge, no contour), a marker profile of 0, no rim, not held in front, three's
  default depth function (less-equal), rows that name their sites. A frame splats only when every opaque mesh drawn
  before the first such one tests and writes depth with less-equal, so drawing the splats first changes the frame only
  where two depths are exactly equal; and never in a tile of a tiled picture, which is drawn by quads alone.
- **Which rows:** an atom the size rule draws whose drawn radius (grow included) is at or under the splat radius in
  device pixels at its depth, under either camera. It gets no quad and no culling test (`splats` in `gpu/shaders.ts`
  gives it radius 0 there). Larger atoms, every other mesh, bonds (those under the size rule stay hidden) and the
  coverage pass are as above.
- **What it draws:** what the atoms' quads would draw, sample by sample. Two compute passes visit, for each splatted
  atom, the pixels its quad reaches, the quad laid as `atomVertex` lays it with its corners on the rasterizer's vertex
  grid; at a pixel whose centre ray meets the sphere (solved as `atomFragment` solves it), each sample the quad covers
  keeps the nearest such depth, then the id of the atom at it (two atoms at exactly one depth: whichever swaps first).
  A classify pass lists the pixels whose samples hold more than one atom. The resolve, per splatted mesh, draws one
  triangle over the frame that shades every other pixel owned by one of its rows once, at the pixel's centre as that
  atom's fragment is (lighting floor and light, pigment and tint, fog band, veil, presence and opacity in alpha), into
  the samples the atom owns, with the same depth; and a point at each listed pixel, shaded sample by sample the same
  way. It is drawn into the frame's cleared targets before anything else, the triangle only for a mesh that splatted a
  row (an indirect draw the compute pass counts); everything else is then drawn over it, depth tested as usual: the
  splatted depths are in the pyramid. *(coordinator, 2026-10-23: "Resolve per pixel when all of a pixel's samples hold
  the same atom ... fall back to per sample only at silhouettes")*
- **Culling a splatted mesh** tests its quad rows alone *(coordinator, 2026-10-23: "Cull must not test splatted
  rows")*: the splat pass lists, each frame, the rows the size rule draws and the splat does not, and sizes the
  dispatch; the culling test, scan and scatter run over that list (`gpu/splat-cull.ts`), a row's verdict still a bit
  at its row, this frame's half cleared first. The kept rows are listed in the list's order, not in row order, which
  no picture depends on: the seeds and the fresh rows are drawn apart in any case.
- **The vertex grid** is measured once when the device starts: a one-row target of 256 columns, column j covered from
  j + 0.5 + j / 4096 on, counts how far an edge rounds onto the pixel centre. 16 steps a pixel on SwiftShader's
  Vulkan; D3D's rasterizers use 256. Without it, a dense frame differed in 3–6 % of its pixels by up to a sample's
  share.
- **Positions** are the shape pass's shapes, so a packed, played or curved frame is splatted where its quads would
  stand.
- **Memory:** one word a sample, `width × height × 4 × 4` bytes (39.7 MB at 2000 × 1240), one word a pixel for the
  listed pixels (9.9 MB there), four bytes a row of each splatted mesh for its quad rows (4.5 MB at 1.12 M rows), and
  48 bytes a splatted mesh, as `webGpuBytes().splat`.
- `webGpuTime` adds the passes `splat` (the compute passes, the classify included) and `resolve` (the resolve, with
  the clear of the targets that `seeds` or `drawn` made before), `splatted` (rows splatted), `mixed` (pixels resolved
  sample by sample) and `subpixels` (the grid measured).
- **Not built:** writing one word for the samples of a pixel the quad covers whole. On the 22,464-site sequence
  zoomed out, 37 % of the pixels a splatted atom visits are covered whole (12,072 of 32,865), and the nearest pass
  issues 86,227 `atomicMax` for about 94,000 sample visits: a word a pixel would halve those atomics, at a pass over
  every pixel to merge it into its samples and 9.9 MB more. Whether the atomics, rather than the fetch and the ray,
  are the laptop's cost is not measured.

### The points path *(decided under the user's delegation, 2026-10-23: "make decisions urself"; 30 fps at 10⁷)*

The demand and the threshold are in `full-view.md`. A scene of `POINTS_FROM_SITES` (2 × 10⁶) sites or more is drawn
from its document columns, and the WebGL scene (its groups, rows, meshes, bricks and position textures) is never
built for it (`viewer/points/`).

- **Chosen before anything is built.** The scene's rebuild asks `pointsRefusal(document, settings, …)` before the
  groups are made. Accepted, it builds a points scene: one mesh with no WebGL draw, its material the uniforms the
  viewer's hooks write (fog band, light, opacity), and the compact source below. `auto` asks for a WebGPU device for
  such a scene alone; `__CAVITAS_RENDERER__ = "webgl"` keeps today's path; `window.__CAVITAS_POINTS__`, read once at
  boot, `false` turns the path off and a number replaces the threshold, for measuring.
- **Refused by name, to today's path**: no WebGPU adapter; a viewer on a canvas its page shares (a split pane, an embedded viewer after the page's first); a sequence whose frames are not streamed
  and packed in the composer's worker (an embedded run); a cut plane on a played run; a repeat past one cell; a still
  scene's periodic context; guests, parts, copies, mixed sites; an outline or guest edge asked for; bonds of order two
  or more; more than 16 elements.
  Each reason is listed in `renderedBy().reason`.
- **A layer's values on the atoms** (`points/wgsl-values.ts`, `spec/engine/layers.md`): a pixel's word names an
  element, which cannot say which atom's colour it is, so the splat runs a second time and writes, beside each settled
  word, the slot that laid it; the resolve colours the pixel by that slot. Sizes and visibility are read by the splat,
  the quads, the sticks and the hiding grid. What light passes through is drawn as quads and sticks, blended over
  everything solid in the order of the sites. A scene with no values runs the passes above, unchanged.
- **The compact source** (`points/source.ts`), read from the columns without a record a site: the cell's sites at
  their own cartesians and, with `completeBondsAcrossFaces`, the atoms that complete the cross bonds (site plus its
  image's offset, each once); each element's radius and colour as `atomRows` gives them; the cross bonds as pairs
  of those slots.
- **On the card** (`points/build.ts`). The sites' f32 positions are written straight from the column, in pages of
  2²⁰ sites, with their element bytes; a count pass gives each 8 Å tile its sites, its counts are read back and
  summed on the page (4 bytes a tile), and a scatter pass writes the positions in tile order (12 bytes a site), the
  elements (1 byte) and each site's slot (4 bytes, for the sticks), after which the site-ordered copy is destroyed.
  No CPU copy of the positions is made: a `Float64Array` column is narrowed a page at a time.
- **A frame** (`points/frame.ts`): a classify pass lists the tiles whose box (grown by the largest radius) meets the
  frustum and stands on the near side of a cut plane; a points pass, one workgroup a listed tile, one lane an atom,
  splats each atom the size rule draws at `POINT_PX` or less into one word a pixel, `(20-bit depth << 12 | element
  << 8 | lit byte)` by `atomicMax`, lists each larger one for a quad (the list holds every site, so it never
  overflows), and lays each atom under the size rule as one coverage word at its centre pixel. Then, first in the
  frame's render pass, a triangle over the frame resolves the words: lit, pigment, fog band and veil as
  `atomFragment`, depth on WebGPU's own scale, written to every sample; the listed atoms are drawn as quads from the
  same buffers by an `atomFragment` of their own (four samples); everything else (the cell, the cut sheet, hulls)
  is drawn over them as today. Orthographic hits are solved in device pixels (`kernel=ortho` in the prototype);
  perspective ones by the ray through the pixel's centre.
- **Sticks** (`points/sticks.ts`): uploaded the first time a frame's stick radius reaches the size rule (8 bytes a
  bond, the stretched flag in the high bit of its first end); each frame lists those in view and draws them as one
  cylinder from centre to centre in the two ends' colours, grey past `stretchedBondThreshold`, at four samples.
- **Hidden atoms and sticks are not drawn** *(user, 2026-10-26: the bond problem, "with or without polyhedral there
  are both tricks", "S4: 6–16 % slower … solve this")*. In the frame's one compute pass, after the splat lists the
  quad atoms (`points/occlude.ts`, `points/wgsl-occlude.ts`): each listed atom vouches for the cells of a multi-level
  2 px grid over the target whose every pixel's every sample it writes, keeping per cell the farthest point of its
  front surface over the cell (orthographic exact; perspective bounded by c.z + sqrt(r² − h²) cos α − h sin α);
  one dispatch gathers the nearest bound per cell and the max pyramid; an atom is marked, and its quad collapses,
  when its nearest point is strictly behind every cell its quad can write; a stick is not listed when it is hidden
  the same way (centre cell first, then its box, then the cells within the cylinder's reach of its axis); a listed
  stick's fragment reads the cell under its pixel and is left before its ray is solved where the stick's nearest point
  is strictly behind it (the grid's bounds kept in two buffers used in turn, so a frame's sticks never hold up the next
  frame's pass). The atom
  that gives a cell its bound is never marked itself, so every picture equals the unculled one pixel for pixel; it is
  checked on 30 pictures (3 scenes × 2 projections × 5 paths) against the unculled build, with negative controls that
  must fail. Culling is always on wherever atoms are drawn as quads, exports included; there is no switch and no
  per-view choice.
- **Declined contacts** are not a refusal: their dashes are drawn by the frame layer as today, reading their sites
  from position textures of their own, one texel a site a dash touches, written before each draw from the frames
  the scene's textures hold (decoded from their packing where their floats are not written; `points/dashes.ts`).
  Read from the scene's textures, WebGPU mirrored every played frame whole as floats (162 MB a texture at 10.1 M
  sites) and dispatched its decode past 65,535 workgroups. *(decided under delegation, 2026-10-23: M4's first frame
  declines contacts, and the refusal sent it to the WebGL scene, which drew nothing on the laptop in ten minutes)*
  The auxiliary position allocation is bounded by the generated dash geometry, not by one whole frame of the
  run: let D be the number of unique endpoint and optional guide sites referenced by its rows, W = min(2048,
  max(1, D)), and H = ceil(max(1, D) / W). At most four compact RGBA32F frames occupy 4 × 16 × W × H bytes,
  including row padding and retained spare buffers (at most two spares, within those four slots). An interior
  Catmull-Rom phase can read all four; an endpoint reads one. `positions` counts these auxiliary buffers;
  `pointFrames` counts the run's separate packed ring. A compact subset across four frames may exceed the bytes
  of one whole run frame without mirroring that run. Checks must also establish that the dash materials and actual
  GPU draw bindings use their own compact textures and never the run's textures. Force an interior phase with all
  four weights nonzero rather than relying on playback speed to reach it. *(user, 2026-10-23: real-GPU points-MD
  check)*
- **Memory.** The page keeps the document's columns (the f32 page columns stay `Float32Array`, `scene-document.md`);
  the card holds the drawing buffers: `window.cavitas.webGpuBytes()` lists `points` (positions, elements, slots,
  tiles), `pointFrame` (the two words a pixel and the lists) and `sticks`. Nothing is uploaded twice and nothing on
  the page outlives the upload but the columns.
- **Transitions.** A zoom draws more atoms as quads from the same buffers; an export draws the same buffers at its
  own size, always tile by tile, at most `POINTS_TILE` (512) device pixels a side, so a draw lists only the atoms and
  sticks of its tile's frustum and the frame's buffers are about 10 MB whatever the still's size (S4 at a 2× density
  zoomed in, drawn whole, crashed headless Chromium); a lost device asks for a new one and uploads the columns again. None of
  them builds the WebGL scene.
- **Compared like for like.** `window.__CAVITAS_SAMPLES__ = 1`, read once at boot, draws today's WebGPU path at one
  sample a pixel with nothing culled, for checks only: `scripts/points-pictures.mjs` compares the points path with it,
  so what differs is the points' arithmetic, not antialiasing.
- **A played run** *(coordinator's brief, 2026-10-23: "smooth MD is part of the prototype")* plays through the
  points path when it is streamed and composed in a worker. Its playback is cavitas's own, unchanged: the composer
  packs each frame at eight bytes a site (six of integers in the groups' order, 32 bytes a tile), the clock, its
  deadlines and the Catmull-Rom weights choose the four frames a picture weighs, and the scene's material holds their
  position textures and weights as every material does (`points/scene.ts`). `points/frames.ts` keeps those frames on
  the card as packed, in a ring of four, each sent once when a picture first reads it, never over a frame the picture
  reads; a point is decoded from them by `gpu/unpack.ts`'s arithmetic and weighed as the curve weighs four frames
  (`placeOf` in `points/wgsl.ts`), through a motion map of eight bytes a point (its place in the groups' order and its
  tile). The card holds at most four frames: about 245 MB at 10.1 M sites, with 80 MB of motion map. Its points are
  its sites, once each, where each frame puts them: no site is placed in another image of the box and no atom added to
  complete a bond across a face, and the cell's bonds are its sticks. While a run plays, every tile is listed and each
  atom is tested against the frustum where the frame puts it, as an atom may have left its tile's box. An export of a
  played frame draws the packed frames, never their floats (`keepPacked`, `gl/packed-textures.ts`): within half a
  65535th of a tile's span of the floats, 0.084 mÅ on M2. *(decided under the user's delegation, 2026-10-23)* On the
  page the frames stay the composer's buffers (6 bytes a site and 32 a tile, no floats; a reader on the CPU decodes
  its own); that cost is the stream's (`frame-composer.md`), not this path's.
- **Picking** reads the columns, and a played run's frame on screen: the site nearest the pointer, in front, among those whose projected disc it touches.
- **The volume layer** (`rendering/volume-transparency.md`) is not an imposter: a frame that shows it is drawn by WebGL. A points scene draws no volume layer. *(2026-10-29)*

## Status

- **The points path, as built so far** (branch `points-path`, 2026-10-23):
  - S2 forced onto the path (`__CAVITAS_POINTS__ = 1`): a lost device is drawn again on a new one (`restarts` 1)
    with no WebGL scene built.
  - The S4 export crash: a 2000 × 1240 still of the zoomed-in S4 was drawn whole, every atom of the view a quad and
    every bond a stick at that density, in single draws; stills are now tiled at 512 px (not yet run again).
  - Pictures at S2 against today's WebGPU path (both with `__CAVITAS_COVERAGE__ = false`, four samples there): where
    atoms are quads (zoomed 0.15) the mean channel difference is 0.9 levels, 1.4 % of pixels over 8 levels, interior
    errors 0, largest error component 4 px; where atoms are one or two pixels (fitted, close, turn) nearly every
    covered pixel differs, by up to 117 levels, because the points path draws them at one sample and today's path
    antialiases them at four. Against the one-sample reference (`__CAVITAS_SAMPLES__`) the comparison is not yet run;
    read against `atomFragment`, the resolve's light, floor, pigment, fog depth, veil and depth scale agree, and the
    light is kept to 8 bits (at most half a level).
- `auto` does not turn the splat path on.
- The splat path against the plain path, M2 at frame 5: 16 of 2,480,000 pixels differ, by at most 61 levels; the
  splat arm's culled picture is its whole one.

## Where it lives

- `web/src/viewer/gpu/`; the splat path in `gpu/splat.ts` and `gpu/splat-shaders.ts`.

## Checks

- `web/scripts/frames.test.mjs`: sixty exported views in sixty same-origin frames draw through one WebGPU device (and
  one WebGL context for the page), or all through WebGL with `CAVITAS_NOGPU=1` or `CAVITAS_BACKEND=webgl`.

- `web/scripts/gpu-rows.test.mjs`: after WebGPU frames no group's rows are held on the page; a tiled picture equals
  the whole picture to the pixel and leaves the rows on the card; a refused frame and the frame after a lost device are
  each the WebGL page's to the pixel.
- `web/scripts/uniform-vector.test.ts`: every form a vector uniform is held in, and the error that names one.
- `web/scripts/gpu-parity.mjs`: culled against unculled WebGPU frames, 0 pixels differ (a difference fails it);
  WebGPU against WebGL on the same scene, within the noise of two rasterizers, and coverage differing on at most 1 %
  of the picture (more fails it).
  Headless Chromium presents WebGPU only with `--use-angle=swiftshader --enable-features=Vulkan
  --use-vulkan=swiftshader --use-webgpu-adapter=swiftshader`; without them the first present loses every context.
- `web/scripts/gpu-splat.mjs`: the splat page against today's WebGPU page, both cameras, fitted, turned, zoomed out
  and (a sequence) frame 1 and halfway to frame 2; its culled picture against its whole one must be 0 pixels, and the
  two pages may differ in at most 0.1 % of the picture (2026-10-22, SwiftShader, 1/16 px grid: the 107-site
  fixture at 240 × 180 and 720 × 540, 0 pixels orthographic and perspective; 22,464 sites, 8 frames, at 240 × 180,
  0 pixels on every orthographic view, at most 7 of 43,200 (by at most 54) under perspective; culled against whole
  0 everywhere).
- Timing on a real GPU through `frame-bench.mjs` with `bundle@webgl`, `bundle@webgpu` and `bundle@webgpu-whole`,
  WebGPU frames timed by `window.cavitas.webGpuTime`.
