# Cavitas guides

One guide per topic. Each starts with the shortest call that works, then says what every option does. The long reference, with every public name, is [reference.md](reference.md); the guides below are the place to start.

## Getting started

| Guide | What it covers |
|---|---|
| [quickstart.md](quickstart.md) | Python guide: install; open a CIF; play an extended XYZ MD run; split two structures; a kernel on another machine; double-click openers |

## The viewer and its panel

| Guide | What it covers |
|---|---|
| [summary.md](summary.md) | The Summary tab: the formula, atom count and element table, the cell and its density, energy and the stress tensor, copying it as text |
| [selection.md](selection.md) | The Selection tab: clicking atoms, distance, angle and dihedral, the nearest image, the Find box, copying atoms for an agent |
| [frame-card.md](frame-card.md) | Home's copy button: the frame card naming the file, its digest, the frame and the view, and `cavitas.View(card)` opening it again |
| [cell-and-repeat.md](cell-and-repeat.md) | How many cells are drawn; the lattice box as a window anchored on atoms, slid by sliders, by drag or from Python; the cut plane; boundary copies and bonds across faces |
| [parts.md](parts.md) | Naming atoms (`parts=`), adding their bonded neighbours, and the border drawn round them |
| [polyhedra.md](polyhedra.md) | Coordination polyhedra on framework nodes: `show_polyhedra=`, how solid, and one colour for all of them (`polyhedra_color=`) |
| [proteins.md](proteins.md) | Proteins and nucleic acids as ribbons: Bio beside the other ways of drawing atoms, its colours and settings, ligands and waters, runs |
| [mixed-occupancy.md](mixed-occupancy.md) | Shared or partially vacant sites as occupancy-sized sectors in the viewer and stills |

## Pictures and figures

| Guide | What it covers |
|---|---|
| [figures.md](figures.md) | Saving pictures: what a picture contains, size in pixels or millimetres, cropping, margin, centring the cell, the default zoom |
| [axes.md](axes.md) | The axis display: a b c or x y z or your own directions, where it stands, how large, ⊙ and ⊗ |
| [light-and-themes.md](light-and-themes.md) | Where the light comes from, and the light, dark and print themes |
| [arrows.md](arrows.md) | Arrows on a picture showing which way atoms move at a frame: `arrows=`, style, colour, size, margin, orientation, ⊙ and ⊗, hidden atoms |
| [labels.md](labels.md) | Text beside groups of atoms: `text=`, placed beside or on a leader line, clear of arrows, `$...$` math; callouts on a line to atoms, a point or a cavity, placed live as the view moves |
| [atom-text.md](atom-text.md) | Indices, letters or symbols printed on atoms: `atom_text=`, near-black in a white border |
| [cavity-text.md](cavity-text.md) | Words, numbers or math on cavity markers: `cavity_text=`, by label or family, at the circle's centre; `leader=True` moves one a nearer cavity hides out on a line |
| [legend.md](legend.md) | A picture that is only a key: `legend=` with cavity colours (radius or volume), atoms by element, outlined parts, arrows and your own text, boxed and stacked |
| [shapes.md](shapes.md) | A solid at a point you choose (`shapes=`): sphere, cube, octahedron, tetrahedron or your own mesh, each with a label beside it |
| [band-trace.md](band-trace.md) | A NEB band as one still: `trace_band`, `cavitas trace`, and each step on its own |
| [trail.md](trail.md) | Where a molecule has been, on one frame: `trail=` copies outlined and numbered, frames listed, chosen (`"auto"`) or on a spline |
| [covering.md](covering.md) | What stands in front of a target (atoms, a part, shapes, a cavity marker): `view.covering`, `cavitas covering`, `cavitas.covering` without a browser, and how to answer it with a part |

## Cavities and guests

| Guide | What it covers |
|---|---|
| [cavities.md](cavities.md) | Cavities on a view: sphere and region modes, probe, depth, separation and accuracy; outlining regions and channels |
| [cavity-component.md](cavity-component.md) | The cavity engine (`from cavitas import cavity`) on its own: one map of the empty space from contact spheres, cut by probe, depth and separation; symmetry names, grid labels, one sphere per cavity |
| [density.md](density.md) | A probability density in the scene: `cavitas.Density` and `volume=`, a cloud of dots, nested translucent surfaces at fractions of the peak and contour lines that follow the view |

