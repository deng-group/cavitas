# Feature specifications

Each file records a feature as the user described it. Code follows the spec.
When a description changes, the new demand is first restated to the user and
confirmed, then this folder is updated, and only then is the code changed. A
file holds at most 500 lines and covers one topic.

Every file has the same parts:

- **Demand**: what the user asked for. A line marked *(user, date)* is the
  user's own description. A line marked *(from code)* was written down from
  what the viewer does and has not yet been confirmed by the user. Where the
  two disagree, the user's line decides.
- **Behaviour**: what a person sees, stated so that it can be checked.
- **Never**: the designs that were tried and rejected, so they are not built
  again.
- **Status**: where the code does not yet meet the demand.
- **Where it lives** and **Checks**: the code and the tests that hold it.

The two standing priorities of the renderer are that **a linked split behaves
as one viewer** (`split/`) and that **a large structure stays fast without a
GPU** (`rendering/`). How the scene looks (lighting band, palette, fog) is in
`design-rendering.md` at the repository root, and the panel's style is in
`design.md`.

| Folder | File | Topic |
|--------|------|-------|
| `engine/` | `README.md` | Public engine pieces, feature boundary and acceptance gates |
| | `layers.md` | Versioned layer data, anchors, time, periodicity and the three public surfaces |
| | `correspondence.md` | Generic item identity, event animation and retained tracked markers |
| | `smoother.md` | One Whittaker fit under Motion damping, with shared numerical vectors |
| | `workers.md` | A feature's Python: the worker process and its messages, coordinates as `.npy`, and the same call in a notebook |
| | `extensions.md` | Zip manifest, installation, activation, compatibility and removal |
| | `field-surface-and-mesh.md` | March-drawn periodic fields and CPU reference geometry for export |
| `split/` | `panes-and-layout.md` | What a split is, how panes are arranged, and each pane's chrome |
| | `linked-camera.md` | A turn, pan or zoom reaches every linked pane in the same frame |
| | `playhead.md` | One rail drives every pane; alignment and interpolated gaps |
| | `link-design.md` | The one sync owner: who owns the playhead, the split's place-then-tell route, the playhead-handle API |
| | `settings-and-windows.md` | Settings sync, the synchronized window, full screen |
| | `opening.md` | How a split page opens without a jump |
| | `link-groups.md` | Separate pages in one link group move as a split's panes do; the control page |
| `rendering/` | `scale-target.md` | The size a scene must reach, and what may cost O(atoms) |
| | `full-view.md` | Which atoms may be left out of a frame, and which never; the colour of those too small to draw |
| | `burial-coverage.md` | Whole-cell coverage proofs before a brick may be omitted as buried |
| | `frame-cost.md` | How a primitive is drawn so that a frame is cheap without a GPU |
| | `contexts.md` | One WebGL context per split; contexts given back off screen |
| | `trajectories.md` | Playback curve on the card, and streamed runs |
| | `pass-loop.md` | A loop played as passes: fade in, rest, one eased glide, hold, fade out, the next settings; on the play button's clock |
| | `frame-composer.md` | A large fetched run's frames composed in a worker; one upload a present; a clock that never spirals |
| | `frame-memory.md` | Packed GPU frames and explicit CPU mirrors; per-slot allocation and memory ownership |
| | `cpu-frame-views.md` | CPU interpolation consumes borrowed streamed coordinates before the next frame read |
| | `points-kernel.md` | Camera/frame/size-specific points kernels, conservative bounds and device measurements |
| | `playback-rotation.md` | Camera rotation while MD plays; reuse only geometrically unchanged visibility plans |
| | `local-playback.md` | A 10 M run read from a disk beside the page: whole frames encoded once, served ungzipped, read a frame at a time; the 2 GB renderer gate |
| | `frame-cache.md` | Fetched frames kept in the browser under the run's `RunId`, read before the kernel, never deleted but by hand; every group of every frame filled in behind the picture from open; the background work by priority; refused or full said by name |
| | `beside-panel.md` | The scene framed in the free space beside the open panel: the picture moved in its own plane, never the camera; gone from pictures |
| | `zoom.md` | Zoom stops the camera at the drawn structure's front and keeps magnifying: the frustum or the field of view narrows |
| | `cavities.md` | Cavity markers and badges drawn as rows |
| | `scene-document.md` | A large scene's sites and bonds as typed columns; read through one accessor |
| | `webgpu.md` | A WebGPU path for large scenes: exact culling, phase A eligibility, the boot switch |
| | `md60.md` | The 1.1 M-atom ALF MD at 60 fps with every effect on: one shared engine per object type |
| | `md60-memory.md` | The MD60 run's memory: what the page, the card and the server hold, and the levers rejected |
| | `md60-status.md` | The MD60 run's measured status after each step |
| | `cavity-march.md` | How regions and channels are marched and shaded: one field a picture, a read a grid cube, a read a wall |
| | `region-webgpu.md` | To do: cavity regions, channels and their outline on WebGPU, fast and lean |
| | `surface-resolve.md` | The shared screen resolve of marched surfaces: on screen a half-resolution hit layer, its disagreeing blocks marched in full; a picture marched whole |
| | `vectors.md` | An arrow at every atom, for a million: one ray-cast quad an arrow on the atoms' own rows |
| | `lattice-window.md` | The lattice box as a sliding window: anchored on edge atoms, sliders, drag, Python; drawn as `ase.build.cut` |
| | `cut-plane.md` | A plane through the box at any angle, by h k l, a distance and a drag; the far side and its bonds hidden; Python's `cut=` |
| | `volume-data.md` | A probability density in the scene: `cavitas.Density`, `volume=`, normalisation, periodic geometry, refusals |
| | `volume-cloud.md` | The density as dots whose number per volume follows it: raw samples, or samples from the smoothed density |
| | `volume-surfaces.md` | Nested translucent isosurfaces at fractions of the peak, with their enclosed probability |
| | `volume-transparency.md` | Weighted blended order-independent transparency inside the volume layer, against the opaque depth |
| | `centre-on.md` | Retired by `lattice-window.md`; kept for the demands and the rejected designs |
| `figure/` | `picture.md` | One picture: composed without buttons, the title, margin, size, the camera kept |
| | `mixed-occupancy.md` | Shared sites drawn as occupancy-sized colored sectors in the viewer and stills |
| | `axes.md` | The axis display: labels, placement, size |
| | `light-and-theme.md` | Light direction, and themes applied once |
| | `band-trace.md` | A band as one still: `trace_band` and its steps |
| | `trail.md` | Where a molecule has been, on a single frame: `trail=` copies, outlined, numbered, chosen by `"auto"` |
| | `parts-and-borders.md` | Naming atoms with `parts=`, `with_bonded`, and the outline drawn round them |
| | `bio.md` | Bio: proteins and nucleic acids as ribbons; chains and residues from PDB and mmCIF, helices and strands, colours, ligands and waters |
| | `polyhedra.md` | Coordination polyhedra: drawn on framework nodes, in their centre's colour or one colour (`polyhedra_color=`) |
| | `motion-arrows.md` | Arrows on a picture for which way atoms move at a frame: the tangent, ⊙/⊗, placement, hidden atoms and borders |
| | `labels.md` | Text labels beside groups of atoms: placement beside or on a leader, shared with the arrows to keep a picture small; `$...$` math; callouts on a line to atoms, a point or a cavity, placed live with hysteresis and a glide |
| | `atom-text.md` | Indices, letters or symbols printed on atoms, near-black in a white border, covered or not |
| | `legend.md` | A picture that is only a key: cavity colours by radius or volume (or families), atoms at their drawn size, outlined parts, arrows, the caller's text, labelled shapes (a line swatch per label); boxed, stacked |
| | `cavity-text.md` | Words or math on cavity markers, by label or family, at the circle's centre; with `leader`, one hidden behind another goes out on a line |
| | `density-contours.md` | Density contour lines: each level's outline from the camera, drawn in the scene |
| | `live-text.md` | Every labelled object's text drawn live, centred on its anchor; `\n` lines centred on each other; one border vocabulary (`halo`, `halo_width`) |
| | `shapes.md` | Shapes placed by hand (`shapes=`): sphere, cube, octahedron, tetrahedron, a mesh or a solid or dashed line between two points, each with a text label and a legend label |
| | `covering.md` | What stands in front of a target (atoms, a part, shapes, a cavity marker) on the canvas: detection only, as a list; `view.covering`, `cavitas.covering`, `window.cavitas.covering` |
| `rust/` | `workspace.md` | The compiled layer: one Cargo workspace, a crate a job, Python as the oracle |
| | `cavity-search.md` | The cavity engine: the exact network of the empty space, the grid, many frames, and the page's own |
| | `columns.md` | The columns crates exchange; run and selection identity |
| | `store.md` | A streamed run's pieces, kept on disk under its RunId and built once |
| `settings/` | `component.md` | The settings component: each setting declared once, where it belongs, validation at every door, who changed it, newest-wins merging |
| `agent/` | `channel.md` | The agent channel: one message set over Python, the shell and the Mac app; atoms as selections; the built-in manual |
| | `documentation.md` | Every Python name, member, shell verb and flag, and `window.cavitas` member defined in the docs, with a test that fails on a missing one |
| `panel/` | `playhead-stays-out.md` | The frame is not a setting, so the panel never moves it |
| | `properties-tab.md` | Energies, forces and stresses in the right panel |
| | `summary-tab.md` | The structure's basic numbers as tables: atoms, the element table, the cell, energy and the stress tensor |
| | `selection-tab.md` | Picking atoms, measuring distance, angle and dihedral, the Find box, copying atoms for an agent; editing is not yet |
| | `shortcuts.md` | The keys on a PC and a Mac: Alt / ⌥ scroll is the fog, Ctrl / ⌘ scroll zooms, a pinch zooms; ⌃ drag pans on a Mac |
| | `interaction.md` | The Interaction app: focused Auto scrolling pans; an unfocused notebook viewer lets the page scroll; Ctrl / ⌘ scroll zooms; every binding and the shortcut list |
| | `frame-card.md` | One copy on home naming the frame (file, digest, index) and the view (camera, selection, box, cut) |
| | `effects-badge.md` | One corner icon listing what is imposed on the picture: an interpolated frame, a cut, a changed lattice box, periodic context; each line opens its page; the regular loading spinner with progress and speed, and its Cache all frames hover card |
| | `loading.md` | The page draws first; a spinner says the scene's stage and progress (and the device test's) instead of a white screen |
| | `settings.md` | The Settings tile: Preferences (auto-save, sharing, restore defaults), Interaction, Cache and Cloud as pages, each going back to Settings |
| | `cache-tab.md` | The Cache app (under Settings): every run's fetched frames kept on this machine, their size, frames and last use; clearing one or all; storage refused or full said by name |
| `reach/` | `fresh-port.md` | Every editor open goes to a port nothing has stood on; a second fresh port if the first is not fetched |
| | `notebook-transport.md` | A streamed run's pieces and the agent question over the widget comm; the served route only where a cell blocks the comm |
| `library/` | `mount.md`, `source.md`, `element.md`, `react.md` | Embeddable viewer, sources, shadow element and React wrapper |
| | `packages.md` | The packed ESM packages, examples, errors and disposal |
| | `io.md` | A structure or a run opened from its file in a page, without Python |
| | `static-export.md` | Frozen offline folder and inline players, resource manifest and inline byte bound |
| | `embed.md` | One HTML fragment under 16,000 characters for a sealed host embed: a Canvas 2D painter, quantised positions, bonds perceived in the page |
| `panel/` | `volume.md` | The Density fold: on and off, mode, opacity, colour; source and enclosed-probability readouts |
| `panel/` | `settings-rows.md` | Registry, uniform editable rows and search across apps |
| `panel/` | `python-parameters.md` | Every panel control reached by a typed `cavitas.View` keyword; the page's automation handle, exported pages included |
| `panel/` | `tooltips.md` | No native tooltips: names in `aria-label`, longer words in `aria-description`, never the browser's box |
| `panel/` | `widgets.md` | Settings kept on the scene as widgets on a grid; the editor, its gallery and named sets |
| `panel/` | `controls-on-hover.md` | `chrome_on_hover` (off by default): on, the buttons fade out until the pointer is over the scene |
| `panel/` | `card-or-cover.md` | The panel and the list are a floating card of at most 45% of the viewer, a drawer dragged up and down where the viewer is narrow, or the whole viewer; the buttons along the top keep one line |
| `panel/` | `edge-repeat.md` | Dragging an outer cell edge out repeats the cell that way, in takes cells back (on by default); repeated cells drawn opaque by default |
| `desktop/` | `app.md` | Native Tauri file viewer, indexed readers, protocol, export and platform checks; the Mac app: tabs, any file, matte glass, menus, agent native |
| | `launch.md` | The first picture first: columns before chemistry, polyhedra when shown, hashing in the background (proposed) |
| | `workspace.md` | Tabs in a browser-like strip, dragged into VS Code columns; Leading or Normalize frames; rotation, pan, zoom and playhead links |
| | `cloud-link.md` | Cloud cavitas on a cluster's login node and the Mac app as one Workspace over an SSH link: agents drive either side, newest change wins, the Mac pulls the data |
| `library/` | `components.md` | The three components, cavity, studio and agent, on one core; short imports; the retired spellings |
