# Library: a small embed

## Demand

- Make cavitas export the interactive viewer *(user, 2026-11-12)*, placed inside a claude.ai Whiteboard board, whose working embeds hold about 16,000 characters each, run sealed with no network, and are cut off past that size, script and all.
- "if its published, can it does it (ie so that a big part can be like a component imported)" *(user, 2026-11-12)*: answered no. A sealed embed reaches no CDN, no other artifact and no iframe, so a published package cannot be imported into it; everything it draws with travels inside the fragment.
- What counts as done *(user's request as relayed by another session, 2026-11-12)*: one cavitas call writes one HTML fragment under 16,000 characters, with no network, that shows a structure to rotate and zoom with the mouse, with element colours, bonds, and the parts' borders.

- The embed is one of cavitas's exports, as HTML, and what goes into it is chosen per export, because its length is limited: "design it so that cavitas has this export as html, with in future we can select which feature to export into the html since there is length limitation. like if it need to be exported then it should be dynamically exported" *(user, 2026-11-12; the design below was put to the user and approved with "go")*.

This is the one place cavitas draws with a second renderer. `static-export.md`'s "no second rendering implementation" holds for every export that carries the viewer; the full player is 3 MB and cannot fit a 16,000-character embed.

## Behaviour

### Features, chosen per export

- The page is a core and the features an export takes. Each feature is a TypeScript module in `web/src/embed/features/`, built on its own, minified, into `cavitas/studio/assets/embed/<name>.js`; `build-embed.mjs` writes `manifest.json` beside them with each feature's characters, what it needs and when `"auto"` takes it. Python reads the manifest at export time and needs no Node.
- `View.embed(path=None, *, features="auto", exclude=(), limit=16000)` and `View.embed_parts(*, features="auto", exclude=(), limit=16000)`. `features` is `"auto"` or a list of names (the core is always in); `exclude` removes names from either. `cavitas.embed_features()` returns the manifest as rows: name, characters, needs, when auto takes it. The command line is `cavitas embed STRUCTURE OUT [--features ...] [--exclude ...] [--parts]`.
- A feature only adds to the core: taking one out removes its controls, its gestures and its data, and changes nothing the core draws.
- What a feature needs comes in with it: asking for `rates` brings `playback`. Excluding a feature takes out every feature that needs it, and a warning names them.
- Code that several features share is a feature of its own (`pill`, the controls' surface and button style), taken once when anything needing it is taken; `"auto"` never takes it alone.
- The data carries only what the chosen features read: frames only with `playback`, completion atoms only with `completion`, parts only with `borders`. Bonds are corrected over exactly the atoms drawn.
- Past `limit`, the refusal lists the core's and every chosen feature's characters and the data's, and names the features to exclude or `embed_parts`.

| Feature | What it is | `"auto"` takes it |
|---|---|---|
| core | decode, bonds, spheres and sticks in the soft band, cell edges, left-drag trackball, resize | always |
| `fog` | depth fog at level 1 | always |
| `completion` | the far atom of every bond the box cuts | when there is one |
| `borders` | parts' rings | when a part has an edge |
| `pill` | the controls' surface and buttons | when a feature needing it is in |
| `playback` | frames, the Catmull-Rom curve, the bar: Play, ‹ ›, playhead, label | more than one frame |
| `rates` | the rate caret and card | with `playback` |
| `pan` | right drag, ⌃ drag on a Mac | always |
| `wheel` | plain scroll pan once focused, Alt / ⌥ scroll fog, Ctrl / ⌘ zoom on a page of its own and passed through in a frame | always |
| `zoom-buttons` | the − \| + capsule | always |
| `touch` | two fingers pan, pinch, twist | only when asked: in a frame the page around owns the pinch, as it owns Ctrl and ⌘ zoom ("zoom conflicts with whiteboard's zoom"); one finger turns without it |
| `keys` | Space, ← →, F, C, X, Y, Z, I | always |
| `axes` | the a, b, c display, bottom left | only when asked |

### What it draws

- `View.embed` returns the fragment, its data inside it, and writes it to `path` when given. `View.embed_parts` returns the page and its data apart, for a host that keeps an embed's own state: the page reads its data from `appifactEmbed.load()`, so a claude.ai Whiteboard `html` element takes the page as `html` and the data as `state`, and the two together carry twice what one fragment can.
- The fragment is one `<canvas>` and one script, its features' styles set by their own code, all inline, with no `<title>`: a host that shows the title as a header shows none *(user, 2026-11-12: "remove the small header on the top")*. It reads nothing from the network and no storage.
- It draws what the viewer draws at its defaults for a single structure *(user, 2026-11-12: "this looks very ugly can u maintian cavitas' view?")*:
  - every atom once, in the image the lattice box places it (`box.placement`, `lattice-window.md`), and one layer of completion: the far atom of every drawn bond the box cuts, a guest's whole molecule with it, as `completeBondsAcrossFaces` does (128 atoms on the ALF cell);
  - spheres at half the covalent radius, never thinner than a stick, in the Jmol colour of their element; sticks 0.12 Å in radius, each half in the colour of its atom, drawn only between atoms bonded at the image they stand in;
  - the `soft` band: `0.685 + 0.315 × max(n · l, 0)` of the colour, `l` the default light `[24°, 30°]`, on spheres and sticks alike, with no highlight and no ambient;
  - depth fog at level 1, `1 − exp(−t²)` from the frontmost atom centre to the backmost, towards the white ground;
  - the cell's twelve edges in `#555b66`, one pixel; the orthographic projection, looking down c, framed on the cell with 3 Å round it;
  - each part's border as a ring of its edge colour and width round its atoms and sticks.
- A view of a trajectory plays its frames *(user, 2026-11-12: "with the spline fit, try show a bit md")*. Every frame is a real frame of the run; each atom's offset from the first frame travels quantised to at most 0.03 Å with a bit width per element and axis, and the page draws between frames on the viewer's Catmull-Rom curve through four frames, clamped at the ends. The loop's seam is a plain cut, as `trajectories.md` has it. The frames play at the run's rate (12 a second by default) and start playing when the view was built with `autoplay=True`. Atoms keep the first frame's lattice-box image and completion atoms follow the atom they copy; bonds are the first frame's. A bar along the bottom carries the playback *(user, 2026-11-12: "its better to design new component to match the need since we wont have all features anyway. keep it horizontal but make buttons and stuff the same style")*: the viewer's transport capsule (77 px, Play turning to Stop in place, a caret opening an opaque card with the rates 0.5, 1, 1.5 and 3 a second and a typeable rate), the previous and next arrows (36 px frosted pills, faint and disabled while the frames run and at either end, a step eased by smoothstep over 250 ms), the playhead laid horizontally (a 9 px bar, dark behind the grip and faint ahead, one piece with no per-frame cuts *(user, 2026-11-12: "I dont want the segment segment segment thing")*; a 26 × 20 px white grip; a press or drag follows the pointer exactly and settles on the nearest frame, pausing the clock while held; arrow keys step) and the frame's label in tabular figures, on a pill of the controls' own surface with no outline and no shadow *(user, 2026-11-12: "the ps number thing need matt glass as well", then "for ps remove its border and shadow")*. The materials are the viewer's but for the frost: white 92 % with no blur, a 9 % ink hairline, the glass lift, ink `#1d1d1f`, 13 px type. A host that scales its embeds (a Whiteboard at any zoom but 100 %) draws a backdrop blur at the unscaled size, so the frosted patch stood off the controls *(user, 2026-11-12: "the matt glass size dont match")*; the viewer drops its frost for an opaque surface where frost cannot work, and so does the embed. The scene is framed in the space above the bar. A still structure has no bar.
- The gestures are the viewer's *(user, 2026-11-12: "I want the same gesture (ie move, zoom, rotate etc)", "also fog", "with mac support pls")*, as `panel/interaction.md` and `panel/shortcuts.md` set them at their defaults, read from the same platform test (`navigator.userAgentData.platform`, then `navigator.platform`):
  - a left drag turns the view on the viewer's trackball (a drag across the whole canvas is a full turn) about the centre of the atoms on screen, which stays where it is;
  - a right drag, or ⌃ drag on a Mac, pans;
  - zoom is a − | + capsule in the top-right corner, in the transport capsule's style, 1.25 a press about the centre of the scene *(user, 2026-11-12: "zoom conflicts with whiteboard's zoom", "or we can add zoom button")*. In a frame, Ctrl + scroll (⌘ + scroll on a Mac), ⌃ + scroll on a Mac and a trackpad pinch are not taken and not prevented, so they reach the page around it; on a page of its own they zoom about the pointer, 1.25 a notch and at most four notches an event;
  - Alt + scroll (⌥ + scroll) steps the depth fog by 0.1 a notch, from 0 to 10;
  - a plain scroll over an embed in a frame that has not been clicked is not taken, with no hint (the viewer's hint names the zoom gesture the frame's page owns); once clicked, a plain scroll pans; on a page of its own a wheel zooms and a trackpad pans;
  - one finger turns, two fingers pan and pinch, and a twist past 12° with the fingers 48 px apart rolls;
  - the keys Space (play or stop), ← → (step), F and C (fit the cell), X, Y and Z (look along a, b and c) and I (isometric), while the scene has focus.
- Positions are quantised per axis to at most 0.03 Å and packed as a bit stream grouped by element; a completion atom travels as its site and a cell shift. Bonds are not sent: the page joins drawn atoms closer than the scene's own pair cutoff, and every pair where that and the viewer's drawn bonds disagree travels as a correction, so the page draws the viewer's sticks exactly.

## Size

`cavitas.embed_features()` gives each chunk's characters, read from the manifest the build writes. The build refuses to finish when the core and every feature `"auto"` can take come to more than 16,000 characters; at that gate `touch` was moved to "only when asked" (above), which keeps the largest automatic page, a run with completion, at about 15,300. Shared viewer code is bundled into each chunk that imports it, and the shared object's keys are shortened alike in every chunk through one cache.

The data costs, per atom, the sum of its three axis widths in bits, each axis wide enough for a 0.03 Å step over the drawn extent (31 bits for a 46 × 23 × 23 Å cell), and about 18 bits per completion atom: about 1,100 characters for a 104-atom cell and 9,500 for a 1,664-atom one. A trajectory frame costs about 300 characters on a 104-atom cell at 300 K with 25 fs between frames (H needs 7 bits an axis, the rest 4 to 5). A still of a small cell fits in one fragment; a run or a large cell goes as parts, whose state holds the 1,664-atom still or about 50 frames of the 104-atom cell. The panel is the 3 MB viewer and fits nowhere *(user, 2026-11-12: "there is not enough room for the frames right, ie, control tab and animation")*.

## Never

Import a library or fetch a resource from the fragment, use WebGL, or send the bond list.

## Status

Left out against the full viewer: cavities, polyhedra, bond orders (every bond is one stick), labels, arrows, text, the axis display's rings (the `axes` feature draws its arms), the view's own settings (`atom_scale=`, `light=`, `fog=` and the rest: the embed draws the defaults), the panel and its settings, the rigid-unit curve a played run turns rigid units on, a run's periodic context laid out over all its frames, and a box moved by `window=` beyond its corner and tolerance. A part border is a ring per atom and per stick, not one outline round the whole part.

## Where it lives and checks

- Python: `cavitas/studio/embed.py` (the scene's facts, the choice of features, the data, the page), `View.embed` and `View.embed_parts` in `cavitas/studio/web.py`, `cavitas embed` in `cavitas/__main__.py`.
- The page: `web/src/embed/core.ts`, `web/src/embed/features/*.ts`, the list `web/src/embed/features.json` (running order, needs, when auto takes each) and the shared object `web/src/embed/api.ts`. It imports the viewer's own `settings/constants.ts` (lighting band, default light, cell ink, fog step and range, rate presets), `viewer/quaternion.ts` (the trackball), `viewer/wheel.ts` and `lib/platform.ts` (what a wheel and a key mean on a PC and a Mac), `viewer/controls-gestures.ts` (zoom per notch, fingers, twist) and `viewer/glide.ts` (the Catmull-Rom weights).
- The build: `node web/scripts/build-embed.mjs` writes `cavitas/studio/assets/embed/` (committed; Python reads it and needs no Node).
- `tests/test_embed.py`: the manifest against the chunks, what auto takes, that a page is the sum of its chunks and data, needs and exclusions with their warning, the data's sections, the refusals with their costs, positions and frames decoded within the step, the bond rule meeting the scene's bonds with no correction on the sample, the parts form and the command line.
- `web/scripts/embed.test.mjs` with `embed-fixture.py`, on the GPU node: every feature in a frame and on a page of its own, a PC's and a Mac's keys, zoom left to a frame's page, plain scroll waiting for focus, fog, pan, turn, zoom buttons, the keys, playback with its rates, two-finger pinch, the axes' colours, no backdrop blur, and the parts form.
