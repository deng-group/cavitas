# Cavitas

`cavitas` is a viewer for periodic materials and their molecular-dynamics runs,
in Jupyter notebooks and from clusters, and a geometry tool for porous
frameworks. It opens CIF, POSCAR, extended XYZ, XDATCAR, ASE trajectory (`.traj`), XTC and DCD files;
plays runs of $10^6$ atoms, streaming the frames from the kernel; puts
structures side by side on one playhead with linked cameras; lets an agent
in a shell read, set and capture the view a person has open and hear the atoms
they pick; and runs deterministic geometric checks. It finds empty cavities in periodic crystal
structures and tests whether a rigid guest molecule can be inserted without an
atom-atom collision. It does not calculate adsorption energies, relax
structures, or generate molecular conformers.

- [docs/quickstart.md](quickstart.md): open a CIF, play an MD run, split
  two structures, a million atoms, a remote kernel.
- [AGENTS.md](../AGENTS.md) and [llms.txt](../skill/llms.txt): for an AI agent using
  cavitas; [docs/agent.md](agent.md): the agent's command line.

**There is no notebook extension to install.** The interactive viewer is one
self-contained HTML page that ships inside the wheel, so there is no JupyterLab
version to match, no `jupyter labextension` step, and nothing to rebuild when
your notebook stack updates. It draws inline in classic Jupyter, JupyterLab, VS
Code notebooks and Colab, in a browser popup from a plain script, and over an
SSH tunnel from a compute server — see [Viewing from another
machine](#viewing-from-another-machine) for the worked example. Installing the
package is the whole installation: `pip install "cavitas[viewer,widget]"` (from a
checkout, `pip install -e ".[viewer,widget]"`). Two optional openers, under
`web/extensions/`, open a structure or trajectory file by double-click: one in
JupyterLab's file browser, one as a VS Code editor.

## Contents

Start with the topic guides in [`docs/`](README.md): figures, the axis
display, light and themes, a band as one still, and the cell and its repeat.
This file is the long reference.

- [What you need](#what-you-need)
- [First use](#first-use)
- [Opening a file in one call](#opening-a-file-in-one-call)
- [The panelled viewer](#the-panelled-viewer)
- [The clearance](#the-clearance)
- [Taking the structure back into Python](#taking-the-structure-back-into-python)
- [Saving a view](#saving-a-view)
- [Keeping a figure as code](#keeping-a-figure-as-code)
- [Viewing from another machine](#viewing-from-another-machine)
- [Mouse controls](#mouse-controls)
- [Camera framing](#camera-framing)
- [Molecules across a cell face](#molecules-across-a-cell-face)
- [Which cavities the panel draws](#which-cavities-the-panel-draws)
- [Cavity marker opacity](#cavity-marker-opacity)
- [Supplying a guest](#supplying-a-guest)
- [Filling several cavities](#filling-several-cavities)
- [Loading series](#loading-series)
- [Symmetry-distinct guest configurations](#symmetry-distinct-guest-configurations)
- [Reading a result](#reading-a-result)
- [Choosing the pose yourself](#choosing-the-pose-yourself)
- [Cavity controls](#cavity-controls)
- [Separating guests and solvent from the framework](#separating-guests-and-solvent-from-the-framework)
- [Guests the structure already had](#guests-the-structure-already-had)
- [Hydrogen placement](#hydrogen-placement)
- [Recipes: regenerating a prepared structure](#recipes-regenerating-a-prepared-structure)
- [Showing a set of structures](#showing-a-set-of-structures)
- [Playing a sequence of frames](#playing-a-sequence-of-frames)
- [Each frame as a figure](#each-frame-as-a-figure)
- [The whole band as one still](#the-whole-band-as-one-still)
- [Two runs side by side](#two-runs-side-by-side)
- [Screening a directory](#screening-a-directory)
- [Exporting a corpus](#exporting-a-corpus)
- [Describing a store in figures](#describing-a-store-in-figures)
- [Checking the symmetry tolerance](#checking-the-symmetry-tolerance)
- [Public API](#public-api)
- [How long it takes](#how-long-it-takes)
- [Project structure](#project-structure)
- [Verify the installation](#verify-the-installation)
- [Common problems](#common-problems)

## What you need

- Python 3.11 or 3.12
- A periodic framework readable by pymatgen, normally a CIF
- A rigid guest from ASE's molecule collection, an XYZ/CIF file, or `ase.Atoms`
- A framework, either empty or with finite guest molecules that can be detected

```bash
pip install "cavitas[viewer]"
```

The `viewer` extra installs notebook visualization. For geometry without an
interactive viewer, use:

```bash
pip install cavitas
```

From a checkout of the repository, for development: `pip install -e ".[viewer,test]"`.

## First use

```python
from pymatgen.core import Structure
from cavitas import analyze_cavities, insert_guest, show, View

framework = Structure.from_file("framework.cif")

# List cavities. Labels are assigned here and remain attached to each object.
# Naming the guest sizes the search to it, so the result means "cavities that
# admit CO2" rather than "clearance maxima above an arbitrary floor".
analysis = analyze_cavities(framework, guest="CO2", top_k=None)
for cavity in analysis:
    print(
        cavity.label,
        f"radius={cavity.free_radius:.3f} Å",
        cavity.fractional_coords,
    )

# In a notebook, inspect the same labelled cavity objects.
viewer = View(framework, cavities=analysis, title="Empty framework")
viewer.show()

# Pass a visible label back to the insertion search.
result = insert_guest(
    framework,
    "CO2",
    cavity="A1",
    cavity_analysis=analysis,
)

print("insertable:", result.insertable)
print("margin (Å):", result.margin)
print("closest contact:", result.closest_contact)
print("principal axis:", result.axis)
print("insertion angles (degrees):", result.angles)
print("shift from cavity centre (A):", result.shift)
print("tilt tolerance (degrees):", result.tilt_tolerance)
print("search resolution:", result.resolution)
print("warnings:", result.warnings)

if result.insertable:
    result.structure.to(filename="framework_with_co2.cif")
    show(result, title="CO2 in cavity A1")
```

`CavityAnalysis` retains the cavity list, the settings that produced it, and the
identity of the empty framework. Insertion validates and reuses that analysis;
`View` then carries the same cavities and the inserted guest indices
into the viewer. None of those later steps performs another cavity search.

`find_cavities` remains available when only a plain list is wanted. Pass that
list as `cavities=` when constructing a `View`; the viewer never starts a
second search when an analysis is supplied.

## Opening a file in one call

The three steps above have a fixed relationship: the cavities are measured on
the structure the viewer is handed, sized to the guest the question is about,
with the molecules the file arrived with left out of the search and kept in the
picture. Nothing about that changes from one file to the next, so it is one
call:

```python
from cavitas import show

viewer = show(
    "20b_alf-sc-c_final.cif",
    guest="CO2",
    cavity_opacity=0.25,
    camera_projection="orthographic",
)
```

`guest="CO2"` explicitly sizes the search. Leave it out on an occupied
structure and Cavitas uses the detected guest automatically when every finite
molecule has one Hill formula and that formula has a tabulated kinetic
diameter. Mixed guests and unknown formulas leave the search unsized rather
than choosing one. `analyze_cavities` remains the explicit low-level call:
without `guest=` it is always unsized. Every cavity is reported rather than the
largest three, the molecules already in the pores are left out of the search
and drawn as guests, and the file is read as written, without reduction to a
primitive cell.
The scene is titled with the file's name unless `title=` says otherwise. Anything
else named in the call is the viewer's, and `viewer.to_pymatgen()` reads the
structure back with whatever was then adjusted by hand.

`View` builds the scene without delivering it. Call `viewer.show()` later, or
use `viewer.serve()` when the destination is known. `mode=` on `show()` or
`View.show()` selects `notebook`, `popup`, or `serve`.

When the cavities are the subject rather than the picture, `load_structure`
stops one step earlier and returns the reading itself:

```python
from cavitas import load_structure

alf = load_structure("20b_alf-sc-c_final.cif", guest="CO2")

print(alf.path.name, len(alf.structure), "sites")
for cavity in alf.analysis:
    print(cavity.label, f"{cavity.free_radius:.3f} A")
print("guest sites already in the file:", alf.guest_indices)

View(alf, cavity_opacity=0.25).show()
```

`LoadedStructure` holds the four answers together — the path, the structure, the
`CavityAnalysis`, and the sites of every finite molecule the file arrived with —
because each is only meaningful about the others. Holding it is also what makes a
second look free: the search ran when the file was read, and `View(alf)` reuses
that same result without searching again.

Further search settings belong to `load_structure`, so that a viewer setting
and a search setting are never read as each other:

```python
loaded = load_structure("framework.cif", guest="CO2", min_radius=3.0)
View(loaded, title="As synthesised")
```

`load_structure` takes them as plain keywords, having no viewer to confuse them
with.

## The viewer

`View` hands a scene to a small application that can change it, rendered by
cavitas's own Three.js scene under `web/src/viewer/gl/`. The renderer and panel
travel inside the page. There is one viewer and one scene representation.

```python
from cavitas import analyze_cavities, insert_guest, show

analysis = analyze_cavities(framework, guest="CO2", top_k=None)
loading = insert_guest(framework, "CO2", cavity=["A1", "A2"], cavity_analysis=analysis)

show(loading, title="CO2 in ALF")
```

An insertion result carries its own cavities, guest sites and poses, so passing
one is enough: each guest's angles and offset open in the panel already filled
in with the values the search reported. A plain structure works too — including
one that already had guests in it when it was read, whose molecules are drawn as
guests and edited in the cavities they sit in; see [Guests the structure already
had](#guests-the-structure-already-had).

**A structure handed no cavities finds its own.** `View(framework)` searches
before it draws, so a framework opens with its cavities already labelled and
drawn rather than as a ball-and-stick model of a cell. It is the same call
`analyze_cavities(framework, top_k=None, auto_exclude_guests=True)` makes, so
what the panel lists is what Python would have reported; a search of a
hundred-atom cell is about a quarter of a second, which is less than the page it
is drawn into costs. Pass `cavities=` to hand over a search of your own —
`cavities=()` says the picture is the structure and nothing else.

Where it is *not* on by default is where a single search would be a claim about
more than one structure: a trajectory, whose markers would stand still while the
atoms move, and a set of structures, where it would be one search per member
before anybody has looked at any of them. Both offer it a structure at a time
instead — **Find cavities**, on the cavity tab and beside **Cavity markers** on
the structure tab, wherever a scene arrived with none. The search runs in the
session that opened the panel, which is also the machine that holds the
structure, and the scene is replaced by the one the search would have produced.
A page saved to disk has no session behind it and shows no button.

**Every copy of that scene is replaced, the notebook's included.** The search
ran in the session, so the session keeps what it found: `viewer.cavities` is the
list on screen, `viewer.analysis` is the `CavityAnalysis` to hand to
`insert_guest`, and `write`, `to_pymatgen` and a model saved through the panel
are all of the scene as it now stands rather than of the one the page was served
with. The window opened beside it is sent the same scene as it arrives — a
window this page opened has no session of its own to ask — and a window opened
after the search opens on it.

One panel floats over the scene, named along its foot. Every section of every
tab is a single line until it is opened, carrying the value it is currently set
to, so a tab arrives as a short list of subjects rather than a column of every
control it owns. Which sections are open is remembered as you move between tabs.

**Structure** holds everything about how the picture is drawn, one subject to a
line: how many cells are drawn along each of a, b and c and which side of the
origin they grow to; how the neighbouring cells are faded, with their cell edges
and the bonds across faces; then one section per thing in the scene — the
framework atoms, the coordination polyhedra, the cavity markers and the guest
atoms. Each of those last sections carries its own switch on its header, so what
is in the picture at all can be changed without opening anything.

The framework and the guests are each drawn from two layers that are turned on
independently — **Spheres** and **Sticks** — rather than from a single mode, so
both on is ball-and-stick, the spheres alone are space-filling and the sticks
alone are licorice with their own joints capped. Four presets set the
combination in one press: **Covalent**, **Whole**, **Ball** and **Stick**. The
spheres carry a **Radius** choice of their own, which is the table they are a
fraction of — **Bonded** is the covalent radius, the size an atom has while
joined to its neighbours, and **Whole** is the van der Waals radius, which is
the surface the cavity search measured its voids against. A layer is turned off
by taking its size to zero, which is what the switch on its header does, so
there is never a second answer to whether something is drawn. The framework
also carries an **Opacity**, for looking into the cell rather than at it. **Cavity
markers** holds the fill, the edge mode and the blending that reach every marker
at once, with what a marker's badge says and where its copies go folded inside
it. **Border** is **None** or **Outline**; choosing Outline reveals its width and
opacity. Opening any cavity includes a direct link back to these shared
settings, and the section carries one the other way to the probe that decides
which cavities are drawn at all.
**Scene** holds the camera as numbers, the presets, the projection, the
gestures, the depth fog and the background. **Export** saves the image, the
structure, or the `View` call that rebuilds what is on screen.

**Cavities** is the cavities themselves: every one with its radius and whether a
guest sits in it. Opening one gives its own colour and opacity, which depart
from the markers' settings for that cavity alone; opening a filled one also
gives that guest's collision margin and its angles and offset as six numbers
that move the scene as they are typed.

Every quantity in the panel can be typed as well as dragged for. Each slider
carries the number it is setting as a field beside it, and each axis triplet — a
guest's angles and offset, and the camera's — carries a track under each of its
three boxes, so a value can be found with the mouse and then said exactly.
Arrow keys step a focused field — by ten with shift, by a tenth with alt — and
**Reset this guest** puts the guest back where the search left it. Editing one guest moves
every drawn copy of it, so a guest repeated into the neighbouring cells stays
consistent with the one being edited.
The panel's left border drags to resize it and the button above it collapses it;
pass `show_panel_toggle=False` to remove that button altogether. On a
screen too narrow to hold both it starts collapsed so the scene is what opens;
where a floating panel would take more than 45% of the viewer's width or need
more than 85% of its height, it opens as the whole viewer rather than a card;
`panel_open=True` overrides that as it does anywhere else.

The button immediately left of the panel control opens the current scene in a
separate synchronized browser window. It starts turned to the camera angles of
the notebook view, then those angles, guest poses, marker changes and panel
state remain live in both directions. Both edges of the window are panel state:
the list on the left is carried the same way the settings on the right are, so
stepping a set in either copy opens that member in the other, and closing or
resizing the list does the same there.

In a notebook, the window button beside the panel's toggle, at the top right,
opens the synchronized browser view. In a standalone browser page the same
button is the full-screen button: it enters the browser's native full-screen
state and the viewer's scene-first mode together, and the browser's own full
screen (F11, or the View menu) enters the same mode. The controls and the
orientation axes stay long enough to be seen going, then fade away so the
structure has the display; bring the pointer to any edge of the screen to fade
them back in, and they fade again a moment after it leaves. A drag on the scene
counts, so turning the structure out to an edge brings them back too. After the
same pause the mouse cursor fades away until it moves again. Esc exits the
browser and scene modes together. A split page does this once for the whole
page: its row, its rail and every pane's controls fade and return together.

The camera's offset and zoom are the one thing deliberately left out of that.
Both are measured from the framing the scene opened at — the whole structure
fitted into the band of canvas the list and the panel leave free — and that
framing is a fact about one window: its size, which of its surfaces are open,
and how large the scene currently is. A notebook cell and a fullscreen window
never agree on it. So each copy pans and zooms for itself and fits the scene to
its own canvas, and a window is free to sit close on one cavity while the
notebook shows the whole cell. What did not survive the numbers being shared was
the picture: every time a search added markers, or a set was stepped to the next
member, the sending copy re-fitted and the far one was moved by numbers whose
origin had just changed underneath them. Either way the window
belongs to the machine running the browser and never to the kernel's machine, so
a VS Code Remote or SSH session puts it on your own desktop, where it can be
made fullscreen with the editor hidden.

Two routes lead to that window and the panel takes whichever the host allows.
Where the browser hands out windows — a page opened from disk, a served page,
JupyterLab in an ordinary tab — this page opens one and writes itself into it,
and the two copies talk directly with nothing in between. VS Code is different:
it sandboxes every notebook output without `allow-popups`, and sandbox
restrictions accumulate down the frame tree, so nothing inside a notebook output
can open a window there at all, whatever the browser's own pop-up setting says.
The panel asks the kernel instead. Python serves the scene on a loopback port
and a link appears under the viewer, which VS Code opens in your own browser. The
window reaches that port directly; the notebook's own frame cannot, because the
same webview declares `connect-src https:` and a frame written with `srcdoc`
inherits its parent's content policy, so the notebook's half of the conversation
travels over the kernel's socket instead. This route needs `anywidget` and a live
kernel, and a viewer displayed without either says so rather than failing quietly.

On a Remote-SSH host that port is on the server and the browser is on your
laptop, so something has to carry it across. Clicking the link does not: a link
clicked in a notebook output is handed to the editor's opener without the flag
that makes it forward a port, so the loopback address arrives at your browser
exactly as written and lands on nothing. Asking the editor directly does. VS Code
runs a small server for its own command line, on a socket named in the
environment of everything it starts — the kernel included — and a request to that
socket is one of the few routes that forwards the port before opening the
address. So the kernel asks, VS Code makes the tunnel, and the window opens on
your laptop with nothing configured and nothing to click twice.

The editor is never handed a port used before. A forward VS Code still holds for
an old number usually pipes to a session that has gone, so every open through the
editor — the window button and `cavitas` on the command line alike — first moves
the page to a port the system has just handed out. If no browser fetches it within
six seconds the page moves once more and the editor is asked again; if that one is
not fetched in four, the `ssh -L` line for the newest port is printed. A move adds
a port and closes none: every address already handed out, its port and its name,
keeps serving the same page until the page or the kernel's hub stops. In a
notebook the move is the hub's, so every scene in it gains the new number together.

Where there is no editor to ask — a notebook served by something else, or a
window that has since closed — the address alone is not enough, and the panel
says so rather than opening a blank tab. The `ssh -L` line that makes the port
reachable is printed under the viewer; run it on your laptop and reload. The port
is a fixed one, 8766 and the three above it for further notebooks, so a forward
set up once keeps working the same way port 8765 does for `cavitas show`:

```
Host mybox
  LocalForward 8766 localhost:8766
  LocalForward 8767 localhost:8767
```

One notebook needs one of those however many scenes it draws. Every viewer in a
kernel is served from that kernel's single port, each under ten hex digits of
its own — `http://localhost:8766/3f9a1c07d2/` — so the second window, and the
sixth, are reached through the forward the first one needed. The digits are what
say which scene; the port on its own answers with the list of them, which is
where to look when a window has been closed and the address with it.

In the linked window that same slot carries an indicator rather than a button: a
window has no use for a control that opens a window, and it does have a question
the notebook does not — whether what is on screen is still following the kernel.
It reads solid while the two copies are in step and faint while a dropped stream
is being remade, which the browser does by itself. Whatever happens to the link
in between, closing the window reports where it was left, so the notebook ends up
holding what was last on screen rather than the last reading that got through.

A drag turns the scene about the middle of what is on the canvas, so a figure
stays framed however far it is turned. `Rotate about > Pointer`, under
**Drag** in the **Interaction** app, is the other reading: the drag then holds
whatever it started on — an atom, a bond, a cavity marker — still under the
pointer and swings the rest of the structure around it, which is how one site
is looked at from every side without chasing it back to the middle each time. A
drag from empty canvas turns about the middle under either setting, and a zoom
is always anchored to the pointer.

**Polyhedra**, on the **Structure** tab, draws each framework node as the solid
the atoms bonded to it enclose — the octahedron of an aluminium, the tetrahedron
of a zeolite's silicon — in the colour of the atom at its centre, from the same
perceived bonds the sticks are already drawn from. The atoms stay drawn inside,
so a bond leaving a node is still followed, and what the solid adds is the
corner- or edge-sharing that leaves the cavity. Nodes are the metal and
metalloid sites; `polyhedra_elements` names them outright instead, and a site
with fewer than four corners, or whose corners are flat, is left as its
atoms because there is no solid to draw. The hulls are solved once in Python and
travel with the scene, so turning them on costs no round trip.

**A cutoff is a cliff, and a distorted structure used to lose its polyhedron to
one.** A bond is perceived when a pair falls inside a sum of covalent radii;
distort the cell and a metal–oxygen pair lands a few thousandths of an angstrom
outside it. The bond is not perceived, the node quietly drops a corner, and
below four corners the octahedron is drawn as a wedge or not at all — a square
pyramid somebody appears to have meant. `polyhedra_from` decides what a corner
may come from:

| | |
|---|---|
| `contacts` | perceived bonds plus the near misses the rule declined by a tenth or less. **The default**, because it is the one that draws the octahedron a distorted cell still has |
| `bonds` | perceived bonds only — the older behaviour — for a picture that must not admit anything the bonding rule refused |
| `nearest` | the `polyhedra_nearest` closest neighbours outright — six by default, the commonest coordination among these sites — for a structure so distorted that even the band misses |

**A declined contact gives a corner and never a stick.** It joins no component,
changes no formula and is never counted as a bond — promoting one to a drawn
stick is refused, because a stick is exactly the claim the cutoff declined to
make. The panel says how many corners came from a refusal, on the polyhedra
row, because a solid drawn that way is a weaker claim than one drawn from bonds
and the two look equally plausible.

A hull is translucent, and so is a cavity marker. A marker primes the depth
buffer against the marker behind it and against nothing else: the hulls and the
lattice's own edges are drawn before every marker in the scene and stand however
the markers are set, so the walls of a void are still in the picture with the
void drawn over them. That was not always so — a solid marker used to prime
depth ahead of both, and it deleted the walls of the very cavity it marked and
cut the cell edges wherever it crossed one. **Blend overlaps**, under **Cavity
markers** on the cavities tab, is now a question about the markers alone: off,
the void at the back is cut where the one in front covers it, so a lattice of
them stays countable; on, they compound. The rims, which are a ring only because
the depth mask hides the rest of them, are the one thing blending cannot keep,
and they are left out while it is on.
**Border** offers **None** and **Outline**, in the same segmented control every
other pair of exclusive choices on the panel uses.
Outline reveals its width in Å and its own opacity, independent of the fill.
Selecting it restores the previous values, or starts at 0.08 Å and 0.65 opacity.
None hides every border, including those on periodic copies, without changing
the marker's measured radius. Outlines are hidden while **Blend overlaps** is on.

In Python, use `cavity_border_mode="none"` to hide borders or
`cavity_border_mode="rim"` with `cavity_border_opacity=0.65` for an outline.
A rim keeps its own opacity even when `cavity_opacity=0`, so a pure-border marker
is still available. The value `"gap"` is no longer accepted; use `"none"`
explicitly.

The scene opens with the depth fog already at 70%. Alt+scroll (⌥+scroll on a Mac) over the scene
moves it, and the same control sits in the **Scene** tab; the readout in the
corner clears it in one press. It is measured against the structure rather than
against the canvas: the setting says how far forward from the *back* of what is
drawn the haze reaches, so at 10% only the last tenth of the scene has receded and
everything nearer is untouched, and at 100% the fade spans the whole depth with
only the frontmost surface left crisp. Raising it therefore takes the lattice
apart from the back, a layer at a time, rather than dimming the picture as a
whole, which is what makes a thick slab read as a surface again. The cavity tags
fade with the markers they name, so a name never floats at full strength in
front of a framework that has gone.

| Input | What it does |
| --- | --- |
| Alt + scroll (⌥ + scroll on a Mac) | Depth fog |
| P | Open or collapse the cavity panel |
| F / C | Fit all cells / the central cell |
| X, Y, Z, I | Look along an axis, or isometric |
| Up / Down | Step a focused number |
| ? | Every shortcut, on screen |

The panel opens on the one cell that was asked about, with plain markers and no
border ring: `repeat` is how many cells are drawn along each axis and starts at
one along all three, and `cavity_border_mode` starts at `"none"`. The polyhedra
start off, because the atoms are what a structure is first read as. All three
are panel settings like any other, so the lattice is repeated, the rings brought
back and the nodes filled in from the **Structure** and **Cavities** sections,
or from the arguments below.

Style settings are also arguments, under the names the rest of the viewer uses,
and they become the panel's starting values rather than fixed properties:

```python
viewer = View(
    loading,
    repeat={"a": {"count": 3, "mode": "both"}, "c": {"count": 2, "mode": "positive"}},
    cavity_opacity=0.35,
    cavity_border_mode="rim",
    cavity_border_opacity=0.65,
    cavity_border_width=0.08,
    periodic_cavity_opacity=0.2,
    periodic_cavity_border_width=0.04,
    periodic_cavity_border_opacity=0.25,
    show_polyhedra=True,
    polyhedra_opacity=0.7,
    background_color="#f7f6f3",
    camera_projection="orthographic",
    rotate_about="pointer",
)
```

The three `periodic_cavity_*` settings reach only the copies in the neighbouring
cells; left unset, a copy fades with the cell it stands in and its border follows
the border of the marker it copies. The copies across a cell face are the same
cavity spilling over the face it sits on, so they always keep that cavity's own
fill, border, colour and name.

The camera is an argument too, and reads back out in the **Scene** tab as the
same six numbers a guest pose is written in — `Angle °` and `Offset Å` as `x`,
`y`, `z` triplets — plus the one number a camera has that a rigid body does not:

```python
viewer = View(
    loading,
    camera_angles=(0.91, -1.57, -0.01),   # extrinsic x-y-z degrees
    camera_offset=(0.0, 1.5, 0.0),        # angstroms across the view
    camera_zoom=1.4,                      # 1 is the whole scene in view
)
```

The angles are extrinsic x-y-z, exactly the convention `rotation_from_angles`
and every guest pose use, so a rotation found in one place can be typed into the
other. All three are measured from the framing the scene would otherwise open
at, which is what makes them worth writing down: zero is square on and centred,
and `camera_zoom=2` is twice as close as the drawn cells in view whatever
the structure is. Any of the three can be left out, and what is left out is left
alone.

The **Auto-save settings** switch (Settings › Preferences) is on by default and keeps the panel's state in
the browser's local storage, in two scopes. A **device profile** holds the
controls you have actually moved — cavity and tag styling, polyhedra, rendering,
repeats, canvas, gestures, panel layout, export options — and carries them into
any scene, so a structure you have never opened starts the way you last left a
viewer. A **scene snapshot**, filed under the structure itself, holds all of
that plus what only means anything there: which cavities are hidden and in what
colour, where the guests were left, where the camera was, and which tab and
groups were open. Eight structures are kept, most recently used first, and a
snapshot is matched to a scene by its cell, framework and cavity names rather
than by its styling, so rerunning a cell with a different `cavity_opacity` still
finds it.

A setting named in Python outranks both. `cavity_opacity=0.25` is that opacity
on every run, whatever a slider was last dragged to, because the call is the
part that is version-controlled and reproducible; everything you did not name is
filled in from memory instead. `title`, `repeat` and the three camera arguments
work the same way, so a pinned view stays pinned while the angles you did not
pin stay where you left them. Pass `remember_settings=False` to neither read nor
update any of it.

In a browser the record is filed under the page's origin, and an origin is the
scheme, the host *and* the port — so a viewer served on whatever port happened
to be free wrote its memory to an address the next run never visited, and
"remember settings" remembered nothing from one run to the next. A viewer that
is not given a port now asks for 8731 before settling for any free one, which
is what lets the second run read what the first one wrote, and what lets an
`ssh -L` set up once keep working. It is a preference and not a requirement:
anything already holding that port sends the server to the kernel's own choice,
exactly as before, and that session simply does not carry its memory forward.
Pass `port=` to name one yourself.

In a notebook the viewer runs in a sandboxed frame with no storage of its own,
so the record is kept on the notebook's origin and handed across; a notebook you
have not trusted strips the script that does the handing, and the viewer then
opens on its defaults rather than failing.

A notebook that is closed and reopened has no kernel behind it, and a widget is
a live view onto one: the viewer cannot come back until the cell is run again.
So the panel photographs itself as it goes, and the widget carries the picture
in its output beside the live view — the way an embedded chart in a slide keeps
a rendered copy of itself. A frontend with a kernel draws the panel and never
looks at the picture; a reopened notebook, a diff on a review page or a rendered
copy on the web shows the scene as it was left instead of an object address.
The first picture is written into the output as soon as it arrives and every
later one at the end of the next cell you run, because writing it redraws the
panel and that is not something to do under the hands adjusting it.

Those fields are live in both directions. Typing moves the camera as the digits
land, and dragging, scrolling or pressing a preset writes back into the fields
on the frame it is drawn in, so the boxes and the picture are never two
different views. **Reset camera** puts it back where the scene opened, and
**Copy this view as Python** on the **Export** tab writes the current camera out
beside the settings that were changed. A zoom of 1 always means the scene as it
now stands, so repeating the lattice a cell further changes the readout without
moving the camera: the scene got bigger, and the number says so.

The image the **Export** tab saves has three settings of its own, which are also
arguments — `image_scale`, `image_transparent` and `image_crop`. The first
enlarges the canvas for the capture alone, so a figure can be exported at print
resolution without the on-screen view changing size. The second gives the file a
transparent background, and does it by taking the scene twice — once over black
and once over white — and solving each pixel's own colour and coverage from the
pair. Clearing the canvas instead does not produce a transparent picture of the
scene, it produces a wrong one: WebGL blends the alpha channel with the same
factors it blends the colours with, so a surface drawn at half opacity lands at
a quarter coverage in a colour already washed towards the clear background, and
a cavity marker exported that way was all but invisible wherever the image was
placed. Two opaque captures settle it exactly, whatever the canvas does with
alpha, and a marker in the file then reads at the strength it reads at on
screen. The third trims the empty margin the
window's shape leaves around the structure: a canvas is the shape of the window
and a crystal is not, so a capture otherwise carries a band of nothing down
whichever side the framing left over. Over a transparent background the trim is
exact — every pixel the scene drew is kept and every clear one discarded — and
over an opaque one it removes what is still the background colour, which means
anything drawn in that colour is treated as background too. A cropped figure
keeps its title, but takes it after the trim rather than before: a caption burnt
into the corner of the canvas is content like any other, so a crop could not
pass it, and a structure framed to one side came back with the title in one
corner, the scene in the far one, and the empty half of the window still between
them. Drawn on afterwards, the title sits in a band above the figure and follows
it instead of pinning it.

`viewer.show()` delivers it inline in a notebook, in a browser popup, or over
an SSH tunnel. The whole application travels inside the page, renderer
included, so a page that has been loaded fetches nothing at all -- not from a
CDN, not from anywhere. A laptop with no internet draws the same picture as
one with. The same thing from the command line:

```powershell
python -m cavitas show framework.cif --guest CO2 --cavities
```

The application is built from the TypeScript sources in `web/` into one
self-contained HTML file that ships inside the package. `web/README.md` covers
rebuilding it; nothing in the Python package needs Node to run.

## The clearance

A cavity's page does not print the guest's collision margin; take the pose back
into Python and measure it there with `cavitas.studio.panel_margin`. The quantity is the
one an insertion search reports. For guest atom *a* and
framework atom *b* at separation *d*, with van der Waals radii ρ,

```text
margin = min over a,b of  d(a,b) − 2^(−1/6) · (ρ_a + ρ_b)
```

The 2^(−1/6) factor converts a Lennard-Jones minimum into the corresponding
collision diameter, so a negative margin means an atom pair sits in the repulsive
part of its own pair potential rather than merely closer than some constant.
PoreBlazer applies the same factor in a purely geometric accessible-surface test,
and the AMBER radii that Chimera's clash tool uses are derived by the same
division.

It is measured against the framework replicated over the
neighbouring cell images and against every other guest at wherever the panel
currently has it — which is what the sequential filling in `insert_guest` also
does. The browser still computes it, to size the offset tracks, and
`tests/test_viewer_contacts.py` holds it to what `pose_contacts` returns while
`web/scripts/contacts.test.mjs` holds the browser to the same recorded numbers.

## Taking the structure back into Python

Adjusting a guest by hand and then saving a CIF does not finish the job: the
file lands beside the *browser*, which over an SSH tunnel is not the machine
holding the interpreter. Ask the viewer for the structure instead.

```python
from cavitas import analyze_cavities, insert_guest, show

analysis = analyze_cavities(framework, guest="CO2", top_k=None)
loading = insert_guest(framework, "CO2", cavity=["A1", "A2"], cavity_analysis=analysis)

viewer = show(loading, title="CO2 in ALF")
```

Turn the guest in the panel, then, in a later cell:

```python
prepared = viewer.to_pymatgen()      # a pymatgen Structure
atoms = viewer.to_ase()              # the same thing as an ase.Atoms
```

Both return the structure exactly as posed on screen, every hand adjustment
included, and both keep the species and site properties of the structure the
scene was built from. The browser download is unchanged and still the right way
to keep a figure.

The panel reports where it stands whenever something changes rather than
answering when asked, which is why the call belongs in a *later* cell: a Jupyter
kernel cannot pump its own message channel from inside the cell that is blocking
on it. Asking before the panel has said anything raises rather than quietly
returning a structure with your adjustments missing.

Two channels carry the report, chosen at run time, and the accessors never learn
which was used:

| Channel | When it is chosen | What it needs |
| --- | --- | --- |
| `widget` | A live Jupyter kernel with `anywidget` installed | `pip install "cavitas[widget]"` — rides the websocket the notebook already holds, so a remote kernel over a plain `ssh -L` needs no extra configuration |
| `loopback` | A page served rather than embedded | Nothing beyond the port you already forwarded to see the scene; use `viewer.serve()` |

The widget is preferred because the loopback needs a port of its own, and over
SSH that port needs its own forward that nothing sets up. A notebook must never
silently land on it. Neither available raises an error naming both.

`cavitas.studio.PanelTransport` is the interface, if a future environment needs a third.

## Saving a view

A viewer writes a model of the scene it opens on, and the structure it is
holding:

```python
loaded_viewer = show(
    loaded,
    cavities=cavities,
    guest_indices=guest_indices,
    periodic_opacity=0.5,
)

loaded_viewer.save_model("loaded")        # GLB unless the path says otherwise
loaded_viewer.save_model("loaded.gltf")   # the same model as JSON plus its buffer
loaded_viewer.save_model("loaded.obj")    # writes loaded.obj and loaded.mtl
loaded_viewer.save_model("loaded.glb", labels=True)  # cavity IDs as geometry

loaded_viewer.save_structure("loaded")    # CIF unless the path says otherwise
loaded_viewer.save_structure("loaded.xyz")  # any format ASE writes
```

`save_model` writes the *opening* scene and needs no browser, so it runs the
same way in a notebook, over a tunnel, and in a job with no display. Once a
panel is on screen it is the only thing that knows what is drawn — a slider
moved, a cavity hidden — and its own Export tab writes that. `save_structure`
reads the structure back from the panel, so it needs a live one; see
[Reading the panel back](#reading-the-panel-back).

Saving a PNG from Python went with the retired viewer, which was the only one
that could be asked for its canvas. The panel's Export tab saves the framing
made with the mouse, and `cavitas.save_frames` writes stills headlessly for a
figure.

The extension decides which of the three exporters runs: `.png` saves the
picture, a model container saves the scene, and anything else is handed to
[ASE](https://ase.gitlab.io/ase/), which writes the structure itself.

PNG export runs in the notebook and downloads the current canvas, so rotations,
zoom, and framing made with the mouse are preserved. Its background is
transparent. It is solved from two opaque captures rather than taken over a
cleared canvas: WebGL blends the alpha channel with the same factors it blends
the colours with, so a surface drawn at opacity `a` over a cleared canvas leaves
`a * a` in the alpha and `a * C` in the colour — a marker at the default half
opacity came out at a quarter coverage in a colour half way to black. One
capture over black and one over white settle both exactly. A filename without an
extension also means PNG.

**Models.** GLB, glTF and OBJ are written to the Python working directory (or
the path supplied), and `save_model` defaults to GLB, which is one
self-contained binary file carrying meshes, materials and opacity together. A
model keeps the shapes the scene is drawn from: an atom is exported as a sphere
and a bond, a lattice edge or a label stroke as a cylinder, at high resolution
— an icosphere of 1280 triangles and a 48-sided rod. glTF containers place those
bodies as instances, so one mesh per shape per colour is shared by every body
that uses it and a large scene stays small. Element colors, cavity colors and
opacity are preserved: each distinct colour becomes one material, blended when
it is translucent, so a faded periodic image arrives faded rather than solid.
OBJ has no instancing and no scene graph, so every body is baked where it stands
— at a lower resolution, because a format that repeats every triangle cannot
afford the glTF one — and the matching MTL material file is always written
beside it, carrying colour and opacity as dissolve.

Cavity ID tags are not exported. A tag is text held in front of a marker so the
cavity can be named on screen, not part of the model, and a model that carries
it cannot be re-labelled by whatever opens it; pass `labels=True` to
`save_model` for the exports that do want the ID baked in as solid 3D strokes.

**Structures.** Every other extension goes to ASE, which is already a
dependency: `.cif`, `.xyz`, `.extxyz`, `.pdb`, `.vasp`, `.traj` and the rest of
[its format table](https://ase.gitlab.io/ase/ase/io/io.html). What is written is
one cell with the lattice and periodicity attached, every guest at the pose it
stands at — the repeats on screen are the same atoms drawn again rather than a
larger structure. Nothing about the drawing goes with it: guests are not marked
with ASE tags, and no tag the structure never carried is invented. An extension
ASE cannot write raises rather than guessing. The panelled viewer writes the
same files from the state the browser reports, with
`View(...).save_structure("panel.xyz")` — beside the interpreter, which over
a tunnel is not where a browser download lands.

HTML is deliberately not an export format: interactive pages are displayed from
memory and are never saved as local files.

### Saving from the panel, in Python

The panel's Export tab writes the same two kinds of file, and it does not write
them itself. A browser download lands beside the *browser* — over a tunnel, a
laptop — and no browser can write a GLB of this scene at all, because the model
exporter is in Python. So the panel says what it drew and what it wants written,
and the session that opened the viewer writes it, in its own working directory:

```python
viewer = View(loaded, cavities=cavities)
viewer.save_directory = "figures"   # optional; the working directory otherwise
viewer.show()                       # or viewer.serve() over a tunnel
```

Press **Save GLB in Python…** and a save dialog opens on the folders of the
machine running Python — the ellipsis is the promise that it will. It opens on
`figures/`, or on the working directory when nothing set one, and offers the
places any save dialog does: home, Desktop, Documents, Downloads. Walk into a
folder, make one, or paste a path; the file name carries the format's extension
and a name already in that folder says so before it is written over. The panel
then shows the path the file landed at, which is a path on that machine.
Structures go the same way, in any format ASE writes.

The picture and the CIF go through the same dialog wherever a session is behind
the page, even though the browser builds both of them: what a browser cannot do
is put them anywhere but its own download folder, on its own machine. Where
there is no session — a page opened from a file, a popup window written by its
opener — the browser saves as it always did, through its own dialog if it has
one and into its download folder if it has not.

This exists because the dialog the operating system would have shown is either
absent or wrong. Chromium is the only engine that offers one to a page at all,
and no engine offers it inside a notebook frame or on an insecure origin; where
one does open, it browses the laptop the browser is on, which over a tunnel is
not where the structure is wanted.

What travels with a model request is the *picture*: the cells that are up and
how faded each is, every cavity marker where the panel put it, the palette the
elements are drawn in and the sizes the sliders were left at. The panel is the
renderer, so the panel is what the model agrees with — a desaturated palette, a
guest faded apart from its framework, or a marker recoloured by hand all leave
in the file exactly as they stand on screen. Cavity ID tags do not: a tag is
screen-facing text, not part of the model.

Two channels carry a request, the same two the panel reports its state over. A
served page posts to the port it was fetched through and is answered directly. A
notebook goes through the widget, and a kernel reads its messages when it is
idle — so a Save pressed while a cell is running is written when that cell
finishes, rather than being lost. A linked window served from a link session
saves on its own port, like any served page; one opened straight into a browser
window carries no channel of its own and offers the browser-side downloads
alone, as does a page shown from a file. Nothing is lost by that: the linked
window holds the same scene, and a model is the scene rather than the view of
it, so the window it was opened from writes the same file.

A request chooses what is written, what it is called and which folder on that
machine it goes in — the third of those being what the dialog is for. The name
is reduced to a bare file name before it is used, so the file lands directly in
the folder that was chosen rather than somewhere reached from it, and a folder
named by a request has to exist already: folders are made by the button that
says so. What the dialog can see is what the interpreter can see, over the same
loopback port or kernel socket the panel already reports its state on.

For a same-name GLB designed for direct PowerPoint insertion, use the package
module. It always exports one crystallographic cell without lattice edges or
periodic images:

```powershell
python -m cavitas.export_ppt_models --cavities --cavity-guest CO2 framework.cif
python -m cavitas.export_ppt_models --guest-start 104 filled-A.cif filled-B.cif
```

The first command includes labelled cavity spheres at 12% opacity, leaving only
a light volume cue while every cavity ID remains an opaque, consistent 3D tag —
the one export that asks for the tags a model otherwise leaves out.
The PowerPoint export uses distinct presentation-safe colors for Al, C, O, and
H, and colors each half-bond to match its endpoint atom. The second command
treats site 104 and every later site as guest atoms and exports the structures
without cavity geometry. Every GLB is written beside its CIF with the same
stem. Single-cell exports unwrap bonded components across periodic boundaries;
periodic closure bonds that require a second atom copy are omitted instead of
being drawn as rods across the cell.

`show` and `View` draw what they are handed. Supplying `cavities`
displays them by default. To keep a previously calculated analysis available
without drawing it, explicitly turn the layer off:

```python
viewer = show(loaded, cavities=analysis, show_cavities=False)
```

## Keeping a figure as code

A code-first plotting library makes a figure by editing a value and re-running.
A GUI-first crystal viewer makes a figure that cannot be reproduced at all — the
sliders that produced it are gone the moment the window closes. Emitting the call
that rebuilds the scene is a third option, and no competing tool offers it.

The loop is: adjust, copy, paste.

1. Drag the scene and move the sliders until the picture is right.
2. Press **Copy this view as Python** on the **Export** tab.
3. Paste it into a notebook and run it.

What lands on the clipboard is the `View(...)` call that rebuilds what is on
screen, carrying the live camera and only the settings that were actually
changed, so it says what was decided rather than restating every default. Every
keyword it writes is one `View` accepts — the setting's own name, snake-cased
— and `tests/test_viewer_web.py` asserts that over the whole settings table
rather than over a list of examples, because the failure mode is a setting added
later with no keyword to match it:

```python
View(
    framework,
    cavities=analysis,
    show_unit_cell=True,
    cavity_opacity=0.35,
    background='#f1f1f1',
    camera_angles=(18.4, -35.2, 0.0),
    camera_offset=(0.0, 0.0, 0.0),
    camera_zoom=1.62,
)
```

The copy glyph on a cavity's page does the same for a guest, writing
the `insert_guest(...)` call that pins it to the pose now on screen:

```python
insert_guest(
    framework,
    "CO2",
    cavity="A1",
    cavity_analysis=analysis,
    angles=(0.0, 89.97, 0.0),
    shift=(0.0, 0.0, 0.0),
)
```

Both are in the same units and under the same names the panel uses, so a value
typed into a field and a value written into a script always mean the same thing.
For a complete record of a prepared structure rather than of a picture, see
[Recipes](#recipes-regenerating-a-prepared-structure).

## Viewing from another machine

`View.show()` delivers a viewer wherever the process happens to be running. In
a notebook it draws inline. In a script on your own machine it opens a browser
window. On a server you reached by SSH it serves the scene and tells you how to
reach it.

For a local popup, `View.show()` builds the current page once in memory and hands it
to the browser through a unique, one-use loopback URL. The response is marked
`Cache-Control: no-store`; no HTML file is created, and the HTTP request sends
the already-built bytes instead of rebuilding the scene.

```python
from cavitas import View

View(framework, cavities=analysis, title="Framework cavities").show()
```

Over SSH that prints the line to run at home, with the port it actually bound:

```text
cavitas is serving on http://127.0.0.1:8000/
From your laptop:  ssh -N -L 8000:127.0.0.1:8000 you@server
Then open:         http://localhost:8000/
```

Run that `ssh` line on your laptop, open the address, and the scene is live in
your own browser: the WebGL runs there, at full speed, and only the page crossed
the link. This is the mechanism to reach for rather than X11 forwarding, which
would run a whole browser on the server and push every frame back over the wire.

The page is served on the loopback interface, so the tunnel is the only way in.
`serve` returns a handle carrying `url`, `tunnel` and `stop()`; pass
`block=True` to hold the session open until Ctrl-C instead.

`host=` binds elsewhere if you knowingly want it reachable without a tunnel,
and two things change when you do — because on a shared machine "anyone who can
reach this port" is everyone with an account:

- **The page is read-only.** Saving writes a file under your uid at a directory
  the request names, browsing lists directories, and the write-back channel is
  how a structure comes home. None of the three is mounted off loopback unless
  `allow_writeback=True` says so in as many words. Looking at a scene needs none
  of them.
- **Every route moves under a one-use secret path**, minted per server start, so
  knowing the host and the port is not knowing the address. The page's own
  requests are relative and follow it unchanged. `handle.url` and the printed
  instructions carry it; anything else is a 404, including the bare port.

A request body is capped at 8 MiB and given its own short read timeout, so a
client that claims a gigabyte is refused before anything is allocated and one
that trickles a byte at a time does not hold a thread indefinitely.

A served panel also answers back over the same port, so the whole preparation
loop works from a laptop against a framework on a compute server:

```python
# On the server, in a script or a shell.
from cavitas import analyze_cavities, insert_guest, View

analysis = analyze_cavities(framework, guest="CO2", top_k=None)
loading = insert_guest(framework, "CO2", cavity=["A1", "A2"], cavity_analysis=analysis)

viewer = View(loading, title="CO2 in ALF")
handle = viewer.serve()          # prints the ssh -L line to run at home
...                              # turn the guests in the browser
prepared = viewer.to_pymatgen()  # the structure as you left it, back on the server
handle.stop()
```

In a notebook on that same server, install `anywidget` instead and skip the
tunnel arithmetic entirely — the report rides the websocket the notebook already
holds. See [Taking the structure back into
Python](#taking-the-structure-back-into-python).

### From inside a batch job

A compute node is usually unreachable from outside the cluster, so a page served
there is a page nothing can open. The answer is a **reverse forward**, and
cavitas performs it rather than telling you to:

```text
cavitas is serving on http://127.0.0.1:8765/
Reverse forward:   forwarded login.cluster:8765 to this job
From your laptop:  ssh -N -L 8765:127.0.0.1:8765 you@login.cluster
Then open:         http://localhost:8765/
```

It knows it is in a job, it knows its own port, and the scheduler already
records the machine the job was submitted from — which is by construction a
machine you can reach, because you reached it to submit. So it runs
`ssh -N -R 8765:127.0.0.1:8765 login.cluster` itself, after which the login
node's own `127.0.0.1:8765` **is** the job's server and **the line you type on
your laptop does not change**. Nothing binds a public interface at either end.

Whether a compute node is allowed to `ssh` back is the cluster's decision and
not cavitas's, so the attempt reports its own result instead of promising one.
When it cannot, the message says so and names the alternative: write the scene
to shared storage and show it from the login node, where one forwarded port
already works.

```python
# in the job
cavitas.View(series, fps=12).write("$SCRATCH/run-38/scene")

# on the login node
cavitas.show("run-38/scene.cavitas.json")
```

Under a notebook started by a job script there is nothing to arrange at all: the
panel's default channel rides the websocket the notebook already holds, which is
the port that job already told you to forward.

`mode=` overrides the guess with `"notebook"`, `"popup"` or `"serve"`.
The renderer travels inside the page, so nothing is fetched over the network
and a machine with no internet is not a special case.

The same thing without writing a script. The package installs a `cavitas`
command, and `python -m cavitas` does the same job wherever that command is not
on the path:

```powershell
cavitas show framework.cif --guest CO2 --cavities
cavitas show framework.cif --guest CO2 --cavities --port 8000
cavitas show filled.cif --guest-start 104
```

Three verbs, one per job: `show` puts structures on screen,
[`batch`](#screening-a-directory) writes one cavity table over a directory, and
[`export`](#exporting-a-corpus) writes the guest-pose vocabulary over a corpus.
`cavitas show` is the same name and the same dispatch as `cavitas.show`, so one
path is the single view and several are [a set](#showing-a-set-of-structures) or
[a sequence](#playing-a-sequence-of-frames). There is no `view` command alias.

Files named with no verb at all are put side by side, one pane each, in one
split page turned and stepped together:

```bash
cavitas neb.traj cineb.traj
cavitas neb.traj cineb.traj --port 8800
```

The page is served on port 8765 until Ctrl-C, its address is printed, and it
opens in a browser wherever one can be reached: the desktop of the machine it
runs on, or, from VS Code's terminal, the browser on the editor's side. Over
plain SSH the address is the one `--link` gives, read-only on the interface the
ssh came in on. One file alone is the single view, delivered the same way.

### Configuring the tunnel once

A command running on the server cannot open a window on your laptop. Nothing can:
SSH carries bytes between the two machines and offers the remote end no way to
reach your desktop, and tools that appear to manage it are running a second
program of their own on the laptop to do the reaching. So the server's whole job
is to serve the scene somewhere predictable and tell you how to get to it, and
the one click is yours to make.

Predictable is the useful part. When `cavitas show` decides to serve a page —
which is what it does whenever the session arrived over SSH — it claims port
8765 unless you name another with `--port`, the same way Jupyter claims 8888 and
TensorBoard 6006. Because the number does not change from run to run, the
forward can be configured once, in `~/.ssh/config` on your laptop:

```
Host mybox
  LocalForward 8765 localhost:8765
```

After that, `ssh mybox` carries the port with it every time. Run
`cavitas show framework.cif` on the server, and the address it prints,
`http://localhost:8765/`, opens in your laptop's browser with nothing further to
set up. If something else on the server already holds the port the command says
so and stops rather than moving quietly to another one, because a viewer that
moved would leave you debugging a forward that was never wrong.

The linked window a notebook panel opens claims 8766 on the same reasoning, and
differs in one way: it does take the next port up when 8766 is busy, because one
kernel per notebook is normal and each may want windows. Four numbers are tried
and then any free one. It is four numbers for four *kernels*, not for four
scenes: a kernel binds one port and mounts every scene it serves under a name of
its own beneath it, so a notebook that draws a dozen viewers still asks for one
forward. Whichever port it lands on, the `ssh -L` line printed under the viewer
names that port rather than the one it hoped for.

### One address you can click

`--link` is the other half of the same problem, for the run where configuring a
forward first is one step too many:

```bash
cavitas show framework.cif --link
```

It reads the machine rather than asking you about it, and there are three
answers, best first.

**An editor started the terminal.** VS Code's extension host leaves its command
line's socket in the environment of everything it spawns, and one of the things
that command line does is open an address externally — which, asked that way,
forwards the port over the SSH connection it already holds before handing the
address to your browser. So the page stays on loopback, and the browser on your
laptop opens by itself. This is why a notebook's linked window has always worked
in VS Code over SSH while the command line did not: the notebook asked, and the
command line did not.

**Plain SSH, no editor.** `SSH_CONNECTION` records the address your client
reached this machine at, and that is the one interface your client is known to
have a route to — it used it to get here. So the page is served there and the
address printed is clickable as it stands:

```text
Open this: http://192.0.2.10:8765/7rK2xQ9mVb4LpT1sWc8NfZ3hJd6yGe0A/

It is served on the address your ssh came in on, so it should open as it
stands. The page is read-only and the address is the secret, so treat it
as one. If nothing answers -- a jump host between you and here, or a
firewall that passes 22 and nothing else -- forward the port instead:
  ssh -N -L 8765:127.0.0.1:8765 you@server
  then open http://localhost:8765/q7mBzSpRrCJjhBDLYgjQi0OM3v4GTPvx/
```

Two things change when a page leaves loopback, and neither is optional.
**It is read-only**: `/export`, `/browse` and `/state` — the routes that write a
file here, list directories here, and carry the panel's structure back — are not
mounted, so nothing the page can be made to post reaches your filesystem.
Looking at a scene, stepping through a set and pressing **Find cavities** all
still work, because all three are reads. **Every route moves under a one-use
secret path**: one `secrets.token_urlsafe` per server start, so knowing the host
and the port is not knowing the address, and the root is a 404. Treat the line
as a password, and `Ctrl-C` when you are done.

It is a good guess and not a promise. Through a jump host the address is the one
the hop can reach rather than the one your laptop can, and a host firewall that
passes 22 and nothing else refuses the connection. Both fail as a tab that never
loads, which is why the forward to fall back on is printed under the address
rather than left to be looked up.

**Neither.** A machine nobody reached over SSH gets what it always got: the page
on loopback and the `ssh -L` line above.

`--link` implies `--mode serve`, binds the interface its route chose, and is
refused alongside `--mode popup`, which is the answer to a different question. A
`--host` you name yourself outranks the route, because naming an interface says
something the environment cannot contradict.

## Mouse controls

| Input | What it does |
| --- | --- |
| Scroll, in a notebook | Scrolls the notebook; the scene stays, and a brief overlay says `Use Ctrl + scroll to zoom` |
| Scroll up / down, on a page of its own | Zoom in / out (two fingers on a trackpad pan) |
| Ctrl + scroll (⌘ + scroll on a Mac), or a pinch | Zoom |
| Left drag | Rotate about the centre, or about what it started on |
| Right drag (or ⌃ + drag on a Mac) | Pan the structure across the view |
| Alt + scroll (⌥ + scroll on a Mac) | Raise or clear the depth fog |

A plain scroll over a scene in a notebook is the notebook's, as over an embedded map: the
page scrolls and the camera does not move. Ctrl + scroll (⌘ + scroll on a Mac) and a pinch
reach the scene. The **Interaction** app on the panel's home sets each of these:
`plain_scroll="auto"` (the page in a notebook, the scene on a page of its own), `"page"`
or `"scene"`; `ctrl_scroll="zoom"` or `"pan"`; `alt_scroll="fog"` or `"off"`; and the
Two fingers reading `scroll="auto"`, `"zoom"` or `"pan"`. The Mac's fog moved from ⌘ to
⌥ when ⌘ + scroll became zoom.

Scrolling up zooms in, which is the opposite of what a molecular viewer
conventionally does, and the right button pans instead of zooming. In the panelled viewer a left drag turns the
scene about the middle of what is on the canvas, so the picture stays framed
however far it is turned; `rotate_about="pointer"`, or **Rotate about >
Pointer** in the **Interaction** app, makes the drag hold whatever it started on
instead, so pressing on an atom keeps that atom still while everything turns
around it. Both are set on every viewer `View` and `show` build;
nothing needs to be passed. The other bindings are the conventional
ones: a middle drag or ctrl-drag also pans, and a shift-drag with the left
button still zooms.

## Camera framing

The camera is orthographic: a cell frame in the picture is a ruler, and under
perspective the near face of it is drawn larger than the far one. Pass
`camera_projection="perspective"` for a picture meant to convey depth rather
than dimension:

```python
viewer = show(loaded, cavities=cavities, camera_projection="perspective")
```

`zoom_to_cell=True` used to fit the camera to the central cell while leaving the
neighbours visible at the edges. The panel frames every drawn cell and lets you
say how close from there, so `camera_zoom` is what replaces it.

The camera is set as numbers — `camera_angles`,
`camera_offset` and `camera_zoom`, all measured from the framing the scene opens
at, and all of them editable in the **Scene** tab while the figure is being
decided. See [the panelled viewer](#the-panelled-viewer) above, and `design.md`
for the convention those fields follow.

## Molecules across a cell face

A CIF keeps every atom inside the cell, so a molecule lying across a face is
stored with the atoms past that face folded back to the opposite one. Drawn as
stored, the molecule looks torn in two: one atom stands alone against the far
wall with a bond stretched across the whole cell.

The viewer reassembles it. Each finite bonded molecule is grown outwards from
its first atom, so every atom is drawn in the image its neighbours are in, and
a molecule that reaches past a face is drawn again in the cell on the other
side of it, where the folded copy used to be. Both copies are whole, so the
molecule reads correctly from either side of the boundary. Where the
neighbouring cell is itself drawn, as it is under `show_periodic_structure_images=True`,
that cell already carries the copy and none is added.

Guest atoms named through `guest_indices` are a molecule of their own whatever
they sit against, so a guest close enough to a wall to read as bonded to it is
still reassembled rather than counted as part of the framework.

An extended framework is left exactly as the file stores it: it is bonded to
its own periodic image, so no image of it is whole, and its stored coordinates
are the ones that fill the cell. Its bonds across the boundary are drawn between
neighbouring cells where those are drawn, and where they are not — at the 1x1x1
repeat the panel opens on — the atom at the far end of each such bond is drawn
where the bond reaches, so nothing inside the cell reads as unbonded. That is
the crystallographic convention rather than this package's invention: VESTA
displays the atoms outside the cell that complete a bond, and Mercury completes
the coordination sphere the same way. Those completing atoms carry only the bond
that brought them in, because the rest of what they are bonded to is a cell
further out.

```python
# Draw the stored image of every atom untouched, as earlier versions did.
viewer = show(
    loaded,
    cavities=cavities,
    whole_molecules=False,
    complete_bonds_across_faces=False,
)

# Reassemble molecules, but do not repeat the ones crossing a face.
viewer = show(loaded, cavities=cavities, show_boundary_molecule_images=False)
```

### Which bonds are drawn, and by what test

The panel draws the bonds this package perceived, not the ones a browser would
work out for itself. That distinction is the whole of whether a metal framework
looks right: a page handed only atom positions bonds two atoms when they sit
within a sum of covalent radii, which is the correct test for C–O and C–H and
too short for every metal–oxygen bond in a coordination framework. A nickel
sitting in a doped aluminium formate, its six Ni–O between 1.94 and 2.42 Å,
drew as a ball with two sticks while the polyhedron built from this package's
own perception sat around it saying six.

The default test is explicit data: Cordero's 2008 covalent radii, multiplied by
1.3, with a 0.4 Å minimum and no metal–metal bonds. This gives Ni–O 2.47 Å,
Al–O 2.43 Å, V–O 2.85 Å, Zr–O 3.13 Å, C–O 1.85 Å and C–H 1.39 Å. The neighbour
search derives its reach from those pair cutoffs, so a Zr–O bond is not silently
clipped by a second global maximum. `DEFAULT_BONDING` is a frozen `Bonding`
value with a SHA-256 digest; `Bonding.vesta_2019()` supplies VESTA's table as a
second preset.

An unusual pair is an absolute override in a bonding JSON file, not a global
float that changes every element at once:

```python
from pathlib import Path
from cavitas import Bonding, analyze_cavities, View

bonding = Bonding(pairs={"Ni-O": 2.50})
analysis = analyze_cavities(framework, bonding=bonding)
viewer = View(framework, cavities=analysis)  # inherits exactly that digest

# The CLI reads the same canonical JSON form.
Path("bonding.json").write_text(bonding.to_json(), encoding="utf-8")
# cavitas show framework.cif --bonding bonding.json
```

`Bonding.to_json()` and `Bonding.read(path)` round-trip that rule. A viewer given
a `CavityAnalysis` inherits `analysis.settings.bonding`; passing a different
`bonding=` is refused with both digests instead of drawing a different topology
over the search. If another program already made the chemical decision, pass
its bonds explicitly as `bonds=[(i, j, image), ...]`, where `image` is the
three-integer periodic image of site `j`. A malformed list is refused by name.

### Bond order

**Multiplicity is perceived, and nothing has to be said.** Every finite
molecule's bonds are read off the topology by what each atom is missing: carbon
holds four bonds and nitrogen three, a perceived structure says how many each
was given, and the difference is what the bonds between two short atoms carry.
A CO2 is drawn with two double bonds, an acetylene with a triple, a benzene
with six delocalized ones in PyMOL's broken-stroke style. A water is drawn with
two single bonds, because nothing about it is missing.

Two rules bound it, and both refuse rather than guess:

- **Only molecules.** An aluminium with six oxygens around it is missing
  nothing and has exceeded nothing — a coordination number is not a valence —
  so an extended framework is never read this way and its sticks stay single.
  What is perceived is perceived about guests.
- **A molecule that does not balance keeps single bonds.** If any atom is still
  short once the pairing is done — a radical, an ion, or a structure read
  without its hydrogens — the whole molecule reverts. Half an answer is not a
  smaller answer: a carbon left two bonds short means the rule is reading
  something it does not understand, and the stroke it already placed is as
  likely to be wrong as the ones it could not.

State them yourself with `bond_orders=[(i, j, order), ...]`, where `order` is 1,
2, 3, or 4 and 4 is the delocalized rendering. A list replaces perception
rather than adding to it, so what is named is what is drawn:

```python
viewer = View(
    structure,
    bonds=[(0, 1, (0, 0, 0)), (1, 2, (0, 0, 0))],
    bond_orders=[(0, 1, 2), (1, 2, 3)],
)
```

`bond_orders=None` draws every bond as a single stick. Every named pair must
already be a perceived or explicitly supplied bond; the overlay changes only
how the stick is drawn, never connectivity, guest detection, coordination, or
cavity analysis. Saved GLB, glTF, and OBJ models preserve the visible lanes and
aromatic strokes.

A pair named without an image takes whichever image it is bonded in, and is
refused by name if it is bonded in none or in more than one. **That is the
spelling to use for anything that moves.** A guest's own bond is
`(0, 0, 0)` while the molecule sits inside the cell and `(-1, 0, 0)` once it
crosses a face, so `bond_orders=[(i, j, image, order), ...]` — the longer
spelling, which names the image outright — is a list written for one frame and
is refused on the frames where the same molecule has drifted over a boundary.
Name the image only for a pair that is genuinely bonded to two of its own
periodic copies.

Distance cannot separate every metal–oxygen framework bond from every
metal-coordinated guest oxygen: both occupy roughly 2.3–2.6 Å. Increasing a
cutoff to keep a stretched framework arm can therefore attach a nearby CO2.
`guest_indices` is the chemical statement that resolves that overlap; pairs
between those sites and the framework are contacts and are never emitted as
bonds. A supplied `bonds=` list naming such a pair is refused by name rather
than quietly shortened — two chemical statements about one pair cannot both be
drawn, and a picture missing the stick you wrote out by hand looks exactly like
one that never had it. Outline the atoms with `parts=` instead, which is
appearance and carries no chemical claim. CrystalNN performed better than a distance table on the measured ALF
frames, but at a higher cost and with results tied to a
pymatgen code version, so it is not the default. Its output can be handed over
through the explicit `bonds=` seam.

Every scene records the bonding JSON, its digest, and each perceived bond's
length and strain. Without a supplied `bond_reference`, strain is relative to
the median length of that element pair in the frame; with one, it uses the same
indexed pair in that reference structure. The Structure tab greys bonds above
its strain slider. That band changes only presentation, never coordination.

### The contacts the rule declined

A cutoff is a cliff, and a picture that draws only what cleared it cannot say
which side of the cliff a pair fell on. A thermally distorted frame of an
aluminium formate put a nickel's sixth Ni–O at 2.481 Å against a cutoff of
2.470 Å: the stick was not drawn, the coordination polyhedron came out as a
five-vertex square pyramid, and the oxygen stood loose beside it looking like an
atom that had never been near. Everything there is correct and none of it is
legible — a refusal by 11 mÅ and a pair that was never close are drawn
identically, as nothing.

So the pairs that reached within a band of their own cutoff and did not clear it
travel with the scene as `declined`, each carrying the length it reached and the
cutoff it was measured against, and the panel dashes them in grey at half a
stick's width. **A declined contact is not a bond**: it joins no component, is
no polyhedron vertex, enters no export, and changes no coordination. It is the
rule's own answer, shown rather than left silent.

Two kinds of pair are left out, because neither is a candidate the rule turned
down. A pair already joined through a shared bonded neighbour is the far corner
of a bond angle — a metal and the carbon behind its own oxygen, at the distance
two bonds put them — and dashing those would report geometry the sticks already
draw. A pair with exactly one atom in `guest_indices` is a contact by statement
rather than by distance, and the guest layer owns it. What is left is close to
pure signal: across framework frames sampled from a corpus of 23,226 distorted
ALF calculations, the whole 25% envelope holds 0.06 contacts per frame, and the
frame above holds one inside the default band — the Ni–O that lost the arm.

`show_declined_bonds=False` turns the layer off; `declined_bond_threshold` is
how far past its cutoff a contact may be and still be dashed, a tenth by
default, and the panel's slider runs out to the quarter Python gathered:

```python
viewer = View(framework, show_declined_bonds=True, declined_bond_threshold=0.05)
[contact] = viewer.document["declined"]       # {'start': 6, 'end': 93, ...}
contact["length"] / contact["cutoff"] - 1     # 0.0043 — declined by 0.4%
```

A contact that should have been a bond is a statement about the rule, not about
the picture, and the fix for one is a `Bonding` value that says so — an absolute
pair cutoff, or another program's bonds through `bonds=`. The dashes are how it
becomes visible that there is something to say.

A scene drawn from a supplied `bonds=` list carries no declined contacts at all,
and the bonding warning stops naming the rule. Both belong to a rule that chose
none of the sticks, and dashing its near misses beside another program's bonds
would split one close pair into two marks over a tenth of an angstrom while
crediting neither chemistry. `polyhedra_from="contacts"` therefore has only the
supplied bonds to build on, which is what that list says the coordination is.

## Which cavities the panel draws

A cavity's free radius is a length: the radius of the largest sphere that sits
at its centre without crossing any van der Waals surface. A floor on it is
therefore a probe, and the floor is how a cell full of clearance maxima becomes
the statement somebody wanted — CO2's kinetic diameter is 3.30 Å, so a 1.65 Å
probe leaves the cavities that admit one.

The search takes that floor as `min_radius`, or sizes it from `guest=`. The
panel's **Probe** on the Cavities tab is the same floor read off an answer the
search has already produced: dragging it draws fewer markers without asking
Python for anything, and the cavities that survive keep the radius, the position
and the label the search gave them.

That is exact rather than approximate, which is the only reason it is offered as
a display control. `find_cavities` drops undersized candidates *before* it merges
the rest by separation, and it merges them in order of decreasing radius, so no
accepted cavity ever depended on one below the floor: the markers left at
probe *r* are exactly those a search with `min_radius=r` would have reported.
Labels are the one thing that does not follow, and deliberately — a cavity keeps
the name the full search gave it rather than being renumbered as the slider
moves, because a label is a name other records refer to.

The scene records the floor it was searched at, and below that there is nothing
to filter: a search run with `guest="CO2"` never refined anything smaller, so no
display control can bring those cavities back. That is the one thing the press
beside the numbers is for.

### One cavity, one mark: spheres or regions

A cavity that is not round — a channel segment, a bent pocket — holds several
clearance maxima. Each cavity is drawn once. Two maxima are the same cavity
unless the lowest clearance on the segment between them is narrower than the
smaller one's free radius by more than 0.4 Å; maxima that the framework's
symmetry relates are grouped alike.

**Cavity mode** on the Cavities tab, `cavity_mode=` in Python, says how:

```python
import cavitas
from ase.io import read
from pymatgen.io.ase import AseAtomsAdaptor

atoms = read("host.extxyz")
cavities = cavitas.analyze_cavities(AseAtomsAdaptor.get_structure(atoms), top_k=None, guest="CO2")
cavitas.save_frames([atoms], "out", cavities=cavities, cavity_mode="spheres")   # each cavity's largest sphere
cavitas.save_frames([atoms], "out", cavities=cavities, cavity_mode="regions")   # each cavity as the space it owns
```

`spheres` (the default) draws each cavity's largest sphere, and the list and
every count are one per cavity. `regions` draws each cavity as the space a
guest's centre can reach from that cavity's maxima (clearance at least half
the search's probe radius), of
whatever shape it has, in its sphere's colour and labelled where its largest
sphere stands. Both are in every scene, so the switch costs nothing. A followed
sequence (Find cavities, then follow) has each frame's own spheres and regions,
which change as it plays. `cavitas.cavity.regions` holds the grouping (`cavity_groups`,
`one_per_cavity`) and the region map (`find_regions`) for use without a viewer.

**Accuracy** on the Cavities tab, `cavity_accuracy=` in Python, says how
closely the viewer searches. `low` (the default) and `medium` read the spheres,
the cavities and their regions off one clearance grid, 0.6 or 0.35 Å apart,
in one pass, where `exact` runs the tessellation
search `analyze_cavities` runs by default. A low search finds the
large cavities where the exact one does, to a few tenths of an ångström and
hundredths of an ångström of radius, and may miss pockets smaller than its
grid. Changing it searches again.

```python
cavities = cavitas.analyze_cavities(AseAtomsAdaptor.get_structure(atoms), top_k=None, guest="CO2", accuracy="low")
cavities.groups       # the cavity each sphere belongs to
cavities.regions      # the region map the same grid gave
cavitas.View(frames, cavity_mode="regions", cavity_accuracy="medium")
```

A sequence's frames are searched as soon as one is, a batch at a time, with a
bar beside the playback controls saying how many are searched and kept; after
that, playing and switching modes search nothing. A cavity's name, colour
and symmetry family are one property and stay with it on every frame: each
frame's cavity space is cut along the first frame's cavities and named as
they are, so a cavity keeps its name while it moves, narrows or pinches, and
is absent while it is closed. A cavity that opens later is named in the
family the framework's symmetry puts it in (B4 beside B1-B3), or in a new
family, and coloured as its family. Colours are one per family. The regions on
screen are those between the two frames the atoms are between, so they grow,
shrink and close as the atoms move, and only the nearest surface is drawn.

### Three controls, and none of them is a search

**Free radius** is the floor above. **Top k** is the count beside it: keep the
biggest *n* of the cavities that clear the floor and hold the rest back, which
is the question `analyze_cavities(top_k=...)` answers at the search. Asking it
on the panel costs nothing, because the cavities are ranked by free radius
already — so `top_k` there and **Top k** here are the same cut, one made
before the answer was stored and one made over it, and neither re-runs the
geometry. It is a field you type into rather than a slider: the number is a
count somebody arrives with — "the three I am writing about" — not one they hunt
for by dragging. **Zero is every cavity and is the default**, because a picture
that quietly drew five of eight would disagree with the analysis printed beside
it. The two compose in the obvious order: the floor first, the count over what
survives it, and the fold's header says how many of how many are left.

**Tolerance** is the third, and it is and it is
not the same kind of thing at all: it is how close two cavities have to sit,
under the framework's own symmetry, before they are one family rather than two.
It decides every label in the list — whether a scene reads `A1 A2 … A8` or `A1 B1
… H1`, for the same cavities in the same places — and it decides nothing else. In
Python it is `label_symprec`, with `label_position_tolerance` beside it.

No default can answer it, because it is a property of the material. A cell
relaxed with guests in it is rarely symmetric to the default hundredth of an
ångström, so it is read as P1, its cavities arrive as one family each, and the
letters end up ranking them by size — well-formed labels that mean something
else. Loosening the tolerance is what recovers the family. What it will *not* do
is invent one: a framework with two distinct cavity environments has two families
at every tolerance that reads it as anything but P1, and the panel says how many
there are under the row.

**A family is drawn in one colour**, the colour of its largest cavity, so what
the grouping says and what the picture says are the same claim. The palette
itself is still handed out by free radius — a scene whose cavities are all their
own family is coloured exactly as it always was — but a family takes its first
member's hue across its whole membership, which is the rule the notebook legend
has always used for its rows.

**Moving it costs nothing, because the search does not depend on it.** The
cavities, their radii and their positions are the same at every tolerance; only
the partition over them moves. So the scene carries the grouping at every rung of
`cavitas.cavity.scan.PANEL_TOLERANCES` — about five milliseconds each while the
document is being built — and the panel walks that ladder with no session at all.
A page written to disk regroups as readily as a live one. The field snaps to a
rung: what is on the ladder is what was measured.

```python
rows = cavitas.scan_tolerances([(name, structure)])   # the whole ladder, measured
cavitas.draw_tolerances(rows, "figures/")             # and where it settles
```

**The merge distance is not on the panel.** How far apart two clearance maxima
have to be before they are two cavities is `min_separation`, and it is decided
*as* the search accepts candidates: a wider one is a different set of cavities
with different labels, and no arithmetic on the scene in front of you will
produce it. It is an argument to `find_cavities`, where a search is described,
rather than a control over an answer already found. Raising it does not group
anything — it drops cavities and moves the maxima that survive.

**The press is for the one thing no number in the panel can do.** Nothing below
the floor the search ran at was ever refined, so the button appears when the free
radius goes below it, and when a scene was handed no cavities at all. It is not
drawn otherwise: a press offered beside a filter would be inviting a search for
an answer already on screen.

**Auto search** is that press as a standing instruction, for stepping a set
whose members arrived without cavities: every scene that opens with none is
searched as it opens. It is off until you turn it on, because the search runs in
*your session* rather than in the page — half a second of a kernel per member,
spent unasked, is not a default anybody chose — and what it turns on is one
search per scene and no more. Three guards make it safe to leave on: a member is
asked about once, never while another search is in flight, and never again after
a refusal, since a structure the session could not search does not become
searchable by being looked at twice. On the far end `cavitas.queries.SearchQueue`
bounds it again — four searches running, a bounded line behind them, and a
request past the end of the line refused in a sentence rather than queued into a
timeout — so a page left on this cannot swamp the session it is asking. A page
with no session behind it does not offer the switch at all. In a sequence whose
framework moves, the switch also follows the cavities through the frames; see
the band section below.

Both of those rows carry an **info glyph**, which is the panel's exception
rather than its habit: a control is supposed to say what it is in its own label,
and `top_k` is a term of art borrowed from the API it mirrors rather than a
description of anything. The glyph opens a sentence on hover, on focus and on a
press.

```python
viewer = cavitas.View(framework)   # the panel sends minRadius when you press,
                                       # and the merge distance the scene ran at
```

## Cavity marker opacity

A marker is a void, so it blends with whatever lies behind it, and overlapping
cavities compound: two markers at `cavity_opacity=0.5` reach 0.75 where they
cross, so a cluster of touching cavities can be told apart and counted. Markers
used to prime the depth buffer, which leaves only the nearest translucent
surface at each pixel — two overlapping cavities then rendered exactly like
one, and a cavity sitting behind another was not merely dim but absent. The
framework layers behind a marker are visible through it as well. Each
cavity still carries its own opacity, so one can be brought forward without
touching the rest of the scene.

Every marker is one sphere drawn on its front faces alone, and it renders at
exactly the opacity it is given, whatever its radius and however far the scene
is zoomed. Markers used to carry a wireframe outline drawn on top of the fill
at the same opacity, which doubled it wherever a line fell. Because a
tessellated sphere is drawn on the same 32x20 grid whatever its radius, those
lines covered about a tenth of a small marker but a fortieth of a large one, so
two cavities sharing a `cavity_opacity` rendered up to 16% apart and the smaller
looked the more solid. Markers now sit slightly lighter than they did; raise
`cavity_opacity` if you want the old weight.

A cavity's label badge is painted in the colour its marker actually shows — the
cavity colour composited over the canvas at that marker's own opacity — and its
text turns dark or white to stay readable on it. A badge at full strength read
as a saturated disc dropped on a pale marker, and since the badge is a fixed
size on screen it covers most of a small cavity, which then looked nothing like
the cavities around it.

```python
viewer = show(
    framework,
    cavities=cavities,
    cavity_opacity=0.5,                                  # every marker in the cell under study
    cavity_overrides={"A1": {"opacity": 0.9}},           # this cavity only
)
```

`cavity_overrides` is keyed by family (`"A"`) or cavity (`"A1"`) label, as the
search printed them, and takes `color`, `opacity` and `hidden`; a cavity's own
entry wins over its family's. An unknown label raises with the available ones
listed. It is what the Cavities tab's per-group and per-cavity controls set, and
what "Copy this view as Python" writes for them; see `docs/python-keywords.md`.

A marker repeated into a neighbouring cell fades by the same factor that cell's
framework does, which keeps the surrounding lattice receding as one picture:
the default `cavity_opacity=0.5` with `periodic_opacity=0.5` draws the repeated
markers at 0.25 (the default `periodic_opacity` is 1, which leaves them at 0.5). Pass `periodic_cavity_opacity` to pin every repeated marker to a
fixed opacity instead, and `boundary_cavity_opacity` to do the same for the
wrapped images drawn by `show_boundary_cavity_images`; both otherwise follow
the opacity of the cavity they copy.

`guest_opacity` does for the guests what `cavity_opacity` does for the markers,
except that it is one setting for all of them: every guest is drawn at that
strength, in the cell under study and in every repeat of it, which is what a
figure wants when the point is the framework a loading sits in rather than the
loading itself. At the default 1 a guest is solid, as before. A guest repeated
into a neighbouring cell fades from there by `periodic_guest_opacity`, so
`guest_opacity=0.6` with `periodic_guest_opacity=0.2` draws the
repeated guests at 0.12 and the lattice still recedes as one picture; the
default `periodic_guest_opacity` is 1, so a repeated guest is drawn as solid as
its original. The
**Guests** section of the panel's **Structure** tab is the same setting under
the mouse.

How big the atoms and bonds are drawn is one question asked of the whole scene.
`atom_radii` chooses the table — `"covalent"`, the size an atom has while it is
bonded, or `"vdw"`, the room it keeps from an atom it is not joined to and the
one the cavities were measured against. `atom_scale` is the fraction of that
radius a sphere is drawn at, and `stick_radius` the thickness of a bond in
angstrom; zero on either draws that layer not at all. A carbon in the framework
and a carbon in a guest sitting inside it are the same element at the same
radius, so those three draw every atom and every bond in the picture.

Either half may be told to depart, which is what a guest drawn thin against the
walls it is being fitted to needs. `guest_style_override=True` puts
`guest_atom_radii`, `guest_atom_scale` and `guest_stick_radius` in force for the
guests alone, and `framework_style_override=True` does the same for the
framework through `framework_atom_radii`, `framework_atom_scale` and
`framework_stick_radius`. Naming a half's size without naming its switch turns
that switch on, so a call written before the switches existed draws the picture
it always drew. The panel says the same thing: **Atoms and bonds** on the
**Structure** tab carries the presets and the two layers, with a **Framework
override** and a **Guest override** underneath reading `shared` until one is
switched on.

Fading a guest makes the walls visible through it and makes the guest itself
harder to find, so `show_guest_edge` is the other half: every guest is traced
with a line of its own, in `guest_edge_color` at `guest_edge_width` angstroms
and `guest_edge_opacity`, which does not follow the guest's own fade. The line
is the silhouette of the *molecule* rather than of each of its atoms, so a CO2
is one closed shape however far its spheres overlap. With `guest_edge_through`
— on by default — it is drawn through whatever stands in front of it, so a
guest buried two cells deep still says where it is. That is the one mark in the
scene a camera could not have taken, and it is why it is asked for rather than
assumed. It is a viewer effect and not geometry: an image capture carries it,
an exported model does not. `framework_opacity` is the blunter instrument for
the same problem, and turns the host itself down.

### Styling and marking a set of atoms

`show_guest_edge` traces the guests because the guests are what the viewer knew
how to name. `parts` makes the same mark available to any set of atoms you can
name in Python:

```python
viewer = show(
    alf,
    parts={
        "co2":   "guest",
        "nodes": {"sites": [4, 5, 6], "edge_color": "#ff3b30"},
        "wall":  {"sites": "framework", "edge": False},
    },
)
```

A part is a name, the sites it holds, and how it is drawn. The value is either a
selector — `"guest"`, `"framework"`, `"all"`, or a list of site indices — or a
mapping carrying `sites` beside the style keys `edge`, `edge_color`,
`edge_width`, `edge_through` and `edge_opacity`, which mean for a part what the
`guest_edge_*` arguments mean for the guests. Naming a part is asking for it to
be marked, so the border is on unless the part says `edge=False`, and the call
reports what each selector caught and which defaults it took:

```
parts drawn — co2 (3 atoms), nodes (3 atoms, #ff3b30), wall (72 atoms, no border).
Unstated borders are #ffffff at 0.06 Å, drawn through the structure.
```

The count is the part worth reading. A selector that meant to name a CO2 and
named four hundred atoms is the common mistake, and it shows there rather than
in the picture.

A part may also override only the atom and bond fields it needs:

```python
show(
    alf,
    parts={
        # `guest` is a selector shortcut; the style mechanism is the same one
        # available to every explicit set of site indices.
        "co2": {
            "sites": "guest",
            "edge": False,
            "periodic_opacity": 0.0,
        },
        "active site": {
            "sites": [4, 5, 6],
            "fog": 0.0,
            "atom_radii": "covalent",
            "atom_scale": 0.75,
            "stick_radius": 0.08,
        },
    },
)
```

The six selective keys are `opacity`, `periodic_opacity`, `fog`, `atom_radii`,
`atom_scale` and `stick_radius`; `stack` and `edge_group`, below, say where the
part is painted and what it is traced with. Their precedence is the shared scene setting,
then the guest/framework shortcut, then the named part. An omitted field keeps
the value below it. A repeated copy is drawn at `opacity * periodic_opacity`:
zero hides that part in neighbouring cells, while one disables its periodic
fade. A part's own `periodic_opacity` applies to its supplemental periodic
context copies too, multiplied by `periodic_context_opacity`, so a part naming
any set of sites can remove only that set's periodic copies. The guest shortcut
`periodic_guest_opacity` fades neighbouring cells only; a guest's boundary copy
completes the cell under study and is drawn at the context layer's opacity.

`fog` is the depth-haze level for that part, using the same exponential-squared
density as the scene-wide `fog` setting. Set it to `0.0` to keep one atom or
named set crisp while the rest of the structure recedes; a list containing one
site is the individual-atom form.

`stack` takes a part out of the scene and paints it over the top, at that place
in the order: drawn after everything without a stack and after every lower one,
on a cleared depth buffer, so it lands on the page whole rather than being cut
by whatever it stands behind. Inside the part the depth test is untouched, so
its own sticks still sit inside its own atoms. It is a claim about the picture
and not about the structure — a stacked part is no longer where the geometry
says it is on screen — and it is what turns several positions of one molecule
into layers somebody can read the shape of. [`save_trace`](#the-whole-band-as-one-still)
is built on it.

`edge_group` names a silhouette several parts share. An edge is normally cut
from its own part's union, so two parts drawn over each other are traced
separately; parts naming the same group are traced as one shape while each keeps
its own fill. That is the difference between a stack of outlined layers and one
outline around the whole stack. The renderer has seven stencil bits, and a group
of any size spends one of them.

**An atom belongs to at most one part.** Two parts claiming the same atom raises
and names both, rather than letting whichever was written last quietly win — the
colours in the picture should not depend on the order the call was typed in.
`"guest"` and `"framework"` are resolved against this structure on every run, so
a re-analysis with a different bonding rule marks the guests that rule found.

A part can also name bonds outright, which matters in one case: putting one atom
of a bonded pair into a part of its own puts the two ends into different draw
groups, and a stick has one opacity where its two ends now have two, so the stick
between them is dropped. Naming it keeps it.

```python
parts={"carbon": {"sites": [4], "bonds": [(4, 5)]}}
```

A part can only mark a bond the bonding rule already perceived; it cannot invent
one, for the reason the page never perceives bonds for itself.

Parts are appearance and nothing else. `guest_indices` is a chemical statement —
it decides which pairs are contacts rather than bonds, which molecules are
reassembled whole, and which sites a cavity search stands away from — and
nothing in `parts` reaches any of that. Naming a part can change the picture and
can never change a number. Like the guest edge, a part's border is a viewer
effect: an image capture carries it, an exported model does not.

Each part records what its sites *are* — the element and where it sits in the
cell — alongside the indices it names them by. An index is only true of the
structure it was taken from, and re-reading a file through a different parser or
sorting the sites re-points every one of them at a different atom without
anything looking wrong. So a part handed back to a later run is checked, and a
site that now holds a different atom raises by name:

```
part 'co2' names site 12, which held C where this part was recorded and holds
Al now; the structure has been reordered since.
```

`cavitas.studio.parts.rebind_parts` is the way through that: it moves a part onto
the reordered structure by what each atom is rather than by where it used to sit.
`verify_parts=False` skips the check for a caller who knows the indices are the
ones it means.

`show_boundary_cavity_images` treats a cavity as the body it is: the marker
reaches its free radius past its centre, so one touching or crossing a cell face
is drawn on both sides of it, exactly as a molecule crossing that face is, and a
centre that has already passed over the face brings its marker back into the
cell. `boundary_cavity_tolerance` widens that reach in angstroms, for a marker
that stops just short of a face.

## Supplying a guest

All supported inputs become the same internal rigid `Guest` representation.

```python
from pathlib import Path
from ase.build import molecule
from cavitas import insert_guest

from_database = insert_guest(
    framework, "CO2", cavity="A1", cavities=cavities
)
from_file = insert_guest(
    framework, Path("co2.xyz"), cavity="A1", cavities=cavities
)
from_atoms = insert_guest(
    framework, molecule("CO2"), cavity="A1", cavities=cavities
)
```

File inputs must be `pathlib.Path` objects ending in `.xyz` or `.cif`. Plain
strings are interpreted as ASE molecule names.

## Filling several cavities

`cavity` also takes a list of labels. The cavities are filled in the order
written, and the call returns a `MultiInsertionResult` whose `structure`
carries every guest placed.

```python
loading = insert_guest(
    framework,
    "CO2",
    cavity=["A1", "A2"],
    cavities=cavities,
)

print("all placed:", loading.insertable)
for result in loading.results:
    print(result.cavity.label, result.insertable, f"{result.margin:.3f} Å")

loading.structure.to(filename="framework_with_two_co2.cif")
```

Filling is sequential, not independent: each cavity is searched against the
framework plus the guests already placed, so a guest avoids its neighbours and
not only the walls. Order therefore matters, and the tightest cavities are
worth naming first, while they still have the most room to work with. A cavity
that admits no pose is reported in its own result and skipped; the ones after
it are still tried, and `insertable` is `True` only when every cavity named was
filled. A repeated label is rejected, because one cavity takes one guest.

| Field | Meaning |
| --- | --- |
| `insertable` | `True` when every cavity named was given a pose |
| `results` | One `InsertionResult` per cavity named, in that order |
| `structure` | Framework plus every guest placed, or `None` when none were |
| `warnings` | Each cavity's warnings, prefixed with the label that raised them |

## Loading series

Once one guest is placed, the usual next question is what two of them do, and
three. `loading_series` answers all of them in one call.

```python
from cavitas import analyze_cavities, loading_series

analysis = analyze_cavities(framework, guest="CO2", top_k=None)
labels = [cavity.label for cavity in analysis]

for rung in loading_series(framework, "CO2", cavity=labels[:4], cavity_analysis=analysis):
    print(rung.count, rung.filled, rung.skipped, len(rung.structure))
    rung.structure.to(filename=f"loading_{rung.count}.cif")
```

`loadings=` names which rungs you want, counted from the front of the cavity
list; the default is every one from a single guest up to the whole list.

Nothing new is invented. Filling is sequential, so the four-guest run already
contains the one-, two- and three-guest runs inside it, and each shallower rung
is that prefix rather than a fresh search: the structure at loading three is
exactly what `insert_guest(cavity=labels[:3])` produces, and `rung.result` is a
full `MultiInsertionResult`. Order still decides the answer — the tightest
cavities are worth naming first, while they still have the most room — and a
cavity admitting no pose is still reported in `rung.skipped` rather than ending
the run.

## Symmetry-distinct guest configurations

A framework with eight equivalent cavities and two guests to place offers
twenty-eight pairs, and most of them are the same arrangement under a different
name. Running a calculation on each is running the same calculation several times
over.

```python
from cavitas import analyze_cavities, distinct_guest_configurations

analysis = analyze_cavities(framework, guest="CO2", top_k=None)
result = distinct_guest_configurations(
    framework,
    "CO2",
    count=2,
    cavity_analysis=analysis,
    orientation_count=12,
)

print(len(result), "of", result.naive_count)
for entry in result.configurations:
    print([(place.cavity, place.angles) for place in entry.placements], entry.multiplicity)
```

Each placement carries the cavity label and an `(x, y, z)` Euler triple, so it
can be handed straight back to `insert_guest`. Each kept configuration carries
the `multiplicity` it stands for, and every discarded one names the operation
that made it a duplicate, so the reduction can be checked rather than trusted:

```python
for dropped in result.discarded[:5]:
    print(dropped.placements, "->", result.operation_for(dropped).describe())
```

This is the one part of Cavitas with no reference implementation to check
against. Derivative superstructure enumeration — Hart and Forcade's algorithm, in
`enumlib`, `supercell` and `icet` — quotients occupations of lattice *sites*, and
a guest is not an occupation: it carries three rotational degrees of freedom as
well as a position. Site-Occupancy Disorder comes closest, carrying a molecule
through the reduction as a spherical placeholder and assigning it a random
orientation on the way out. The orientation is the gap.

Three parameters decide the answer and all three are stated in the result.
`orientation_count` sizes the SO(3) grid before the guest's own rotations are
quotiented out of it — without that quotient a linear molecule such as CO2 has
every orientation counted twice, through the flip of its own axis.
`angle_tolerance` decides when two orientations are the same one and defaults to
half the grid's angular spacing, which is the only value tied to anything: two
grid orientations sit about one spacing apart, so half of it can never merge two
of them. `position_tolerance` is separate and in ångströms, because a single
combined tolerance accepts a match where the centre lands and the orientation
does not. Cavity centres are matched modulo lattice translations, since an
operation may carry a cavity onto a periodic image of another.

The count is a binomial times a power, so it turns from small to impossible over
one or two steps of either argument. Above 200,000 configurations the call
refuses and says which knob to turn.

## Reading a result

| Field | Meaning |
| --- | --- |
| `insertable` | `True` when the best sampled pose has a non-negative collision margin |
| `margin` | Smallest scaled atom-surface clearance in ångströms; larger is more comfortable |
| `closest_contact` | Real distance and the guest/framework element pair setting the margin |
| `axis` | Unit vector of the placed guest's longest principal axis |
| `angles` | Insertion angle as an `(x, y, z)` Euler triple in degrees |
| `shift` | Offset of the placed guest from the cavity centre, in ångströms |
| `tilt_tolerance` | Smallest tested tilt before the accepted pose clashes |
| `resolution` | Translation spacing and effective angular spacing actually searched |
| `warnings` | Periodic-image, rigidity, or failed-search cautions |
| `structure` | Framework plus guest when insertable; otherwise `None` |

A negative result means that no valid pose was found at the reported finite
sampling resolution. It is not a mathematical proof that no pose exists.

## Choosing the pose yourself

`angles` and `shift` are also arguments. They say where the guest goes rather
than asking where it fits best, and they take exactly the values a result
reports, so a pose found by a search can be typed straight back in.

```python
result = insert_guest(
    framework,
    "CO2",
    cavity="A1",
    cavities=cavities,
    angles=(0.0, 90.0, 0.0),   # x, y, z Euler angles in degrees
    shift=(0.3, 0.0, -0.2),    # offset from the cavity centre, in angstroms
)
```

Each pins one half of the pose and neither requires the other: with only
`angles` the guest is still moved around the cavity at that orientation, with
only `shift` it is still turned in place at that point, and with both the single
pose named is measured and reported. `resolution` reports what was actually
searched, so a pinned half shows as one orientation or one translation with a
spacing of zero rather than quoting a sampling that never ran.

The convention is extrinsic x-y-z: rotate the guest about the global x axis,
then y, then z, around its own centre of mass. `cavitas.rotation_from_angles`
and `cavitas.euler_angles` convert between a triple and a rotation matrix if you
need to compose one yourself.

A pinned pose is measured, not vetted. If it clashes, the result comes back with
`insertable=False`, the negative margin, and the contact that caused it, because
that is the answer to "does this pose fit?". A shift that leaves the cavity, or
lands nearer a different cavity, is placed and measured all the same, with a
warning saying so.

The default collision scale is exposed as `cavitas.SIGMA_SCALE`. Override it
only when you have a deliberate alternative contact convention:

```python
result = insert_guest(
    framework,
    "CO2",
    cavity="A1",
    cavities=cavities,
    collision_scale=0.90,
    translation_spacing=0.1,
    orientation_count=1000,
)
```

Smaller translation spacing and larger orientation counts improve sampling but
increase runtime. Start with defaults for final work; use coarser settings for
quick exploratory checks.

## Cavity controls

```python
cavities = find_cavities(
    framework,
    top_k=None,             # Return every qualifying cavity.
    auto_exclude_guests=False,  # Omit finite molecules from an occupied CIF.
    guest="CO2",            # Size min_radius to this molecule.
    min_radius=None,        # Ignore smaller void maxima, in Å. Overrides guest.
    min_separation=2.0,     # Merge nearby maxima, in Å.
    refine=True,            # Polish radical-tessellation vertices.
    require_maximum=True,   # Discard candidates that are not clearance maxima.
    stationarity_tolerance=1e-2,   # Active-set width for that test, in Å.
    backend="native",       # The radical tessellation.
    label_symprec=0.01,     # Space-group tolerance that groups cavities, in Å.
    label_angle_symprec=5.0,   # Its angle tolerance, in degrees.
    label_position_tolerance=0.1,  # When an image lands on another cavity, in Å.
)
```

### What a cavity label means, and what decides it

A label is a name other records refer to, so it is worth knowing how it is
made. The **letter is the symmetry family** the cavity belongs to — the orbit of
the framework's own space-group operations — and the **number is the member**
within it. In the reference cell, eight CO2-sized cavities come back as
`A1 A2 B1 B2 B3 B4 B5 B6`: two families, of two and six.

Which cavities count as one family is decided by `label_symprec`, the distance
the space-group determination may call agreement. It matters more than a
tolerance usually does:

- At `0.01` — the default, and the value the rest of the package hands spglib —
  a relaxed or lightly perturbed cell is still read with the symmetry it was
  built with.
- Tighter, a thousandth of an ångström of thermal noise is enough to make the
  framework P1. Every cavity is then its own family, and the letters rank the
  cavities by free radius instead of grouping them — **well-formed labels that
  mean something else**, with nothing to warn you.

A label is also scoped to one structure at one set of settings: it renumbers
when either changes, so it is not a global identifier. Compare cavities across
frames through the cavity centre, which every export tier carries as
`cavity_fractional`.

Which tolerance a material wants is a question about that material, so cavitas
measures it rather than asserting one — see
[Checking the symmetry tolerance](#checking-the-symmetry-tolerance).

### Occupied CIFs

An occupied structure can be searched as its empty host without editing the
CIF or knowing where its guest atoms occur in the site list:

```python
from pymatgen.core import Structure
from cavitas import find_cavities, find_guest_molecules

occupied = Structure.from_file("filled-framework.cif")
guest_molecules = find_guest_molecules(occupied)
print(guest_molecules)  # tuples of zero-based site indices, one per molecule

cavities = find_cavities(
    occupied,
    top_k=None,
    guest="CO2",
    auto_exclude_guests=True,
)
```

The detector perceives periodic bonds under `DEFAULT_BONDING`. A component that bonds onto
its own image is framework; finite components alongside it are guests and are
excluded from the cavity tessellation. If no extended framework is found,
nothing is excluded, so a molecular crystal is not silently emptied. For
unusual bonding, pass a `Bonding` value or exact `bonds=[(i, j, image), ...]`,
or continue to pass exact `excluded_indices` manually.

The viewer command exposes the same workflow and also styles detected sites as
guests:

```powershell
python -m cavitas show filled-framework.cif --cavities --guest CO2 --auto-guests
```

Two independent gates decide what is returned.

`require_maximum` applies a first-order optimality test. Clearance is a max-min
function, so a point is a local maximum exactly when the unit vectors towards
its tangent atoms enclose the origin; a small linear programme decides this.
The test introduces no chemical threshold and removes refinement artefacts
rather than small cavities. It is needed because cavity centres in a symmetric
crystal are degenerate tangencies — twelve atoms at the large cavity of
aluminium formate, eight at the small one, against four at a generic Voronoi
vertex — so the tessellation must joggle its input, and the refiner can stall on
the resulting scatter. Set it to `False` only to reproduce the unguarded result.

`guest` applies the second gate. It sizes the inclusion floor from the guest's
kinetic diameter, using the table in `cavitas.radii`. Passing `min_radius`
explicitly overrides it. With no guest the floor falls back to 0.3 Å, which
reports every maximum, including interstitial voids too small for any molecule.

Cavitas reports how large a cavity is, not whether a guest can reach it.
Earlier versions carried a `Cavity.accessible` flag from a probe-percolation
test over the rigid structure; it has been removed. That test asks whether a
rigid sphere of the guest's kinetic radius percolates a single static snapshot,
which is not the question the flag was read as answering. A framework whose
porosity is thermally gated — aluminium formate admits CO2 by rotating its
formate ligands — reports every cavity sealed under it, which is true of the
snapshot and badly misleading about the material. Reinstating accessibility
means first settling which probe it should ask about, not restoring the same
flood fill.

Both gates are geometric filters on candidates, never verdicts on uptake. The
probe is a sphere and the framework is rigid, which the underlying method states
as its main deficiency.

## Separating guests and solvent from the framework

An as-synthesised structure usually arrives with something already inside it —
the solvent it was crystallised from, the template it was grown around, a guest
from a previous experiment. Removing that is a mandatory preparation step, not an
optional one, and Cavitas does the geometric half of it.

```python
from cavitas import find_guest_molecules

for molecule in find_guest_molecules(structure):
    print(molecule, [structure[index].specie.symbol for index in molecule])
```

`find_guest_molecules` returns one tuple of zero-based site indices per finite
molecule. It works from periodic bond topology: a bonded component that reaches
onto its own periodic image is framework, and finite components sitting beside it
are not. If no extended component can be found, nothing is guessed — that is what
stops a molecular crystal being mistaken for an empty host. `bonding=` names the
same pinned decision used by the cavity search and both viewers.

The same decision drives a cavity search directly:

```python
analysis = analyze_cavities(structure, guest="CO2", auto_exclude_guests=True, top_k=None)
```

**What this decides, and what it does not.** It performs the topological
separation: which atoms form the extended framework, and which form finite
molecules inside it. It makes no chemical judgement about which of those
molecules is safe to remove — whether a coordinated solvent is structural, or
whether the framework survives its loss, is exactly the question the dedicated
tools in this space are still arguing about, and Cavitas does not answer it. The
list it returns is a list of finite molecules, not a list of things you should
delete.

## Guests the structure already had

Removing what a file arrived with is one thing to do about it. Keeping it is the
other: a CIF with CO2 already in its pores is a structure whose guests are the
subject, and Cavitas treats them as guests rather than as anonymous atoms.

The cavity search already looks past them. `auto_exclude_guests=True` reports
the empty host's cavities from the occupied file, and the viewers then pick the
same molecules out and hand each one to the cavity it sits in:

```python
from cavitas import analyze_cavities, show

analysis = analyze_cavities(occupied, guest="CO2", auto_exclude_guests=True, top_k=None)
viewer = show(occupied, cavities=analysis, title="As synthesised")
```

Nothing else is needed. Each CO2 is drawn as a guest rather than as framework,
the cavity holding it is listed as filled, and opening that cavity in the
**Cavities** tab gives its collision margin and the same six fields a freshly
placed guest gets. `viewer.to_pymatgen()` returns the structure with every hand
adjustment applied, exactly as it does after an insertion.

The one difference is where the numbers start. A search reports the pose it
found, so its guest opens at the angles and offset it was placed at. Nothing
reported an orientation for a guest that was already in the file, so **the
structure as it arrived is that guest's zero**: the fields open at
`(0, 0, 0)`, an angle typed into them says how far the molecule has been turned
from where the file had it, and **Reset this guest** puts it back there.

The same thing without a viewer, for a script that already knows the pose it
wants:

```python
from cavitas import adjust_guest, find_existing_guests

for guest in find_existing_guests(occupied, analysis):
    print(guest.label or "(no cavity)", guest.formula, guest.sites)

turned = adjust_guest(occupied, "B1", angles=(0.0, 90.0, 0.0), cavities=analysis)
```

`find_existing_guests` returns one `ExistingGuest` per finite molecule: the
sites it occupies, the cavity it sits in, and the body frame it can be turned
in. `adjust_guest` applies a pose to the guest in one named cavity and returns a
fresh structure, which is what the copy glyph on a cavity's page writes out for a
guest it did not place. Both read the pose the way `insert_guest` reads it —
extrinsic x-y-z degrees about the guest's own centre of mass, and an offset from
the cavity centre in ångströms.

### A guest in a band

A sequence is many structures behind one page — the images of a NEB band, the
frames of a trajectory — and its guest is somewhere else in every one of them.
So the pose fields are read against **the frame on screen**: they open at zero
on each image, an angle says how far the molecule has been turned from where
that image has it, the offset says how far it has been moved from there, and
**Reset this guest** puts it back.

**A pose belongs to the frame it was set on.** The fields move the guest in the
frame on screen and in no other, because the images of one list need not be one
motion, and along one band the framework can close or split the cavity the
guest was named for: the same offset can be harmless in one image and inside a
wall in the next. To use a pose elsewhere, press **Copy to all** on the page's
**Other frames** row (or **Joined**, when the sequence has cuts in it); each
copy is read against that frame's own guest, and **Reset all** clears them.
**Reset this guest** puts back only this cavity's guest on the frame on screen.

What comes back is the same image, adjusted. `viewer.to_pymatgen()`,
`viewer.save_structure()` and the panel's own Save all hand over the frame that
was on screen when they were asked, with the guest where that frame's fields
left it. `viewer.to_pymatgen(frame=k)` hands over image `k` instead, and
`viewer.posed_frames()` hands over every image, in order, each with its own
adjustments. Nothing is written back to the files the frames were read from;
the panel never edits them.

```python
band = [Structure.from_file(image) for image in sorted(path.glob("[0-9][0-9].cif"))]
viewer = cavitas.show(band, query="the band")
# press Find cavities, open the guest's cavity, scrub to an image, turn the guest, then:
adjusted = viewer.to_pymatgen()      # that image, with the guest as it now sits
images = viewer.posed_frames()       # the whole band, each image with its own pose
```

When the framework moves along the band and **Auto search** is on, every image
is searched with the same settings once the scene's own search has answered,
and each cavity is linked to the next image's by overlap, so the markers become
each image's own: a cavity that splits is drawn as `A2a` and `A2b`, one that
closes disappears, one that opens is `N1`. The images are searched side by side
in worker processes the session spawns once and keeps, as many as the search
queue allows (eight at most). A plain `python script.py` gets threads instead, because a spawned worker runs the parent's script again before it does anything else. With the switch
off, the markers are the reference frame's cavities drawn over every image.
Followed cavities move with the atoms, on the same curve and the same clock:
between two images each cavity travels from its place on one to its place on
the other, a cavity that splits divides into its halves, two that merge run
together, one that opens grows out of nothing and one that closes shrinks into
it. Each is built once and moved, not rebuilt on every image, so a band with
its cavities on plays as fast as one without. The guest's page then says which
followed cavity holds the guest on each image, and **In A1** (on the Other frames row)
copies a pose to exactly the run of images the guest is still in that cavity.

A guest is posed on its cavity's page: press the cavity's row. The gizmo on the
page is the corner triad drawn on the molecule's own axes, so it turns as the
guest turns — drag a ring to turn it about that axis, an arm end to slide it
along that axis, the centre hub to slide it in the plane of the screen — and the offset tracks reach through the nearest wall,
so a severe steric crash can be set on purpose.

The copy glyph beside **Reset this guest** writes the `adjust_guest` call for that image and says
which image it is. A guest that has migrated out of the cavity it was named
under is still edited under that cavity's row — the row follows the molecule,
not the pore — but `adjust_guest` names the guest by cavity, so it refuses by
name if you run the call against an image where the molecule has left.

A guest is matched to a cavity when its centre of mass falls inside that
cavity's free sphere, and each cavity takes at most one guest. A molecule that
falls inside no reported cavity is still drawn as a guest and still returned by
`find_existing_guests`, with an empty label: it has no cavity to be named or
edited under. Widen the reach with `cavity_distance=` on the search, or
`guest_cavity_distance=` on either viewer, when a guest sits further out than
its cavity's own radius. `detect_guests=False` turns the whole thing off and
draws those molecules as framework, which is what both viewers did before.

## Hydrogen placement

X-rays scatter from electron density, and a hydrogen's density sits displaced
along the bond towards its heavier partner, so a refined X-ray X–H distance is
short by 0.1 to 0.2 Å. A hydrogen pointing into a channel that is too short
leaves the aperture too wide, and every clearance and free radius in the
structure comes out too large in the same direction. In aluminium formate that
difference was measured to be the whole cause of a pore-volume overshoot.

`analyze_cavities` checks for it and warns before it reports a radius:

```text
HydrogenPlacementWarning: hydrogen positions look like a riding-model X-ray
refinement: 24 C(sp2)-H at 0.930 A (X-ray 0.93, neutron 1.08, short by 0.150).
Short X-H distances leave every clearance and free radius in this structure too
large by roughly the shortfall.
```

Pass `check_hydrogens=False` to silence it. It is a warning about the input and
not a property of the search: it is not part of `CavitySearchSettings` and
changes nothing about what is found.

`check_hydrogen_positions` returns the report on its own, and
`normalise_hydrogens` applies the standard correction — extend each bond vector
to the neutron distance, keeping its direction, which is what the Cambridge
Structural Database's own normalisation does:

```python
from cavitas import check_hydrogen_positions, normalise_hydrogens

report = check_hydrogen_positions(structure, warn=False)
if report.riding_model:
    structure = normalise_hydrogens(structure)
```

The reference distances, from neutron diffraction (Allen & Bruno, *Acta Cryst.*
B66 (2010) 380), are in `cavitas.REFERENCE_DISTANCES`:

| Bond | Neutron | Typical X-ray | Shortfall |
| --- | --- | --- | --- |
| C(sp²)–H | 1.08 Å | 0.93 Å | 0.15 Å |
| C(sp³)–H | 1.10 Å | 0.97 Å | 0.13 Å |
| N–H | 1.01 Å | 0.88 Å | 0.13 Å |
| O–H | 0.97 Å | 0.82 Å | 0.15 Å |

The structure is never corrected behind your back. A riding-model refinement
produces these distances by design rather than by error — they are the correct
X-ray-apparent values, and they become wrong only when read as internuclear ones.
Which hydrogen positions to trust is a crystallographic judgement, and it belongs
to whoever supplied the file.

## Recipes: regenerating a prepared structure

A prepared structure that cannot be made again is not a research artefact. A
recipe is the small record that regenerates one: the cavity search settings, the
fingerprint of the framework they were run against, the guest, and each guest's
angles and offset.

```python
from cavitas import Recipe, build_recipe, replay_recipe

recipe = build_recipe(loading, guest="CO2")
recipe.write("prepared.json")
```

Months later, or on someone else's machine:

```python
recipe = Recipe.read("prepared.json")
again = replay_recipe(recipe, Structure.from_file("framework.cif"))
assert again.structure is not None
```

Replaying against the framework the recipe names reproduces the structure
exactly. Replaying against anything else raises, naming the fingerprint
mismatch — which is the failure worth catching loudly, because the cavity labels
would still resolve and the answer would still look like a structure. Pass
`cavity_analysis=` to skip the search when you already hold it.

To record a pose you adjusted in the panel rather than the one the search found,
hand the recipe the panel's own state:

```python
recipe = build_recipe(loading, guest="CO2", poses=viewer.panel_state()["poses"])
```

The guest is asked for rather than read off the result, because a guest may
arrive as an `ase.Atoms` built in the session — and an object built in a session
is exactly what a recipe cannot promise to rebuild. Name the g2 molecule or the
file instead.

A recipe records what was decided, not what came out, and it does not vouch for
the input. A clearance computed on a chemically wrong framework is a correct
number about a wrong structure, and replaying reproduces both faithfully.

## Showing a set of structures

One verb puts anything on screen, and reads off what it was handed what kind of
thing it is:

```python
import cavitas

cavitas.show("alf.cif")                              # one structure
cavitas.show(rows, query="margin < 0.2 A")           # a set, with a list beside it
cavitas.show(frames, fps=12)                         # a sequence, played
```

```powershell
cavitas show alf.cif
cavitas show structures/*.cif --query "margin < 0.2 A"
cavitas show frames/*.cif --fps 12
```

A **set** is what an agent hands a person: the structures that survived a
filter, each carrying the numbers that selected it. It opens with a list on the
left edge of the window and `‹ ›` — permanent controls, not a hover affordance —
stepping through the members. All four arrow keys do the same, since the list is
read down and stepped across: `←` and `↑` go back, `→` and `↓` go on. `L` closes
the list, and the arrows disable at the ends rather than wrapping: a set is not a
carousel, and looping silently back to the first member loses your place in a
conversation about which structures matter.

Closing the list does not put the set away. Its toggle and two arrows stay in
the same three top-left slots whether the list is open or closed, because a set
is usually shut to get the scene back rather than to stop walking it — and a
member you can only reach by re-opening a surface you have just put away is a
member behind two presses. The highlighted row already shows the current
position, so no numeric index is repeated beside the arrows.

The list is the settings panel mirrored: the same width, the same height, the
same inset, and controls that do not move when it opens. It does not repeat the
selected member above the list: the highlighted row is its one title. A row is
two lines — the identifier, and the formula set the way a journal sets one,
Al₁₈C₂₈H₂₄O₅₆ rather than `Al18C28H24O56` — with a copy
glyph for the identifier, since a content hash is something you paste. It draws
no numbers: the set arrives sorted by the value the query was about, so position
in the list is the ranking, and a bare figure beside it would invite a reading of
"good" and "bad" that only a clearance can carry. The numbers are in the values
you handed over, in the `repr` below, and in the notebook that asked for them.
The orientation gizmo moves aside for the list instead of the list stopping
short of the gizmo.

The list is one of the things a linked window carries, so the member the list is
open on is the member both copies draw: step it in the notebook and the window
follows, step it in the window and the notebook does. A set small enough to ride
inside the page — five to fifty members, which is what a filter hands over —
steps in both copies at once; a set too large to carry asks the kernel for the
member that was opened, and a window opened as a browser pop-up has no kernel to
ask, so there the row says `unavailable` rather than drawing the wrong
structure. The window a notebook serves over its own port (VS Code, or a Remote
SSH session) asks and answers like any served page.

Every part of the list appears only when it has more than one thing to say. One
member and there is no list at all — the page is the single view cavitas has
always drawn, so passing a one-element list is never worse than passing the
element.

### The loop this closes

```python
import cavitas, pandas as pd

rows = pd.read_parquet("poses/guest_poses.parquet")
cavitas.show(rows[rows.margin < 0.2], query="margin < 0.2 A", of=len(rows))
```

`show` takes the shape you already have, so nothing has to be reshaped first: a
**DataFrame** sliced out of [the export's table](#exporting-a-corpus), a list of
structures, a list of `(structure, {name: value})` pairs, or a list of paths. A
table names its members by locator rather than carrying them, so `structures=`
says where those files are — or `{"structures": "..."}` in `cavitas.json` says
it once.

### What it returns, and why it is text

```python
>>> cavitas.show(rows[rows.margin < 0.2], query="margin < 0.2 A", of=10137)
12 of 10,137 structures, sorted by margin, worst margin -0.031 · open http://localhost:8765/ · ssh -N -L 8765:127.0.0.1:8765 you@server · 0.4 MB page
```

Whoever called this may not be able to see the scene. So the returned object's
`repr` **is** the message to pass on — the count, the sort, the worst value, the
address and the tunnel — which means it cannot be paraphrased wrong. The
returned `View` owns the delivery, and `.stop()` stops a served page.

### The one ambiguity, and how it is settled

A set and a sequence are the same Python type, `list[Structure]`, and they are
also the same thing to look at: **a list of frames with a playhead in it.**
Every one of these plays, every one of them lists its frames, and what `query=`
decides is not the controls but how the frames are stored and what the strip
says they are:

| handed | shown |
| --- | --- |
| one structure, result, or path | the single view |
| more than one of anything | its frames, with a playhead and a list beside them |
| a path ending `.cavitas.json` | the scene written in it |

**There are two things to look at and not three.** A structure, or frames of
one. Structures that correspond ride as one document and twelve bytes an atom
per frame, which is what lets the playhead draw the motion between two of them;
structures that do not ride as documents of their own, because there is no
motion between them to draw. That is a storage decision taken from the data —
it is why a sequence of a thousand frames is a page and a gallery of a thousand
members is not — and it is never an argument, because the caller has no way to
know the answer and cavitas has every fact it needs. What comes back reports
which it chose, as `storage`: `packed`, `documents`, or `one`.

`kind=` settles only the question a caller can actually answer, which is
whether a list of one thing is a detail view or a one-frame list: `"structure"`
or `"frames"`. It used to offer `"selection"` and `"trajectory"` as well, and
`query=` used to pick between them before correspondence was tested at all —
so a reaction path whose images agree atom for atom was stored as a gallery of
strangers, and cut between rather than moved between, because its caller had
written down where it came from. A query says what was tested. It says nothing
about whether the results are the same structure.

**A ragged list used to be refused**, naming `cavitas.show(items, query="...")`
as the call that works — which drew the same structures without a playhead, and
is how a reaction path came to be shown as a gallery. It is not refused now: it
is frames, with a cut wherever two of them do not correspond, and a set that was
never filtered says what it is (`7 structures`) rather than being asked for a
predicate it does not have.

Cavity markers are off for a set by default: half a second of geometry per
member, spent silently, is not what somebody asked for when they asked to look
at a list, and the numbers in the list are what say why the members are there.
`cavities=True` runs the search per member. An existing, uniquely identified
guest species sizes that search automatically; `guest="CO2"` instead asks
Cavitas to place a new CO2 in each cavity found.

### Naming the members

A row draws what it has and never the same fact twice. It has at most three
things to draw:

| on the row | where it comes from |
| --- | --- |
| the title | a `title` among the values, or the `title=` of a `SelectionItem` |
| the identifier | the table's locator column, a `locator` among the values, a path, or the target's own `locator`/`name` |
| the formula | counted off the scene that was built, always |

```python
cavitas.show(
    [(structure, {"title": "CO2 in the large cage", "locator": digest, "margin": 0.12}), ...],
    query="margin < 0.2 A",
)
```

The title leads, the identifier sits under it in the mono face with the copy
glyph on its line, and the formula is last. A `title` is words for a reader, so
it is not one of the values a row can lead with or be sorted by — it comes out
of the mapping rather than staying in it, exactly as a `title` column does in a
table.

**The title never replaces the identifier**, because the identifier is what the
next call takes and what a person pastes. And a member that has no identifier is
not given one: a structure handed over in memory has no locator, and a reduced
formula standing in for one would print the row's own formula line twice, in two
spellings, with a copy glyph beside the half that is not a key. Such a row is
its title and its formula, or — titled by nothing either — its formula alone.

`View` builds the page without showing it, for a caller who wants to write it or
inspect it before delivery. `show` builds and presents the same `View` in one
call.

## Playing a sequence of frames

PyMOL's sense of the word: the frames of one structure, played on screen at a
rate you can type.

```python
series = cavitas.loading_series(structure, "CO2", cavity=["A1", "B1", "B2"])
cavitas.show(series, fps=12)
```

Play is in the persistent top-left control row — the second control, after the
list's own toggle and before its two arrows, and it is there whether the page
holds a sequence or a set. It is half of one capsule, cut down the middle: the Play
verb on the left, and on the right a caret that drops the frame rate under it — the typeable `fps` number with
0.5, 1, 1.5 and 3 a press away. The caret is there in every state, so the rate
can be set before pressing play rather than only after. While the frames run
Play becomes Stop and the two arrows go faint and stop taking presses — they
keep their places, so nothing in the row moves. `Space` performs
the same Play/Stop action. The Scene tab keeps the exact typeable frame field
and its full-width scrub track.

**A sequence has the list too.** Its rows are the frames' own captions — the
`labels=` you passed, or the frame numbers — one line each, with no identifier
to copy and no formula, because every frame of a sequence is the same compound
and printing it forty times says nothing forty times. It opens closed, since a
six-hundred-frame run is not a thing to read down; `L` or the toggle opens it.

**The playhead is a fixed track down the left edge of the window.** It stands
in the column the top-left buttons stand in, and it is there whether the list is
open or shut and whether the frames are playing or stopped — one fact, one
indicator, one place. Its handle is a cylinder standing in the track, half
the column wide and the buttons' own box tall, in the same white with the same
hairline. The bar it rides is one width and two weights — dark above the handle
for what has been played, faint below it for what is still ahead — and the part
ahead is drawn in segments, one per step, so a step whose
two frames do not correspond is a gap in it: a reaction path is a line and a
gallery of unrelated structures is a column of gaps. Dragging the handle scrubs,
it takes the arrow keys, and holding it pauses the clock without ending the play
session; releasing continues from the frame chosen. While the frames run the
handle travels continuously rather than ticking once a frame, because the
playback clock writes its position between frames. The list keeps its own
scrollbar down the right edge: two facts, an edge each.

**The list's two arrows collapse while the clock runs.** Stepping by hand
against a running clock is a press the clock takes back a third of a second
later, so they leave and the rate button takes the space, on one curve, in one
motion. Play is second in the row — after the list toggle and before the arrows
— so that nothing to the left of a vanishing control moves when it vanishes.

**The frames loop, and nothing on screen says otherwise.** Playing is for
reading a sequence rather than watching it out, and a band is stepped back and
forth between two of its images, so the loop is the behaviour that never needs
pressing for. The other two are named in the call:
`playback_mode="once"` stops on the final frame, and
`playback_mode="ping-pong"` walks `1 … n … 1` without inventing an endpoint
outside the sequence.

**A rate the renderer cannot meet drops frames rather than stretching the
sequence**, so a hundred frames at ten a second take ten seconds on any machine,
which is the convention NGL, VMD and PyMOL all use. The popover says the rate
asked for and nothing else: a measured rate printed beside it spent a line on
`measuring…` for the first second of every play, and the limits it also printed
are the number field's own ends.

Both `show` and `View` take what the package already produces: the
`loading_series` tuple, a `MultiInsertionResult`, a `ConfigurationSet`, a
`pandas` table of locators, or a plain sequence of `Structure` or `ase.Atoms`.

### Naming the frames

The fold says `Frame 3 of 40 · 2 guests`: the number is always there, and the
caption beside it is what the sequence has to say about itself. A loading series
says how many guests are in, a `ConfigurationSet` says which configuration this
is — and a plain list of structures has nothing to say, so its caption is the
frame number and nothing more. `labels=` puts your own words there, one per
frame:

```python
cavitas.show(frames, fps=6, labels=[f"{temperature} K" for temperature in temperatures])
```

It is one per frame or none — a partial list is refused rather than padded —
and it never replaces the frame number, which is what a scrub bar is read
against. `View(frames, labels=[...])` does the same without showing it.
A caption is a row's title, and a row's title is its caption: the strip prints
one and the playhead names the other, and they were two vocabularies for one
thing until the two halves of this were merged.

### What is decided once, and stays decided

Four things, each invisible in the data and each therefore stated here:

- **One site list for the sequence, with a per-frame presence flag.** The rungs
  of a loading series hold different numbers of guest atoms, so the site list is
  their union and each rung says which of them it has. There are no coordinate
  deltas: they would break seeking and accumulate error.
- **The frames are unwrapped along the sequence.** Coordinates are stored wrapped
  into the cell, so a guest crossing a face would teleport by a lattice vector
  between two frames. Each atom's step is taken through the minimum image and
  accumulated, which is why nothing flickers.
- **One lattice for the sequence.** The cell edges, the periodic images and the
  cavity markers are all drawn from one cell, so a sequence whose cell changes is
  refused by name rather than drawn against the wrong one. Show those as a set.
- **Cavities are fixed, and no clearance is interpolated.** When the framework
  moves, the markers are the reference frame's cavities and the panel says so. A
  margin on screen has to name the frame it was measured at.
- **Bonds are perceived once, at load.** They do not pop in and out during
  playback. PyMOL and VMD behave the same way.

### One periodic context for the whole frame list

Compatible embedded frame lists and trajectories are scanned before display.
Finite molecules are assembled and unwrapped as whole units. All frames share
one conservative motion envelope and a fixed sparse set of periodic atom
copies, including the atoms needed to finish boundary bonds. Rotational sweeps
are included, not just their endpoints. A copy remains present throughout the
sequence even when it no longer touches a cell face in the current frame.

`Structure → Neighbouring cells → Periodic context` owns this separate layer.
Its header switch shows or hides the supplemental copies without changing the
ordinary lattice repeat. `Auto` chooses the coverage; `Manual` adds
`Padding · Å` around the selected block of cells, still using the whole
sequence. `Guests` takes the guests out of the layer without touching the
framework: the copies are removed rather than faded, so a guest under study
exists once, in the cell, while the wall around it still reads as continuous.
Its completion atoms go with it, as they do when the whole layer is switched
off. The layer's own opacity defaults to `1.00`, so a context copy, framework
or guest, matches what it completes; `periodic_guest_opacity` fades only the
ordinary lattice repeat. A named part's explicit `periodic_opacity` applies to
its context copies, multiplied by the layer opacity. All
four settings are included in “Copy this view as Python”; an explicit Python
argument overrides the panel.

```python
cavitas.show(band, query="starting band", value="image", sort="image",
             periodic_context="auto", camera_projection="orthographic")
# Extra neighbourhood, fixed across the entire sequence:
cavitas.show(band, query="starting band", value="image", sort="image",
             periodic_context="manual", boundary_padding=2.0)
# Hide the context layer without changing repeat=:
cavitas.show(band, query="starting band", value="image", sort="image",
             show_periodic_context=False)
# Keep the framework continuous and leave the guests out of it:
cavitas.show(band, query="starting band", value="image", sort="image",
             show_guest_periodic_context=False)
# Fade context independently when full-strength copies are not wanted:
cavitas.show(band, query="starting band", value="image", sort="image",
             periodic_context_opacity=0.6)
```

The camera fits the common envelope and remains fixed on member changes.
Supplemental copies use the context opacity together with any part's own
periodic opacity. Structural exports retain the source atom count;
screenshots and model exports include the drawn copies. Manual padding also
works for a single structure.

Cavity searches preserve each member's continuous coordinates, correspondence
and shared periodic coverage. Search results update the cavity layer without
rebuilding the framework or restarting its rotation/translation. While an
automatic search is pending, the previous frame's markers stay visible. Matched
cavities move and resize continuously when the answer arrives; unmatched voids
(including splits and merges) fade out and in. A late answer for a frame already
left is cached without changing the current frame. Existing notebook outputs
keep their loaded Python objects and embedded application; after updating
Cavitas, restart the kernel and rerun the display cells to use the new code.

Changes in atom membership, incompatible cells and ambiguous matching split
coverage into compatible runs and cut at the boundary. Lazy selections are
not claimed to have a whole-list context: use `embed=True` to scan and embed a
list larger than the automatic embedding budget. Non-adjacent member jumps
cut; adjacent forward and reverse steps use the same inferred correspondence.
This is a display interpolation, not an additional NEB calculation.

Site order is atom identity throughout a sequence. A finite molecule may move
further than the framework distance ceiling, and it may deform while it does —
a reaction path deforms the thing that reacts, and a stretched bond says
nothing about which atom is which. The one thing asked of a molecule's travel
is that the periodic image it arrived in is unambiguous. Symmetry never
exchanges indistinguishable atoms' display tracks, and nearly linear molecules
do not acquire extra axial spin from small coordinate distortions.

**A molecule that deformed is still the same molecule; it simply is not
morphed as a rigid body.** Shape decides how a step is *drawn*, never whether
the sequence holds. A NEB band whose guest stretches a bond at the saddle stays
one continuous sequence, and that one step interpolates atom by atom.

**When a set handed over as one sequence is drawn as several, it says so**, by
raising `SequenceCutWarning` and naming the members that do not continue the
sequence before them and why:

```
SequenceCutWarning: 2 of 29 members do not continue the sequence before them,
so this set is drawn as 3 separate runs: member 14 (indexed framework sites
exceed the matching distance), member 15 (...). A cut member keeps its own
coordinates, and no atom is carried across the join.
```

### Morphing from one frame to the next

A sequence interpolates between its frames rather than snapping, because the
difference between two frames is usually what somebody is looking at.

```python
cavitas.show(frames, fps=12)                       # morphs, by default
cavitas.show(frames, fps=12, transition="cut")     # snaps, as it always did
cavitas.show(frames, transition_duration=450)      # a step taken by hand, in ms
```

**A morph is a difference made visible and never a path.** The atoms the two
frames agree are the same one slide. A whole molecule may translate between
cavities when the periodic image it lands in is unique. A step whose correspondence cannot be found **cuts** and says why. An interpolated picture is not a computed structure:
no clearance is shown for it, and no in-between is ever written to a file.

**A step taken by hand lasts 600 ms.** This is intentionally slower than routine
interface feedback: the transition is an inspection aid, giving the eye time to
follow individual atoms through a substantial structural change rather than
merely acknowledging a click. `transition_duration` accepts 60 to 2000 ms.

**It does not scale with how far the atoms moved, and that is a refusal rather
than an oversight.** Material ties duration to travel distance with a linear
rule, and for an interface that is right — a sheet crossing the screen should
take longer than a checkbox. Here it is not. A step whose duration depended on
the data would make the timing of a recorded movie a function of the structure,
so two exports of the same sequence at the same requested rate would not line
up. A predictable step is worth more than a better-feeling one in a tool whose
output is a figure.

**The motion itself is eased, and continuous playback is not.** A discrete step
— an arrow key, a typed frame number, a row in the list — is eased with
smoothstep, `3t² − 2t³`, which is exactly half way at half time. It is
symmetric because neither structure is arriving or leaving; both are already on
screen. Easing each frame of a *playing* sequence would turn twelve frames a
second into twelve stop-and-go pulses, so playback fills its frame interval at
a constant rate instead. No curve that overshoots is admissible anywhere: an
atom drawn past its endpoint is an atom drawn where neither frame puts it.

**A molecule that turns is interpolated as a body, not atom by atom.** A
straight line between two positions of a turning molecule is a chord, and a
chord cuts inside the arc — a CO₂ oxygen 1.16 Å from its carbon loses 0.040 Å
of that at 30°, 0.34 Å at 90°, and the whole 1.16 Å at a half turn, where the
molecule passes through its own centroid. So each rigid unit is rotated about
its own centroid while that centroid travels straight. That is deliberately not
the true rigid motion, which is a screw: both structures state where the
centroid is, and neither states that it travelled a helix to get there.

`Transition` in the Scene tab carries the two controls, and a `Last step` row
saying what the step onto this frame actually did:

```
3 → 4 · given 107 · 1 guest arrives
3 → 4 · given 104 · whole molecules · worst 2.31 A
7 → 8 · cut · lattice differs
```

**`given` means the site list said which atom is which** — the same atoms in the
same order, or the prefix a loading series has. The largest displacement is
printed beside the count so an unexpectedly large indexed move remains visible.

Frames agree by site order. Each adjacent pair is checked, and the result is
per gap rather than per sequence — so a sequence may morph across some of its
steps and cut across others:

| rung | when | cost |
| --- | --- | --- |
| `identical` / `prefix` | the site list says which atom is which; indexed finite molecules may move beyond 1.5 Å, deforming or not | given correspondence |
| `none` | different lattice, reordered atoms, unmatched host, or an ambiguous molecular image | it cuts, and `SequenceCutWarning` says so |

A sequence in which *no* two adjacent frames correspond is refused outright,
naming the call that works, because that is a set of unrelated structures and
not one structure's frames.

**pymatgen's `StructureMatcher` is deliberately not used.** It answers whether
two structures are the same crystal under a symmetry operation, while an
atomistic sequence has already supplied the identity in its site indices. A
permuted copy therefore cuts rather than being assigned a plausible-looking
motion. Only indexed finite molecular components are fitted separately,
without aligning or rotating the host.

A molecule that turns is interpolated as a **rigid body** — the rotation
slerped, the centroid carried straight — rather than atom by atom. A straight
line between two positions of a turning molecule is a chord, and a chord cuts
inside the arc: a CO2 turned half a turn would pass through its own centroid at
the midpoint. The rigid units are the molecules bond perception already found,
so nothing is detected for this that the scene did not already know. Cavitas
interpolates and never relaxes: there is no refinement step, because relaxing
in-between frames is computing a path and calling it a picture.

Under `prefers-reduced-motion: reduce` every step cuts. The frames are data and
playback keeps them; what goes is the motion drawn between them.

### How the frames get there

They ride **inside the page**, as `Float32` rather than JSON numbers. A site
costs about 112 bytes written as JSON and 12 as `Float32`, so a 125-atom cell
fits some four thousand frames in 20 MiB and a three-atom pose sweep is free.
Nothing is fetched while it plays, which is what makes playback work inline in a
notebook, in a *saved* notebook, in a written HTML file, and over a single
forwarded SSH port.

The tunnel is not in the render loop at all. `ssh -L` forwards a TCP port; the
browser runs the WebGL on your laptop's own GPU. Only the page crosses the link,
once. This is the opposite of X11 or VirtualGL, where the server renders and
streams pixels.

Inside the viewer a frame is one texture upload: every site's position lives in
a float texture the shaders read by index, so a new frame writes `sites × 16`
bytes and touches nothing else. Played on its curve, the four frames either side
of the gap are bound together and the card weighs them, so a display frame
between two data frames is four numbers. A scene larger than the machine can
draw in a frame — tens of thousands of atoms on a laptop with no usable GPU —
is drawn with less detail while it moves, the back and the far bricks first, and
comes back to the full picture over the next few frames once it rests; a saved
picture is always the full one.

### A trajectory as coordinates

A long run is not a list of structures. Hand over the structure once and the
coordinates as an array — cartesian angstroms, shaped `(frames, sites, 3)`, in
the structure's own site order; a `numpy.memmap` of a file on disk will do:

```python
coordinates = np.load("run.npy", mmap_mode="r")        # (frames, sites, 3)
cavitas.show(cavitas.Trajectory(structure, coordinates, labels=None))
```

The site order is the identity, the bonds are perceived once from the first
frame, and every per-frame question — how far each atom moved, whether a step
can be drawn as motion — is array arithmetic, so a page of three thousand frames
of a 211-site cell builds in under three seconds. A list of structures gives the
same frames, and asks each frame its species and, when an atom jumped further
than 1.5 Å, its bonds.

A VASP `XDATCAR` or an extended XYZ file is read the same way, in place: the
file is scanned once for where its frames start, and a frame is parsed when the
page asks for it.

```python
cavitas.show(cavitas.Trajectory.read("run/XDATCAR"))
```

A variable-cell `XDATCAR` is refused by name, since a scene is drawn in one
cell. Other formats (XTC, DCD, a LAMMPS dump) are read by the library that
knows them into an array, and a memmap of that array is read in place just the
same.

**A run too large to ride in the page is fetched as it plays.** Past the 20 MiB
the page will carry (about 1.3 million site-frames), or with `stream=True`, the
page holds the first frame and the kernel serves the rest: in pieces of a few
thousand nearby atoms across 64 frames (fewer for a run of more than 174,762
sites: 8 frames at a million), quantized to a fraction of a milliangstrom,
beside a coarse track of where every 8 Å brick and every molecule is at every
sampled frame. The playhead can be dropped anywhere in a hundred thousand
frames and the picture lands at once, from that track, as a preview; the frame
becomes exact as its pieces land, and the tab holds what is near the playhead
rather than the run. The page asks first for the atoms it is drawing in detail.

Over a slow link the frames arrive as previews first and
become exact as their pieces land.

It plays as a video does. The page asks for the pieces under the playhead
first and then those ahead of it in the direction of play, about a second's
worth; dragging or seeking somewhere else cancels the requests it left behind,
and the frame under the hand shows its preview at once and is fetched first,
alone, before the pieces around it.
Playing, the playhead waits on the last frame whose pieces have all arrived
rather than drawing previews: a spinner stands in the top-right corner
while it waits, and it plays on once about a second ahead has
arrived, or the chunk under it and the next where that is fewer frames. A
hand on the rail never waits. A frame dropped on by hand that is still a
preview is listed as "Preview, data arriving" until it is exact. A looping
run asks for its first frames before its last have played, and one whose
every frame fits in 1 GiB is held whole after its first pass. The rail
carries a light band over the frames held exact, as a video's buffered bar
does, and what was fetched is kept within the page's budget, the frames far
behind the playhead going first, so scrubbing back over what just played is
exact at once. A picture — the panel's Save PNG, `window.cavitas.capture` and
every Python still — waits until the frame is exact, and is refused after two
minutes with a message naming the frame and that its pieces have not arrived.

It plays wherever the page can reach the kernel that built it: a served page and
its synchronized window (`View.serve`, and the panel's window button), over the same
forwarded port, and a
notebook frame when the notebook runs on the same machine as the browser. Three
things an embedded sequence has that a fetched one does not: a verdict drawn on
the track for every step, molecules turned as bodies between frames, and guests
posed frame by frame. Each frame is placed on its own, so a molecule that
diffuses more than half a cell from where it started is drawn at its equivalent
image on the far side once it passes halfway.

### Energy, forces and stress beside the frames

A page whose frames carry what their calculation said opens a **Properties**
tile in the panel. A sequence is plotted one series at a time (energy, the
largest atomic force $F_\mathrm{max}$, the RMS atomic force $F_\mathrm{rms}$,
pressure), with a marker that rides the curve as the frames play; a click or a
drag on the curve chooses a frame, as the rail does, and in a split it moves
every pane. One structure has nothing to plot against, so its values are a
table.

Nothing is computed. An `ase.Atoms` is asked through its calculator with
`allow_calculation=False`, so a MACE calculator that has not been run on these
positions answers nothing rather than running; then `info["energy"]`,
`arrays["forces"]`, `info["stress"]` or a `virial` are read, with their `REF_`
and `MACE_` spellings. A pymatgen `Structure` converted from ASE keeps the
calculator and is read the same way, and a pymatgen `Vasprun` plays its ionic
steps. An extended XYZ read with `Trajectory.read` carries each frame's comment
line and forces column.

```python
import ase.io
from pymatgen.io.vasp import Vasprun
import cavitas

cavitas.View([ase.io.read(f"{image:02d}/OUTCAR") for image in range(7)])   # a VASP band
cavitas.View(ase.io.read("relax.traj", index=":"))                        # MACE, through ASE
cavitas.View(Vasprun("vasprun.xml"))                                       # every ionic step
```

`properties=` names what the frames did not say, field by field over what they
did: a band's reaction coordinate as the abscissa, and, for the curve's
tangents, the band's $\mathrm{d}E/\mathrm{d}x$ at each image.

```python
cavitas.View(images, properties={"x": coordinate, "x_label": "Reaction coordinate"})
cavitas.View(images, properties=cavitas.Properties(energy=energies, x=coordinate, slopes=tangents))
```

Energy is in eV, forces in eV $\mathrm{\AA}^{-1}$ and stress in GPa, Voigt
$xx, yy, zz, yz, xz, xy$ in ASE's sign, so pressure is $-\mathrm{tr}\,\sigma/3$.
Without `slopes` the curve between frames is the monotone spline, which never
shows a barrier or a dip that no frame measured.

### Writing a scene, and showing it later

A batch job on a compute node your laptop cannot reach writes the scene to
shared storage; the login node, where one forwarded port already works, shows
it:

```python
# in the job
cavitas.View(series, fps=12).write("runs/38/scene")

# on the login node, or a laptop, or next month
cavitas.show("runs/38/scene.cavitas.json")
```

The file carries the documents and the frames and no page, so a newer cavitas
draws an older file with its own viewer. Nothing is recomputed when it is read:
the file is the answer.

### Writing it to a file

A different feature, and off every default path: playback never writes anything.

```python
cavitas.save_movie(series, "loading.gif", fps=8)
cavitas.save_movie(series, "figure", frames=[0, 6, 11])   # numbered PNGs
```

The suffix decides the format, and the three differ in what they need. **A GIF
needs nothing but Pillow**, which is why it is the one to reach for. A path with
**no suffix** is a directory of numbered PNGs, assembled by nobody. An `.mp4` or
a `.webm` needs an ffmpeg on the path — playwright ships one and it cannot do
this job, having no PNG decoder at all, so it is checked rather than assumed and
the refusal names the formats that work.

It drives the same page a browser would draw, takes the controls off the canvas
and re-fits the camera, and grabs the canvas frame by frame. Headless Chromium
renders WebGL through SwiftShader, so it is slower than a real card and its
pixels are not bit-identical to one — the right trade for an export, where
determinism per frame matters and interactive speed does not. `playwright` is
what drives it and is not a dependency: absent, this refuses and gives the
install command.

`show_chrome=False` is the same idea as a setting, for a figure captured any
other way: the scene and the orientation gizmo stay, and every control goes.

The page also carries a small named handle for a driver of your own —
`window.cavitas` with `frames`, `members`, `setFrame`, `setMember`, `setPanel`,
`setList`, `setChrome`, `caption`, `capture` and `settled` — so an external recorder does
not have to guess at selectors. `await window.cavitas.settled()` resolves once the
picture has stopped changing (the scene built and framed, its programs compiled,
nothing drawn for a few frames), which is what `save_frames`, `save_movie` and
`save_trace` wait on before a capture instead of a fixed pause.

### Each frame as a figure

A movie and a figure want different pictures of the same frame, so they are
different verbs. `save_movie` grabs the canvas as a recorder would film it:
opaque, the whole window, the gizmo where it stands. `save_frames` asks the page
for the picture its **Export tab** writes — the scene's own alpha, trimmed to
the scene, and no orientation triad — because a still goes onto a slide or into
a paper whose background and whose corner belong to somebody else.

```python
cavitas.save_frames(series, "figures/band")
cavitas.save_frames(series, "figures/band", frames=[0, 3, 6], name="{frame:02d}.png")
```

It returns the files it wrote, in order. `name` is given `index`, the position
in what was written, and `frame`, the frame it came from. The axis display is off
unless `axes=` asks for it; every other viewer setting is yours as usual, so
`camera_angles`, `camera_zoom`, `guest_indices` and the rest mean here what they
mean everywhere.

**The trim is one box for the sequence, not one box per frame.** Frames each cut
to their own silhouette no longer line up, and a band of them laid out side by
side would shift under the eye wherever a guest moved near an edge. So the box
is the union of what every written frame draws, and every frame is cut to it.
`crop=False` keeps the window's own margin instead; `transparent=False` puts the
scene's background back.

The alpha is solved inside the page, from one capture over black and one over
white, for the reason [Saving a view](#saving-a-view) gives: a cleared canvas
does not yield a transparent picture of the scene, it yields a wrong one. The
trim is done here afterwards rather than there, because the page can only trim a
frame to itself. It needs `playwright` for the same reason `save_movie` does,
and Pillow for the trim — both refused by name, with the command that fixes it.

`save_axes` writes the axis display alone, for one key beside several figures
whose stills leave it out: the triad a still with the same keywords draws, the
scene never drawn, cut to its painted pixels plus `margin`, on a clear ground.
With a size in millimetres it is resampled to the print scale of the figure
`save_frames` writes of the same structure without the display.

```python
cavitas.save_axes(atoms, "figures/axes.png", camera_angles=(180, 0, 0),
                  axes={"at": "box bottom-left", "labels": "abc", "size": 224},
                  theme="print", size="89mm", dpi=600)
```

### The whole band as one still

A band read as a figure is one picture, not thirty-one. `save_trace` draws the
reference frame in full, works out which atoms actually moved, and stacks those
atoms alone from a handful of later frames — each layer receding into the
background behind the one after it.

```python
cavitas.save_trace(band, "figures/hop.png")
cavitas.save_trace(band, "figures/hop.png", layers=6, camera_angles=(90, 0, 0))
```

It writes one file, returns its path, and says what it decided:

```
hop.png: 10 of 108 atoms move at least 0.23 angstrom; layers drawn at frames 15, 20, 25, 30 of 30
```

**A layer recedes by fog alone.** It is not faded and it is not shrunk. A
translucent ghost laid over a solid structure does not read as a layer behind it
— it reads as both molecules at once, and two of them crossing read as neither.
So a layer is drawn solid, in the colour something that far away would be, and a
near layer hides a far one the way a near thing does. It is drawn at full size
too: an atom drawn smaller is no longer the atom the figure is about, and a
distance measured off the page would be a lie. `ghost` is how far the earliest
layer goes, from 0 to 1:

```python
cavitas.save_trace(band, "figures/hop.png", ghost=0.9)
cavitas.save_trace(band, "figures/hop.png", ghost={"opacity": 0.3, "scale": 0.8})
```

The mapping form sets any of `opacity`, `scale` and `fog` by name and inherits
the rest. `opacity` is how you ask for see-through layers, which a very open
framework sometimes wants, and `scale` is how you ask for smaller ones. Neither
is the default.

**Where the sequence starts is a layer like any other.** The structure drawn
solid is the atoms that stayed put; every position of the ones that moved — the
first included — is a layer on top of it. `start=False` leaves the first one
out, for the common case of a guest whose starting pose sits in the cage and
crowds the picture:

```python
cavitas.save_trace(band, "figures/hop.png", start=False)
```

Its sticks go with it, so nothing is left reaching into a place where an atom is
no longer drawn.

**The layers overlay each other, and still sit at their own depth.** Each one is
depth-tested against the structure, so a wall a layer stands behind still hides
it and the part that comes out past that wall is the part you see. Between
themselves they do not compete: a layer writes no depth, so a later position
always lands on top of an earlier one however the geometry happens to lie, and
wherever the earlier one reaches out past it, it is still there to be seen. That
is the overlay — the shape of the whole molecule at each moment, read as a
sequence rather than as one interpenetrating solid. The starting position is the
bottom of the stack and the last frame the top.

**A sequence is unwrapped along itself**, so a guest that leaves through one face
keeps going rather than reappearing at the opposite one. That is what makes the
motion continuous, and it is why the last layers would otherwise end up standing
in empty space beside a framework that was only ever drawn once. The answer is
not a second cell — a second cell is a second structure as far as a reader is
concerned. The moving body is carried whole to the lattice image it spends most
of the sequence in, so **one cell is drawn and the motion happens inside it**:

```python
cavitas.save_trace(band, "figures/hop.png", home=(1, 0, 0))   # say which image yourself
cavitas.save_trace(band, "figures/hop.png", home=False)       # leave it where the band put it
```

Nothing about the motion changes: a body is carried by whole lattice vectors or
not at all, so every distance, angle and bond in the picture is the one the band
had. Only a body with **no bond into the framework** is ever carried — carrying a
bonded one would stretch its sticks a lattice vector — so the framework
deformation stays exactly where it was measured while the guest comes home.
`cavitas.studio.periodic_context.occupied_image` is that rule on its own, for
any `(frames, sites, 3)` track: the image holding the most frames of a body,
taken from its centre so a molecule straddling a face counts once.

The periodic context stays on, doing what it is for — completing the atoms and
bonds a cell face cuts, so no wall reads as a hole — and it is drawn at full
strength here rather than the usual half.

**Which atoms move** is a distance in ångström, and by default it is three per
cent of the furthest atom's travel. That is a rule a caption can carry — every
atom that moved at least a thirtieth as far as the furthest — and it means the
same thing on a short hop and a long migration. Say it yourself with
`threshold=0.4`, or take the largest movers outright with `most=12`; asking for
both is refused rather than ranked.

An earlier version of this looked for the widest gap in the sorted travel,
assuming jitter and motion form two populations. On a real band they do not: the
travel ran smoothly from 0.035 to 0.51 Å and then jumped to the guest at 4.4, so
the only gap in the data was the one between the guest and its cage, and the
rule drew the guest alone and threw away the framework deformation the figure
was about.

**Which frames become layers** is `layers`, four by default. Four ghosts and the
frame behind them is five images, which is where onion-skinning practice, an
overlaid line chart and a chronophotographic plate all independently stop. The
frames are spaced evenly along the *motion* rather than along the index, because
a band's spacing is whatever the run produced — a climbing image feels no spring
along the tangent, and an energy-weighted spring constant crowds images at the
barrier on purpose. Evenly spaced in travel is what an animator means by even
spacing, and it is what keeps a stack from reading as a clump.

The last frame is always drawn. `keep=(17,)` adds any other frame the spacing
must not drop — for a climbing-image band that is the image that climbed, which
this has no energies to find and which geometry cannot nominate.

**The outline** is off by default. An outline is ink the structure did not ask
for, and the stack usually reads without it: `outline="merged"` puts one
silhouette around the whole stack, `outline="frame"` gives each layer its own —
which draws a nest of concentric rings around every atom that barely moved, and
spends one of the renderer's seven stencil bits per layer, so past seven layers
(the starting one counts) it is refused by name. A merged outline of any size
spends one.

Periodic copies of a layer are off: a ghost repeated at every face is a picture
of the cell rather than of the motion. The still is trimmed and transparent like
`save_frames`, needs `playwright` for the same reason, and carries no burnt-in
caption unless you pass `title=`.

`trace_document(band, ...)` returns the scene document instead of an image, for
`cavitas.show` or for writing to a scene file.

### A band at the poses a reader can tell apart

`trace_band` is the whole recipe in one call. A pose is drawn again once the
moving molecule has slid `shift` angstroms or turned `turn` degrees since the
last one drawn; either alone is enough.

```python
cavitas.trace_band("frames/neb_co2_sc_a", "trace/neb_co2_sc_a.png",
                   shift=1.2, turn=35, remember="trace/settings.json", axes=True)
```

`remember` keeps each picture's settings in a JSON file under its file name
(its `default` entry applies to all), so the same call with nothing given draws
the same picture. `snap=True` squares the camera onto the nearest axis. The
command line is the same call: `cavitas trace SOURCE -o band.png --shift 1.2
--turn 35 --axes bottom-left --remember settings.json`.

Each step is a function of its own, for stopping to look or changing one:

```python
frames = cavitas.read_band("frames/neb_co2_sc_a")      # NN.cif images -> FrameSet
body = cavitas.band_body(frames)                         # the molecule that travels
poses = cavitas.band_poses(frames, body, shift=1.2, turn=35)
angles = cavitas.snap_camera((86.4, 1.4, 91.4))          # (90.0, 0.0, 90.0)
cavitas.save_trace(frames, "band.png", movers=body, keep=poses[1:], layers=len(poses) - 1)
```

### Figure keywords

Every picture call (`save_trace`, `save_frames`, `save_movie`, `trace_band`)
and `View` take the same five, and the panel sets the same things:

| keyword | short form | long form |
|---|---|---|
| `axes` | `"bottom-left"`, `True`, `False` | `{"at": "box top-right" or (u, v, w), "size": 112 or "25%", "margin": 12, "labels": "abc", "xyz" or [(label, (u, v, w)) x3], "ink": colour}` |
| `light` | `(24, 30)`: degrees right and up, from the camera | |
| `theme` | `"light"`, `"dark"`, `"print"`: colours written once; keywords beside it win | |
| `size` | `(1280, 960)` pixels | `"85mm"` or `("85mm", "60mm")` with `dpi=600` |
| `margin` | `8`: pixels around a cropped picture | |
| `center_box` | `True`: equal blank space left and right of the lattice box in a cropped picture | |

A picture draws the structure at half the fitted size unless `camera_zoom=` says
otherwise, so the title and the axis display stand in proportion; in a cropped
picture the axis display stands past that corner of the structure, clear of every
atom. An axis seen end on is drawn ⊙ (out of the page) or ⊗ (into it).

### Two runs side by side

An NEB band and its CI-NEB band are read against each other image by image.
`Split` puts them in one page:

```python
neb = cavitas.View(neb_images, title="NEB")
cineb = cavitas.View(cineb_images, title="CI-NEB")
vasp = cavitas.View(vasp_images, title="VASP")         # 7 images of the same path

split = cavitas.Split(neb, cineb, vasp, show=["NEB", "CI-NEB"],
                      align={"VASP": [0, 5, 10, 15, 20, 25, 30]})
split.show()                  # a notebook cell, or split.serve() for an SSH tunnel
split[1].to_ase(4)            # each pane is its own View
```

A pane is a `View`, another `Split`, or anything `View` takes:

```python
cavitas.Split(a, b)                                     # a row
cavitas.Split(a, b, c, d, grid=(2, 2))                  # two rows of two
cavitas.Split(a, cavitas.Split(b, c, direction="column"), sizes=[0.6, 0.4])
cavitas.Split(a, b, link=("rotation",))                 # link=False for none
```

**One picture surface.** A split page draws every pane into one WebGL
context behind the panes, served or in a notebook, so three panes cost the
page about what one large one does and the frame rate is shared out between them rather than fought over.
Every pane runs in the page's own document, so each one past the first does not add
another copy of the application.

**One playhead.** The list, the rail and the transport down the left edge
belong to the page and move every pane together: frame 7 is image 7 in each. A
pane with fewer frames holds its last, and its caption says so. Under a hand on
the rail every pane draws the in-between the hand is at, along the curve
playback draws; letting go, or a step by key, walks every pane to the frame
together. The rail's
strip is nobody's picture, so the pane behind it is made wider by that strip,
and centring treats it as taken.

**Placing a pane's frames.** `align` gives the playhead position of each of a
pane's frames. Above, the VASP band's seven images stand at every fifth frame
of the dense bands; between two of them the pane draws the in-between along
the curve playback draws, and a round badge beside its panel button says, on
hover, that the frame is interpolated: drawn, not computed. The badge is there
for the whole way across a gap, into it and out of it, playing or by hand, and
fades out on the pane's own frames; a pane with a frame for every one of the
page's never carries one.

**Leading or Normalize.** `distribute=` says how the panes `align` does not
name are spread on the playhead. `"leading"`, the default, is frame `i` at `i`:
a shorter run holds its last frame past its end, and the badge lists `Ended at
06, holding the last frame`. `"normalize"` spreads every run over the whole
playhead, so every pane stands at the same fraction of its run: a pane of `n`
frames on a playhead `N` long has frame `k` at `k·(N − 1)/(n − 1)`, gliding
between two of its own frames with the interpolated badge, and never ends
early. `link=` may also name `"playhead"`; a split's panes always share it.

```python
cavitas.Split(neb, cineb, distribute="normalize")      # 31 and 7 images, both end together
```

**What is shown.** `show` names the panes drawn when the page opens, by index
or title; the rest are loaded once the panes on screen are drawn, and wait. The settings button at the end of the
page's row draws or puts away any pane, and chooses which of rotation, pan and
zoom the camera link carries between them. A pane drawn again is as it was
left.

**A window of its own.** In a notebook, the button beside the page's settings
opens the whole page in a browser window kept alike with the cell: which panes
are drawn and how they are arranged, what the cameras link, each pane's camera
and the playhead, in both directions, and each pane's panel with the same pane
in the other copy: its settings, its cavities and a search's answer. In VS
Code over SSH the editor forwards the port itself, as it does for one viewer's
window.

**Arranging the page.** `grid=(rows, columns)` draws the shown panes row by
row; a last row short of cells shares its width between the panes it has. The
settings button offers, under Arrangement, every grid that holds the panes
drawn with no row or column to spare — `1×4`, `2×2` and `4×1` for four — and
putting a pane away closes the grid up around the rest. Drag the line between two panes to change their share;
double-click it to even them out, or focus it and use the arrow keys.
Double-click a pane's caption, at its bottom right, to fill the page with that
pane; Esc brings the others back. Which scenes stand beside which is decided in
Python; a list is still the frames of one scene, which is why a split is its
own call and not `show([a, b])`.

### Separate pages that move together

A split draws its panes in one page. When each structure must be a page of its own, such as the cards of a board,
`link_group=` puts the pages in one group, and every open page of the group on the same origin (iframes of one page,
or tabs) shares what a split's panes share: rotation, pan, zoom and the playhead.

```python
cavitas.View(run, link_group="formate").export("cards/md", player="cards/player")
cavitas.View(empty, link_group="formate", link=("rotation", "playhead")).export("cards/empty", player="cards/player")
cavitas.Controls("formate").export("cards/controls", player="cards/player")
```

`link=` takes the names `Split(link=...)` takes, and all four by default. A page with fewer frames holds its
last; a page opened later opens on the group's frame and turn; each page keeps its own framing, list and panel, and its
own play button and rail move the whole group. `cavitas.Controls(link_group, link_scope=None, link=True)` is a page
with no structure: play and pause, the frame and the frame count, the rate, reset view and look down a, b or c (each
page down its own cell's vector), and a switch per channel that bonds or frees it for every page. The pages talk in the
browser, so a static export needs no Python behind it. `link_scope=`, or `?link_scope=` in a page's address, keeps
two boards on one server apart.

## Screening a directory

Preparing one structure well and screening many are different jobs that share the
machinery. The `batch` subcommand is the second one:

```powershell
python -m cavitas batch structures/ --guest CO2 --top-k 3 -o cavities.csv
```

One row per structure, with the cavities found, their free radii, and which of
them are large enough to hold the guest:

```text
file,status,cavities,labels,free_radii,admits,hydrogen,error
alf.cif,ok,3,A1 A2 B1,2.413 2.413 2.034,yes yes yes,C(sp2)-H,
broken.cif,failed,0,,,,,ValueError: Invalid CIF file with no structures!
```

A file that cannot be read is a row carrying its error, not a halt: one
unreadable CIF in a directory of hundreds must not end the run. `--recursive`
descends into subdirectories, `--pattern` chooses which files to read, and
`--min-radius`, `--top-k`, `--auto-guests` and `--backend` set the search.
Omitting `-o` writes the table to standard output.

Naming a guest marks the cavities; it does not narrow the search. The `hydrogen`
column carries what [Hydrogen placement](#hydrogen-placement) found, reported
rather than warned, because a folder of riding-model files would otherwise bury
the table in warnings.

`cavitas.scan_directory` and `cavitas.format_table` are the same thing from
Python, returning `BatchRow` objects rather than text.

## Exporting a corpus

Screening says which cavities exist. Exporting says what a guest is *doing* in
them, over a whole corpus, in a format other tools read:

```powershell
python -m cavitas export structures/ --guest CO2 --top-k 3 -o poses/
```

```text
10137 structures, 30411 poses (0 cached, 10137 computed, 0 failed, 0 without a cavity) in 142s on 128 workers -> poses/
```

One cavity search and one guest insertion per structure, written as an
**OPTIMADE property vocabulary**. Every pore-analysis tool in the field
characterises the empty framework; a guest's position and orientation inside
the cavity it occupies, with its margin, closest contact and limiting element
pair, is a property of one loaded configuration, and that is what this emits.

### The two questions a frame can be asked

```powershell
cavitas export structures/ --guest CO2 --poses searched    # where one could go
cavitas export structures/ --guest CO2 --poses existing    # where the one there is, is
```

`searched` places a fresh guest in each cavity and reports where it could go.
That is the right question about an empty host.

`existing` reports the guest each frame **already had, where it already sits** —
its margin, its closest contact and its tilt tolerance — which is the question a
loaded corpus asks. A frame of a training set already contains its guests, and
inserting a fourth molecule into a frame that has three answers a question
nobody asked. It also tells the cavity search to look past the guests, so the
cavities reported are the host's rather than the loaded cell's.

A stored pose is its own reference: no search gave it an orientation, so its
`rotation` is the identity and its angles are zero, and `pose_kind` reads
`existing` in the record so a consumer can tell the two apart.
`translation_spacing` and `orientation_count` read zero, because nothing was
searched and a record should not claim a grid nobody walked.

`cavitas.measure_guest` is the same measurement on one guest, returning the same
`InsertionResult` an insertion would. Which is the test that says it is a
measurement rather than a second opinion: read a filled structure back as though
it had come from a file, find the guests in it, measure them, and the margins,
contacts and tilt tolerances are the ones the insertion reported.

### What it writes

| File | What it is |
| --- | --- |
| `poses.jsonl` | Every record in full, one OPTIMADE entry per line, sorted. The faithful form, and what `optimade-maker` consumes |
| `guest_poses.parquet` | One flat row per guest. **This is the file to filter** |
| `guest_poses.csv` | The same rows as text |
| `frames.parquet` | One row per structure: the frame scalars, columnar |
| `poses.csv` | The frame scalars as `locator,name,value` behind a `#` header, for a ledger that ingests them |
| `manifest.json` | What ran: the version, the settings digest, the resolved backend, the counts, and the time split by stage |

Each pose record carries the `rotation` matrix, the `guest_body_offsets` it acts
on, the `translation`, the derived `euler_xyz_extrinsic` triple and `axis`, the
cavity's label and free radius, the raw `closest_contact_distance` with its two
element symbols, the radius-corrected `margin` that decides `insertable`, and
the `tilt_tolerance`. The matrix and the offsets travel together because an
orientation with no body frame beside it cannot be checked.

Two things the field would otherwise misread, so they are said here and in the
property descriptions: `closest_contact_elements` holds **element symbols only**
— the neighbour index is computed and discarded — and `closest_contact_distance`
is the **raw** interatomic distance, while `margin` is the separate
radius-corrected quantity.

### How long it takes, honestly

Two promises, because a fixed wall time on an input whose size the author does
not control is a marketing sentence:

- **Re-exporting an unchanged corpus: seconds.** Records are filed under the
  digest of the bytes they were parsed from, so a second export reads and does
  no geometry at all. This is the operation that actually gets repeated.
- **A first export is a rate, not a wall time:** a time per structure per
  core.

`--workers` defaults to `$NCPUS`, which is what a PBS job grants. **Run it in a
job, not on a login node:** it starts one process per core.

The cache is also the resume. A run killed at ninety per cent has already filed
ninety per cent of its records, and starting it again picks up the rest. There
is no progress file to go stale.

### Where the property definitions live

Not in this package. The vocabulary is a set of OPTIMADE Property Definitions
in their own repository — `guest-pose-definitions` — because a vocabulary inside
one tool dies with that tool. If cavitas disappeared the definitions would still
stand, `_guestpose_tool` would name whatever produced a dataset, and nothing
downstream would change.

A definition doubles as a JSON Schema, which is the point of the format, so the
cross-check runs in that direction: `python check_examples.py poses.jsonl` there
validates records this package wrote, property by property, against the
definitions. That is the direction that finds mistakes — a definition validating
its own examples proves only that it agrees with itself.

`cavitas.optimade.definition_id("margin_min")` gives a property's resolvable
`$id`. The prefix `guestpose` was checked free against the registered providers
and is deliberately *not* registered yet: OPTIMADE prefixes are issued to people
who publish data, so registration belongs to the first published dataset rather
than to a tool release.

### Ten thousand structures are a scatter plot

A filtered set of five to fifty is a conversation, and cavitas's own viewer
carries it. Exploring a whole corpus by its properties is a different job, and
[chemiscope](https://doi.org/10.21105/joss.10380) already does it better than
this package should:

```python
import chemiscope
from cavitas.export import chemiscope_input, read_jsonl

chemiscope.write_input("poses.json.gz", **chemiscope_input(read_jsonl("poses/poses.jsonl")))
```

A property map linked to a structure view, a frame slider, and lazy loading to
hundreds of thousands of structures — over 3Dmol.js, which cavitas used to draw
with and no longer does.
Each cavity travels as an `X` pseudo-atom at its centre with a sphere the size of
its free radius, so a void is a body in the panel rather than a number beside it,
and the frame scalars become the map's axes.

It is a one-way door, not a dependency: a pure function returning the dictionary
`chemiscope.write_input` and `chemiscope.show` take, and nothing in cavitas
imports chemiscope. Chemiscope has no cell replication, no per-model opacity, no
crop plane and no `to_pymatgen`, so it replaces the corpus *browser* and never
the viewer.

### Identity, and what invalidates a record

The cache key is the digest of the **raw input bytes** plus the settings, the
guest, the resolved backend, the insertion search parameters, and
`cavitas.__version__`. Three consequences worth knowing:

- **The same bytes in another directory still hit.** A corpus that moves is not
  recomputed; the locator is reported but is never part of the identity.
- **Upgrading cavitas invalidates every entry.** This package decides the refine
  tolerances and the stationarity bound, so an upgrade can change the answer at
  identical settings. The store is a rebuildable cache, not a database, so this
  costs time and never data.
- **A parsed value is never an identity.** `structure_fingerprint` travels
  inside the record as a check field, not as the key: a change in how pymatgen
  expands symmetry would re-key a corpus without a single input file changing.

### The loop this closes

```python
import cavitas, pandas as pd

rows = pd.read_parquet("poses/guest_poses.parquet")
cavitas.show(rows[rows.margin < 0.2], query="margin < 0.2 A")
```

Export, filter, show: the export produces the table, an agent filters it, and
the surviving rows go straight back on screen.

### From Python

```python
from cavitas.export import export, plan_for, read_directory

report = export(
    read_directory("structures/", pattern="*.cif", recursive=True),
    plan=plan_for("CO2", top_k=3),
    directory="poses/",
    workers=128,
)
```

A corpus that is not a folder of files hands over the bytes itself, which is
the only input shape there is:

```python
from cavitas.export import StructureBytes, export, plan_for

sources = [
    StructureBytes(locator=f"corpus#{uid}", content=poscar_text.encode(), format="poscar")
    for uid, poscar_text in frames
]
export(sources, plan=plan_for("CO2"), directory="poses/")
```

cavitas reads the formats in `cavitas.export.structure_format` and refuses
anything else by name rather than guessing. It grows no adapters: the accepted
shape is documented so the caller can produce it.

`cavitas.export.materialise_documents` writes one `<stem>.guest_pose.json` per
structure when a consumer wants a directory of documents; `--documents` does the
same from the command line. The store itself is whole-set files because ten
thousand small ones cost a minute of pure bookkeeping over a network
filesystem.

Where the cache lives, and where structures are read from by default, come from
a `cavitas.json` resolved at run time — `$CAVITAS_CONFIG`, then the working
directory, then `~/.config/cavitas/`. Every setting has a default, so the file
is optional and cavitas ships none.

## Describing a store in figures

An export writes tens of thousands of poses and says nothing about them. This
draws seven plates over the files it already wrote, so a store can be looked at
before anybody builds anything on it:

```powershell
python -m cavitas describe poses/ -o figures/
```

```text
Description(7 plates, 51 files, 23,658 poses in 7,801 structures, by closest_contact_framework_element, settings 4d83ad436652, figures/)
```

```python
import cavitas

described = cavitas.describe("poses/", "figures/", by=["cavity_label"])
described.files          # every PDF, PNG and CSV written
described.settings_sha256  # the search these figures describe
```

Needs the `figures` extra: `pip install "cavitas[figures]"`. Without it the
command refuses up front and names the install, rather than writing a document
about figures nobody can look at. The geometry, the export and the viewer do
not need it.

| Plate | What it draws |
| --- | --- |
| `composition` | The poses by group, as one ring per grouping. Two groupings are cut from one set of cells, so one value covers the same angle on both rings |
| `counts` | Guests per structure, and cavities per structure: two distributions over the structures |
| `sizes` | The free radius of the cavity each guest sits in, per group, and the widest cavity per structure |
| `loading` | The groups against how many guests their structure holds, by count and as a share of each loading |
| `clearance` | `margin`, with the collision threshold marked, and `closest_contact_distance` |
| `fit` | A group's share of the poses against its share of the structures, what per cent of its poses clear the threshold, and the median tilt tolerance of those that do |
| `orientation` | The guest axis as a polar angle to the third cell axis and an azimuth in the first two, both folded |

Every composite's panels are also written on their own, at the sizes a single
panel is measured for. Each plate's numbers land in a CSV beside it, every rule
it applied lands in `describe.json`, and the directory gets a `README.md`
written from that document.

**Geometry only, so there is no energy plate.** A pose store holds distances,
angles and counts; there is no force field, no energy and no potential anywhere
in cavitas. `poses.csv` is shaped for a ledger to ingest, so an energy
distribution over these frames is a plate that belongs to whichever ledger
holds the calculations.

**No plate carries a conclusion.** Each one records the rules it applied and the
totals it counted. What the distributions show is a finding about that corpus,
and a package that wrote the sentence down would be writing somebody's methods
section for them.

### Which column indexes a group

```powershell
cavitas describe poses/ -o figures/ --by closest_contact_framework_element --by cavity_label
```

`--by` names a column of `guest_poses.csv`; given twice, the second is the inner
ring of the composition plate. **Given none, cavitas decides**, because it wrote
those columns and knows how many distinct values each holds — asking for a name
it can work out is asking the caller to do the machine's work. It refuses what
it cannot draw: a column it did not write, an identifier or a measurement, and a
grouping holding more values than the palette has shades, each with the columns
that would work.

A grouping that means something different in each structure says so in
`describe.json` and in the directory's README rather than in a footnote nobody
reads. `cavity_label` is the one that does: its letter is the symmetry family
the search put the cavity in, so in a symmetric framework the letters are its
orbits — but a framework the search reads as P1 has one cavity per family, and
the letter is then the cavity's rank by free radius.

### Appearance is a second file

```powershell
cavitas describe poses/ -o figures/ --write-presentation look.json
cavitas describe poses/ -o figures/ --presentation look.json
```

`--write-presentation` writes every knob at its built-in value: the group order,
their labels, which one takes the accent colour, the titles, the units, the
canvas heights and the type sizes. A key no plate reads is refused by name, so a
misspelled title cannot silently do nothing.

It is a separate, content-hashed file from the search settings on purpose. A
`settings_sha256` identifies geometry; renaming a legend entry must not look
like a different search, and a presentation changes no number in any table.

The plates are drawn under one chart discipline, and three of its rules decide
what you get. The grey ladder carries the data and is assigned by size, darkest
to the largest group, so the groups can be ranked off the plate rather than out
of a legend. One group at most takes the orange. And **no label ever shrinks to
fit**: the canvas is declared in millimetres, `tight_layout` is never called,
and what does not fit takes a leader line, wraps, or is left off the plate and
counted in `describe.json`.

## Checking the symmetry tolerance

Run this before trusting a cavity label's letter, on any material the package
has not seen:

```powershell
python -m cavitas tolerance structures/ --guest CO2 -o figures/
```

```text
Scanned(5 structures over 8 tolerances, 60% labelled as the loosest reading does at the shipped 0.01, settling at 0.0001, 0.003, 0.03, 0.1, figures/)
```

```python
import cavitas
from pymatgen.core import Structure

rows = cavitas.scan_tolerances(
    [(path.stem, Structure.from_file(path)) for path in paths],
    settings=cavitas.CavitySearchSettings(top_k=None, guest="CO2",
                                          auto_exclude_guests=True),
)
cavitas.draw_tolerances(rows, "figures/")
```

One plate: the tolerance along the axis, the number of symmetry families up it.
The line is the median over the structures scanned and the two bands behind it
are where they sit — the narrower is the middle half, the wider p5 to p95 — so
the shape of the answer is a fall and then a plateau, and the plateau is your
material's answer. A tick carries its space group symbol once every structure
scanned agrees on it.

The tolerance axis is logarithmic, which is the one axis in these figures that
is: the ladder is geometric, and every tick on it is a value that was scanned
rather than a point on a continuum.

**The orange marker is the tolerance this version ships.** That is furniture
about the setting, not a finding: what a reader needs is where the default sits
relative to their own material's plateau. A presentation setting
`show.default` to false leaves it off, for a plate that is about the material
and not about the package; the value stays in `tolerance.json`.

Where each structure settles, how many agree with the loosest reading, and how
many are read as P1 throughout are numbers rather than panels — they are in
`tolerance.json` and in the table.

The scan is cheap because the tolerance changes nothing about the search.
Cavities are found once per structure — the second a structure costs — and only
the grouping is recomputed, which is milliseconds. `tolerance.csv` beside the
plate carries every structure at every tolerance with its space group, family
sizes and the labels that tolerance would write, and `tolerance.json` carries
the rules and the totals.

A framework the space-group determination reads as P1 has one family per cavity
at every tolerance, and the plate shows that plainly: the family count stays at
the cavity count all the way along. That is not a failure of the scan. It is
what a thermally distorted cell is, and it is the reason `read_as_p1_throughout`
is one of the numbers the document reports.

Guests are kept out of the framework by default here, unlike `batch`: the
symmetry a label groups by is the host's, and a framework still holding its
guests is read as P1 whatever the tolerance. `--include-guests` turns that off.

## How long it takes

Coarser settings are faster;
halving `translation_spacing` costs about eight times as much grid.

`View(framework)` searches before it draws. Two things made the search fast
enough for that, and they are of different kinds:

**One was free.** The tessellation kept, for every vertex inside the cell, the
neighbouring vertices that share a face with it — and then threw them away,
because every candidate is wrapped into the cell before it is refined. Removing it
changes no value at all, in any bit.

**The other cost a decimal place.** Refinement gave each candidate SciPy's own
two hundred simplex iterations to reach a clearance maximum. Most reach it long
before; the ones that do not are stalled on a ridge whose clearance is flat to
the seventh decimal, which is what the stationarity test then rejects. `REFINEMENT_ITERATIONS = 80`
cuts that tail. Over `Al_0co2_empty.cif` and `Al_0co2_optimized.cif` it reports the same cavities
under the same labels, with every free radius within 3e-6 Å of what two hundred
reports — but it is a tolerance, not a free lunch, and `cavitas.__version__` is
in the export cache key precisely so that a change to it invalidates stored
records rather than mixing two generations of geometry in one corpus.

Three things carry the rest of the work:

| What | How |
| --- | --- |
| Refining cavity centres | Every candidate's simplex advances together, so each stage of an iteration is one periodic distance call instead of one per candidate |
| Testing cavity centres | The stationarity linear programme runs only for candidates that survive the separation merge, not for every tessellation vertex |
| Placing the guest | Clearance is sampled once on a grid; a pose whose bound falls under a margin already measured is dropped unmeasured |

The last one is worth stating plainly, because it is what makes the insertion
tractable. Clearance cannot change faster than the point moves, so a value
sampled at a grid node bounds every pose around it. A pose whose bound sits
below a margin some measured pose already reached cannot be the answer, and is
discarded without being measured. The bound is a shortcut, not an
approximation: `tests/test_guest_insertion.py` checks that it returns what
measuring every pose returns.

### Several searches at once

A served viewer answers `/search` on a thread per request, so a second window, a
second tab, or a second person through the same forward starts a second search
while the first is still running. The panel stops one page pressing twice; it
cannot stop two pages, and the process serving them is one process. Two searches
that each ask SciPy for every core get half a machine each and both finish later
than either would have alone; ten of them thrash.

So every search a page asks for goes through one queue, in `cavitas.queries`:

| | |
| --- | --- |
| Running at once | four, or the cores the job was granted, whichever is fewer |
| Waiting | four per running slot, after which the next is refused |
| Threads a large tree query inside one asks for | the cores granted, divided by how many are running |

A session showing one scene to one person queues for nothing: a free slot is
taken without joining the line at all, and a search running alone still takes
the whole machine. The three numbers only start to mean anything when several
people are looking at once, which on a login node is the case that was never
handled.

**The line is bounded as well as the running, and that is the part worth
stating.** Accepting everything looks like success and is not: the page gives up
after two minutes, and a search nobody is waiting for any more still costs a
core when its turn comes. Past the end of the line the answer is a sentence the
panel puts on screen — *this session is already running 4 cavity searches with
16 waiting, which is as many as it holds at once* — rather than a timeout with
no reason attached.

A session that knows better than the built-in numbers says so:

```python
from cavitas import SearchQueue, set_searches

set_searches(SearchQueue(running=16, waiting=64))   # a node reserved for one person
```

`NCPUS` is read before `os.cpu_count()` throughout, because inside a PBS job the
node's core count is not the job's. The export path already ran one process per
granted core; this is the same fact, in one place, for the viewer.

### How long describing takes

The time is in `describe.json` under `seconds`, stage by stage, because a run that
reports only its total says nothing about which plate somebody is waiting for.

## Public API

Everything importable from `cavitas`. Anything not listed here is internal, and
may move without notice.

**Describing a store**

| Name | What it is |
| --- | --- |
| `describe` | Draw the seven plates over an exported pose store, and write `describe.json` beside them |
| `Description` | What was drawn, where, and from which search: its `repr` is the sentence to pass on |
| `Presentation` | How the plates look — group order, labels, accent, titles, units, heights, type sizes — as a content-hashed file |

**Checking the symmetry tolerance**

| Name | What it is |
| --- | --- |
| `scan_tolerances` | One search per structure, then the cavity grouping recomputed at every tolerance on a ladder |
| `ToleranceRow` | One structure at one tolerance: its space group, family sizes and the labels that tolerance would write |
| `TOLERANCES` | The ladder scanned by default |
| `PANEL_TOLERANCES` | That ladder with one looser rung, which is what a scene carries for its panel |
| `grouping_ladder` | Every rung's grouping of cavities already found, without searching again |
| `stable_from` | Where each structure's grouping settles: the smallest tolerance whose answer holds to the top |
| `draw_tolerances` | The plate over those rows, with `tolerance.csv` and `tolerance.json` beside it |
| `Scanned` | What the scan found and where the plate went; its `repr` is the sentence to pass on |

**Opening a file**

| Name | What it is |
| --- | --- |
| `show` | Read a file, find its cavities, and show the scene, in one call |
| `View` | The same, returning the viewer instead of drawing it |
| `Split` | Views laid out side by side in one page, on one playhead, with linked cameras |
| `box_cuts` | Where a lattice box (`View(box=...)`) cuts a structure: each atom's image, the bonds it cuts and the faces they leave by, by the rule the page draws by |
| `covering` | What stands in front of a target (atoms, a part, shapes) in a still, worked out without a browser: each covering atom, bond or shape with the share of the target it covers; `view.covering` asks an open page the same (`docs/covering.md`) |
| `quiet_box` | The lattice box whose faces cut fewest bonds, with the per-axis plane counts it was chosen from; `keep=` atoms held inside |
| `Trajectory` | One structure's frames as a `(frames, sites, 3)` coordinate array, for `View` or `show` |
| `Density` | A probability density over the cell (a grid, samples, or both), drawn by `View(..., volume=)` as a cloud of dots, nested surfaces or contour lines (`docs/density.md`) |
| `Properties` | Per-frame energy, forces and stress, and where each frame stands along the plot's abscissa, for `View(..., properties=)` |
| `load_structure` | The same reading, without a viewer |
| `LoadedStructure` | What it read: the path, the structure, the cavities, the guest sites |

**Finding cavities**

| Name | What it is |
| --- | --- |
| `analyze_cavities` | Run one cavity search and keep its provenance |
| `CavityAnalysis` | The cavity list, its settings, and the framework's fingerprint |
| `CavitySearchSettings` | Every input that determines a search, as one frozen record |
| `Bonding` | A frozen radius table, rule, absolute pair overrides, and canonical digest |
| `DEFAULT_BONDING` | Cordero 2008 covalent radii × 1.3, no metal–metal bonds |
| `BONDING_SCHEMA` | The bonding JSON schema version this release writes |
| `find_cavities` | The same search returning a plain list, without provenance |
| `Cavity` | One cavity: label, fractional and cartesian centre, free radius |
| `group_cavities_by_symmetry` | Which cavities the space group makes equivalent |
| `is_local_maximum` | Whether a point is a local maximum of clearance |
| `active_directions` | The directions the stationarity test found room in |
| `ascent_score` | How far a candidate is from being a maximum |

**Placing a guest**

| Name | What it is |
| --- | --- |
| `insert_guest` | Place a rigid guest in one cavity, or one in each of several |
| `InsertionResult` | One placement: margin, contact, angles, offset, structure |
| `MultiInsertionResult` | What came of filling several cavities in one call |
| `SearchResolution` | The translation and orientation spacing a search actually used |
| `loading_series` | Every loading along one sequential fill, in one call |
| `Loading` | One rung of that series |
| `find_existing_guests` | The guests a structure arrived with, matched to their cavities |
| `ExistingGuest` | One of them: its sites, its cavity, and the body frame it turns in |
| `adjust_guest` | Turn and move the guest already sitting in one cavity |
| `measure_guest` | Measure the pose a structure already had, where it already sits |
| `Guest` | The rigid-molecule model: offsets, radii, point group, extent |
| `rotation_from_angles` | The rotation matrix of an `(x, y, z)` Euler triple, in degrees |
| `euler_angles` | Its inverse, so a pose a search found can be typed back in |
| `SIGMA_SCALE` | The 2^(−1/6) factor that turns a radius sum into a collision diameter |
| `KINETIC_DIAMETERS` | Kinetic diameters, in ångströms, keyed by ASE g2 name |
| `guest_probe_radius` | Half of one of them, which is what sizes a search to a guest |

**Symmetry-distinct arrangements**

| Name | What it is |
| --- | --- |
| `distinct_guest_configurations` | One arrangement per symmetry class of oriented guests |
| `ConfigurationSet` | The kept arrangements, the discarded ones, and the group used |
| `GuestConfiguration` | One kept arrangement, and how many it stands for |
| `GuestPlacement` | One guest in it: cavity, orientation index, angles |
| `DiscardedConfiguration` | One dropped, with the operation that made it a duplicate |
| `SymmetryOperation` | That operation, and what it does to the cavity labels |

**Preparing the input**

| Name | What it is |
| --- | --- |
| `find_guest_molecules` | Finite molecules sitting inside an extended framework |
| `check_hydrogen_positions` | Whether X–H distances came from an X-ray refinement |
| `HydrogenReport` | What that check found, group by group |
| `HydrogenPlacementWarning` | The warning it raises |
| `REFERENCE_DISTANCES` | Neutron and typical X-ray X–H distances, by bond kind |
| `normalise_hydrogens` | Extend each X–H bond to its neutron distance |

**Keeping and replaying the result**

| Name | What it is |
| --- | --- |
| `build_recipe` | Record what produced a prepared structure |
| `Recipe` | That record, readable and writable as JSON |
| `Placement` | One guest in it: cavity, angles, offset |
| `RECIPE_VERSION` | The version this code writes and reads |
| `replay_recipe` | Rebuild the structure a recipe describes, or refuse by name |

**Showing a set, and playing a sequence**

| Name | What it is |
| --- | --- |
| `show` | The one verb: a structure, a set of them, or a sequence of frames |
| `View` | The prepared scene returned by `show` and constructed directly for deferred delivery |
| `save_movie` | Write a sequence as a GIF, a video, or numbered frames |
| `save_trace` | Write a whole band as one still: what moved, stacked in place |
| `save_axes` | Write the axis display alone, as a key for figures drawn without it |
| `check_capture` | Time each step of one picture and measure how far faster variants (`antialias=False`, opaque) are from the reference |

**How much of the machine a search takes**

| Name | What it is |
| --- | --- |
| `SearchQueue` | How many cavity searches run at once, and how many may wait |
| `set_searches` | Give this session a queue of its own instead of the built-in one |

**Screening**

| Name | What it is |
| --- | --- |
| `scan_directory` | One cavity search over every structure in a folder |
| `BatchRow` | One structure's line of the table, whether or not it could be read |
| `BatchCavity` | One cavity in it: label, free radius, whether the guest fits |
| `format_table` | Those rows as CSV |

**Viewing**

| Name | What it is |
| --- | --- |
| `View` | Build the panelled scene; exposes `show`, `serve`, `stop`, `page_html`, `to_pymatgen`, `to_ase`, `posed_frames`, `save_structure`, and `export_request` |
| `show` | Build and deliver a `View` in one call |
| `Split` | Several views side by side, on one playhead; `show=` picks the panes drawn at first, `align=` places a pane's frames on the playhead, `distribute=` spreads them (`"leading"` or `"normalize"`) |
| `Trajectory` | A structure and a `(frames, sites, 3)` coordinate array (a memmap will do), shown as its frames with bonds perceived once |
| `embed_features` | What a small sealed embed (`View.embed`, `View.embed_parts`) can carry: each feature's characters, what it needs and when `features="auto"` takes it |

**The viewer's parts, from `cavitas.studio`**

These are not at the top level, because a notebook that shows scenes needs none
of them.

| Name | What it is |
| --- | --- |
| `cavity_legend_html` | The colour legend, as a block of HTML |
| `posed_structure` | Apply a panel's poses to a structure |
| `panel_margin` | The collision margin the panel shows, computed in Python |
| `PanelContact` | That margin, its distance, and the atom pair that set it |
| `PanelTransport` | The interface a channel back from the panel implements |
| `SequenceCutWarning` | Raised when a set handed over as one sequence is drawn as several |
| `trace_document` | The scene `save_trace` draws, as a document, for `show` or a scene file |

## Project structure

```text
cavitas/
├── README.md                 the front page
├── pyproject.toml            package metadata and dependencies
├── cavitas/
│   ├── __main__.py           python -m cavitas show, python -m cavitas batch
│   ├── radii.py              kinetic diameters, read by both packages below
│   ├── topology.py           periodic bonds; framework against finite guests
│   ├── hydrogen.py           riding-model X–H distances, and the correction
│   ├── recipe.py             the record that regenerates a prepared structure
│   ├── queries.py            how many searches run at once, and how many threads each takes
│   ├── batch.py              one cavity search over a directory, as one table
│   ├── cavity/
│   │   ├── detection.py      radical cavities, refinement, stable labels
│   │   ├── analysis.py       reusable search results and their provenance
│   │   ├── symmetry.py       the space group acting on cavities and orientations
│   │   ├── configurations.py one arrangement per symmetry class of guests
│   │   ├── tessellation.py   simplex helpers of the radical tessellation
│   │   ├── stationarity.py   first-order optimality test for cavity centres
│   │   └── optimize.py       many Nelder-Mead searches advanced in lockstep
│   ├── guest/
│   │   ├── geometry.py       the rigid guest model and its trial orientations
│   │   ├── insertion.py      deterministic pose search, one cavity or many
│   │   ├── loading.py        every loading along one sequential fill
│   │   ├── occupancy.py      the guests a structure arrived with, and moving one
│   │   └── pose_search.py    the clearance bound that keeps that search cheap
│   └── viewer/
│       ├── document.py       the scene as data, for a client that draws it
│       ├── web.py            the panelled viewer, and the built page it serves
│       ├── assets/           that page, built from web/ and shipped in the wheel
│       ├── present.py        inline, popup, or served over an SSH tunnel
│       ├── reach.py          which of three ways an address reaches your browser
│       ├── transport.py      the channel the panel reports its state over
│       ├── structures.py     that state as a pymatgen Structure or an ase.Atoms
│       ├── contacts.py       the collision margin the panel shows, as a reference
│       ├── export.py         writing a drawn scene out as a model or a structure
│       ├── model_files.py    GLB, glTF and OBJ, as instanced spheres and cylinders
│       ├── structure_files.py CIF, XYZ, PDB and the rest, written through ASE
│       ├── panel_export.py   what the panel drew, written by this session
│       ├── panel_browse.py   this machine's directories, for the panel's save dialog
│       ├── ppt_models.py     same-name, single-cell GLB exports for PowerPoint
│       ├── molecules.py      molecules kept whole across a cell face
│       ├── declined.py       the contacts the bonding rule turned down, and by how far
│       └── ...               primitives, bonds, labels, legend, controls
├── web/                      the panelled viewer's TypeScript sources
└── tests/                    reference and self-consistency tests
```

There is one viewer. `document.py` serializes the scene, and the application in
`web/` instances it into cells — so
repeating the lattice one cell further is arithmetic in the browser rather than
a round trip through Python. The expensive parts, molecule reassembly and bond
perception and symmetry families, still run once in Python and are shared.

Import public names from `cavitas`, or from `cavitas.cavity`, `cavitas.guest`
and `cavitas.studio` when it reads better at the call site (`cavitas.viewer` and
`cavitas.components.cavity` are the retired names of the last and the first, and
still import with a warning). Anything a
subpackage does not re-export is internal. `cavitas.export_ppt_models` remains
as an import path for what moved into `cavitas.studio`.

## Viewer API migration

The viewer surface is intentionally breaking and minimal:

- `View(target, ...)` builds a scene without delivery.
- `view.show(...)` delivers that scene and returns the same `View`.
- `view.serve(...)` is the explicit served-browser delivery.
- `show(target, ...)` is the build-and-deliver convenience call and returns a
  `View`.

The previous viewer functions, wrapper return types, `cavitas view` command,
`--panel` flag, and setting aliases are removed. Use the canonical setting names
`background_color`, `camera_projection`, `auto_spin`, `panel_open`, and the
snake-case form of every other panel setting. File workflows compose
`load_structure(...)` with `View(...)` when they need a reusable loaded record.

## Verify the installation

```powershell
python -c "import cavitas; print(cavitas.__file__)"
python -m pytest
```

The reference ALF framework is included under `tests/data`, so the project and
its tests are self-contained after checkout.

The whole suite takes about ten minutes, and almost all of it is two tests: one
exports two hundred structures twice over, to show that a parallel merge does
not depend on arrival order, and one re-anneals the cavity palette rather than
reading the five constants it wrote. Both are marked `slow`, and the run worth
having under your hand while you work leaves them out and uses every core:

```powershell
pip install ".[test]"
python -m pytest -m "not slow" -n auto
```

That is about a minute. Nothing is skipped by default, so a plain
`python -m pytest` before a release still runs everything — and `-n auto` is
safe there too: the linked-window tests bind a real, fixed port, and
`tests/conftest.py` gives each worker a band of its own so they do not race.

## Common problems

- `ModuleNotFoundError: cavitas`: rerun the editable-install command with the
  same Python interpreter used by the notebook.
- Viewer import error: install `.[viewer]` and restart the notebook
  kernel.
- Linked viewer did not open: in JupyterLab or a served page, allow pop-ups for
  the host and press the button again. In VS Code there is no pop-up permission
  to grant — install `.[widget]` and re-display the viewer, so the kernel can
  serve the window instead.
- Unknown cavity label: print labels from the exact `cavities` list you passed
  to the viewer.
- Missing atomic radius: the structure contains an element without a usable
  van der Waals or fallback atomic radius; supply supported chemistry before
  interpreting collision margins.
- Flexible molecule warning: generate conformers separately and call
  `insert_guest` once per rigid conformer.
- Periodic-image warning: build the recommended supercell, find its cavities,
  and repeat the search.

An accepted structure is only a starting geometry. Relax it with the external
electronic-structure or force-field workflow appropriate to the research task.
