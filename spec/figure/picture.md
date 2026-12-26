# Figure: one picture

## Demand

- No buttons in pictures; the title stays, in the existing title component's
  style, moved left into the place the expand button leaves. The live viewer
  keeps its buttons. *(user, 2026-09-30: "No buttons wanted"; "It can have
  title, and the title can use the existing title component as it has been
  optimised for style, just remove the left panel button and readjust title
  position (eg move left)"; "Pictures only")*
- Full control of how big one picture is and how it is laid out. *(user,
  2026-09-30)*
- Very simple and easy to learn: keep every feature, make the function
  interface simpler. *(user, 2026-09-30)*
- Capture speed: Python control of the parameters that trade speed for
  quality, and a way to check both; no panel control. *(user, 2026-10-03:
  "mention speed in the plan as well, I will see what I can do"; "No GUI needed
  but add python control. control means functional param end point and
  quality, speed checking")*
- A picture's page has no animation: it is not an interface. *(user,
  2026-10-08: "for screenshot there should be no animation as its not UI
  anyway")*
- Image export ideally under a second. *(user, 2026-10-08: "ideally image
  export should be < 1s")*
- A still for a printed slide must have the requested pixel count even when the
  browser cannot hold one drawing buffer that large. *(user, 2026-10-17: "the
  dpi of image seems to be poor 400 dpi pls"; "[...] fix these now")*
- One call must frame the drawn structure, cell outline and repeats inside a
  fixed box with a chosen margin, centred and complete. The axis display stays
  at the bottom-left at its size in CSS pixels as density rises. *(user,
  2026-10-17: "[...] fix these now", referring to the guessed zoom,
  manual crop and resized axis display for a 445 x 370 pt slide slot)*

- One physical scale for every picture, whatever the figure's size or the
  structure, so panels laid out side by side compare. *(user, 2026-12-10: "we
  support fixed unit cell size disregarding figure size, for easy scientific
  plot formatting")*

## Behaviour

- Every picture — the panel's Save PNG, `window.cavitas.capture`,
  `save_trace`, `save_frames`, `save_movie` — is composed by `capturePng`
  (`web/src/viewer/screenshot.ts`): the GL canvas, then the axis display, then
  the title. Nothing else of the page is ever drawn, so no button can reach a
  picture. `save_movie` no longer screenshots the element.
- A headless capture waits on `window.cavitas.settled()`, not a fixed pause:
  it resolves once the viewer is framed, its programs compiled, the last draw
  whole, a density's march finished (`rendering/full-view.md`, "A resting density marched in bands") and nothing drawn
  for 4 frames and 200 ms (at most 10 s). *(from code,
  2026-10-01, for "check why image rendering takes so long")*
  `web/scripts/settled.test.mjs` checks the picture then equals the one 2.5 s
  later.
- A camera set from code before the scene is framed (`window.cavitas.setCamera`, an agent's `view.set`, a library's `set`)
  is kept and carried out by the framing, before the first draw (`asked`, `web/src/state/camera.ts`); it used to be lost,
  so the first picture depended on which came first.
- A picture of a streamed run's frame waits until the frame is exact, and is
  refused by name after 120 s (`spec/rendering/trajectories.md`).
  *(2026-10-21)*
- A Python picture opens its page at the picture's own density (the device
  scale is `scale`) and captures at scale 1, so the canvas is never enlarged
  and put back for each still; the controls come off and steps are set to
  `cut` before the one opening `settled()`. *(from code, 2026-10-02, for "make
  image export faster")*
- A still draws the scene once: `picture()` draws exactly and reads back in
  one task, with no frame drawn and waited on first. A transparent still is
  one draw over a clear ground, not two over black and white solved for alpha:
  three blends alpha as surface over surface, and the fog and veils take colour
  towards the scene's background setting whatever the ground, so the two agree
  to one level in 255 (a slide picture with cavity markers at half opacity,
  part borders, fog on and off; identical on `Al_0co2-1`). *(from code,
  2026-10-08)*
- Every Python picture opens its page bare (`panelOpen`, `showPanelToggle`,
  `showChrome` false, `transition` cut) and under a reduced-motion preference,
  so no step morphs, no atom fades and no marker grows in; the driver then
  waits for `window.cavitas.ready()` (framed, compiled, face loaded), not for
  the panel to leave and the picture to stop changing. A picture itself waits
  for the graphics card to answer and to hold the rows it is drawn from, so the first one is drawn by the renderer that
  draws every later one. A page opened with its
  panel still waits on `settled()`. *(2026-10-08)*
- A still can be drawn at a `density` of its own, the page having opened at
  one; `part` takes the scene without the axis display or the display alone
  (no scene drawn); a legend alone never resizes the canvas. *(from code,
  2026-10-08)*
- `cavitas.stills` keeps one page open for several pictures: `cell_box()`
  (the lattice box projected, nothing drawn), `marks()` (arrows and text laid
  over the document's own, read only when a picture inks them), `still()`,
  `painted()`, `set()`, `step()`, `gpu`. *(from code, 2026-10-08)*
- `antialias=False` on `View` and `save_frames` (scene document `antialias`,
  read when the viewer starts) draws with no multisampling, with WebGL and with WebGPU, and only edge pixels change,
  0.01 % of them. It holds for that viewer alone: another viewer of the page keeps its own, though the two share a
  WebGPU device. A viewer that WebGL draws into a canvas its page shares, as a split's panes, keeps that canvas's
  antialiasing.
- `cavitas.check_capture(target, variants=...)` takes one frame once per
  variant, each on a page of its own, and returns a row per variant: seconds
  for the document, the page, the step and the still, the picture's size, and
  how far its pixels (laid over the scene's background) are from the first
  variant's. The default variants are the reference, `antialias=False` and
  `transparent=False`.
- A step between frames is a cut, waited on for the frame's coordinates and
  two animation frames, never the 600 ms morph: a fixed 120 ms after a morphing
  step had caught every frame after the first part way there (ten copies of
  one structure differed from the first by 960 to 2,898 pixels; now by none).
  *(from code, 2026-10-02)*
- A set kept as one document per member (a band handed its cavities, members
  that do not correspond) has no playhead: `stills(frame=k)` and `step(k)`
  open member k and wait for the page to settle. Moving the playhead left
  every picture on member 0 while the arrows were planned on frame k.
  *(from code, 2026-10-08)*
- A list of one structure is that structure: `View([s])` draws `s`.
  *(from code, 2026-10-08)*
- A set handed a cavity list (`View(frames, cavities=[...])`) draws that list
  in every member; only `cavities=True` searches each member. A band frame's
  text, markers and colours then name the cavities its caller found and
  labelled, whichever member is on screen. *(from code, 2026-10-08)*
- A still stays pixels from the draw to the caption and is encoded as a
  PNG once (`viewer.picture()`), not written and read back between every step.
  One Chromium serves a Python process, one per thread. Every picture of frame 0 and every
  `save_trace` is pixel-identical to before. *(from code, 2026-10-02)*
- The title is set in `TITLE_TYPE` (`lib/title-type.ts`, the same numbers the
  on-screen `TitleField` uses), in the page's face and `--color-ink`, with its
  left edge at the corner inset plus the title's own padding — where the row of
  corner buttons would begin. A cropped picture sets it in a band above, level
  with the crop's margin. `showTitle` off leaves it out.
- **A scene with no title shows no title** *(user, 2026-12-02: "edit cavitas so that when there is no title, it just dont display the title instead of having Untitled scene")*: no placeholder words, no empty frosted bar and no space kept for one, in the live viewer, the notebook widget, a static export and a still alike; the Scene tab's Title field is empty with no placeholder, and typing there brings the caption back. A title given (`title=`, a file's name, a typed one) shows as before. The page served at a session's port lists an untitled scene as "Cavitas scene", a link needing words; the browser tab stays "Cavitas" and the notebook frame's accessible name stays "Cavitas viewer".
- `margin` (the `imageMargin` setting, default 8 px) is the air a cropped
  picture keeps, in the browser crop and in Python's trim alike.
- `size`: `(1280, 960)` pixels of canvas, or `"85mm"` / `("85mm", "60mm")` with
  `dpi=`, which renders large enough and resamples the written file to exactly
  that printed width, with the dpi recorded in the PNG. `width=`/`height=` still
  work and warn.
- A picture made from Python draws the structure at half the fitted size
  (`camera_zoom=0.5`, `PICTURE_ZOOM`) unless the call gives a zoom, so the title
  and the axis display keep their size against it *(user, 2026-09-30)*. The
  panel's Save PNG keeps the camera on screen.
- **`length_scale` fixes the scale** *(2026-12-10)*: `"2mm"`, `"0.2cm"`, `"0.08in"`
  or `"5.7pt"` is the printed length of one ångström at `dpi=` (refused without
  one), and a number or `"40px"` is canvas pixels; anything else is refused with
  those spellings (`figure.py` `pixels_per_angstrom`). The page takes it as the
  opening camera's `scale`, CSS pixels to the ångström, and sets the depth to
  `height / (scale * 2 * tan(FOV / 2))` from the canvas's CSS height in place of
  the fitted framing's zoom (`camera-math.ts` `distanceForScale`, the inverse of
  `worldPerPixel`; `covers.py` `distance_for_scale` for `cavitas.covering`). It
  replaces `camera_zoom` and `PICTURE_ZOOM`; both given is refused. An
  orthographic picture holds the scale at every depth, a perspective one at the
  rotation centre. A paper unit is converted at the picture's density
  (`scale`), and the file is the canvas as drawn: never resampled, its dpi
  recorded; a size in millimetres is the canvas at `dpi / scale`. A cropped
  picture with no `size` opens a square canvas `1.5 x` the diameter of the
  sphere `Fit All` frames (`framed_sphere`), at least 480 px, and is then cut to
  what was drawn, so its size follows the structure; `save_frames` warns when
  what it drew reaches the canvas's edge. `View` and `stills` take canvas
  pixels only (a page on screen has no printed size); a picture call given a
  built `View` lays its own scale over the view's camera, dropping its zoom.
  `save_movie` takes canvas pixels.
- A cropped picture is cut to the drawn structure plus the axis display, which
  stands beside the structure at the corner asked for (outside it), not in a
  corner of the canvas the crop throws away.
- **The opening framing (`Fit All`) is the drawn cells alone**: centred on them, the sphere through their farthest corner filling the canvas, with `Central` framing the central cell. Atoms, the copies drawn past a face, cavity markers and shapes never move it, so equal cells open at one size and in one place in every pane and every picture. A scene with residues ([Bio](bio.md)) is framed about its atoms instead, since a chain seldom lies in its cell *(user, 2026-11-10: "the display always depend on unit cell and unit cell only (size, relative position, etc)")*. `cellFit` in `web/src/viewer/fit-scene.ts`; `home_view` in `cavitas/studio/covers.py` is the same rule.
- A still keeps the camera it was given: after the chrome is taken off, the
  scene is framed again for the bare canvas and the angles, offset and zoom are
  put back on that framing (`handle.fit(false, true)`), two animation frames
  later so the panel has left the page first.
- `Stills.still(fill=True)` uses the existing uncropped box and `margin` to
  frame the scene's painted extent. It fits the limiting axis to the available
  box, centres the painted extent, and leaves every side within the margin.
  The scene is rasterised at the requested density; the axis display is added
  afterwards at its CSS-pixel size in the picture corner. The returned PNG is
  exactly `size[0] * density` by `size[1] * density` pixels (integer dimensions),
  or the call raises. A requested image beyond one browser drawing buffer is
  drawn in matching camera tiles and stitched without resampling.
- **An embedded viewer and a split's pane give a picture of any size asked.** At scale 1 it is the pane as drawn, at the
  density its page draws it; any other size, or another `density`, is drawn in tiles of at most 2,048 px a side, all
  under one projection of the whole picture, with WebGL and with WebGPU. The host's element keeps its size throughout.
- WebGL draws every tile of a still in one drawing buffer, the size of a whole
  tile, and sets size and density back together afterwards. Restoring the
  density alone had resized the canvas at the last tile's size first: a
  3000 x 2000 still in one tile on a density-2 page allocated a 6000 x 4000
  buffer. Every picture is byte-identical.
  *(from code, 2026-10-20)*
- **Cavity regions and channels are marched at a picture's full resolution**, whole or tiled
  (`rendering/surface-resolve.md`); only the screen marches them at half.
- **The density layer** is in a picture as it is on screen: the same prepared geometry, seed and blending, tiled stills included (`rendering/volume-transparency.md`). *(2026-10-29)*
- **What is sized in CSS pixels grows with the picture**: a density cloud's dots, the cavity regions' outline, the
  cavities' badges and the cap on the scene contour's width are as large against the structure in a picture as on the
  page, whether it is enlarged (`scale`), denser (`density`), drawn in tiles or a pane's, with WebGL and with WebGPU.
  Their size is read from the picture's height against the page's own (`cssHeight` of the camera, `Viewer.height`),
  never from the canvas enlarged for the capture.
- **The cell's hairlines are one device pixel** in every picture and on every screen, whatever the renderer and the
  card; `cell_width` draws bars of a width in angstrom instead.

## Never

- Screenshotting the page or the element for a figure: that is how the buttons
  got into the first pictures shown.

## Where it lives

`web/src/viewer/screenshot.ts`, `web/src/lib/title-type.ts`, `web/src/panels/TitleField.tsx`,
`web/src/lib/automation.ts` (`setChrome`, `capture`, `ready`, `cellBox`,
`setMarks`, `gpu`), `cavitas/studio/figure.py` (`size`, `dpi`, `margin`),
`cavitas/studio/movie.py`, `cavitas/studio/still_page.py`, `cavitas/studio/trace.py`.

## Checks

`web/scripts/figure.test.ts`, `tests/test_figure.py`, `tests/test_still_page.py`, `web/scripts/tiles.test.ts`;
`web/scripts/embed-picture.check.mjs`: embedded viewers 900 and 1,100 px wide and a split's panes, at 1x, 2x and 4x, at
screen density 1 and 2, with WebGL alone and with WebGPU: the exact size, the scene as on screen, and whatever
the tile size the same pixels to one level, but for one in a million at an atom's edge.
`web/scripts/antialias.check.mjs`: with each renderer, a viewer opened without antialiasing has edges of one sample and
changes edge pixels alone, and of two viewers on one page each keeps its own while the other draws.
`web/scripts/picture-sizes.check.mjs`: a cloud's dots, a region's outline, cavity badges and the contour cover the same
share of a picture of 2x and 4x the page's pixels, tiled and whole, by `scale` and by `density`, with each renderer.
`web/scripts/tiled-pictures.check.mjs`: a tiled picture is the whole one with each renderer, with the cell's hairlines,
the contour, ambient occlusion, cavity regions and channels, whatever the tile size, to one level, but for at most 8 pixels that round
otherwise at an atom's or a hairline's edge and, where WebGL marches regions, 0.05 % of the picture.
`web/scripts/kept-images.check.mjs`: a layer's field surface, opaque and seen through, a density as surfaces, contours and
dots, cavity regions, channels and badges, a layer's text, key and ribbons, translucent polyhedra, the contour and ambient
occlusion, with each renderer on a canvas of its own and on a shared one: after a camera set from code, a jump of frames, a
layer set again on a later frame and a run played and stopped, the screen is already what drawing it again gives; a picture
at 1x, at 2x, by density and in tiles leaves the screen as it was and shows what the screen does. What is drawn in one colour
(field surfaces, the density, ribbons, atom colours, text) is also watched on screenshots taken while a run plays, its cell
fixed and changing, from an array, a function and a slow function, at 12 and 60 frames a second, with and without steps
between frames, and in the frames right after a jump, a camera set from code and a picture: it is never missing.
Every layer is set again over itself in other sizes and settings (a field's grid larger, smaller, of unequal sides and of the
same count turned, opaque and seen through, in doubles, a frame each, in another cell; colours of all atoms and of five;
meshes, tubes, spheres, arrows and labels of other counts), and a run steps between densities of other grids and levels: each
is what it is set afresh, whatever was there. An atom and the surface that follows it, a step of the grid a frame, stand on
the same frame in every screenshot of a run played at 12 and 60 frames a second on a free and on a busy page.
On screen WebGPU's regions and channels are allowed what half and full resolution differ by along their lines
(`rendering/surface-resolve.md`), 0.3 % of the picture; at full resolution they are compared without it.
