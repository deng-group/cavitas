# Rendering: WebGL contexts

## Demand

- **A split is one object: one WebGL context for all its panes**, served or in a
  notebook, so every linked pane is drawn in the same frame. *(user, 2026-09-29)*
- A notebook of many viewers never goes dark or flashes. The user saw a notebook
  of about 20 outputs lag under Run All, and a 6-pane split flash black and
  white while rotating. *(user, 2026-09-29)*
- **Many viewers in same-origin frames of one page all draw at once and the host stays smooth.** A board of 60 exported
  views, each in its own frame, left 44 of them blank and the host dropping frames. *(user, 2026-11-27: "optimize it
  so that at full warm up it can be smooth"; "cavitas should use a shared code base. if cavitas cannot do it, ask a
  subagent to fix cavitas")*

- **While WebGPU draws, WebGL is off completely.** *(user, 2026-12-27: "when its on webgpu then turn off webgl completely")*
- **A structure of 200 atoms takes less than 200 MB**, and as little as it can. *(user, 2026-12-27: "I need it below 200 mb for 200 atoms"; "try cut as much as possible")*

## Behaviour

- **A lone viewer WebGPU draws holds no WebGL context** (`Renderer.onDemand`, `viewer/gl/renderer.ts`). Its canvas is only
  what it is laid out and pointed at by. The first frame or picture WebGPU cannot draw opens a context on a canvas laid
  over it, and the next frame WebGPU draws gives it back, canvas and all. While rows are on their way to the card the
  picture before stays; WebGL does not stand in. `renderedBy()` says "none" for a frame nothing drew.
- **A view at rest holds no more than its picture** (`viewer/gpu/drawer-rest.ts`): 3 s after its last frame it gives back
  the frame's targets, the regions' and effects' layers and the canvas's spare textures; the next frame makes them again.
  A quick scene is drawn once more for the canvas to let go of its spares; one with a density, far cells or a points
  scene is not. That frame is drawn 0.4 s after the last, while the card's driver still holds what a frame takes: drawn at
  3 s, a million atoms took 200 MB again for a second (2026-12-27, Apple M1). A large standing scene's positions go too, and
  are sent again from the scene's column by the next frame, which then comes about 18 ms later (50 ms for 32 at a million
  atoms). What was destroyed is freed at a submission that holds some work; an empty one left it in most runs.
- **What a scene sends the card goes 2 MB at a time** where the frame may wait for it (`patient`, a lone viewer): the browser
  keeps the shared memory of its largest burst for the life of the page, 36 MB in the two processes at a million atoms
  (`gpu/drawer-resources.ts` `send`). A picture that cannot wait has the rest sent at once (`sendNow`).
- **The page holds each thing about an atom once** (2026-12-27: "keep pushing for cavitas memory reduction ... do not
  damage fps"). What is kept is the scene's own columns; what repeats them is read from them or made when it is asked for:
  - A standing scene's position texture is read from the scene's coordinates (`Positions.stand`, `gl/packed-textures.ts`
    `markColumn`): WebGPU's mirror is sent from the column a page at a time, and floats are made only for WebGL or a frame
    written by hand.
  - A group's atoms past 200,000 are a site and a kind each (`viewer/compact-entries.ts`), its bonds the numbers of the
    scene's bonds and the ends that differ from them (`viewer/compact-sticks.ts` `settleSticks`).
  - What only WebGL's plan or an exact depth reads of the rows, which brick each is in and the atoms' columns in brick order,
    is made when first read (`gl/detail-context.ts` `RowColumns`). So is the coverage pass's list, for whichever card it is
    sent to (`gl/instances.ts` `coverageRows`).
  - A file opened by `cavitas/io` lets its pages go once the scene is mounted; one asked for again is cut from the
    scene's column (`core/pieces.ts` `pageOf`).
  - The packages' scripts are plain ASCII without comments or spare whitespace (`scripts/build-packages.mjs`): the browser
    holds a script's text while the page lives, at two bytes a letter if one letter is past ASCII.
- **Shaders and pipelines are made when a scene first draws with them** (`viewer/gpu/drawer-setup.ts` `moduleLater`,
  `compute`), and the smaller frames' only for a scene the frame-cost governor may draw smaller (`viewer/gpu/backend.ts`
  `WARM_FROM_MS`).

