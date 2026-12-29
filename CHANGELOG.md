# Changelog

## Unreleased

- **Cavities and windows are exact.** Both are read off the network of every sphere that fits between the atoms, where they were found by walking uphill from sampled points. Of 28 known frameworks, 12 had a largest cavity 0.1 to 0.8 Å too wide (Mg-MOF-74: 11.49 Å, now 10.66 Å), and zeolite LTA was given as sealed when its window is 3.8 Å. Search again before comparing with older numbers; aluminium formate's are unchanged. What an upgrade changes, option by option: [docs/cavity-component.md](docs/cavity-component.md#coming-from-043-or-before).
- **A straight channel is one channel**: one with mirrors across it was cut into pieces, and a wide ring between two equal cages was listed as a cavity.
- **Cavities have the volumes other programs give**: `centre_volume_A3` on each row, where the probe's centre can be, and `space.filled_volumes(found)`, what the probe fills, the one an adsorption isotherm measures. `volume_A3` is still the region that is drawn.
- **Finding cavities is several times faster**, on one structure and on a run, whose frames now share processes with the compiled extension too. Large frameworks that did not finish in minutes take seconds.
- **`radii=` on a cavity search is honoured**; it was ignored. Left out, it is Alvarez's, as every search has been.
- **A structure with partly occupied sites is searched**, with a warning naming them; it stopped the search.
- **An export does not reuse records an older cavity engine wrote** to its cache.
- **Removed**: the `cavity-gpu` build of `cavitas-native`, `CAVITAS_CAVITY_BACKEND=cpu`, `gpu` and `legacy`, `Map.containing_nodes`, and the `Policy` fields that steered the sampling.
- **In a narrow window the panel and the list are a drawer** along the foot, dragged up and down by its top edge, with the structure moved into the space above it. They covered the whole viewer.
- **The buttons along the top stay on one line** at every width; the panel's button went to a second line and back as a run loaded or played.
- **The L key opens the list of a run**, as its button says; it opened only a list of structures.

## 0.4.3 (2026-12-27)

- **A large structure takes about half the memory it took**: a scene's coordinates, atoms and bonds are held once, a file opened by `cavitas/io` lets its bytes go once it is mounted, what only WebGL draws from is made when WebGL draws, and what goes to the card goes in small steps. 1.1 million atoms of aluminium formate rest at 221 MB in Chrome on an Apple M1, where they rested at 448 MB.
- **A view that comes to rest stays at rest**: it drew once more after three seconds, which took the card's working memory again for a second.
- **The npm package's scripts are smaller**, without comments and spare whitespace.
- **A pane no longer turns grey and stays empty when atoms are taken away**: in the app, on Mac and Windows, by the first change after opening a file that removes atoms (periodic context or its guests switched off, the lattice box moved, bonds across faces off); in every viewer, by lowering a repeat with the Lattice box page open.
- **An error in the app stands in a box of its own shape** and stays until it is closed, with the file's path said once. **Report issue…** shows the report, which leaves out paths, your name and what the file holds, and submits it to the project's public issues when you press; an agent can write it with `cavitas issue`.

## 0.4.2 (2026-12-27)

- **A viewer takes much less memory**: while WebGPU draws, no WebGL context is held beside it; shaders are made when a scene needs them; and a view at rest gives back everything but its picture. A split still holds its page's one WebGL context.
- **The picture a notebook keeps of a viewer is no longer blank where WebGPU draws it.**

## 0.4.1 (2026-12-27)

- **On Windows the tabs share the title bar's row** with minimise, maximise and close, on the system's glass. The menu bar is gone and its keys stay, and the window opens small, at its least size of 480×360.
- **An empty window says that nothing is open**, with what it offers on its centre line.
- **A small window draws its scene at full density**; one under 800×600 was drawn at three quarters of it and looked blocky.
- **Icons show on a dark scene**: they stayed near-black on it.
- **The words that say an agent is using the app never cover a tab**: with no room beside the tabs they come under the strip.
- **Features install, switch and are removed on Windows**, in the app and with its `cavitas` command. Each was refused with "Access is denied": Windows does not lock a file opened only to be added to.

## 0.4.0 (2026-12-26)