## Runs and large scenes

| Guide | What it covers |
|---|---|
| [large-scenes.md](large-scenes.md) | A million atoms and their MD: the call, playing over a slow link, and the frames kept in the browser (the Cache app) |

## The app, the web component and static export

| Guide | What it covers |
|---|---|
| [desktop.md](desktop.md) | The cavitas app for macOS: tabs, splits and links, local files read natively, notebook views, export |
| [cloud.md](cloud.md) | Cloud cavitas on a server and the Mac app as one Workspace: `cavitas link`, `cavitas sessions`, the service the crontab keeps up, and its queue of cavity searches with the runner you choose |
| [build-a-feature.md](build-a-feature.md) | Write a feature of your own, from an empty folder to an installed zip: what it can draw, its settings, plots and Python, testing and debugging it |
| [feature-reference.md](feature-reference.md) | Every type, option and default a feature meets, as the code declares it |
| [library.md](library.md) | Embed the viewer in a web page: the `<cavitas-studio>` element, mounting, sources, React and settings search |
| [static-export.md](static-export.md) | Freeze a scene, split or streamed run into a folder or small inline HTML file for offline viewing |

## Agents

| Guide | What it covers |
|---|---|
| [agent.md](agent.md) | The agent channel: `cavitas viewing`, `watch`, `set`, `select`, `annotate`, `shot`, `check`, `signoff`, and `view.agent`; every `cavitas` verb with every flag; the page handle `window.cavitas` |

An AI agent using cavitas starts at the repository's [AGENTS.md](../AGENTS.md); the agent skill is [skill/SKILL.md](../skill/SKILL.md) and its link list [skill/llms.txt](../skill/llms.txt). `python docs/run_examples.py` runs every example in `skill/llms.txt`, `AGENTS.md` and `docs/quickstart.md`.

## Settings and reference

| Guide | What it covers |
|---|---|
| [settings.md](settings.md) | Settings as one declaration: where each lives (scene, Workspace or machine), `cavitas.settings.check` refusing a bad change whole, who changed what and newest-wins merging |
| [python-keywords.md](python-keywords.md) | Every panel control's `cavitas.View` keyword, by app, with its type, default and help (generated by the build) |
| [reference.md](reference.md) | The long reference: every topic in depth, and every public name, method and property with its signature, return value and refusals |

## Figure options

| Guide | What it covers |
|---|---|
| [figures.md#the-one-rule-for-figure-options](figures.md#the-one-rule-for-figure-options) | The one rule for figure options: every picture call takes the same figure keywords: axes, light, theme, size and dpi, length_scale, margin, arrows |

## Topics covered only in the reference

| Topic | Reference section |
|---|---|
| Installing, first use, opening a file | [What you need](reference.md#what-you-need); [First use](reference.md#first-use); [Opening a file in one call](reference.md#opening-a-file-in-one-call) |
| The panel and its tabs | [The viewer](reference.md#the-viewer) |
| Viewing over SSH or from another machine | [Viewing from another machine](reference.md#viewing-from-another-machine) |
| Cavities: which are drawn, how they look | [Which cavities the panel draws](reference.md#which-cavities-the-panel-draws); [Cavity marker opacity](reference.md#cavity-marker-opacity); [Cavity controls](reference.md#cavity-controls) |
| Inserting guests | [Supplying a guest](reference.md#supplying-a-guest); [Filling several cavities](reference.md#filling-several-cavities); [Choosing the pose yourself](reference.md#choosing-the-pose-yourself) |
| Sets of structures, frame sequences | [Showing a set of structures](reference.md#showing-a-set-of-structures); [Playing a sequence of frames](reference.md#playing-a-sequence-of-frames) |
| Screening and exporting many structures | [Screening a directory](reference.md#screening-a-directory); [Exporting a corpus](reference.md#exporting-a-corpus) |
| Every public function, class, method and property | [Public API](reference.md#public-api); [Every name, alphabetised](reference.md#every-name-alphabetised) |
| Every shell verb and flag; the page handle `window.cavitas` | [Every verb](agent.md#every-verb); [The page handle](agent.md#the-page-handle) |