- **One context per split page** (`viewer/gl/shared.ts`). The shell holds a
  canvas behind the panes. Each pane is drawn into its own rectangle of it, in
  the page's one animation frame. The page learns one budget and shares it
  among the panes drawn.
- **A pane is drawn as densely as a lone viewer of its size** (`density` in `viewer/gl/shared.ts`): the page's canvas
  takes the ratio `drawingRatio` gives its largest pane on screen, which is the host's density when a host sets one
  (`setHostDensity`), else the device's, at most 2 and 1.5 for a pane under half the screen, lowered where the
  browser's buffer will not hold the canvas (`sizeWithinBuffer`). The page refits and redraws every pane when the
  host's density changes. A pane drawn by WebGPU sizes its canvas from the same ratio (`spec/rendering/webgpu.md`).
- **Embedded viewers hold at most two contexts a page** (`library/pool.ts`). The first mount of a document draws on a
  canvas and a context of its own, as a viewer on its own page does, so it draws whatever a lone viewer draws, the
  points path included (`webgpu.md`). Mounts made while it lives share one other canvas, off the page, and each copies
  its own rectangle into the canvas of its host. A mount keeps the canvas it opened on: when the first is disposed the
  others stay where they are, and the next one made takes the free place. The shared canvas goes with its last mount.
  An embedded split keeps the one context every split has.
- **An embedded viewer keeps its context out of sight**: `ready` resolves and a picture is given for one below the
  fold. One the browser takes away is asked for again as any other is.
- **A closed viewer never asks for its context back**: the browser reports the loss only after the viewer has gone.
- **Served and notebook pages take one path.** Every pane runs in the split's
  own document, so it attaches to the page's `SharedCanvas` (keyed by the
  pane's `Runtime`) and hands it its own objects; nothing is copied or sent.
  A pane makes no context, in a notebook as on a served page.