- **The viewer is one npm package, `cavitas`**, with `cavitas/io`, `cavitas/react` and `cavitas/core` as further imports and no dependencies.
- **A guest that travels a cell or more stays in the cell in a fetched run**, as in one carried in the page: a molecule that left through a face came in at the other, and was drawn only on its way out. A lone atom that goes half a cell no longer jumps back by one.
- **A shape on an atom stays on the atom as it crosses a face**: a site given with no image stands in the copy that is in the lattice box on each frame, and what is joined goes together. `run.images(frame, sites)` says which copy that is; it takes the frame now, and answers a promise.
- **What a feature drew no longer comes back by itself when a page is loaded again**: the feature starts anew with its settings where they were. Saved scenes and exported pages keep its layers, and the Layers page can remove one whose feature is not there.
- **The settings of a feature are found by its id as it is written**, in `feature_settings=`, as keywords of `cavitas.View` and in `window.cavitas.setSettings`. An id, a name or a keyword there is none of is refused by name; it was passed over, or raised a `TypeError` about an internal function.
- **A run whose cell changes is called one run**: no warning that it is drawn as separate runs, one bonding warning for all its frames, and rows numbered in place of one formula repeated.
- **A place with two numbers is refused** by the shape makers; the third was taken as zero.
- **A feature that makes the viewer slow is named** on its page and where it is being written: a slow listener, or a layer set again at every frame.
- **What lies under the pointer is asked less often where the answer is slow**, so a `hover` listener leaves a weak card free to draw.
- **A run of over 1,048,576 atoms carried in the page plays through WebGPU at every step**, instead of going back to WebGL for each.
- **A camera set from code before the scene is framed is where the scene opens**, instead of being lost when the page is slow to build.
- **Atoms that cross a face late in a fetched run have their copies from its first frame**, as in a run carried in the page: long runs, and every run of a fixed cell in the app, were laid out from their first frame alone.
- **A file that holds a run opens as the run** by its path, in `cavitas.View`, `cavitas show` and `cavitas feature dev`; an extended XYZ, an ASE trajectory or an XDATCAR showed its last frame alone. One whose cell changes opens with each frame in its own cell, and `Trajectory.read` refuses it: it was drawn in the first frame's cell.
- **A feature with Python installs wherever cavitas's own packages stand**, those reached through a `.pth` file too, and a package that is missing is named with where it was looked for.
- **A refused layer says what it got** beside what it wanted, with the first value that does not fit, from JavaScript and Python. An option of a maker, a member of a setting or an event there is none of is refused with those there are; it was passed over.
- **Text may change with the frame**: `labels` takes its words and its places as functions of the frame, and in Python as a list a frame.
- **A click names the level surface under it**, and gives an atom's drawn radius.
- **The mark of a feature's plot follows a list of structures** as it follows a run.
- **While a feature is written, what goes wrong in its page is in the terminal too**, a script that cannot be read with its line; the console said nothing of one. `cavitas feature pack` refuses such a script, Python that cannot be read, and a script under another id than the manifest's.
- **A removed feature stays away when an open page is loaded again**, and a page served to be looked at no longer logs a missing address each time something moves.
- **`window.cavitas.ready()` waits for the page's features** to start, ten seconds at most.
- **A framework faded out whole hides nothing**: at no opacity its atoms still bit holes in the cavity markers behind them, and cost as much as drawn ones.
- **Structures of a million atoms open sooner**, and the page answers sooner while they do.
- **A written page opens with a layer's array of any size**; past some six megabytes it was refused.
- **A run takes less of the page's memory**: its frames are no longer kept a second time as lists of points, some 50 bytes an atom and frame, and bonds and the marks of a large repeat are kept as columns or made as they are read.
- **A run of 65,000 atoms or more carried in its page plays without a pause at every frame** on WebGPU.
- **A large repeat turns and plays with less work on the page**: its depth is measured from one cell's boxes instead of every cell's.
- **A layer is set on a scene of ten thousand atoms or more** from Python; `view.layers.set` failed on one that was not streamed.
- **Proteins and nucleic acids open as ribbons**: a PDB or mmCIF file's chains are drawn with their helices, strands and bases, ligands and ions as atoms, coloured by chain, secondary structure, residue, place along the chain or B factor, and the residue under the pointer is named. **Bio** stands beside Covalent, Whole, Ball and Stick, only where there are chains. A run moves the ribbon with its atoms.
- **Chains and residues are read** from PDB and mmCIF files in the app, the browser and Python, with their recorded helices and strands; Python reads mmCIF structures and an entry's models as a run (`cavitas.Trajectory.read`). mmCIF files with an element of two letters, such as magnesium or zinc, open in the app and the browser, which refused them.
- **`cavitas.shapes.ribbon`** draws a flat or round band along any points, from the atoms' own positions where they are atoms.
- **`covering` counts what layers draw**: a protein's ribbon, tubes, spheres and the rest, each piece with the atom it stands on; an atom a layer hides no longer covers anything.
- **Labels and keys are seen on WebGPU from the start**: those written before the graphics card had answered lay under its picture.
- **A closed viewer that was pointed at leaves the page**: the test of what is under the pointer kept every viewer it had been asked of.
- **A cut that hides every atom leaves the layers where they stand**: they went on reading the positions of the scene before it, which were gone, with a WebGL warning.
- **A feature may be for some structures only** (`fits`), offer a way of drawing the atoms (`drawing`), and have its settings kept with the scene; `View(..., feature_settings=...)` sets them.
- **A set of runs opens every member**: a row opens its run and the rail, the arrows and Play move inside it; the rows moved the first run's frames and the others could not be reached. A `Trajectory` given in a set plays; it stood as its first frame.
- **A run stopped while it plays rests on its own frame**: with a frame part way to the graphics card the picture could stay on the one before for good.
- **A picture taken as a run steps always has its atoms** on WebGPU; now and then it came out without them.
- **A run fetched from a kernel asks first for what is in view** on WebGPU too, so a close view of a large run plays sooner and holds less; it fetched everything at once. Playing a run of millions of atoms holds a float copy less of each frame on the graphics card.
- **The app's start page lists the files opened since the window did**, and a file opened in a second tab is drawn; it stayed blank.
- **`antialias=False` works with WebGPU**, for the one viewer that asks; and a picture that WebGL draws in a browser that names WebGPU but has no card for it, as on a Linux machine without a display, has smooth edges again.
- **The first picture of a density is the whole density**: a picture, and `window.cavitas.settled()`, no longer catch it part way through its march, and a picture taken as the page opens waits for the renderer that draws the later ones.
- **A density cloud's dots, a cavity region's outline, cavity badges and the contour keep their size in an enlarged picture**; at 4x they came out about four times too thin or small. With WebGPU the contour no longer fills patches beside large atoms, and in a picture is as wide as WebGL draws it.
- **Cavity regions and channels are drawn at full resolution in every saved picture** with WebGPU; a picture that fitted in one piece was marched at half, as the screen is.
- **Ambient occlusion and the contour have no seams in a large picture** drawn in tiles, and the cell's lines are one device pixel on every card.
- **A layer's field surface under WebGL** no longer keeps streaks of the frames before, and is WebGPU's picture; a WebGL error with every density is gone.
- **A surface under WebGL follows the view at once**: after a picture, a camera set from code, a jump of frames or a surface set again, a layer's field surface and a density stood in the view before, cut along a straight line or missing, until the scene was drawn again.
- **A density and a layer's field surface stay on screen while a run plays or the view turns** with WebGPU; only the top strip of each frame's surface was drawn, so it was gone until the scene rested.
- **A density's contour lines show at every size** with WebGPU; where a pixel was wider than the line, as in a small viewer, none was drawn.
- **A layer read frame by frame no longer flickers**: while a frame is on its way its surface, text, atom colours and key stay as they were, and a frame that comes late is kept for the next pass.
- **A field set again with a grid of another shape is drawn right** with WebGL; it was drawn as if it had the first one's. **Atom colours set again for other atoms** are drawn at once with WebGPU; now and then the ones before stayed.
- **A playing run waits for its layers**, so a surface, colours and labels are always of the frame the atoms are on; one read slowly trailed them, and on a busy page WebGPU's surface could be a frame or a few behind.
- **The key of a layer's colours stays in place** when a picture is taken and when the axes or the frame rail beside it move.
- **Layer shapes are drawn as atoms are**, a quad each on WebGL and WebGPU: turning a scene with a path of ten thousand points or a million spheres sends nothing to the graphics card. Paths have no seams, a cut shape is closed by a flat face, and shapes on WebGPU are lit as on WebGL. A path that leaves its cell is drawn whole; `periodicity: "cell"` wraps it into the displayed cells.
- **`cavitas.shapes` makes a layer from one call**: `view.layers.set("path", cavitas.shapes.tube(points, values=time))`, and likewise spheres, lines, arrows, meshes, labels, atom colours and fields. Layers take numpy arrays and memmaps as they are, and one with a frame axis is sent a frame at a time.
- **Layer colours take a list of colours, `plasma`, or a palette** of value, colour and label with its own legend; a setting may stand where a layer takes a number, a colour or on/off. The layer version is 0.2.0, and layers saved as 0.1.0 still open.
- **A notebook's linked page finishes loading**: it offered itself to the app while it was still loading, which cancelled the load and its first requests.
- A symmetric cavity's centre and name no longer hang on the last bit of the coordinates: of the points it is widest at alike, the first in the standard cell is its centre, the same in Python and in the compiled kernel. In a symmetric structure two copies may trade names once against an older search.
- **Embedded viewers and split panes give pictures of any size**: above 1x they were refused, and on high-density screens with WebGPU at 1x too.
- **The first viewer embedded in a page has a canvas of its own**, so it can draw structures of 2,000,000 atoms and more; the others share one, and a page holds at most two WebGL contexts.
- **Atoms coloured, sized or hidden by a layer's values play smoothly at a million atoms**, on WebGL and WebGPU: the values are read on the graphics card, and moving a range, a threshold or a colour window sends a few numbers. Structures of two million atoms or more keep their fast path when coloured. Outlines and distant atoms follow the drawn sizes. A scene with bonds and an atom channel opens again; it stopped with an error.
- **Cavities draw several times faster**, in every mode, for a still structure as for a run, paused or playing: regions and channels are marched with one read a grid cube and lit with one read a wall, from a field the graphics card makes ready whenever the picture changes (WebGPU; WebGL gains less in a run). Outlines at the edge of the block are even where they were toothed; shades differ slightly from before.
- **Small and porous structures draw faster on WebGPU**: atoms hidden behind others are looked for only where leaving them out saves more than finding them costs.
- **Cavities of a structure open sooner**, and an installed `cavitas_native` too old to search them is named once, with the command that builds it again, instead of being passed over in silence.
- **WebGL's cavity outline follows a jump of the camera at once**; it stayed cut to the last view until the next picture.
- **Cavities, regions and channels move with the framework** on frames that were not searched: in streamed runs, written pages and runs still being searched, one frame's cavities are carried by the atoms around them instead of standing still. A window that opens or closes still needs the frames searched.
- **Lower resolution while moving** (`adaptive_resolution`, Scene tab): off draws every turning or playing frame at full resolution, so a scene never goes blurry in motion. Off by default.
- **Controls on hover** (`chrome_on_hover`) is off by default: the viewer's buttons stay shown; `chrome_on_hover=True` fades them until the pointer is over the scene.
- **A first visit always shows the structure**: the panel and the list open by themselves, or because they were open last time, only where they float beside it. `panel_open=True` still opens the panel at any size.
- **Every control answers within 44 x 44 px under a finger**, and looks as it did.
- **A cavity's eye says what is drawn**: shut while the markers are off, and the first press on it, or a change of colour or opacity, draws them.
- **A feature reads bonds and neighbours**: `api.run.bonds(frame)` and `api.run.neighbours(frame, distance)`, across the cell's faces and beside the page, and `api.run.images()` for the copy of each atom that is drawn.
- **A layer's chart draws several lines, or bars**, and points that belong to no frame. A chart with its frames in an array is saved whole.
- **The key of a layer's colours costs nothing while the scene moves**: it is inked again only when what it says changes.
- **A layer's key stands clear of the frame rail and the axes**, and its chart may hold any number of points; more than 256 were refused.
- **A layer's chart names its y axis and unit**, and the caption no longer runs under the badges beside the panel's button.
- **Features by anybody**: one object with `activate(api)` draws layers, reads the run as it is drawn, declares settings, hears clicks, hovers and frames, and has a tile and a page in the panel. The same object runs in `mount(..., { features })` and in the Workspace, and leaves with everything it registered.
- **Cavity is a feature like any other**: its page, search, marks and regions use only what an outside feature gets. A feature may now draw soft spheres with badges and labelled regions worked out from the scene, draw its whole page with the panel's own controls, read and change the scene, and answer an agent. A Workspace host answers Find cavities through `compute`; `searchCavities` and `followCavities` are gone.
- **A feature's Python**: a function named with `cavitas.feature.command` is called by name from the feature's page with the run as it is on screen, reports how far it is, stops when it is cancelled, and gives back arrays, values and layers. In a notebook it runs in the notebook's own process.
- **Features installed from a zip**: dropped on the app, with `cavitas install x.zip`, or with `cavitas.features.install("x.zip")`, one zip serves the app and notebooks alike. Settings has a page that turns features on and off and removes them. A new version replaces the old one only once it has started, and one that brings Python has an environment of its own, made without the network. `View(..., features=[...])` chooses a view's, and `export(..., features=True)` puts their scripts into an exported page.
- **How to build a feature** is one page, `docs/build-a-feature.md`, from an empty folder to an installed zip, with a reference written from the types themselves; the skill agents install carries both.
- **A feature's own Python stands in its folder**, `python/<module>/`: `cavitas feature pack` puts it in the zip as a wheel, and `dev` runs it from there, starts it again when it changes, and prints what it prints.
- **A feature hears `run`** when the run's coordinates change on screen.
- **`cavitas feature new`, `dev` and `pack`** write a feature that runs as it is, run it again whenever a file changes, and check it and write its zip.
- **A layer with settings opens in the app**, whose policy lets no text become code; it was refused there, and on sites with such a policy.
- **The app's cavity search** stops within a second when its tab is closed, and a search that ends unexpectedly is started again by the next one.
- **The app opens structures with bonds again**: the drawn bonds were missing from what its opening step prepares.
- **Settings a layer declares** have their row, are found by the panel's search, can stand on the scene as widgets, and are keywords of `View` and `cavitas set`.
- **An embedded viewer** plays a run whose cell changes (`run: { frames, scene }`), shows the tiles its host chooses (`tiles`), wears the host's ink, panel, line, font and corners (`--cavitas-ink` and four more CSS properties), and tells it clicks, hovers, the playhead and changed settings (`handle.on`).
- **A closed embedded viewer gives back its memory**: the page went on holding one or more closed scenes.
- **A web page opens a structure or a run from its file**, without Python: `cavitas/io` reads CIF, POSCAR, XDATCAR, XYZ, PDB, LAMMPS, ASE and XTC files into the scene the app shows, runs whose cell changes included.