- **Frames of one page share one context** (`viewer/gl/frames.ts`). A page in a frame whose top window is of the same
  origin does not make a context: the top window holds one canvas and one context (a plain record on `window.top`,
  never a frame's closures, so it outlives any frame), and each frame keeps its own three.js `WebGLRenderer` bound to
  it. The context handed to three is a wrapper: a call made while another frame last used the context first runs
  `renderer.resetState()` (every renderer caches the GL state it believes is set). Setting a render target makes
  that claim before the target is noted, so a picture drawn after another frame's lands in its target. Every GL object
  the frame creates is tracked so `pagehide` (or the page canvas's disposal) deletes them. The frame's `SharedCanvas` draws each
  pane into the corner of the shared buffer, as it does into its own, and copies that pane's rectangle into the
  frame's own canvas in the same task; a 2D canvas keeps what it was given, so the shared buffer need not. The
  buffer grows to the largest frame, shrinks back once it holds more than twice the pixels the largest frame needs (a
  board zoomed out again after asking its frames for denser canvases, `spec/library/static-export.md`), and is
  released with the last one. A frame draws in one animation frame of the
  top window, which runs every frame's due draws (`schedule`), so sixty frames are not sixty loops. A context lost
  once is asked for once (250 ms later, by the first frame to see it) and every frame's restored handlers then draw
  again. A page opened on its own, a frame of another origin (a notebook's sandbox) and a split in one document keep
  today's behaviour: their own context.
  Every mount in such a frame shares the frame's canvas and none has one of its own; the frames' one context is beside
  the two the page's own mounts may hold.
- Refinement and exact pictures (`Renderer.snapshot`, a promise) are the page's
  for every pane. A pane's picture larger than its rectangle is drawn by the page's renderer into a target of its own,
  tile by tile (`Renderer.tiledPicture`, `spec/figure/picture.md`): neither the page's canvas nor the pane's element
  changes size. Anything that reads a pane's picture goes through
  `Viewer.pngURI`, which draws into a target of its own.
- **A viewer with a context of its own holds it only while it is on screen**, unless a page embeds it
  (`viewer/gl/visibility.ts`). Out of sight for 3 s, or opened out of sight, it
  gives the context back and leaves its last picture as the canvas background
  until it is back and has drawn. A context that comes back while the viewer is
  out of sight is given away again.
- **A context the browser takes away is asked for again** (`holdWhileSeen` in
  `viewer/gl/visibility.ts`): at once if the viewer is on screen, when next seen
  if not. The browser never hands an evicted context back by itself, even once
  slots free. Asking takes the oldest context, which is a viewer out of sight.
  Asked again within 3 s, it waits out the rest, so two viewers on screen past
  the cap take turns. *(from code)*
- Anything that reads a viewer's picture checks `Viewer.lost` first.

## Never

- **A context per pane.** Chromium keeps 16 live contexts per process and takes
  the oldest away for the seventeenth, never to return it. A notebook of three
  6-pane splits left every viewer at its top dark.
- **Reading the pane's own `<canvas>`.** In a split it is only what the pane is
  laid out and pointed at by.

## Status

- A split's page, and frames of one page that share a context, still hold their one WebGL context while WebGPU draws the
  panes (2026-12-27).

- A notebook split opened grey with its chrome standing on any screen scaled
  past 100% (Windows at 125–200%), until a resize. Attaching a pane changed the
  canvas density and redrew every pane at once, the attaching pane's mirror
  threw before it existed, and its first frame, the whole scene, was lost
  (fixed 2026-09-30, `grey.test.mjs` at 1x and 2x). The mirror is gone since
  2026-10-01; the check stays.
- Before 2026-11-27 sixty same-origin frames made sixty contexts and 44 stayed blank for good (`frames.test.mjs`).
- A context another open notebook's viewers took was never asked back (fixed
  2026-09-30, `grey.test.mjs`).
- A dark-background shared-canvas split once showed nothing (a colour-scheme
  mismatch between the pane's ground and its frame, fixed `9436a5e`).
- Until 2026-10-01 a notebook pane was a sandboxed iframe with an origin of its
  own, which sent its scene to the page as data for the page to draw a copy
  (`gl/remote.ts`, `gl/wire.ts`, `gl/mirror.ts`, about 2,200 lines). One realm
  per split removed the reason and the code.

## Checks

- `web/scripts/embed-picture.check.mjs`: one, two and three mounts hold one, two and two contexts, through disposing
  the first while others live and mounting again, and none once all are gone; mounts in same-origin frames share the
  page's one; the first mount takes the points path and a later one is refused it by name; and every embedded picture's
  size (`spec/figure/picture.md`). `web/scripts/library-pool.test.ts` holds the same rule without a browser.
- `web/scripts/frames.test.mjs`: sixty exported views in sixty same-origin frames of one page: every viewer draws, one
  context in all and none lost, every frame holds the shared context, frames that go leave it, no page errors.
  `CAVITAS_FRAMES` sets the count, `CAVITAS_BACKEND` the backend.

- `web/scripts/notebook-split.test.mjs`: one context, no pane contexts,
  exports pixel-identical to a served split, both panes drawn in the same split
  frame, refinement exact at rest. It compares a notebook pane with a served one
  pixel for pixel.
- `web/scripts/many.test.mjs`: no evictions; live contexts settle to the viewers
  on screen.
- `web/scripts/grey.test.mjs`: at 1x and 2x a notebook split draws its atoms,
  and draws them again after the browser takes its context.
- `web/scripts/refine.test.mjs` notices when refinement does not slice in whole
  rows.
- `web/scripts/context.test.mjs`: a lone viewer on screen whose context the
  browser takes asks for it back at once, and draws its scene again without
  being asked. Until 2026-09-30 it still expected the canvas to stand blank
  until the page restored the context itself, the behaviour `bfd77b4`
  replaced, and failed on every run since.