## 0.3.2 (2026-12-11)

- **Python 3.11 or newer**: the package no longer stops at 3.12; CI runs Python 3.11 to 3.14.
- **Safari draws with WebGL**: Safari's WebGPU, on by default since Safari 26, crashed cavitas tabs, so the viewer uses WebGL there; the macOS app keeps WebGPU.
- **Pass loops**: `loop_rest`, `loop_fade`, `loop_ease` and `loop_cycle` play a band as passes that fade in, rest, glide and fade out, cycling settings such as the cavity display between passes.
- **Panel beside the scene**: `panel_place=` opens the panel on a page (for example the band's energy plot), and the scene moves into the free space beside it.
- **Pictures at one physical scale**: `length_scale="2mm"` (or cm, in, pt, px) draws one ångström at that length in every picture.
- **Cavity colours**: `cavity_color_scale="plasma"`; regions are coloured by their own cavity's size.
- **Callouts**: labels on lines pointing at atoms, points or cavities, placed live as the view moves.
- **Sharper splits** on high-density screens, and `show_background=False` for transparent pictures and pages.
- Each published release carries unsigned Mac and Windows installers.

## 0.3.1 (2026-12-01)

- First release on PyPI: `pip install cavitas`.
- Edge arrows: at a cell edge the pointer is an arrow towards the next unit cell; dragging an outer edge repeats the cell that way.
- The 1.1 M-atom MD plays at the display's rate with every effect on; link groups move separate viewer pages together; viewer controls fade until hovered (`chrome_on_hover`).
- Board-ready exports that share one player, and a small sealed HTML embed (`View.embed`, `View.embed_parts`).
- `cavitas export` names the missing `export` extra instead of failing on an import.

## 0.3.0 (2026-11-07)

- Cavity regions, channels and their outline drawn on WebGPU; WebGL draws the same scenes.
- No seams between cells: a channel through a cell face has one closed surface, triclinic cells included.
- Smoother region surfaces, channel borders at the edge of the block and the cut plane, and less GPU memory.

## 0.2.0 (2026-11-07)

- Opens CIF (with symmetry), mmCIF, POSCAR/CONTCAR, XDATCAR, XYZ and extended XYZ, PDB, LAMMPS data and dump, ASE `.traj`, and XTC/DCD with a topology.
- The app's workspace: tabs, splits, one shared playhead and camera, each link switchable; NPT runs play with periodic context.
- Cavities as spheres, regions or channels, followed through a run's frames.
- Smooth motion for runs whose cell changes.
