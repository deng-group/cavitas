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
package is the whole installation: `pip install cavitas`, with the extras `viewer` and `widget` for the full notebook panel (from a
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

- Python 3.11 or newer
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
more than one structure: a trajectory, where one frame's markers are carried to
the others by the atoms around them, and a set of structures, where it would be one search per member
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
combination in one press: **Covalent**, **Whole**, **Ball** and **Stick**, and a
structure with chains has a fifth, **Bio** ([proteins.md](proteins.md)). The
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
pass `show_panel_toggle=False` to remove that button altogether. Where
a floating panel would take more than 45% of the viewer's width or need more
than 85% of its height, it is not a card: in a narrow viewer at least 400 px
tall it is a drawer along the foot, with the scene above it, whose top edge
drags up and down and shuts it near the bottom, and otherwise it opens as the
whole viewer. The list does the same, one of the two at a time. There
it starts collapsed, even if it was open last time, so the scene is what
opens; `panel_open=True` overrides that as it does anywhere else.

**The scene stands beside the open panel.** Opening the panel glides the
picture into the free space left of it, smaller where that space is narrower
than it is tall, and closing it glides the picture back; a page that opens with
its panel shows the structure beside it from the start. Only the picture moves:
the camera, `camera_angles`, `camera_offset`, `camera_zoom` and the Scene app's
fields stay as they are, a pan made meanwhile stays, and a saved picture
(Save PNG, `capture`, `save_frames`) carries no room for the panel.
`frame_beside_panel=False` lets the panel float over the scene instead.

**The panel can open on a page.** It opens where it was last left, or on its
home screen; `panel_place="properties"` opens it on that page instead, on every
run, as a `title=` outranks a remembered caption. It takes `"home"`,
`"cavities"`, `"structure"`, `"selection"`, `"summary"`, `"properties"`,
`"scene"`, `"export"`, `"settings"` and the pages under Settings,
`"preferences"`, `"interaction"`, `"cache"` and `"widgets"`, and it opens the
panel, so it needs no `panel_open=True` (and refuses `panel_open=False`). Any
other spelling is refused with the accepted ones, and so is `"properties"` on a
view that carries no per-frame energies, forces or stresses. A split's panes
each take their own. On an exported page, `window.cavitas.setPanel(true,
"properties")` does the same.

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
off, the markers are the reference frame's cavities, carried to every other image by the atoms around them: they move and deform with the framework, and none opens or closes.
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

**A loop can play as passes.** `loop_rest=(1.2, 1.8)` holds the first and the
last frame of each pass, `loop_fade=0.7` fades the guests, their edges and the
cavity display in at a pass's start and out at its end, `loop_ease=True`
crosses the frames as one glide eased at both ends, and `loop_cycle=[...]`
applies one dict of figure settings (`show_cavities`, `cavity_mode`, ...) a
pass while faded. They play on the clock the play button drives, so the button
shows them playing and pauses them; see `spec/rendering/pass-loop.md`.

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
- **Cavities move with the framework, and no clearance is interpolated.** Until
  the frames are searched, the markers, regions and channels are the reference
  frame's cavities carried by the atoms around them, and the panel says so. A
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
not have to guess at selectors. `setPanel(open, place)` takes the places
`panel_place=` takes, and `"cloud"`. `await window.cavitas.settled()` resolves once the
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
| `length_scale` | `40` canvas pixels to the ångström | `"2mm"`, `"0.2cm"`, `"0.08in"` or `"5.7pt"` with `dpi=600`: one ångström's printed length, in place of the zoom |
| `margin` | `8`: pixels around a cropped picture | |
| `center_box` | `True`: equal blank space left and right of the lattice box in a cropped picture | |

A picture draws the structure at half the fitted size unless `camera_zoom=` or
`length_scale=` says otherwise, so the title and the axis display stand in proportion; in a cropped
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

Everything importable from `cavitas`, and from the subpackages `cavitas.agent`, `cavitas.cavity`, `cavitas.checks`,
`cavitas.export`, `cavitas.figures`, `cavitas.settings` and `cavitas.studio`. Anything not listed here is internal, and
may move without notice. The tables below group the names by task; [Every name,
alphabetised](#every-name-alphabetised) defines each one: its signature, what it returns and what it refuses. The
shell verbs and the page's `window.cavitas` handle are defined in [docs/agent.md](agent.md#every-verb).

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
| `cavity.TOLERANCES` | The ladder scanned by default |
| `cavity.PANEL_TOLERANCES` | That ladder with one looser rung, which is what a scene carries for its panel |
| `cavity.grouping_ladder` | Every rung's grouping of cavities already found, without searching again |
| `cavity.stable_from` | Where each structure's grouping settles: the smallest tolerance whose answer holds to the top |
| `cavity.scan_structure` | One structure at every tolerance on the ladder |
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
| `save_frames` | Write each frame as a still figure, as the panel's Export tab does |
| `save_movie` | Write a sequence as a GIF, a video, or numbered frames |
| `save_trace` | Write a whole band as one still: what moved, stacked in place |
| `trace_band` | Draw a band as one still at the poses a reader can tell apart, choosing them for you |
| `read_band` | A band's images, a directory of `NN.cif` or a list, read as one sequence |
| `band_body` | The molecule a band's poses are judged on |
| `band_poses` | The frames whose molecule stands clear of the last one drawn |
| `snap_camera` | The camera angles of the nearest look straight down an axis |
| `stills` | One page held open for as many pictures as a script takes of it |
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
| `Controls` | A page with no structure that plays, steps and turns every page of a link group |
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
| `build_scene_document` | One structure, its cavities and guests, as the scene document a page draws |
| `scene_page` | One scene document inside the built application, as a page |

**The cavity engine, from `cavitas.cavity`** ([cavity-component.md](cavity-component.md))

| Name | What it is |
| --- | --- |
| `from_ase` | The map of an ASE `Atoms` object's framework: its widest points and the windows between them |
| `Map` | The same from a cell, fractional coordinates and atomic numbers |
| `cavities` | Cut a map at a probe, depth and separation into cavities |
| `filled_volumes` | What the probe fills in each cavity of a cut: the volume an adsorption isotherm measures |
| `Cavities` | What that cut gives: the table, the windows, the grid labels, one sphere per cavity |
| `batch` | The cavities of every frame of a run, in parallel |
| `ase_frames` | Frames from ASE `Atoms` objects, with the same guest atoms left out of every one |
| `Policy` | The constants that decide what a map is |

**Checks, from `cavitas.checks`** ([agent.md](agent.md))

| Name | What it is |
| --- | --- |
| `run` | Every chosen check on every frame a view carries |
| `run_checks` | The same on symbols, a lattice and frames of coordinates |
| `check_structure` | The same on one pymatgen `Structure` |
| `CHECKS` | The nine checks by name |
| `Check` | One of them |
| `Finding` | One thing a check found, with the atoms that show it |
| `CheckPolicy` | Every check's thresholds, as a versioned, content-hashed record |
| `DEFAULT_POLICY` | The thresholds used unless a policy is given |

**The agent channel, from `cavitas.agent`** ([agent.md](agent.md))

| Name | What it is |
| --- | --- |
| `ViewAgent` | The message set `view.agent` returns |
| `agent_of` | A view's one channel |
| `Selection` | One atom as it crosses the channel: run, frame, site, image |
| `Refused` | The error the channel raises: what was missing and the command that supplies it |
| `run_id` | The `RunId` of a run's inputs |

**The corpus export, from `cavitas.export`** ([Exporting a corpus](#exporting-a-corpus))

| Name | What it is |
| --- | --- |
| `export` | Export every structure of a corpus and write the store |
| `plan_for` | An export plan for a guest, with the search sized to it |
| `ExportPlan` | Everything besides the structure that decides a record |
| `ExportReport` | What the export did |
| `Outcome` | What became of one structure |
| `StructureBytes` | One structure as the bytes it came in, with its name |
| `read_directory` | Every matching structure file under a directory |
| `read_jsonl` | Every record of a `poses.jsonl` |
| `structure_format` | The format that reads a path |
| `materialise_documents` | One `<stem>.guest_pose.json` per structure, for `optimade-maker` |
| `chemiscope_input` | The records as a chemiscope input |

**Settings, from `cavitas.settings`** ([settings.md](settings.md))

| Name | What it is |
| --- | --- |
| `check`, `check_value` | A change checked against the declaration, refused whole naming every bad key |
| `Checked`, `Refusal`, `SettingsRefused` | What a check returns and raises |
| `keys`, `defaults`, `schema`, `SCHEMA_PATH` | The declared settings, their opening values and the built declaration |
| `is_setting`, `python_name`, `by_python_name` | A setting's name and its Python keyword |
| `scope`, `place`, `travels`, `travelling_keys` | Where a setting lives and whether it crosses a link |
| `Ledger`, `Clock`, `MergeReport`, `stamp_key`, `byline` | Who changed what, and newest-wins merging across a link |

`cavitas.figures.default` is the presentation every plate reads, at its built-in values.

### Every name, alphabetised

One entry per name: its signature with every parameter's type and default, what it does, what it returns, and what
it refuses. A name written `sub.name` is imported from that subpackage (`from cavitas import cavity`, then
`cavity.from_ase(...)`); every other name is imported from `cavitas`. A class's constructor takes its fields, in the
order shown; its table lists its public methods and properties. Rows that begin "Called by the server a served page
talks to" are the routes a page's requests arrive on, public so a transport can bind them, and not meant to be called
by hand. `tests/test_docs_coverage.py` fails when a public name, member or parameter has no entry here.

#### `active_directions`

```python
active_directions(
    point: np.ndarray,
    atom_coords: np.ndarray,
    atom_radii: np.ndarray,
    tolerance: float,
) -> tuple[float, np.ndarray]
```

Clearance at `point` and unit vectors towards the atoms attaining it.

`point` and `atom_coords` are Cartesian. `tolerance` widens the active set to absorb the numerical spread of a degenerate tangency; the verdict is insensitive to it over at least 0.001 to 0.05 A. Returns `tuple[float, np.ndarray]`.

#### `adjust_guest`

```python
adjust_guest(
    structure: Any,
    cavity: str,
    *,
    angles: Sequence[float] = (0.0, 0.0, 0.0),
    shift: Sequence[float] = (0.0, 0.0, 0.0),
    cavities: Iterable[Cavity] = (),
    guests: Iterable[ExistingGuest] | None = None,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    cavity_distance: float | None = None,
) -> Any
```

Turn and move the guest already sitting in one cavity.

This is what the panel's pose fields do, said in Python: `angles` is an extrinsic x-y-z triple in degrees about the guest's own centre of mass, and `shift` moves that centre from the cavity's, in angstroms. Both are measured from the structure as it arrived, so `angles=(0, 0, 0)` and `shift=(0, 0, 0)` return exactly the file that was read.

The guest is named by its cavity, which means the cavities have to be the ones its labels came from — pass the analysis the panel was built with. A fresh structure is returned; the one handed in is not touched.

Refuses: `KeyError` no guest sits in cavity {cavity}; the structure's guests sit in: {named}.

#### `agent.agent_of`

```python
agent.agent_of(view: Any) -> ViewAgent
```

The view's one channel, made the first time it is asked for. Returns `ViewAgent`.

#### `agent.Refused`

```python
agent.Refused(missing: str, fix: str)
```

The one error the agent channel raises: `missing` says what was missing and `fix` the command that supplies it. Its text is `"{missing}. Fix: {fix}"`; the shell prints the two as `cavitas VERB: missing` and `  fix: ...` on stderr and exits 2.

| Member | What it does |
| --- | --- |
| `agent.Refused.to_json()` | The refusal as the channel answers it: `{"ok": False, "error": missing, "fix": fix}`. Returns `dict[str, Any]`. |

#### `agent.run_id`

```python
agent.run_id(inputs: Iterable[tuple[str, int]]) -> str
```

The RunId over `(sha256 hex, byte length)` of each input, in order: the stream store's own formula. Returns `str`.

#### `agent.Selection`

```python
agent.Selection(run: str, frame: int, site: int, image: tuple[int, int, int] = (0, 0, 0))
```

One atom as it crosses the agent channel: the run's `RunId` (the SHA-256 of the bytes the view was read from), the 0-based `frame`, the 0-based `site` in the file's own order, and the periodic copy `image`, in whole lattice vectors from the home cell. On the command line it is written `SITE[@FRAME][+i,j,k]`.

| Member | What it does |
| --- | --- |
| `agent.Selection.from_json(record)` | A selection from `{"run", "frame", "site", "image"}`; `image` defaults to the home cell. Returns `Selection`. Refuses: `ValueError` a selection's image is three whole lattice vectors; not {record.get('image')}. |
| `agent.Selection.to_json()` | `{"run": RunId, "frame": F, "site": S, "image": [i, j, k]}`. Returns `dict[str, Any]`. |

#### `agent.ViewAgent`

```python
agent.ViewAgent(view: Any)
```

The agent channel's message set for one view (`docs/agent.md`); `view.agent` returns the view's one instance. The shell verbs send the same messages. Inside a running notebook cell, `set`, `show` and `annotate` are queued until the cell ends, and `state`, `covering`, `capture` and `signoff` are refused: run those from a shell.

| Member | What it does |
| --- | --- |
| `view.agent.annotate(**marks)` | Arrows, text and atom text, as `arrows=`, `text=` and `atom_text=` take them, on every picture. Returns `dict[str, Any]`. |
| `view.agent.answer(message)` | Called by the server a served page talks to, not by hand: take one message from a page and say what it gets back. Returns `dict[str, Any]`. |
| `view.agent.call(method, params)` | One message of the set by its name, as the shell sends it. |
| `view.agent.capture(size=None)` | The view as its page holds it (camera, settings, picked atoms and marks), drawn exactly at `size` CSS pixels (default 1200 x 900) as opaque PNG bytes. Needs playwright and its Chromium. Returns `bytes`. |
| `view.agent.checks(names=None)` | Run `cavitas.checks.run` on the view, every check or the `names` given, and keep the findings for the next `signoff`. Each finding is `{check, severity, message, evidence: [Selection]}`. Returns `list[dict[str, Any]]`. |
| `view.agent.covering(target, margin=0, margin_angstrom=0)` | What stands in front of `target` on the page now, measured against its camera, canvas and drawn scene (`spec/figure/covering.md`): the same result `cavitas.covering` works out without a browser. Returns `dict[str, Any]`. |
| `view.agent.describe()` | The view as `cavitas viewing` lists it: `view` id, `title`, `run`, `frames`, `sites`, and each open page with its channel and how long since it was heard. Returns `dict[str, Any]`. |
| `view.agent.keywords()` | Every keyword `set` takes, as the page declares it: name, kind, type, default and help. Returns `list[dict[str, Any]]`. |
| `view.agent.layers(operation, id, description=None, patch=None)` | Set, atomically update or remove a public engine layer in this view. Returns `dict[str, Any]`. |
| `view.agent.run` | The view's `RunId`: the SHA-256 over the bytes it was read from. Returns `str`. |
| `view.agent.selection()` | The atoms the human picked last, as the page told it. Returns `list[Selection]`. |
| `view.agent.send(method, params, timeout=10.0)` | Hand one command to the view's open pages and return the first reply, waiting at most `timeout` seconds. Returns `dict[str, Any]`. Refuses: `Refused` no page of view {self.view.instance_id} is open; `Refused` a notebook frame answers only after the running cell ends. |
| `view.agent.set(frame=None, camera=None, settings=None, options=None, **keywords)` | Move the playhead, the camera (`angles`, `offset`, `zoom`) or settings, as a hand would. `options` and any other keyword are `View`'s own typed keywords, by the same names (`set(stick_radius=0.2, cavity_overrides={"A": {"color": "#c33"}}, camera_view="z")`): the page checks every one before applying any, and refuses a name or value it does not take (`keywords()` lists them). Returns `dict[str, Any]`. Refuses: `Refused` view.set was given nothing to set; `Refused` no setting is called {', '.join(unknown)}. |
| `view.agent.show(selections, mode='highlight')` | Pick these atoms on the page; `frame` also moves the playhead to their frame. A selection is a `Selection`, its JSON, or `"SITE[@FRAME][+i,j,k]"` on this view's run. Returns `dict[str, Any]`. Refuses: `Refused` view.show takes mode {', '.join(SHOW_MODES)}; not {mode}; `Refused` isolate needs the page to hide every atom outside a selection, which it cannot yet; `Refused` these selections name run {foreign[0][:12]}, and this view shows run {self.run[:12]}. |
| `view.agent.signoff(decision, note='', out=None)` | Write a JSON record of who decided what, when, about which run, looking at which view and having seen which findings. `out` is the file; else `$CAVITAS_SIGNOFFS`, `cavitas.json`'s `"signoffs"`, or `./cavitas-signoffs`. Returns `{"path", "record"}`. |
| `view.agent.state()` | The frame, camera, settings that differ from the defaults, selection and frame card the page holds. Returns `dict[str, Any]`. |
| `view.agent.view` | The `View` this channel speaks for. Refuses: `Refused` the view this channel spoke for has been closed. |

#### `analyze_cavities`

```python
analyze_cavities(
    structure: Any,
    *,
    top_k: int | None = 3,
    excluded_indices: Iterable[int] = (),
    auto_exclude_guests: bool = False,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    guest: str | None = None,
    min_radius: float | None = None,
    min_separation: float = 2.0,
    plane: str | None = None,
    plane_position: float = 0.0,
    plane_tolerance: float = 0.3,
    refine: bool = True,
    require_maximum: bool = True,
    stationarity_tolerance: float = 0.01,
    backend: str = 'native',
    label_symprec: float = 0.01,
    label_position_tolerance: float = 0.1,
    label_angle_symprec: float = 5.0,
    check_hydrogens: bool = True,
    accuracy: str = 'exact',
    narrowing: float = 0.4,
    region_probe: float | None = None,
    radii: str | None = None,
    depth: float | None = None,
    separation: float | None = None,
) -> CavityAnalysis
```

Find cavities once and return a reusable, provenance-carrying result.

`check_hydrogens` looks at the X–H distances before searching and warns when they cluster on their X-ray values, because a riding-model hydrogen leaves every radius this returns too large in the same direction. It is a warning about the input and not a property of the search, so it is not part of `CavitySearchSettings` and does not change what is found. See `cavitas.hydrogen`.

`accuracy` is `"exact"`, `"medium"` or `"low"`; see `CavitySearchSettings.accuracy`. `narrowing` and `region_probe` tune what is one cavity and how far its region reaches; see `CavitySearchSettings.narrowing` and `CavitySearchSettings.region_probe`. Returns `CavityAnalysis`.

#### `ascent_score`

```python
ascent_score(directions: np.ndarray) -> float
```

Largest s admitting a direction v with u_i . v <= -s for every u_i.

A positive value exhibits an ascent direction, so the point is not a local maximum. Zero means the origin is enclosed by the active directions. Returns `float`.

Refuses: `RuntimeError` stationarity test failed to solve: {result.message}.

#### `band_body`

```python
band_body(frames: FrameSet, share: float = 0.5) -> tuple[int, ...]
```

The molecule the poses are judged on and stacked from.

The guest, where the frames name one; else the whole molecule holding the atom that travels furthest; else every atom travelling at least `share` of that furthest. Measuring everything that moves instead averages a guest with the framework hydrogens breathing behind it, and a 5.7 angstrom walk then reads as 1.9. Returns `tuple[int, ...]`.

#### `band_poses`

```python
band_poses(frames: FrameSet, body: Sequence[int], shift: float = 1.2, turn: float = 35.0) -> tuple[int, ...]
```

The frames whose body stands clear of the last one drawn, both ends included.

A pose is drawn once its centre has moved `shift` angstroms or it has turned `turn` degrees since the last pose drawn. The last frame is always drawn; if it stands too close to the pose before it, it replaces that pose. Returns `tuple[int, ...]`.

#### `BatchCavity`

```python
BatchCavity(label: str, free_radius: float, admits: bool | None)
```

One cavity in a `BatchRow`: its `label`, its `free_radius` in Å, and whether the named guest fits (`admits`; `None` when no guest was named).

#### `BatchRow`

```python
BatchRow(file: str, cavities: tuple[BatchCavity, ...] = (), hydrogen: str = '', error: str = '')
```

One structure's line of the table, whether or not it could be read.

| Member | What it does |
| --- | --- |
| `BatchRow.as_columns()` | This row as the strings the table is written from. Returns `dict[str, str]`. |
| `BatchRow.status` | `"ok"`, or `"failed"` when the structure could not be read (`error` says why). Returns `str`. |

#### `Bonding`

```python
Bonding(
    schema: int = 1,
    radii: str = 'cordero-2008',
    scale: float = 1.3,
    offset: float = 0.0,
    min_length: float = 0.4,
    metal_metal: bool = False,
    pairs: dict[str, float] = {},
)
```

One complete and digestible bond-perception decision.

Generated cutoffs are `scale * (radius_a + radius_b) + offset`, floored at `min_length`. An entry in `pairs` is an absolute cutoff in angstroms and wins over that generated value, including for a metal pair. With `metal_metal=False` any other pair of metals has cutoff zero.

Schema zero is reserved for reading recipes written before this object existed. It reproduces their pymatgen hybrid rule and their 3.0 A search cap; new bonding files always use schema one.

| Member | What it does |
| --- | --- |
| `Bonding.cutoff(first, second)` | Return this pair's absolute cutoff in angstroms, or zero if excluded. Returns `float`. Refuses: `ValueError` bonding radii {self.radii} have no value for {', '.join(dict.fromkeys(missing))}. |
| `Bonding.description` | Compact text for provenance displays. Returns `str`. |
| `Bonding.from_json(text)` | Read and validate one bonding document, refusing unknown fields. Returns `Bonding`. Refuses: `ValueError` a bonding document must be a JSON object; `ValueError` unknown bonding fields: {', '.join(unknown)}. |
| `Bonding.legacy_pymatgen(*, tolerance=0.2, max_length=3.0)` | The pre-schema pymatgen hybrid rule, only for recipe migration. Returns `Bonding`. Refuses: `ValueError` legacy bond tolerance must not be negative; `ValueError` legacy bond max length must be positive. |
| `Bonding.max_cutoff(elements=None)` | Largest cutoff for `elements`, derived from this rule itself. Returns `float`. |
| `Bonding.read(path)` | Read a bonding decision from `path`. Returns `Bonding`. |
| `Bonding.sha256` | Digest over canonical JSON, independent of mapping insertion order. Returns `str`. |
| `Bonding.to_dict()` | Plain data in the canonical public schema. Returns `dict[str, Any]`. |
| `Bonding.to_json(*, indent=2)` | Serialize this decision; compact output is its digest input. Returns `str`. |
| `Bonding.vesta_2019()` | VESTA's 2019 pair table; unlisted pairs have no practical reach. Returns `Bonding`. |

#### `BONDING_SCHEMA`

The bonding JSON schema version this release writes and reads: `1`.

#### `box_cuts`

```python
box_cuts(source: Any, box: Any = None, *, frame: int = 0) -> dict[str, Any]
```

Where a lattice box cuts a structure, without drawing it.

`source` is what `cavitas.View` takes (a structure, a list of frames) or a view. `box` is what `View(box=...)` takes: `None` for the stored cell, `{"corner": (u, v, w)}` (fractional), `{"sites": [i, j]}` (atom indices from 0, standing on the low faces), with `"offset"` (fraction of a cell) and `"tolerance"` (angstroms, default 1). `frame` picks one frame of a sequence.

Returns a dict: `box` (the resolved box and its `corner`); `atoms`, one row per site with the lattice `image` it is drawn in, its `fractional` position there, whether it was `moved` across a face (by the tolerance, or to stand with the rest of its guest molecule) and how far past one it stands (`beyond_A`); `cut`, every drawn bond the box cuts, with both sites, their `images` and the `faces` it leaves by as seen from its first site (`"a+"` past the high face along a); and `summary` counts. Every atom is drawn once, so `atoms` lists every site.

#### `build_recipe`

```python
build_recipe(
    result: InsertionResult | MultiInsertionResult,
    *,
    guest: str | Path,
    poses: Mapping[str, Mapping[str, Iterable[float]]] | None = None,
) -> Recipe
```

Record what produced `result`, so the same structure can be made again.

The insertion must have been given a `cavitas.CavityAnalysis`: the settings and the structure fingerprint live there, and an insertion handed a bare cavity list has no provenance to record.

`guest` is asked for rather than read off the result because a guest may arrive as an `ase.Atoms` built in the session, and an object built in a session is exactly what a recipe cannot promise to rebuild. Name the g2 molecule or the file instead.

`poses` overrides the pose of any cavity it names, in the form the panel reports — `{"A1": {"angles": (...), "shift": (...)}}` — which is how a hand adjustment made in the viewer reaches the record. Returns `Recipe`.

Refuses: `ValueError` this insertion carries no cavity analysis, so there is nothing to replay it from. Pass cavity_analysis=analyze_cavities(...) to insert_guest.

#### `Cavity`

```python
Cavity(
    fractional_coords: tuple[float, float, float],
    cartesian_coords: tuple[float, float, float],
    free_radius: float,
    nearest_site_index: int,
    label: str = '',
    tag: str = '',
)
```

A local maximum of atom-surface clearance in a periodic structure.

| Member | What it does |
| --- | --- |
| `Cavity.free_diameter` | Twice `free_radius`, in Å. Returns `float`. |

#### `cavity.ase_frames`

```python
cavity.ase_frames(images, excluded=())
```

Frames from ASE Atoms objects, with the same guest atoms left out of every one.

#### `cavity.batch`

```python
cavity.batch(frames, probe, depth=None, separation=None, spacing=0.3, policy=Policy(), processes=None)
```

The cavities of every frame, in frame order: a `Cavities` per frame, or the exception that frame raised. `processes` is how many frames are searched at once (available cores, capped at sixteen by default), each on one thread; one frame, or one process, is searched in the caller's own. The processes are spawned, so a script calls it under `if __name__ == "__main__":`.

#### `cavity.Cavities`

```python
cavity.Cavities(
    probe: float,
    depth: float,
    separation: float | None,
    space_group: str,
    table: list,
    windows: list,
    labels: numpy.ndarray,
    symmetry_conflicts: int = 0,
    close_calls: list = [],
    seconds: float = 0.0,
)
```

The cavities of one map for one probe, depth threshold and separation radius.

| Member | What it does |
| --- | --- |
| `cavity.Cavities.spheres` | One sphere per cavity, at its widest point: (label, cartesian centre, radius). |

#### `cavity.cavities`

```python
cavity.cavities(map_, probe, depth=None, separation=None, spacing=0.3)
```

Cut the map: spaces where a guest centre has at least `probe` clearance, separated where the window out of a space lies below the space's widest point by at least the fraction `depth` of how far that point rises above the probe (the policy's fraction when None), joined across windows of at least `separation` (off when None), and joined where two widest points are nearer than two probe radii. Grid labels are on the stored cell at `spacing`, -1 where no guest centre fits.

The whole map is merged before the probe cuts it, so a bulge whose neck is a hair narrower than the probe (it stands less than the policy's noise depth above the neck) stays with its space instead of becoming a cavity of its own. Only passages a guest centre can cross, and that would join the spaces on either side, count towards channels: a window too deep to join a space to its own copy in the next cell leaves it a pocket, as it is in a supercell, where the copy is a cavity of its own.

#### `cavity.filled_volumes`

```python
cavity.filled_volumes(map_, found)
```

What the probe fills in each cavity of `found` (a cut of `map_`), in cubic angstroms: every point inside some empty sphere at least as wide as the probe whose centre the cavity holds. This is the volume a measured pore volume and PLATON's void volume mean; a row's `centre_volume_A3` counts only where the probe's centre can be, and its `volume_A3` is the region that is drawn. Measured on the grid `found` was cut on, and it grows by some per cent as that grid is made finer.

#### `cavity.from_ase`

```python
cavity.from_ase(atoms, excluded=(), policy=Policy(), workers=-1)
```

The map of an ASE Atoms object's framework; `excluded` lists guest atom indices.

#### `cavity.grouping_ladder`

```python
cavity.grouping_ladder(
    structure: Any,
    cavities: Iterable[Any],
    *,
    excluded_indices: Iterable[int] = (),
    tolerances: Iterable[float] = (0.0001, 0.0003, 0.001, 0.003, 0.01, 0.03, 0.1, 0.3, 1.0),
    position_tolerance: float = 0.1,
    angle_symprec: float = 5.0,
) -> list[dict]
```

Every rung's grouping of cavities already found, and the labels it writes.

The tolerance changes nothing about the search -- that is the whole finding of this module -- so a scene that has paid for its cavities can carry every grouping they admit for about five milliseconds a rung, and a reader moving a tolerance is then reading a table rather than starting a search. It is the same call the scan makes, without the space group and without the repeated search the scan does not make either.

`cavities` are the ones already found, in the order they are reported, and `excluded_indices` are the sites the framework leaves out. Both have to be what the search itself used: a grouping computed over a framework that still holds its guests is a P1 grouping at every tolerance. Returns `list[dict]`.

#### `cavity.Map`

```python
cavity.Map(cell, frac, numbers, excluded=(), policy=Policy(), workers=-1, radii=None)
```

Nodes (the widest points of the empty space, one per lattice orbit) and the windows between them.

Both are read off the skeleton of the empty space: every empty sphere touching four atoms, and the paths between them that touch three, each with its narrowest place. A node is a sphere no path leads up from; a window is the widest way between two nodes, with the clearance and the position of its narrowest place.

cell: 3x3 lattice vectors as rows, angstrom. frac: (n, 3) fractional coordinates. numbers: (n,) atomic numbers. excluded: indices of atoms that are not framework (guests), left out of the map. workers: threads for the geometry queries (-1 automatic, at most 16; 1 when frames are already built in parallel). radii: a radius per atom, angstrom, in place of the policy's table.

Refuses: `ValueError` radii must be one of {', '.join(RADII)}; got {policy.radii}; `ValueError` no {policy.radii} radius for atomic numbers {missing}.

| Member | What it does |
| --- | --- |
| `cavity.Map.cavities(probe, depth=None, separation=None, spacing=0.3)` | Cut the map into cavities, as `cavity.cavities` does. |
| `cavity.Map.filled_volumes(found)` | What the probe fills in each cavity of a cut, as `cavity.filled_volumes` does. |
| `cavity.Map.grid(spacing, floor)` | Clearance at each grid point of the stored cell, and the node each point with clearance of at least `floor` belongs to: that of the empty sphere it lies deepest in. Kept, and measured again only when a lower floor is asked for. |
| `cavity.Map.node_images(nodes)` | A KD-tree over the given nodes and their 26 neighbouring lattice copies, and which node each point is. |
| `cavity.Map.operations()` | The crystal's whole space group, from spglib's standardized cell, as (A, b) acting on this cell's fractional coordinates (x -> A x + b): a supercell keeps every operation of its crystal, including those that do not map its own cell edges onto each other, and the standardized cell's lattice translations, which in a supercell move one copy of a pore onto another. |
| `cavity.Map.place(shape, index)` | Cartesian positions of the grid points with the given (n, 3) indices. |
| `cavity.Map.standard()` | spglib's dataset for this cell (standardization included), at the policy's tolerance. |
| `cavity.Map.symmetry()` | Space-group rotations, translations and the symbol, from spglib at the policy's tolerance. |

#### `cavity.PANEL_TOLERANCES`

`TOLERANCES` with one looser rung, `1.0`: the rungs a scene carries so its panel can regroup cavities without asking Python again.

#### `cavity.Policy`

```python
cavity.Policy(
    radii: str = 'alvarez',
    same_top_A: float = 1e-05,
    symprec: float = 0.1,
    noise_depth_A: float = 0.05,
    depth_fraction: float = 0.3333333333333333,
    close_call_fraction: float = 0.03,
    close_call_A: float = 0.02,
)
```

The constants that decide what the map is. Change one and the map is a different map.

#### `cavity.scan_structure`

```python
cavity.scan_structure(
    structure: Any,
    *,
    locator: str = '',
    settings: CavitySearchSettings | None = None,
    tolerances: Iterable[float] = (0.0001, 0.0003, 0.001, 0.003, 0.01, 0.03, 0.1, 0.3),
) -> list[ToleranceRow]
```

One structure at every tolerance: its space group, families and labels.

`settings` is the search the labels would be written by. Its own `label_symprec` is ignored here -- the ladder replaces it -- and everything else about the search, the guest it is sized to and whether the guests are excluded from the framework, is honoured exactly, because a scan of a different search than the one somebody runs answers a different question. Returns `list[ToleranceRow]`.

#### `cavity.stable_from`

```python
cavity.stable_from(rows: Iterable[ToleranceRow]) -> dict
```

`locator -> the smallest tolerance whose answer holds to the top of the ladder`.

Read downwards from the loosest tolerance while the family signature is still the one the loosest gives. That plateau is what a material's own tolerance looks like, and its lower edge is the smallest value that reaches it. A structure whose signature changes at every step has no plateau and reports the loosest tolerance scanned, which is the truthful answer: nothing below it was stable. Returns `dict`.

#### `cavity.TOLERANCES`

The symmetry tolerances `scan_tolerances` scans by default, in Å: `(1e-4, 3e-4, 1e-3, 3e-3, 1e-2, 3e-2, 1e-1, 3e-1)`.

#### `CavityAnalysis`

```python
CavityAnalysis(
    cavities: tuple[Cavity, ...],
    settings: CavitySearchSettings,
    structure_fingerprint: str,
    backend_resolved: str = 'native',
    groups: tuple[int, ...] | None = None,
    regions: RegionMap | None = None,
)
```

An immutable cavity menu tied to its source structure and search settings.

| Member | What it does |
| --- | --- |
| `CavityAnalysis.matches(structure)` | Whether `structure` is the one this analysis describes. Returns `bool`. |

#### `CavitySearchSettings`

```python
CavitySearchSettings(
    top_k: int | None = 3,
    excluded_indices: tuple[int, ...] = (),
    guest: str | None = None,
    min_radius: float | None = None,
    min_separation: float = 2.0,
    plane: str | None = None,
    plane_position: float = 0.0,
    plane_tolerance: float = 0.3,
    refine: bool = True,
    require_maximum: bool = True,
    stationarity_tolerance: float = 0.01,
    backend: str = 'native',
    auto_exclude_guests: bool = False,
    bonding: Bonding = Bonding(),
    bonds: tuple[Bond, ...] | None = None,
    label_symprec: float = 0.01,
    label_position_tolerance: float = 0.1,
    label_angle_symprec: float = 5.0,
    accuracy: str = 'exact',
    narrowing: float = 0.4,
    radii: str | None = None,
    region_probe: float | None = None,
    depth: float | None = None,
    separation: float | None = None,
)
```

All inputs that determine a cavity search.

| Member | What it does |
| --- | --- |
| `CavitySearchSettings.find(structure)` | Run these settings against `structure` and retain their provenance: the cavity component maps the structure's empty space and gives one sphere per cavity at its widest point, and each cavity's region. Returns `CavityAnalysis`. |
| `CavitySearchSettings.find_previous(structure)` | The cavity search as it ran before the cavity component (`from cavitas import cavity`), kept for comparing the two until it is removed. Returns `CavityAnalysis`. |

#### `check_capture`

```python
check_capture(
    target: Any,
    *,
    frame: int | None = None,
    variants: Mapping[str, Mapping[str, Any]] | None = None,
    size: Any = None,
    dpi: float | None = None,
    scale: int = 2,
    transparent: bool | None = None,
    **options: Any,
) -> list[dict[str, Any]]
```

One row per variant: `variant`, `document_s`, `page_s`, `step_s`, `still_s`, `total_s`, `transparent`, `antialias`, `width`, `height`, `max_difference`, `mean_difference`, `changed_share`.

`target` is what `cavitas.save_frames` takes. Given a built `cavitas.View`, a variant may change only the page's keywords (`antialias`, `arrows`, `arrow_legend`, `text`, `atom_text`, `cavity_text`, `legend`) and `transparent`; give the structure or trajectory to vary anything else. `frame` picks the frame of a sequence; the first variant is the reference every other one is measured against. Returns `list[dict[str, Any]]`.

Refuses: `ValueError` variants= names no variant; give a dict such as {'reference': {}, 'fast': {'antialias': False}}; `ValueError` variant {name} is a dict of picture keywords; not {overrides}; `ValueError` variant {name} changes {', '.join(unchanged)}, which a built View cannot take again; give check_capture the structure or trajectory instead.

#### `check_hydrogen_positions`

```python
check_hydrogen_positions(
    structure: Any,
    *,
    tolerance: float = 0.05,
    max_bond_length: float = 1.4,
    warn: bool = True,
) -> HydrogenReport
```

Report whether the X–H distances cluster on their X-ray values.

A kind of bond is flagged when its median distance sits within `tolerance` of the X-ray value *and* falls short of the neutron value by more than the same tolerance. Both halves matter: the first says the distances came from a riding model, and the second says the difference is large enough to change a clearance.

`warn` emits the report as a `HydrogenPlacementWarning`, which is the default because a structure whose clearances are all wrong in one direction should say so without being asked. Returns `HydrogenReport`.

#### `checks.Check`

```python
checks.Check(
    name: str,
    severity: str,
    description: str,
    test: Callable[..., Any],
    against_first_frame: bool = False,
)
```

One named check: its `name`, `severity` (`"error"` or `"warning"`), a one-line `description`, the `test` that runs it, and whether it compares each frame with the first (`against_first_frame`).

#### `checks.check_structure`

```python
checks.check_structure(structure: Any, *, run: str, **options: Any) -> list[Finding]
```

`run_checks` on one pymatgen `Structure`, its only frame. Returns `list[Finding]`.

#### `checks.CheckPolicy`

```python
checks.CheckPolicy(
    schema: int = 1,
    overlap_tolerance: float = 1.0,
    overlap_radii: str = 'mofchecker',
    maximum_coordination: Mapping[str, int] = {'C': 4, 'N': 4},
    metal_bonds_excuse: bool = True,
    carbon_bend_tolerance: float = 10.0,
    metal_coordination: Mapping[str, tuple[int, int]] = {'Li': (4, 12), 'Na': (4, 12), 'K': (4, 12), 'Rb': (4, 12), 'Cs': (4, 12), 'Fr': (4, 12), 'Be': (4, 12), 'Mg': (4, 12), 'Ca': (4, 12), 'Sr': (4, 12), 'Ba': (4, 12), 'Ra': (4, 12), 'La': (4, 12), 'Ce': (4, 12), 'Pr': (4, 12), 'Nd': (4, 12), 'Pm': (4, 12), 'Sm': (4, 12), 'Eu': (4, 12), 'Gd': (4, 12), 'Tb': (4, 12), 'Dy': (4, 12), 'Ho': (4, 12), 'Er': (4, 12), 'Tm': (4, 12), 'Yb': (4, 12), 'Lu': (4, 12), 'Ac': (4, 12), 'Th': (4, 12), 'Pa': (4, 12), 'U': (4, 12), 'Np': (4, 12), 'Pu': (4, 12), 'Am': (4, 12), 'Cm': (4, 12), 'Bk': (4, 12), 'Cf': (4, 12), 'Es': (4, 12), 'Fm': (4, 12), 'Md': (4, 12), 'No': (4, 12), 'Lr': (4, 12)},
    default_metal_coordination: tuple[int, int] = (1, 12),
    stretch_factor: float = 1.0,
    evidence_limit: int = 50,
)
```

The thresholds of every named check.

`overlap_tolerance` scales `min(r1, r2)` of the `overlap_radii` table: two sites closer than that overlap. `maximum_coordination` caps an element's bonds; with `metal_bonds_excuse` a site bonded to a metal is not held to it. `carbon_bend_tolerance` is how far from straight, in degrees, a two-bonded carbon may bend before it is missing a neighbour. `metal_coordination` gives a metal's possible bond counts, and `default_metal_coordination` those of any metal it does not name. `stretch_factor` times a bond's cutoff is the longest the bond may become in a later frame. `evidence_limit` is how many findings one check reports per frame before it reports only how many more there were.

| Member | What it does |
| --- | --- |
| `checks.CheckPolicy.from_json(text)` | A policy read from JSON; an unknown field is refused by name. Returns `CheckPolicy`. Refuses: `ValueError` a check policy must be a JSON object; `ValueError` unknown check policy fields: {', '.join(unknown)}. |
| `checks.CheckPolicy.metal_range(symbol)` | The `(lowest, highest)` coordination allowed for metal `symbol`: its own entry, else `default_metal_coordination`. Returns `tuple[int, int]`. |
| `checks.CheckPolicy.sha256` | The SHA-256 of the policy's compact canonical JSON, which travels with every set of findings. Returns `str`. |
| `checks.CheckPolicy.to_dict()` | Every field as plain data, mappings sorted. Returns `dict[str, Any]`. |
| `checks.CheckPolicy.to_json(*, indent=2)` | The policy as JSON, keys sorted; `indent=None` gives the compact form the digest is taken over. Returns `str`. |

#### `checks.CHECKS`

The nine checks by name, in the order they run: `atomic-overlap`, `isolated-atom`, `over-coordinated`, `under-coordinated`, `hydrogen-coordination`, `metal-coordination`, `terminal-oxo`, `broken-molecule`, `stretched-bond`.

#### `checks.DEFAULT_POLICY`

`CheckPolicy()`: the thresholds every check uses unless a policy is given.

#### `checks.Finding`

```python
checks.Finding(check: str, severity: str, message: str, evidence: tuple[Selection, ...])
```

One thing a check found, with the atoms that show it.

| Member | What it does |
| --- | --- |
| `checks.Finding.record()` | The agent channel's shape: `{check, severity, message, evidence: [Selection]}`. Returns `dict[str, Any]`. |
| `checks.Finding.to_json()` | `record()` with each evidence selection written as JSON. Returns `dict[str, Any]`. |

#### `checks.run`

```python
checks.run(
    view: Any,
    names: Iterable[str] | None = None,
    *,
    policy: CheckPolicy = CheckPolicy(),
    bonding: Any = None,
) -> list[dict[str, Any]]
```

Every chosen check on every frame the view carries, each finding `{check, severity, message, evidence}`.

Bonds are perceived with the rule the view was built with, unless `bonding` names another. Evidence is a list of `cavitas.agent.identity.Selection` of the view's own run. Returns `list[dict[str, Any]]`.

#### `checks.run_checks`

```python
checks.run_checks(
    symbols: Sequence[str],
    lattice: Any,
    frames: Iterable[np.ndarray],
    *,
    run: str,
    names: Iterable[str] | None = None,
    policy: CheckPolicy = CheckPolicy(),
    bonding: Bonding | str | None = None,
    periodic: Sequence[bool] = (True, True, True),
) -> list[Finding]
```

Every chosen check on every frame, in frame order and then check order.

`frames` yields each frame's `(sites, 3)` cartesian angstroms, the first frame first; its bonds are what the trajectory checks hold later frames to. `run` is the run's identity (`spec/rust/columns.md`), carried by every selection. Returns `list[Finding]`.

Refuses: `ValueError` frame {number} has shape {cartesian.shape}; every frame is ({len(symbols)}, 3).

#### `ConfigurationSet`

```python
ConfigurationSet(
    configurations: tuple[GuestConfiguration, ...],
    discarded: tuple[DiscardedConfiguration, ...],
    operations: tuple[SymmetryOperation, ...],
    naive_count: int,
    orientation_count: int,
    angular_spacing: float,
    position_tolerance: float,
    angle_tolerance: float,
)
```

Every distinct arrangement, everything folded into one, and the group used.

| Member | What it does |
| --- | --- |
| `ConfigurationSet.operation_for(discarded)` | The operation relating one dropped arrangement to the one that was kept. Returns `SymmetryOperation`. |

#### `Controls`

```python
Controls(link_group: str, *, link_scope: str | None = None, link: bool | str | Iterable[str] | None = True)
```

A page with no structure that drives every page of a link group.

It plays and pauses the group, moves its frame and rate, turns every page's camera home or down a, b or c of the page's own cell, and bonds or frees each channel (rotation, pan, zoom, playhead) for every page. It shows where the group stands: the frame, the frame count (the longest page's) and how many pages are open.

| Member | What it does |
| --- | --- |
| `Controls.export(path, player=None)` | Write the control page as a folder, or one file for a `.html` path; `player` as for `View.export`. Returns `Path`. |

#### `covering`

```python
covering(
    source: Any,
    target: Any,
    *,
    camera_angles: Sequence[float] | None = None,
    camera_offset: Sequence[float] | None = None,
    camera_zoom: float | None = None,
    size: tuple[int, int] = (1200, 900),
    margin: float = 0,
    margin_angstrom: float = 0,
    **view_keywords: Any,
) -> dict[str, Any]
```

What stands in front of `target` in a still of `source`, worked out without a browser.

`source` is a `cavitas.View` or anything it takes, with its keywords (`cavities=[]`, `shapes=`, `box=`, `parts=`, `projection=`...). The camera is the frame card's: `camera_angles`, `camera_offset` and `camera_zoom`, each defaulting to the view's own, measured from the framing a still of `size` CSS pixels opens at with nothing beside the canvas. `target` is a site index, `{"site": i, "image": [a, b, c]}`, `{"sites": [...]}`, `{"part": name}`, `{"shape": index | label | "all"}`, or a list of these; its footprint is grown by `margin` CSS px and `margin_angstrom` Å.

Returns `covering`, one record a covering object (`kind` and what it is: `site`, `image`, `element`, `part`, `copy` for an atom; `sites`, `images`, `attached` for a bond; `shape`, `label`, `text` for a shape) with `pixels` and `fraction` of the target's footprint it covers, `front_pixels` where it is the nearest surface, and `in_front` (Å); `sites`, the covering atoms' sites once each; `target`, `camera`, `size`, `projection` and `margin_px`. `spec/figure/covering.md` says the rest.

Refuses: `TypeError` {', '.join(sorted(view_keywords))} cannot change a built View; build it with them; `ValueError` cavitas.covering works out a single structure; for a sequence or a set ask the page: view.covering, cavitas covering, or page.covering on cavitas.stills; `ValueError` cavitas.covering does not cut the scene; ask the page (view.covering) or leave cut= out; `ValueError` cavitas.covering does not draw cavity markers: give cavities=[] or show_cavities=False, or ask the page (view.covering).

#### `DEFAULT_BONDING`

`Bonding()`: Cordero 2008 covalent radii x 1.3, no metal-metal bonds, no pair overrides.

#### `Density`

```python
Density(grid: Any = None, *, cell: Any, origin: Sequence[float] | None = None, samples: Any = None)
```

A probability density over a periodic cell, for `View(..., volume=)` (`docs/density.md`): a `grid` of values in Å⁻³ on the cell (3-D, at least 2 points a side, periodic), `samples` (an `(N, 3)` array of cartesian points, observations rather than a field), or both. `cell` is the 3 x 3 lattice in Å, rows a, b, c; `origin` the cartesian point the grid starts at (default the cell's origin).

Refuses: `ValueError` a Density needs a grid, samples, or both; `ValueError` origin must be 3 finite numbers (Å); `ValueError` grid must be 3-D with at least 2 points a side, not shape {values.shape}; `ValueError` grid holds a value that is not finite.

| Member | What it does |
| --- | --- |
| `Density.cloud(*, source=None, density=None, scale='linear', seed=0)` | Fractional dots in `[0, 1)³` and their source (`volume-cloud.md`): `density` dots, their number per volume following the density (`scale="linear"`) or its logarithm over `LOG_DECADES` (`"log"`). Returns `tuple[np.ndarray, str]`. Refuses: `ValueError` scale is 'linear' or 'log', not {scale}; `ValueError` source='samples' needs samples; this Density holds a grid alone; `ValueError` scale='log' weighs a grid; raw samples are observations, so they take scale='linear'. |
| `Density.enclosed(levels, cuts=4)` | Exact probability above each level on the six-tetrahedron field. `cuts` remains accepted for compatibility; no quadrature is needed. Returns `list[float]`. |
| `Density.maximum()` | The fractional point of the grid's global maximum; equal maxima resolve to the lowest flat index. Returns `np.ndarray`. |
| `Density.origin_fractional` | The grid's origin in fractional coordinates. Returns `np.ndarray`. |
| `Density.peak` | The largest grid value. Refuses a Density that holds samples alone. Returns `float`. |
| `Density.section(plane=None, levels=(0.1, 0.5), refine=4)` | The density on a lattice plane and its contour lines (`figure/density-contours.md`). Returns `dict[str, Any]`. Refuses: `ValueError` plane takes hkl and through, not {', '.join(sorted(unknown))}; `ValueError` plane hkl must be three integers, not all zero; not {plane.get('hkl')}; `ValueError` plane through is 'maximum' or a fractional point, not {through}. |
| `Density.shape` | The grid's points along a, b and c. Refuses a Density that holds samples alone. Returns `tuple[int, int, int]`. |
| `Density.surface(fraction)` | Triangles of the surface at `fraction` of the peak: fractional corners `(T, 3, 3)` in `[0, 1)³` and cartesian unit normals `(T, 3, 3)`. Returns `tuple[np.ndarray, np.ndarray]`. |
| `Density.surfaces(levels=(0.1, 0.5))` | One record per level, a fraction of the peak: `fraction`, `value`, the probability `enclosed` above it, and the surface's triangles and normals as `surface` gives them. Returns `list[dict[str, Any]]`. |
| `Density.value(fractional)` | The density (Å⁻³) at fractional points, by periodic six-tetrahedron interpolation. Returns `np.ndarray`. |

#### `describe`

```python
describe(source, out, by=(), presentation=None, progress=None) -> Description
```

Draw the plates over one export store and write the document beside them.

`source` is a directory `cavitas export -o` wrote; `out` is where the figures go. `by` names one or two grouping columns and, given none, the store decides -- it wrote those columns and knows how many values each holds.

`progress` shows a bar on stderr, defaulting to on where stderr is a terminal. Not decoration: reading the tables is fast and rendering is not -- four composites and their standalone panels are two dozen files at 600 dpi -- so an operator watching a silent command has no way to tell it from a hung one. Returns `Description`.

#### `Description`

```python
Description(
    directory: str,
    document: str,
    by: tuple,
    poses: int,
    structures: int,
    settings_sha256: str,
    presentation_version: str,
    report: dict,
)
```

What was drawn, where, and from which search.

The return value is the message. Whoever calls this may not be able to open a PDF -- it is usually a compute node over SSH -- so the `repr` is the sentence to pass on, and it cannot be paraphrased wrong because there is nothing to paraphrase.

| Member | What it does |
| --- | --- |
| `Description.asdict()` | The whole report `describe.json` holds, as a dict. Returns `dict`. |
| `Description.files` | Every file written, in the order the plates were drawn. Returns `list`. |

#### `DiscardedConfiguration`

```python
DiscardedConfiguration(placements: tuple[GuestPlacement, ...], representative: int, operation: int)
```

One arrangement dropped, with the operation that made it a duplicate.

#### `distinct_guest_configurations`

```python
distinct_guest_configurations(
    framework: Any,
    guest: str | Path | Any,
    *,
    count: int = 1,
    cavity_analysis: CavityAnalysis | None = None,
    cavities: Sequence[Cavity] | None = None,
    labels: Iterable[str] | None = None,
    orientation_count: int = 12,
    position_tolerance: float = 0.5,
    angle_tolerance: float | None = None,
    symprec: float = 0.01,
    angle_symprec: float = 5.0,
) -> ConfigurationSet
```

Enumerate arrangements of `count` guests, one per symmetry class.

`orientation_count` is the size of the SO(3) grid before the guest's own rotations are quotiented out of it, and it is the same generator an insertion search uses, so an orientation reported here can be asked for by name.

`angle_tolerance` decides when two orientations are the same one, in degrees. It defaults to half the grid's own angular spacing, which is the only value tied to anything: two grid orientations sit about one spacing apart, so half of it can never merge two of them, while still catching an orientation a symmetry operation has carried *near* one. Set it higher and genuinely different orientations start to merge. `position_tolerance` is in angstroms and is separate on purpose — a single combined tolerance accepts a match where the centre lands and the orientation does not.

This is geometry and nothing else. No arrangement here is claimed to be favourable, only distinct. Returns `ConfigurationSet`.

Refuses: `ValueError` count must be between 1 and the {len(chosen)} cavities offered.

#### `draw_tolerances`

```python
draw_tolerances(rows, out, presentation=None, progress=None) -> Scanned
```

The tolerance plate over the rows `cavitas.scan_tolerances` returned.

Separate from `describe` because the two answer different questions from different inputs: that one describes a corpus of records, this one describes what a *setting* does to a corpus of structures. Sharing one entry point would mean one of the two dispatching on what it was handed. Returns `Scanned`.

Refuses: `ValueError` there is nothing to draw: the scan produced no rows, which means no structure was read. Point it at a directory holding the structures to scan, and name the pattern if they are not *.cif.

#### `embed_features`

```python
embed_features() -> list[dict[str, Any]]
```

What an embed can carry: the core, then each feature in the order a page runs them, with its characters, the features it needs and when `features="auto"` takes it. Returns `list[dict[str, Any]]`.

#### `euler_angles`

```python
euler_angles(rotation: np.ndarray) -> tuple[float, float, float]
```

The `(x, y, z)` Euler triple of a rotation matrix, in degrees.

Inverse of `rotation_from_angles`. At a gimbal lock, where the y angle reaches +-90 degrees and only the sum or difference of the other two is determined, the x angle is reported as zero and the z angle carries it. Returns `tuple[float, float, float]`.

Refuses: `ValueError` rotation must be a 3x3 matrix.

#### `ExistingGuest`

```python
ExistingGuest(
    sites: tuple[int, ...],
    symbols: tuple[str, ...],
    label: str,
    center: Vector,
    angles: Vector,
    shift: Vector,
    body_offsets: tuple[Vector, ...],
)
```

One molecule the structure already held, in the frame it can be turned in.

| Member | What it does |
| --- | --- |
| `ExistingGuest.formula` | The molecule's elements and their counts, in Hill order. Returns `str`. |
| `ExistingGuest.positions(angles=(0.0, 0.0, 0.0), shift=(0.0, 0.0, 0.0))` | Where this guest's atoms sit at a pose, as an `(N, 3)` array. A pose is a fresh rotation of the recorded body followed by a shift of its centre, never a rotation composed onto the placed coordinates, so typing an angle twice gives what typing it once gives and returning a field to zero returns the guest to where the structure had it. |

#### `export.chemiscope_input`

```python
export.chemiscope_input(
    entries: Iterable[Mapping[str, Any]],
    *,
    structures: str | Path | None = None,
    name: str = 'cavitas guest poses',
    description: str = '',
) -> dict[str, Any]
```

The export's records as a chemiscope input dictionary.

`entries` are the records `poses.jsonl` holds. They name their structures by locator rather than carrying them, so `structures` says where those files are; it defaults to the configured structures directory.

Each cavity that took a guest becomes a pseudo-atom at the cavity centre with a sphere the size of its free radius, so the void is visible as a body in the structure panel rather than as a number beside it. The centre is recovered from the record: `translation` is the guest's centre of mass and `shift` is how far that sits from the cavity's, so their difference is the cavity. Returns `dict[str, Any]`.

Refuses: `ValueError` there is nothing to write: this export produced no records.

#### `export.export`

```python
export.export(
    sources: Iterable[StructureBytes],
    *,
    plan: ExportPlan,
    directory: str | Path,
    cache: str | Path | None = None,
    workers: int | None = None,
    timeout: float | None = None,
) -> ExportReport
```

Export every structure in `sources`, and write the store.

`workers` defaults to `$NCPUS` -- what PBS grants the job -- then the core count. `timeout` is a per-structure limit in seconds: a structure that exceeds it is recorded as a failure and abandoned rather than allowed to hold up the corpus.

`cache` defaults to the configured cache directory. Passing the same one twice is what makes the second export instant. Returns `ExportReport`.

#### `export.ExportPlan`

```python
export.ExportPlan(
    guest: str,
    settings: CavitySearchSettings = CavitySearchSettings(),
    collision_scale: float = 0.8908987181403393,
    translation_spacing: float = 0.1,
    orientation_count: int = 1000,
    pose_kind: str = 'searched',
)
```

Everything besides the structure that decides a record.

Frozen, slotted and free of objects built in the session, so it pickles to a worker unchanged and digests into a cache key.

| Member | What it does |
| --- | --- |
| `export.ExportPlan.guest_value` | The guest as `cavitas.insert_guest` takes it. A name that is also a readable file is that file: an operator who writes `--guest ./co2.xyz` means the file, and ASE's g2 set holds no name with a path separator or a suffix in it. Returns `str &#124; Path`. |
| `export.ExportPlan.identity()` | The half of the cache key that does not come from the structure. Returns `SearchIdentity`. |

#### `export.ExportReport`

```python
export.ExportReport(
    structures: int = 0,
    poses: int = 0,
    cached: int = 0,
    computed: int = 0,
    failed: int = 0,
    workers: int = 1,
    backend_resolved: str = '',
    settings_sha256: str = '',
    seconds: dict[str, float] = {},
    errors: dict[str, str] = {},
    skipped: dict[str, str] = {},
    files: list[str] = [],
)
```

What the export did, written beside what it produced.

#### `export.materialise_documents`

```python
export.materialise_documents(entries: Iterable[Mapping[str, Any]], directory: str | Path) -> list[Path]
```

One `<stem>.guest_pose.json` per structure, for `optimade-maker`.

A view, asked for when a directory of documents is what the consumer wants. It is not how the export stores its work, for the reason in this module's docstring. Returns `list[Path]`.

#### `export.Outcome`

```python
export.Outcome(locator: str, entry: dict[str, Any] | None = None, error: str = '', skipped: str = '')
```

What became of one structure, on its way back from a worker.

Three endings and they are not the same: a record, a failure with its error, and a frame that simply had no pose in it. A bare host is not a broken file, and counting it as one would make a corpus of mixed loadings look like a corpus that half failed to read.

#### `export.plan_for`

```python
export.plan_for(
    guest: str,
    *,
    top_k: int | None = 3,
    pose_kind: str = 'searched',
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    **overrides: Any,
) -> ExportPlan
```

An export plan for `guest`, with the search sized to it.

`guest` does two jobs and both matter: it sizes the cavity floor, so the search reports cavities large enough to hold *this* molecule rather than maxima above an arbitrary number, and it is the molecule inserted.

`top_k` is the package's own default of three rather than every cavity, and the reason is cost: a cavity search is about half a second and each insertion is another half, so an export of every cavity in a highly-symmetric framework costs four times one of the three widest. Pass `top_k=None` for all of them when that is what the question needs.

`pose_kind="existing"` measures the guests a frame already holds instead of placing new ones, and then the cavity search must be told to look past them -- otherwise it finds the cavities of the *loaded* cell rather than of the host, and reports none of the voids the guests are sitting in. So that is set here rather than left to be remembered. Returns `ExportPlan`.

Refuses: `ValueError` pose_kind is 'searched' or 'existing', not {pose_kind}.

#### `export.read_directory`

```python
export.read_directory(
    directory: str | Path,
    *,
    pattern: str = '*.cif',
    recursive: bool = False,
) -> Iterator[StructureBytes]
```

Every matching structure file under `directory`, in sorted order.

`find -L` rather than `Path.rglob`: a corpus directory here is often a symlink into other storage, and neither `glob` nor `rglob` descends through one, so a recursive scan would silently find nothing. Returns `Iterator[StructureBytes]`.

Refuses: `NotADirectoryError` {root} is not a directory.

#### `export.read_jsonl`

```python
export.read_jsonl(path: str | Path) -> list[dict[str, Any]]
```

Every record in a `poses.jsonl`, in the order written. Returns `list[dict[str, Any]]`.

#### `export.structure_format`

```python
export.structure_format(path: str | Path) -> str
```

The format that reads `path`, or a refusal naming what is accepted. Returns `str`.

Refuses: `ValueError` cavitas does not read {path.name}; rename it to one of: {accepted}.

#### `export.StructureBytes`

```python
export.StructureBytes(locator: str, content: bytes, format: str)
```

One structure as the bytes it came in, with the name to report it under.

| Member | What it does |
| --- | --- |
| `export.StructureBytes.content_sha256` | The SHA-256 of `content`. Returns `str`. |
| `export.StructureBytes.from_path(path, *, root=None)` | Read one structure file, naming it relative to `root` when given. The locator is relative so that two files of the same basename in different subdirectories do not collide -- which is the bug a bare filename key has. Returns `StructureBytes`. |
| `export.StructureBytes.to_structure()` | The bytes read as a pymatgen `Structure`, in `format`. |

#### `features.Installed`

```python
features.Installed(
    id: str,
    name: str,
    version: str,
    next: str | None,
    on: bool,
    engine_api: str,
    script: str,
    author: str | None,
    adds: str | None,
    python: bool,
)
```

One installed feature. `version` is the one in use and `next` a newer one installed beside it, which replaces it once it has started in a viewer; `on` is whether viewers run it. `engine_api`, `script`, `author` and `adds` are what its manifest says, `id` and `name` included, and `python` whether it runs Python.

| Member | What it does |
| --- | --- |
| `features.Installed.as_dict()` | The same as JSON holds it, `engine_api` as `engineApi`. Returns `dict[str, Any]`. |

#### `features.Refused`

Raised, as a `ValueError`, when a feature cannot be installed, packed or found; its text is the reason.

#### `features.install`

```python
features.install(path: str | Path, *, build: Callable[[Path], None] | None = None) -> Installed
```

Install the feature in the zip `path` and turn it on, for notebooks, the command line and the app alike. The zip is checked whole first: one with a path or a link that leaves its folder, a malformed manifest, another platform, a version of the feature interface this cavitas does not have, or an unreasonable size is refused by name and leaves nothing behind. Beside an older version the new one waits: the next viewer that starts it makes it the current one, and keeps the old one if it does not start. A feature that brings Python wheels gets an environment of its own, made with uv or Python's own tools and never from the network; `build` makes that environment in place of cavitas's own way. An installed feature can do anything you can do on this computer.

Refuses: `Refused`, naming what is wrong.

#### `features.installed`

```python
features.installed() -> list[Installed]
```

The features installed on this machine, by name.

#### `features.new`

```python
features.new(name: str, into: str | Path = '.') -> Path
```

Write a feature called `name` that runs as it is, in a new folder of `into`, and return the folder: a manifest, one JavaScript file that draws the path of an atom, and a README.

Refuses: `Refused` where the folder exists.

#### `features.pack`

```python
features.pack(folder: str | Path, into: str | Path = '.') -> Path
```

Check the feature in `folder` as an installer would, write its zip into `into`, and return the zip. The same files make the same zip.

Refuses: `Refused`, naming what an installer would refuse.

#### `features.remove`

```python
features.remove(id: str) -> None
```

Remove the feature `id`: every version of it, its folder and its Python environment. Its Python running here is stopped.

#### `features.turn_off`

```python
features.turn_off(id: str) -> None
```

Stop the feature `id`: its Python here ends, and no viewer opened from now on runs it.

#### `features.turn_on`

```python
features.turn_on(id: str) -> None
```

Run the feature `id` in every viewer opened from now on.

#### `figures.default`

```python
figures.default(by=()) -> Presentation
```

A presentation carrying every key these plates read, at its built-in value.

Fully populated on purpose. An empty `titles` tells a reader nothing about which keys exist; a file holding every key at the value it already has tells them everything, and it is the only documentation of the knobs that cannot go stale.

One file for both entry points, so an operator who has styled their store's plates does not need a second file to style the tolerance scan. Returns `Presentation`.

#### `find_cavities`

```python
find_cavities(
    structure: Any,
    *,
    top_k: int | None = 3,
    excluded_indices: Iterable[int] = (),
    auto_exclude_guests: bool = False,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    guest: str | None = None,
    min_radius: float | None = None,
    min_separation: float = 2.0,
    plane: str | None = None,
    plane_position: float = 0.0,
    plane_tolerance: float = 0.3,
    refine: bool = True,
    require_maximum: bool = True,
    stationarity_tolerance: float = 0.01,
    backend: str = 'native',
    label_symprec: float = 0.01,
    label_position_tolerance: float = 0.1,
    label_angle_symprec: float = 5.0,
    radii: str | None = None,
) -> list[Cavity]
```

Find radical-tessellation cavity centers ranked and labelled stably.

Two independent gates decide what is reported.

`require_maximum` applies the first-order optimality test in `cavitas.stationarity` and discards any candidate that is not a local maximum of clearance. It introduces no threshold and removes refinement artefacts rather than small cavities.

`guest` applies the second. Naming a molecule sizes `min_radius` from its kinetic diameter, so the result means "cavities large enough to hold this guest" rather than "clearance maxima above an arbitrary floor". It may still be passed explicitly to override that. Without a guest the floor falls back to 0.3 A, which reports every maximum.

Note that neither gate says anything about whether a guest can *reach* a cavity from outside the crystal. Cavitas reported that as well until it was found to mislead more than it informed; see `cavitas.cavity.tessellation`.

`backend` names the engine that finds the Voronoi vertices this search starts from: `'native'`, the radical tessellation, or `'auto'`, which is the same.

`label_symprec`, `label_position_tolerance` and `label_angle_symprec` decide which cavities count as one symmetry family, and therefore every label this returns. They are parameters rather than constants because a label is a name other records refer to: a run whose grouping cannot be restated has labels nobody else can resolve.

`label_symprec` is the distance in angstroms the space-group determination is allowed to call agreement, and it is the one tolerance here worth choosing deliberately. At 0.01 -- this default, and the same value `cavitas.cavity.symmetry.framework_operations` and the configuration enumeration use -- a relaxed or lightly perturbed cell is still read with the symmetry it was built with. Tighter, a thousandth of an angstrom of thermal noise is enough to make every cavity its own family, and the letters then rank the cavities by size instead of grouping them: well-formed labels that mean something else. Which value a material wants is a question about that material, so `cavitas.scan_tolerances` measures the whole ladder rather than this package asserting one.

`auto_exclude_guests` lets an occupied CIF describe its own empty host. Finite covalently bonded components are omitted when the same structure also contains an extended periodic component. `bonding` controls that perception, or `bonds` supplies it outright as `(i, j, image)`. Explicit `excluded_indices` and automatically detected guest indices are combined. Returns `list[Cavity]`.

Refuses: `ValueError` top_k must be at least 1; `ValueError` radii must not be negative; `ValueError` stationarity_tolerance must be positive; `ValueError` min_separation must be positive.

#### `find_existing_guests`

```python
find_existing_guests(
    structure: Any,
    cavities: Iterable[Cavity] = (),
    *,
    coordinates: Any | None = None,
    molecules: Iterable[Sequence[int]] | None = None,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    cavity_distance: float | None = None,
) -> tuple[ExistingGuest, ...]
```

Describe every guest already sitting in `structure`, cavity by cavity.

The molecules are the finite bonded components of an extended framework — the same ones `cavitas.find_guest_molecules` reports and `auto_exclude_guests` leaves out of a cavity search — so an occupied file describes both its host and its guests without being edited.

`cavities` decides which of them can be named and turned: a guest is reported against the cavity its centre of mass falls inside, and a guest that falls inside none is still returned, with an empty label. Pass the cavities found on the same structure with `auto_exclude_guests=True`.

A guest lying across a cell face is described whole. A CIF stores it in two halves, one folded back to the opposite face, and the centre of mass of those halves is a point halfway across the cell that the molecule can be turned about only into nonsense. `coordinates` and `molecules` let a caller that has already reassembled and perceived hand both back rather than pay for them twice; see `cavitas.studio.molecules.molecule_geometry`. Returns `tuple[ExistingGuest, ...]`.

Refuses: `IndexError` guest site indices out of range: {invalid}; `ValueError` cavity_distance must not be negative.

#### `find_guest_molecules`

```python
find_guest_molecules(
    structure: Any,
    *,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
) -> tuple[tuple[int, ...], ...]
```

Return finite bonded components inside an extended periodic framework.

A component is a guest when its bonds can be assembled into one finite molecule, while at least one other component bonds onto its own periodic image. If no extended component can be identified, nothing is guessed; this prevents a molecular crystal from being mistaken for an empty host.

The returned integers are the original structure's zero-based site indices. Bond perception is deliberately configurable for unusual coordination chemistry. Returns `tuple[tuple[int, ...], ...]`.

#### `format_table`

```python
format_table(rows: Iterable[BatchRow]) -> str
```

The rows as CSV, one line per structure, header first. Returns `str`.

#### `group_cavities_by_symmetry`

```python
group_cavities_by_symmetry(
    structure: Any,
    cavities: Iterable[Cavity],
    *,
    excluded_indices: Iterable[int] = (),
    symprec: float = 0.01,
    position_tolerance: float = 0.1,
    angle_symprec: float = 5.0,
    operations: Sequence[tuple[np.ndarray, np.ndarray]] | None = None,
) -> list[list[int]]
```

Group cavity indices related by framework symmetry.

`operations`, as `(rotation, translation)` in fractional coordinates, replaces the space group spglib reads at `symprec`: the approximate operations of a disordered framework (`cavitas.cavity.symmetry.approximate_operations`).

`symprec` is a distance in angstroms and `angle_symprec` is in degrees, the two tolerances spglib takes, with the same defaults the rest of this package hands it. Both matter and both are here: a cell whose angles have relaxed a tenth of a degree is not P1, and a grouping that could only be tuned in one of the two directions could not say so. Returns `list[list[int]]`.

Refuses: `ValueError` symprec must be positive; `ValueError` position_tolerance must not be negative.

#### `Guest`

```python
Guest(
    atoms: Any,
    symbols: tuple[str, ...],
    offsets: np.ndarray,
    radii: np.ndarray,
    principal_axis: np.ndarray,
    linear: bool,
    centrosymmetric: bool,
    point_group: str,
    point_group_order: int,
    flexible: bool,
    longest_extent: float,
)
```

A rigid molecule centered at its center of mass.

| Member | What it does |
| --- | --- |
| `Guest.from_value(value)` | A guest from an ASE g2 name (`"CO2"`), a `pathlib.Path` to an xyz or CIF file, or an `ase.Atoms`, centred at its centre of mass, with its point group and longest extent. Returns `Guest`. Refuses: `ValueError` guest files must be xyz or CIF; `TypeError` guest must be an ASE g2 name, pathlib.Path, or ase.Atoms; `ValueError` guest must contain at least one atom. |

#### `guest_probe_radius`

```python
guest_probe_radius(guest: str) -> float
```

Half the kinetic diameter of `guest`, in angstrom.

Raises for an unlisted guest rather than guessing, because a wrong radius silently changes which cavities are reported. Returns `float`.

Refuses: `KeyError` no kinetic diameter is tabulated for {guest}; known guests are {known}. Pass min_radius explicitly, or add a sourced value to KINETIC_DIAMETERS.

#### `GuestConfiguration`

```python
GuestConfiguration(placements: tuple[GuestPlacement, ...], multiplicity: int)
```

One arrangement kept, and how many were folded into it.

#### `GuestPlacement`

```python
GuestPlacement(cavity: str, orientation: int, angles: tuple[float, float, float])
```

One guest: the cavity it sits in and the orientation it takes there.

#### `HydrogenPlacementWarning`

Raised when X–H distances look like they came from an X-ray refinement.

#### `HydrogenReport`

```python
HydrogenReport(
    bonds: tuple[HydrogenBond, ...],
    groups: tuple[HydrogenGroup, ...],
    riding: tuple[HydrogenGroup, ...],
)
```

What the X–H distances in one structure say about how they were placed.

| Member | What it does |
| --- | --- |
| `HydrogenReport.message` | The warning text, naming the distances that triggered it. Empty if none. Returns `str`. |
| `HydrogenReport.riding_model` | Whether any group's distances cluster on the X-ray value. Returns `bool`. |

#### `insert_guest`

```python
insert_guest(
    framework: Any,
    guest: str | Path | Any,
    *,
    cavity: str | Iterable[str],
    cavity_analysis: CavityAnalysis | None = None,
    cavities: list[Cavity] | None = None,
    collision_scale: float = 0.8908987181403393,
    translation_spacing: float = 0.1,
    orientation_count: int = 1000,
    angles: Any | None = None,
    shift: Any | None = None,
) -> InsertionResult | MultiInsertionResult
```

Place a rigid guest in one labelled cavity, or one in each of several.

`cavity_analysis` is the preferred cavity source: pass the object returned by `cavitas.analyze_cavities` and the original search is reused and checked against `framework`. `cavities` remains available for callers that already hold the legacy list returned by `cavitas.find_cavities`. Insertion never performs a hidden cavity search.

`cavity` takes a single label and returns a single `InsertionResult`, exactly as before. Give it a list of labels instead and it fills them in the order written, returning a `MultiInsertionResult` whose `structure` carries every guest.

Filling is sequential, not independent: each cavity is searched against the framework plus the guests already placed, so a guest also avoids its neighbours. The order therefore matters, and the tightest cavities are worth naming first, while they still have the most room to work with.

`angles` is an `(x, y, z)` Euler triple in degrees and `shift` an `(x, y, z)` offset in angstroms from the cavity centre. Each pins one half of the pose: give one and the other is still searched, give both and the one pose named is measured and reported. A result carries both back in the same form, so a pose a search found can be typed straight back in. A pinned pose that clashes is reported with its negative margin and the contact that caused it, because "does this pose fit?" is answered by measuring it. Returns `InsertionResult | MultiInsertionResult`.

Refuses: `ValueError` collision_scale must be positive; `ValueError` pass cavity_analysis or cavities, not both; `ValueError` cavity_analysis was produced for a different framework; `ValueError` insertion needs existing cavity results; pass cavity_analysis from analyze_cavities or cavities from find_cavities.

#### `InsertionResult`

```python
InsertionResult(
    insertable: bool,
    margin: float,
    closest_contact: tuple[float, str, str],
    axis: tuple[float, float, float],
    angles: tuple[float, float, float],
    shift: tuple[float, float, float],
    tilt_tolerance: float,
    resolution: SearchResolution,
    translation_spacing: float,
    orientation_count: int,
    warnings: list[str],
    structure: Any | None,
    cavity: Cavity,
    rotation: np.ndarray,
    translation: tuple[float, float, float],
    cavities: tuple[Cavity, ...] = (),
    cavity_analysis: CavityAnalysis | None = None,
    guest_indices: tuple[int, ...] = (),
    inserted_guest_indices: tuple[int, ...] = (),
    pose_kind: str = 'searched',
)
```

One placement of a rigid guest in one cavity. `insertable` is `True` when the best sampled pose has a non-negative collision `margin` (Å); `closest_contact` is the real distance and the guest and framework elements setting it; `axis`, `angles` and `shift` are the pose (the longest principal axis, an `(x, y, z)` Euler triple in degrees, the offset from the cavity centre in Å); `tilt_tolerance` the smallest tested tilt before the pose clashes; `resolution` the spacing actually searched; `structure` the framework with the guest in it when insertable, else `None`. `cavity` is the cavity filled, `rotation` and `translation` the pose as a matrix and a cartesian vector, `guest_indices` and `inserted_guest_indices` the guest sites, and `pose_kind` is `"searched"` or `"existing"`. A negative result means no valid pose was found at the reported sampling, not that none exists.

| Member | What it does |
| --- | --- |
| `InsertionResult.guest_body_offsets` | Each guest atom's offset from the centre of mass, turn undone. This is the body frame `rotation` acts on, so it is the other half of the pose: the matrix says nothing without the offsets it multiplies. Recovered rather than stored because the guest itself is not retained -- it may have been an `ase.Atoms` built in the session -- and the placed coordinates carry the same information exactly. Right-multiplying by the rotation is its inverse, a rotation matrix being orthogonal. Returns `np.ndarray`. |

#### `is_local_maximum`

```python
is_local_maximum(point: np.ndarray, atom_coords: np.ndarray, atom_radii: np.ndarray, tolerance: float) -> bool
```

Whether `point` is a local maximum of clearance. Returns `bool`.

#### `KINETIC_DIAMETERS`

Kinetic diameters in Å, keyed by ASE g2 name (`"He": 2.6`, `"CO2": 3.3`, ...); half of one sizes a search to that guest (`guest_probe_radius`).

#### `load_structure`

```python
load_structure(
    path: str | Path,
    *,
    guest: str | None = None,
    cavities: bool = True,
    top_k: int | None = None,
    auto_exclude_guests: bool = True,
    primitive: bool = False,
    bonding: Bonding | str | None = None,
    bonds: Any = None,
    **search: Any,
) -> LoadedStructure
```

Read one structure file and describe what is in it.

Naming a `guest` sizes the search to it, so the result means "cavities that admit CO2" rather than "clearance maxima above an arbitrary floor". Without one, one detected molecular species with a known kinetic diameter supplies it automatically; mixed, unknown, or absent guests leave the search unsized. `cavities=False` skips the search altogether, for a file that is only being looked at.

Any other keyword is `cavitas.analyze_cavities`'s — `min_radius`, `plane`, `backend` and the rest — and is passed to it unchanged. Returns `LoadedStructure`.

#### `LoadedStructure`

```python
LoadedStructure(
    path: Path,
    structure: Structure,
    analysis: CavityAnalysis | None,
    guest_indices: tuple[int, ...],
)
```

A structure read from a file, with what was found in it.

The reading is kept whole because each part is only meaningful about the others: an analysis describes one structure and refuses to be read against another, and the guest sites are indices into that same structure. A caller composes this record with `cavitas.View` when it wants a scene.

#### `Loading`

```python
Loading(count: int, filled: tuple[str, ...], skipped: tuple[str, ...], result: MultiInsertionResult)
```

One rung of the series: how many guests were asked for, and what came of it.

| Member | What it does |
| --- | --- |
| `Loading.structure` | The framework with this rung's guests in it, or None when none were placed. Returns `Any &#124; None`. |

#### `loading_series`

```python
loading_series(
    framework: Any,
    guest: str | Path | Any,
    *,
    cavity: Iterable[str],
    loadings: Iterable[int] | None = None,
    cavity_analysis: CavityAnalysis | None = None,
    cavities: list[Cavity] | None = None,
    collision_scale: float = 0.8908987181403393,
    translation_spacing: float = 0.1,
    orientation_count: int = 1000,
) -> tuple[Loading, ...]
```

Fill an ordered list of cavities and report the series of loadings along it.

`cavity` is the order the cavities are filled in, and it is the order that decides the answer: the tightest cavities are worth naming first, while they still have the most room to work with.

`loadings` names how many of them each rung uses, counted from the front of that list. It defaults to every loading from one guest up to the whole list. Duplicates are dropped and the order asked for is the order returned.

The structure at loading three is the structure `insert_guest(cavity=labels[:3])` produces, exactly — the deeper run is where it comes from, and a sequential fill's prefix is the shallower fill. Returns `tuple[Loading, ...]`.

#### `measure_guest`

```python
measure_guest(
    structure: Any,
    guest: ExistingGuest,
    *,
    cavity: Cavity | None = None,
    collision_scale: float = 0.8908987181403393,
) -> InsertionResult
```

Measure a guest the structure already holds, where it already sits.

`structure` is the frame as it was read, guests and all. This guest's own sites are taken out of what it is measured against and **every other guest is left in**, because a neighbouring molecule is as much of an obstacle as a wall and the number is supposed to say how tight this pose is.

`cavity` is the cavity to report it in, which the caller resolves from `guest.label`; a guest sitting in no reported cavity is still measurable and gets an empty label. Returns `InsertionResult`.

Refuses: `ValueError` this guest has no sites, so there is nothing to measure.

#### `MultiInsertionResult`

```python
MultiInsertionResult(
    insertable: bool,
    results: tuple[InsertionResult, ...],
    structure: Any | None,
    warnings: list[str] = [],
    cavities: tuple[Cavity, ...] = (),
    cavity_analysis: CavityAnalysis | None = None,
    guest_indices: tuple[int, ...] = (),
)
```

What came of filling several cavities in one call.

The cavities are filled in the order they were named, and each search sees the guests already placed as part of the framework, so the guests avoid one another and not just the walls. A cavity that admits no pose is reported and skipped; the ones after it are still tried.

#### `normalise_hydrogens`

```python
normalise_hydrogens(structure: Any, *, max_bond_length: float = 1.4) -> Any
```

Extend every X–H bond to its neutron distance, keeping its direction.

Only the scalar distance changes. Applying it to a riding-model structure moves the reported free radii down, because a hydrogen that reaches further into a channel narrows it.

A structure with no recognised X–H bonds is returned as a copy, unchanged.

#### `Placement`

```python
Placement(cavity: str, angles: tuple[float, float, float], shift: tuple[float, float, float])
```

One guest: the cavity it went in, and the pose it was left at.

#### `Presentation`

```python
Presentation(
    name: str = 'unnamed',
    order: tuple = (),
    labels: dict = {},
    accent: str = '',
    rest: tuple = ('#22211F', '#6E6D66', '#8F8E86', '#C0BFB7', '#DBDAD3'),
    titles: dict = {},
    units: dict = {},
    show: dict = {},
    sizes: dict = {},
    points: dict = {},
)
```

What the plates call the groups, in what order, in which colours.

| Member | What it does |
| --- | --- |
| `Presentation.accented(counts)` | Which group takes the orange: the one named, else the smallest that shows. A named group takes it whatever its size -- that is somebody's decision about their own data. Unnamed, it goes to the smallest group above `ACCENT_FLOOR`, and to the largest if nothing clears it. Returns `str`. |
| `Presentation.asdict()` | Every field as plain data, tuples as lists: what `save` writes. Returns `dict`. |
| `Presentation.caption(value)` | The label as the all-caps rule line says it. Mathtext is left exactly as written: `upper()` on `$\mathrm{CO_2}$` produces `$\MATHRM{CO_2}$`, which matplotlib renders as the command name. Returns `str`. |
| `Presentation.encoding(counts, drawn=None)` | The rule line: which shade means which group, as the plate's own caption. Said in shade order rather than in drawing order, because the line is read to decode a colour and the ladder runs darkest to largest. It states the encoding rather than a finding -- what the colours mean, never what the data shows. `drawn` narrows it to the groups a plate actually carries while the shades stay assigned over the whole store, so a group keeps one colour across every plate *and* a plate never names a colour that is not on it. Returns `str`. |
| `Presentation.label(value)` | The label a group value is drawn under: its entry in `labels`, else the value itself. Returns `str`. |
| `Presentation.load(path)` | A presentation read from a file, with an unknown field refused by name. Refused rather than ignored: a misspelled field that is silently dropped is a file that does not do what it says, and the file is the only record of what was applied. Returns `Presentation`. Refuses: `ValueError` {path} sets {', '.join(unknown)}, which is not a presentation field. A presentation holds {', '.join(sorted(names))}; write the built-in one out with 'cavitas describe STORE --write-presentation look.json' and edit that. |
| `Presentation.points_of(key, default)` | One entry of the type or marker scale, in points. Returns `float`. |
| `Presentation.save(path)` | Write the presentation as JSON to `path`, keys sorted, and return the path. Returns `Path`. |
| `Presentation.shades(counts)` | `value -> colour`: the accent to one group, the ladder by size elsewhere. Darkest to the largest, because lightness is the data. Ordered by count and then by name, so two groups of one size still take one shade each and the plate is the same plate on a second run. Returns `dict`. |
| `Presentation.shows(key, default=True)` | Whether the panel or element `key` is drawn: its entry in `show`, else `default`. Returns `bool`. |
| `Presentation.size_of(key, default)` | One plate's canvas height in millimetres. Returns `float`. |
| `Presentation.sort(values)` | The given group values, in this presentation's order. Anything it does not name comes after everything it does, sorted, so a presentation written before a store grew still decides the order of the groups it knew and never hides the ones it did not. Returns `list`. |
| `Presentation.title_of(key, default='')` | The title over one panel, or an empty string for none. Returns `str`. |
| `Presentation.unit_of(key, default='')` | The unit written after quantity `key`: its entry in `units`, else `default`. Returns `str`. |
| `Presentation.version` | The digest of everything in it, so a plate can name its own appearance. Returns `str`. |

#### `Properties`

```python
Properties(
    energy: Sequence[float | None] | None = None,
    forces: Sequence[Any] | None = None,
    fmax: Sequence[float | None] | None = None,
    frms: Sequence[float | None] | None = None,
    stress: Sequence[Any] | None = None,
    x: Sequence[float] | None = None,
    x_label: str | None = None,
    slopes: Sequence[float | None] | None = None,
)
```

A sequence's per-frame values, and where each frame stands along x.

`energy` is eV, one per frame. `forces` is one `(sites, 3)` array per frame in eV/A, or already reduced as `fmax` and `frms`. `stress` is GPa, Voigt or 3x3 per frame. A `None` inside any of them is a frame that has no value, drawn as a gap.

`x` places each frame on the plot's abscissa, strictly increasing -- a band's reaction coordinate, say -- with `x_label` naming it. `slopes` is `dE/dx` at each frame, the tangent a band's forces give; without it the curve between frames is the monotone spline, which never invents a barrier.

| Member | What it does |
| --- | --- |
| `Properties.document(count, sites)` | The scene document's `properties` block, or `None` with nothing to plot. Returns `dict[str, Any] &#124; None`. Refuses: `ValueError` properties x must be finite and strictly increasing, one per frame. |
| `Properties.of(value)` | `properties=` as a caller wrote it: a `Properties`, a dict of its fields, or `None`. Returns `Properties &#124; None`. Refuses: `TypeError` properties has no field {', '.join(map(repr, unknown))}; it takes {', '.join(sorted(known))}; `TypeError` properties must be a cavitas.Properties or a dict of its fields, not {type(value).__name__}. |
| `Properties.over(base)` | These values, with `base`'s wherever this one gives none. Returns `Properties`. |

#### `quiet_box`

```python
quiet_box(
    source: Any,
    *,
    keep: Sequence[int] | None = None,
    clearance: float = 1.0,
    tolerance: float = 1.0,
    step: float = 0.01,
) -> dict[str, Any]
```

The box that cuts fewest bonds, and the numbers it was chosen from.

Each pair of opposite faces is one plane on its axis: `planes` counts, for every fractional position `step` apart, the drawn bonds a plane there cuts (the worst frame of a sequence). The quietest positions on each axis are combined into candidate corners, and each candidate is scored by the page's own rule, tolerance included (`box_cuts`), at every frame; the box returned cuts fewest bonds, then keeps its atoms furthest from the faces. `keep` names atoms (indices from 0) that must stand at least `clearance` angstroms inside every face at every frame; when no candidate does that, `ValueError` says how close the best came.

Returns `box` (`{"corner": ..., "tolerance": ...}`, ready for `View(box=...)`), `cut` (bonds it cuts at its worst frame), `frames` and `planes`.

Refuses: `ValueError` no candidate box keeps atoms {list(keep or [])} {clearance} A inside every face at every frame; the closest reached {closest} A. Lower clearance= or keep fewer atoms.

#### `read_band`

```python
read_band(source: Any, pattern: str = '[0-9][0-9].cif', guests: Sequence[int] = ()) -> FrameSet
```

A band's images as one sequence: a directory of `NN.cif` matched by `pattern`, or any list of paths or structures. The images are read as one run in one atom order, so a framework that moves further between images than the matching distance is not taken for unrelated structures. `guests` names the guest's sites, which `band_body` then takes as the body; a named guest's close pairs with the framework are contacts, not bonds. Returns a `FrameSet`, the frames `save_trace`, `band_body` and `band_poses` take.

Refuses: `ValueError` guests= names the guest while the frames are read; these were read already, so name it there; `ValueError` no {pattern} images under {source}; pass pattern= or a list of files; `ValueError` a band needs two images or more; {len(items)} given.

#### `Recipe`

```python
Recipe(
    guest: str,
    settings: CavitySearchSettings,
    structure_fingerprint: str,
    placements: tuple[Placement, ...],
    collision_scale: float = 0.8908987181403393,
    translation_spacing: float = 0.1,
    orientation_count: int = 1000,
    version: int = 2,
)
```

Every input that determines one prepared structure, and nothing else.

| Member | What it does |
| --- | --- |
| `Recipe.from_json(text)` | Read a recipe back, refusing a version this code does not understand. Returns `Recipe`. Refuses: `ValueError` this recipe is version {version}; cavitas writes version {RECIPE_VERSION} and reads versions 1 and 2. |
| `Recipe.read(path)` | A recipe read from a JSON file, as `from_json` reads it. Returns `Recipe`. |
| `Recipe.to_json(*, indent=2)` | This recipe as JSON, ready to sit beside the structure it describes. Returns `str`. |
| `Recipe.write(path)` | Write this recipe beside whatever it describes. Returns `Path`. |

#### `RECIPE_VERSION`

The recipe version this code writes: `2`. It reads versions 1 and 2 and refuses any other.

#### `REFERENCE_DISTANCES`

X-H distances in Å by bond kind (`"C(sp2)-H"`, `"C(sp3)-H"`, `"N-H"`, `"O-H"`, ...), each `(neutron, typical X-ray)`; `check_hydrogen_positions` compares against them and `normalise_hydrogens` extends to the first.

#### `replay_recipe`

```python
replay_recipe(
    recipe: Recipe,
    structure: Any,
    *,
    cavity_analysis: CavityAnalysis | None = None,
) -> MultiInsertionResult
```

Rebuild the structure a recipe describes, or say why it cannot be.

The fingerprint is checked before any work is done. Replaying against a different structure is the failure worth catching loudly, because the labels would still resolve and the answer would still look like a structure.

`cavity_analysis` skips the search when the caller already holds it. It must be the analysis the recipe names; anything else is refused for the same reason. Returns `MultiInsertionResult`.

Refuses: `ValueError` this recipe was made for a different structure: it names fingerprint {recipe.structure_fingerprint[:16]}... and this one is {fingerprint[:16]}; `ValueError` cavity_analysis was produced for a different framework.

#### `rotation_from_angles`

```python
rotation_from_angles(angles: Any) -> np.ndarray
```

The rotation matrix of an `(x, y, z)` Euler triple, in degrees.

The convention is extrinsic x-y-z: rotate about the global x axis, then the global y axis, then the global z axis, so `R = Rz @ Ry @ Rx`. It is the inverse of `euler_angles`, and the pair is what lets a pose reported by a search be typed back in. Returns `np.ndarray`.

Refuses: `ValueError` angles must be an (x, y, z) triple in degrees.

#### `save_axes`

```python
save_axes(
    target: Any,
    path: str | Path,
    *,
    size: Any = None,
    dpi: float | None = None,
    scale: int = 2,
    **options: Any,
) -> Path
```

Write the axis display alone, as one transparent PNG, and return where it landed.

The triad is the one `save_frames` draws in a still of `target` with the same keywords -- camera, `axes` (labels, size, ink), `theme` -- pixel for pixel at the capture density, but nothing of the scene is drawn. It is cut to its painted pixels plus `margin`, so one key can stand beside several figures whose own stills leave the display out.

`target` is what `save_frames` takes, or a bare cell: a 3x3 matrix, an `ase.cell.Cell` or a pymatgen `Lattice`. A `size` in millimetres puts the key at the print scale of the figure `save_frames` writes of the same `target` with the same keywords and no axis display: that figure is drawn (not written), trimmed as `save_frames` trims it, and the key is resampled by the same factor and given the same `dpi`. Returns `Path`.

Refuses: `ValueError` save_axes writes one PNG, so its path ends in .png; not {destination.name}; `ValueError` save_axes draws the axis display, so axes=False leaves it nothing; give axes=True or a dict; `ValueError` size={size} fixes the key against the printed width of a figure, and a bare cell draws none; pass the structure the figure draws, or a size in pixels; `RuntimeError` the axis display painted nothing.

#### `save_frames`

```python
save_frames(
    target: Any,
    directory: str | Path,
    *,
    size: Any = None,
    dpi: float | None = None,
    scale: int = 2,
    frames: Iterable[int] | None = None,
    transparent: bool | None = None,
    crop: bool = True,
    name: str = 'frame-{index:05d}.png',
    **options: Any,
) -> list[Path]
```

Write each frame as a still figure, and return the files, in order.

This is the picture the panel's Export tab writes, taken once per frame: the scene's own alpha rather than whatever the page was standing on, and no axis display unless `axes=` asks for one, because a figure goes into a document whose background and whose corner belong to somebody else. Every other viewer setting is the caller's as usual, and `size`, `dpi`, `margin`, `axes`, `light` and `theme` are the figure keywords every picture call shares; see `cavitas.studio.figure`.

`save_movie` to a suffixless path also leaves numbered PNGs behind, and they are deliberately a different picture -- opaque and uncropped. Reach for that one to assemble a video by hand, and this one to put a frame in a document.

**The trim is one box for the sequence, not one box per frame.** Frames each trimmed to their own silhouette no longer line up, and a band of them laid out side by side would shift under the eye wherever a guest moved near an edge. So the box is the union of what every written frame draws, and every frame is cut to it. `crop=False` keeps the window's own margin instead.

`name` is the file name, given `index` -- the position in what is written -- and `frame`, the frame it came from. Returns `list[Path]`.

Refuses: `ValueError` save_frames writes a directory of stills, so {destination.name} cannot name it. Give a directory, or use save_movie for a single file; `ValueError` this scene carries no frames to write; pass a sequence, not one structure.

#### `save_movie`

```python
save_movie(
    target: Any,
    path: str | Path,
    *,
    fps: float = 12.0,
    size: Any = None,
    scale: int = 2,
    frames: Iterable[int] | None = None,
    **options: Any,
) -> Path
```

Write a sequence of frames to a file, and return where it landed.

`target` is whatever `cavitas.View` takes, or a viewer it already built. `path`'s suffix decides the format, and they differ in what they need: `.gif` needs nothing but Pillow, `.mp4` and `.webm` need an ffmpeg on the path -- playwright's own cannot read PNG frames -- and a path with **no suffix** is a directory of numbered PNGs, which is the route out when neither of those will do.

`frames` names which frames to write, for a still or a subrange; the default is all of them, in order. Each frame is the picture a still is -- the scene, its title and its axis display, never a button -- taken opaque. Returns `Path`.

Refuses: `ValueError` cavitas writes {', '.join(sorted(FORMATS))}, or a directory of numbered frames when the path has no suffix. It does not write {suffix}; `ValueError` this scene carries no frames to write; pass a sequence, not one structure.

#### `save_trace`

```python
save_trace(
    target: Any,
    path: str | Path,
    *,
    threshold: float | None = None,
    most: int | None = None,
    movers: Sequence[int] | None = None,
    layers: int = 4,
    keep: Iterable[int] = (),
    ghost: float | Mapping[str, Any] = 0.6,
    outline: str = 'none',
    start: bool = True,
    home: bool | Sequence[int] = True,
    size: Any = None,
    dpi: float | None = None,
    scale: int = 2,
    transparent: bool | None = None,
    crop: bool = True,
    **options: Any,
) -> Path
```

Write the band as one still, and return where it landed.

`threshold` is the travel in angstroms that makes an atom a mover; left out, it is read off the gap in the distribution and named in the scene's title. `most` takes that many largest movers instead, `movers` names the sites outright, and giving more than one is refused rather than ranked.

`ghost` is how far the earliest layer recedes from the final one, from 0 to 1, driving opacity, size and fog together. A mapping sets any of those three by name and inherits the rest.

`outline` traces nothing (`none`, the default), traces the whole stack as one shape (`merged`), or traces each layer (`frame`).

`home` carries a guest that wanders out of the cell back into it, so one cell is drawn and the motion happens inside it. `home=(1, 0, 0)` says which image to carry it from; `home=False` leaves it where the sequence put it.

`size`, `dpi`, `margin`, `axes`, `light` and `theme` are the figure keywords every picture call shares; see `cavitas.studio.figure`. Returns `Path`.

Refuses: `ValueError` save_trace writes one image, so {destination.name or path} needs a suffix, e.g. .png.

#### `scan_directory`

```python
scan_directory(
    directory: str | Path,
    *,
    guest: str | None = None,
    settings: CavitySearchSettings | None = None,
    bonding: Bonding | str | None = None,
    pattern: str = '*.cif',
    recursive: bool = False,
) -> tuple[BatchRow, ...]
```

Run one cavity search over every structure in a directory.

`guest` decides the `admits` column, by comparing each free radius with half the guest's kinetic diameter. It does not narrow the search: every cavity found is reported, and the column says which of them would take the molecule. Narrow the search instead by naming the guest in `settings`.

Files are taken in sorted order so two runs over the same folder produce the same table. Returns `tuple[BatchRow, ...]`.

Refuses: `ValueError` scan_directory bonding disagrees with settings: settings {settings.bonding.sha256}, argument {explicit.sha256}.

#### `scan_tolerances`

```python
scan_tolerances(
    sources: Iterable[tuple[str, Any]],
    *,
    settings: CavitySearchSettings | None = None,
    tolerances: Iterable[float] = (0.0001, 0.0003, 0.001, 0.003, 0.01, 0.03, 0.1, 0.3),
    progress: Callable[[str], None] | None = None,
) -> list[ToleranceRow]
```

Every structure at every tolerance, as one flat table.

`sources` is `(locator, structure)` pairs, so whoever holds the corpus decides what a structure is called and this never opens a file. `progress` is called with each locator as it finishes: a search is about a second, and a scan of a hundred structures is a minute somebody is waiting through. Returns `list[ToleranceRow]`.

#### `Scanned`

```python
Scanned(
    directory: str,
    document: str,
    structures: int,
    tolerances: tuple,
    shipped_default: float,
    agreement: float,
    settles: dict,
    report: dict,
)
```

What a tolerance scan found, and where the plate went.

The return value is the message here too: the numbers somebody needs out of a scan are how many of their structures the shipped default labels the way the loosest reading does, and where the rest settle.

| Member | What it does |
| --- | --- |
| `Scanned.asdict()` | The whole report `tolerance.json` holds, as a dict. Returns `dict`. |
| `Scanned.files` | Every file written: each plate's figures and its table. Returns `list`. |

#### `SearchQueue`

```python
SearchQueue(running: int | None = None, waiting: int | None = None)
```

A bounded number of searches running, and a bounded line for the rest.

A semaphore alone would bound the running and let the line grow without limit, which is the failure that looks like success: every request is accepted, none is refused, and the page that asked first has long since given up by the time its turn comes. So the line is bounded too, and a request past the end of it is refused in a sentence rather than queued into a timeout.

Turns are taken in the order they were asked for, because that is what CPython's semaphore does -- `release` notifies the condition, and the condition wakes the oldest waiter. It is a property of the implementation rather than a promise of the interface, which is worth knowing but not worth writing a second queue to guarantee: what this has to prevent is thrashing and unbounded growth, and both are prevented by the two numbers.

| Member | What it does |
| --- | --- |
| `SearchQueue.running` | Searches doing geometry right now. Returns `int`. |
| `SearchQueue.share()` | How many threads one query inside a running search may ask for. Every core when this search is the only one, and a share of them when it is not. Read at the moment the query starts rather than when the search did, so a search that began alone and now has company gives ground to it. Returns `int`. |
| `SearchQueue.slot(*, pressed=True)` | Hold a running slot for the length of one search, or refuse to queue. A free slot is taken without joining the line at all, which is the common case and the one that has to cost nothing: a session showing one scene to one person queues for nothing, ever. Only a search that would have to wait is a search the line can be too long for. Returns `Iterator[Place]`. Refuses: `Busy` this session is already running {self._running} cavity searches with {self._waiting} waiting, which is as many as it holds at once. Wait for one to finish and ask again, or search fewer structures at a time. |
| `SearchQueue.waiting` | Searches holding a place in the line. Returns `int`. |

#### `SearchResolution`

```python
SearchResolution(
    translational_spacing: float,
    angular_spacing: float,
    orientation_count: int,
    translation_count: int,
)
```

The sampling an insertion search actually used: `translational_spacing` (Å), `angular_spacing` (degrees), and how many orientations and translations it tried.

#### `set_searches`

```python
set_searches(queue: SearchQueue | None)
```

Give this process a queue of its own, or clear it so the next call builds one.

The built-in numbers suit a machine nobody else is on and a login node everybody is. A session that knows better -- a node reserved for one person, a viewer left open on a shared front end -- says so here rather than by editing a constant. Searches already running are unaffected: they hold slots in the queue they started under, and it lives until they let go of them.

#### `settings.by_python_name`

```python
settings.by_python_name() -> dict[str, str]
```

Each Python keyword, and the setting it names. Returns `dict[str, str]`.

#### `settings.byline`

```python
settings.byline(side: str, who: str) -> str
```

`"{who} on {side}"`: the name a change is recorded under. Returns `str`.

#### `settings.check`

```python
settings.check(record: Any, door: Door = 'python') -> Checked
```

A partial record from any door: all of it applied, or none of it with every bad key named.

A key this build does not declare is refused from the panel, Python or an agent, and kept apart in `unknown` from the link and a remembered record. The values come back as given. Returns `Checked`.

#### `settings.check_value`

```python
settings.check_value(key: str, value: Any) -> Refusal | None
```

One value against its key's declaration: None when it fits. Returns `Refusal | None`.

#### `settings.Checked`

```python
settings.Checked(values: dict[str, Any] = {}, unknown: dict[str, Any] = {}, refused: tuple[Refusal, ...] = ())
```

A record checked at a door: every value good (`ok`), or every bad key named in `refused`.

| Member | What it does |
| --- | --- |
| `settings.Checked.ok` | `True` when nothing was refused. Returns `bool`. |
| `settings.Checked.raise_if_refused()` | The values, or `SettingsRefused` naming every bad key. Returns `dict[str, Any]`. |

#### `settings.Clock`

```python
settings.Clock(peer: str, now: float | None = None)
```

A hybrid logical clock for one peer: never backwards, never behind a stamp it has received.

| Member | What it does |
| --- | --- |
| `settings.Clock.receive(seen, now=None)` | Move the clock past a stamp `{t, c, peer}` seen from another peer, so the next `tick` orders after it. |
| `settings.Clock.tick(now=None)` | The next stamp `{t, c, peer}` for a change made here: never earlier than the last. Returns `dict[str, Any]`. |

#### `settings.defaults`

```python
settings.defaults() -> dict[str, Any]
```

The value each setting opens on. Returns `dict[str, Any]`.

#### `settings.is_setting`

```python
settings.is_setting(key: str) -> bool
```

Whether `key` is a setting this build declares. Returns `bool`.

#### `settings.keys`

```python
settings.keys() -> list[str]
```

Every setting, in the order the declaration names them. Returns `list[str]`.

#### `settings.Ledger`

```python
settings.Ledger(peer: str, now: float | None = None)
```

Each setting's value, who set it and the stamp, with newest-wins merging (`provenance.ts`'s twin).

Records are plain JSON, the same shape on both sides of the link: `{"value": ..., "at": {"t", "c", "peer"}, "by": "who on side", "side": ..., "who": ...}`.

| Member | What it does |
| --- | --- |
| `settings.Ledger.outgoing()` | What crosses the link from here: travelling keys set here, and every unknown key. Returns `dict[str, dict]`. |
| `settings.Ledger.receive(incoming, now=None)` | Records from another peer: validated together, then each key keeps the newer record. Returns `MergeReport`. |
| `settings.Ledger.set(changes, side, who, door='python', now=None)` | A change made on this side: every value under one new stamp, or `SettingsRefused`. Returns `dict[str, dict]`. Refuses: `ValueError` a change from the link is received, not set. |
| `settings.Ledger.values()` | Each known setting's current value. Returns `dict[str, Any]`. |
| `settings.Ledger.why(key)` | Why a setting is what it is: its value, who set it and when, or that nobody has. Returns `dict[str, Any]`. |

#### `settings.MergeReport`

```python
settings.MergeReport(
    applied: dict[str, Any],
    not_applied: tuple[Refusal, ...] = (),
    refused: tuple[Refusal, ...] = (),
)
```

What `Ledger.receive` did: the values `applied`, the keys `not_applied` because a newer record stood, and the keys `refused` as malformed or invalid.

#### `settings.place`

```python
settings.place(key: str) -> Place
```

Where it lives once machines are linked: with the scene, the Workspace, or the machine. Returns `Place`.

#### `settings.python_name`

```python
settings.python_name(key: str) -> str
```

The setting's one Python keyword. Returns `str`.

#### `settings.Refusal`

```python
settings.Refusal(key: str, reason: str)
```

One key refused, and why.

#### `settings.schema`

```python
settings.schema() -> dict[str, Any]
```

The whole built declaration, as JSON Schema. Returns `dict[str, Any]`.

#### `settings.SCHEMA_PATH`

The built settings declaration (`settings.schema.json`) the package ships beside the viewer bundle.

#### `settings.scope`

```python
settings.scope(key: str) -> Scope
```

What a device remembers of it and whether it reaches the device's other viewers. Returns `Scope`.

#### `settings.SettingsRefused`

```python
settings.SettingsRefused(refused: tuple[Refusal, ...])
```

A record refused whole, naming each key and why.

#### `settings.stamp_key`

```python
settings.stamp_key(stamp: Mapping[str, Any]) -> tuple[float, int, str]
```

A stamp `{t, c, peer}` as what orders it: the time, the counter, then the peer (`clock.ts`'s `compare`). Returns `tuple[float, int, str]`.

#### `settings.travelling_keys`

```python
settings.travelling_keys() -> list[str]
```

Every key that crosses the link, in declaration order. Returns `list[str]`.

#### `settings.travels`

```python
settings.travels(key: str) -> bool
```

Whether a change to it crosses the link. A key this build does not know is not answered here: False. Returns `bool`.

#### `show`

```python
show(
    target: Any,
    *,
    query: str | None = None,
    of: int | None = None,
    value: str | None = None,
    sort: str | None = None,
    fps: float | None = None,
    autoplay: bool = False,
    labels: Iterable[str] | None = None,
    kind: str | None = None,
    structures: str | Path | None = None,
    cavities: Any = None,
    guest: str | None = None,
    embed: bool | None = None,
    mode: str = 'auto',
    host: str = '127.0.0.1',
    port: int = 0,
    block: bool = False,
    link: str = '',
    **options: Any,
) -> Any
```

Prepare and present one structure, a set, or a sequence of frames, in one call: `View(target, ...)` then `.show(mode=, host=, port=, block=, link=)`. Takes `View`'s keywords (`query`, `of`, `value`, `sort`, `fps`, `autoplay`, `labels`, `kind`, `structures`, `cavities`, `guest`, `embed` and every panel keyword in `**options`) and `View.show`'s (`mode` is `"auto"`, `"notebook"`, `"popup"` or `"serve"`). Returns the `View`.

Refuses: `ValueError` unknown mode {mode}; use one of: {', '.join(MODES)}.

#### `SIGMA_SCALE`

`2 ** (-1/6)`, about 0.8909: the factor that turns a sum of radii into a collision diameter, and the default `collision_scale`.

#### `snap_camera`

```python
snap_camera(angles: Sequence[float]) -> tuple[float, float, float]
```

The camera angles of the nearest look straight down an axis.

A view dragged by hand comes out as `(86.4, 1.4, 91.4)`, a crooked `(90, 0, 90)`, and every band of a set would then be crooked by a different degree. The whole rotation is snapped to the nearest of the 24 that look down an axis, rather than each angle rounded on its own, which goes wrong near a quarter turn about y. Returns `tuple[float, float, float]`.

#### `Split`

```python
Split(
    *panes: Any,
    show: Iterable[int | str] | None = None,
    align: Mapping[int | str, Sequence[int]] | None = None,
    distribute: str = 'leading',
    direction: str = 'row',
    sizes: Sequence[float] | None = None,
    grid: tuple[int, int] | None = None,
    link: bool | str | Iterable[str] | None = True,
    height: int = 620,
    width: int | str = '100%',
)
```

Views laid out side by side, stepped and turned together.

`Split(a, b)` puts two panes in a row; `direction="column"` stacks them. A child is a `View`, another `Split` — which is how a pane comes to stand beside a column of two — or anything `View` accepts. `sizes` gives each child's share of the split. `link` is which camera channels travel between panes: `True` for rotation, pan and zoom, a subset such as `("rotation",)`, or `False` for none. It may also name `"playhead"`, which a split always shares: its panes are one playhead-linked set.

`distribute` is how a series of frames is spread across the panes. `"leading"` (the default) stands frame i at i, and a shorter pane holds its last frame past its end, its badge saying "Ended". `"normalize"` spreads every pane over the whole playhead, so all stand at the same fraction of their run: on a playhead N long, a pane of n frames has frame k at k·(N − 1)/(n − 1), and between two of its frames the page draws the way from one to the next, marked as interpolated.

`show` is which panes are drawn when the page opens, by index or title; every pane is by default. `align` maps a pane, by index or title, to the playhead position of each of its frames — `{"VASP": [0, 5, 10, 15]}` puts a four-image band on a sixteen-frame one — and overrides `distribute` for the panes it names.

`grid=(rows, columns)` draws the shown panes row by row in that grid, in place of `direction` and `sizes`; `grid=(2, 2)` puts four panes in two rows of two. It must hold the shown panes with no row or column to spare, and the page's settings offer every other grid that does.

Only the outermost split's `show`, `align`, `distribute`, `link`, `height` and `width` are read.

A list is still the frames of one scene, as it is everywhere in cavitas, which is why a split is its own call rather than `show([a, b])`.

Refuses: `ValueError` a Split needs its panes: Split(View(neb), View(cineb)); `ValueError` direction is {direction}; a split runs in a 'row' or a 'column'; `ValueError` distribute is {distribute}; frames are spread 'leading' or 'normalize'; `ValueError` sizes needs one positive share per pane: {len(self.children)} panes, {len(sizes)} sizes given.

| Member | What it does |
| --- | --- |
| `Split.agent_request(request)` | Called by the server a served page talks to, not by hand: answer one agent channel message for the pane the request names. Returns `dict[str, Any]`. |
| `Split.compute_request(request)` | Called by the server a served page talks to, not by hand: run a feature's Python for the pane the request names. Returns `dict[str, Any]`. |
| `Split.browse_request(request)` | Called by the server a served page talks to, not by hand: answer the save dialog's question about a directory, for the pane the request names. Returns `dict[str, Any]`. |
| `Split.device_request(request)` | Called by the server a served page talks to, not by hand: keep the device profile the page measured, for every page opened on this machine after it. Returns `dict[str, Any]`. |
| `Split.export(path, player=None, *, features=False)` | Freeze this scene or split for offline viewing; a `.html` path selects one small inline file. `player`, an existing folder, holds the player that many folder exports served from one HTTP server share, so the browser fetches it once for all of them. `features=True` puts in the scripts of the features this view runs too, without their Python; the layers a scene holds always go in. Returns `Path`. |
| `Split.export_request(request)` | Called by the server a served page talks to, not by hand: write what a pane's Export tab asked for, and answer where it landed. Returns `dict[str, Any]`. |
| `Split.item_request(request)` | Called by the server a served page talks to, not by hand: hand a pane one member of its set, by index. Returns `dict[str, Any]`. |
| `Split.layout()` | The tree the page draws, with each pane named by its index. Returns `dict[str, Any]`. |
| `Split.link_data(urls)` | Called by the server a served page talks to, not by hand: a split has no one scene to hand the cavitas app, so this is `None`; `View.link_data` gives one. Returns `dict[str, Any] &#124; None`. |
| `Split.open_link(state=None)` | Serve this page again for a second window, and return its address. Returns `str`. |
| `Split.open_url` | The address to open in a browser: the served URL with `127.0.0.1` written `localhost`; empty before the page is served. Returns `str`. |
| `Split.page_bytes` | The page's length in characters; `None` was set to have it measured when first read, since measuring it writes the whole page. Returns `int`. |
| `Split.page_html(*, return_url=None)` | Return the whole application with every pane's scene inside it, once. Returns `str`. Refuses: `ValueError` the Cavitas viewer bundle has no <head> to attach the panes to. |
| `Split.relink()` | Serve this page on a fresh port that no forward stands on, and return the address. Returns `str`. |
| `Split.search_request(request)` | Called by the server a served page talks to, not by hand: find the cavities of the scene a pane shows. Returns `dict[str, Any]`. |
| `Split.serve(*, host='127.0.0.1', port=0, block=False, link='')` | Serve this page over HTTP on `host`:`port` (0: a free port) until `stop`, with the panel able to answer back; `block=True` waits until Ctrl-C; `link` asks for an address that needs no forward (as `cavitas show --link`). Returns the page itself. |
| `Split.show(*, mode='auto', host='127.0.0.1', port=0, block=False, link='')` | Present this page: `mode` is `"auto"` (inline in a notebook, a popup window on a desktop, a served page over SSH), `"notebook"`, `"popup"` or `"serve"`; the other keywords are `serve`'s. Returns the page itself. Refuses: `ValueError` unknown display mode; use auto, notebook, popup, or serve. |
| `Split.stop()` | Stop every server this page started, its window's included, and clear delivery state. |
| `Split.views` | Every pane's view, in the order the layout numbers them. Returns `list[View]`. |
| `Split.wait()` | Block until Ctrl-C on the server this page was last served on, answering `True` for one. Returns `bool`. |

#### `stills`

```python
stills(
    target: Any,
    *,
    size: tuple[int, int] = (1200, 1200),
    scale: float = 1,
    frame: int | None = None,
    **options: Any,
) -> Iterator[Stills]
```

A context manager: one page of `target` (a `View`, or anything it takes with its keywords in `**options`), open in headless Chromium for as many pictures as the caller takes of it, closed when the block ends. `size` is the canvas in CSS pixels, `scale` the page's own density, `frame` the frame of a sequence to stand on. The page is settled before it is handed over. Returns the context manager; `with` gives the open page, a `Stills`, whose methods are below. Needs playwright and its Chromium.

```python
with cavitas.stills(run, size=(800, 600)) as page:
    page.step(5)
    page.set(framework_opacity=0.3)
    png = page.still(crop=True)
```

Refuses: `TypeError` {', '.join(sorted(options))} cannot change a built View; build it with them.

| Member | What it does |
| --- | --- |
| `Stills.cell_box()` | (left, top, right, bottom) of the lattice box in CSS pixels: its corners as the camera projects them. Returns `tuple[float, float, float, float]`. Refuses: `RuntimeError` this page cannot say where its lattice box stands: its viewer bundle predates cellBox. |
| `Stills.covering(target, *, margin=0, margin_angstrom=0)` | What stands in front of `target` on this page's canvas, as `cavitas.covering` reports it (`spec/figure/covering.md`), measured by the page against the camera it draws with. Returns `dict[str, Any]`. |
| `Stills.gpu` | The WebGL renderer the browser reports; it names SwiftShader when the picture is drawn on a CPU. Returns `str`. |
| `Stills.marks(**marks)` | Arrows, legends and text for every picture from now on, as `save_frames` takes them (`atom_text=`). A keyword given replaces what the scene had for it; one left out keeps what the last call gave. |
| `Stills.painted()` | What the last picture inked, in its CSS pixels: `arrows` (marks, omitted, legend), `text`, `atom_text`, `cavity_text` and `legend` as the page's readbacks give them. Returns `dict[str, Any]`. |
| `Stills.set(**style)` | Change settings the page draws live, under `cavitas.View`'s keywords (`framework_opacity=0`). Refuses: `TypeError` {', '.join(sorted(options))} cannot change on an open page; give it to cavitas.stills. |
| `Stills.step(frame)` | Stand on `frame` of a sequence, or member `frame` of a set, and let the draw land. |
| `Stills.still(*, transparent=True, crop=False, margin=8, density=None, axes=True, fill=False)` | One picture as PNG bytes, drawn at `density` device pixels per CSS pixel (default the page's own). `axes` True keeps the axis display as the scene sets it, False leaves it out, and `"only"` returns the display alone, cut to its own square, without drawing the scene. `fill=True` fits the painted structure inside the fixed `size` box with `margin` CSS pixels of air. Returns `bytes`. Refuses: `ValueError` axes is True, False or 'only'; not {axes}; `ValueError` fill=True needs a fixed, uncropped scene picture; `ValueError` density must be greater than zero and less than 100. |

#### `studio.build_scene_document`

```python
studio.build_scene_document(
    structure: Any,
    *,
    cavities: Iterable[Cavity] | None = None,
    guest_indices: Iterable[int] = (),
    guest_controls: Iterable[Mapping[str, Any]] = (),
    parts: Mapping[str, Any] | None = None,
    verify_parts: bool = True,
    detect_guests: bool = True,
    guest_cavity_distance: float | None = None,
    title: str | None = None,
    style: Mapping[str, Any] | None = None,
    repeat: Mapping[str, Any] | None = None,
    camera: Mapping[str, Any] | None = None,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    bond_orders: Iterable[BondOrder] | str | None = 'perceive',
    bond_reference: Any | None = None,
    whole_molecules: bool = True,
    show_boundary_molecule_images: bool = True,
    boundary_molecule_tolerance: float = 1.0,
    polyhedra_elements: Iterable[str] | None = None,
    polyhedra_min_vertices: int = 4,
    polyhedra_from: str = 'contacts',
    polyhedra_nearest: int = 6,
    cavity_plane: str | None = 'xy',
    cavity_plane_position: float = 0.5,
    cavity_color_tolerance: float = 0.05,
    boundary_cavity_tolerance: float = 0.3,
    occupied_cavity_distance: float = 0.5,
    collision_scale: float = 0.8908987181403393,
    properties: Mapping[str, Any] | None = None,
    arrows: Any = None,
    arrow_legend: Any = None,
    text: Any = None,
    atom_text: Any = None,
    cavity_text: Any = None,
    shapes: Any = None,
    legend: Any = None,
    antialias: bool = True,
) -> dict[str, Any]
```

Serialize one structure, its cavities and its guests into a scene document.

`style` overrides the client's own defaults; only the keys given are sent, so a caller changes what it means to change and inherits the rest.

`polyhedra_elements` names the sites a coordination polyhedron is built on; without it every metal and metalloid site is tried, and any that has fewer than `polyhedra_min_vertices` corners or whose corners are flat is left as its atoms. The hulls travel with the scene either way and the panel decides whether to draw them, so turning them on costs no round trip to Python.

`polyhedra_from` decides where those corners come from. `contacts`, the default, takes the perceived bonds plus the near misses the bonding rule declined by a tenth or less -- because a cutoff is a cliff, and a distorted cell whose metal-oxygen pair lands a few thousandths of an angstrom outside it would otherwise drop a corner and draw its octahedron as a wedge. `bonds` is the older behaviour, perceived bonds only, for a picture that must not admit anything the rule refused. `nearest` takes the `polyhedra_nearest` closest neighbours outright, for a structure so distorted that even the band misses. Every hull records which rule built it, so the panel can report a weaker claim as a weaker claim.

A supplied `bonds` list carries no declined contacts at all, and the bonding warning stops naming the rule: both belong to a rule that chose none of the sticks. `polyhedra_from='contacts'` then has only the supplied bonds to build on, which is what that list says the coordination is.

`bond_orders` changes only how an existing bond is drawn, never what is bonded to what. By default it is `"perceive"`: every finite molecule's multiple bonds are read off the topology by what each atom is missing, so a CO2 is drawn with two double bonds and an acetylene with a triple without anything being said. Only molecules are read this way -- a metal's coordination number is not a valence, so an extended framework keeps single sticks -- and anything that does not resolve stays single. See `cavitas.valence`.

Pass a list to state them instead. Each entry is `(first, second, image, order)`, or `(first, second, order)` to take whichever image that pair is bonded in, with an order from 1 through 4; order 4 is the delocalized/aromatic rendering. The named pair must already belong to the perceived or supplied topology, and nothing is inferred beside it. Prefer the shorter spelling for anything that moves: a guest bond is `(0, 0, 0)` in one frame and `(-1, 0, 0)` once the molecule crosses a face, so a list naming images is a list written for one frame. `bond_orders=None` draws every bond as a single stick.

`camera` is the view the scene should open at, and is sent apart from the style because it is not one: the panel's settings are read on every draw, and the camera is read once, when the scene is first framed. Nothing is sent at all when no part of it was asked for, so the client keeps its own framing.

`detect_guests` names the molecules a structure arrived with as guests, so an occupied CIF opens with its own contents drawn as guests and each one editable in the cavity it sits in. It finds the same finite molecules `auto_exclude_guests` leaves out of a cavity search, adds nothing a caller has already named, and finds nothing at all in a structure with no extended framework. `guest_cavity_distance` overrides how far such a guest's centre of mass may sit from a cavity centre and still be that cavity's; the cavity's own free radius decides when it is not given.

`parts` names sets of atoms and bonds and says how each is drawn -- `parts={"co2": {"sites": "guest", "periodic_opacity": 0.0}, "nodes": [4, 5, 6]}`. Style fields are selective: anything not stated keeps the guest/framework setting that atom already inherited. An atom belongs to at most one part, and two parts claiming one atom raises rather than letting the later one quietly win. Each part records a fingerprint of every site it holds, so a part handed back to a later run is checked against the structure before it is drawn and a reordered site raises by name; `verify_parts` turns that check off for a caller who knows the indices are the ones it means. See `cavitas.studio.parts`. Returns `dict[str, Any]`.

Refuses: `IndexError` guest site indices out of range: {sorted(set(invalid))}; `ValueError` antialias= is True or False; not {antialias}.

#### `studio.cavity_legend_html`

```python
studio.cavity_legend_html(
    cavities: list[Cavity],
    colors: Iterable[str] | None = None,
    families: list[list[int]] | None = None,
    cavity_set_count: int = 1,
    periodic_alpha: float | None = None,
    visible_marker_count: int | None = None,
    cavity_plane: str | None = None,
    cavity_plane_position: float | None = None,
    show_details: bool = False,
) -> str
```

Return a standalone HTML legend using each cavity's stable label. Returns `str`.

#### `studio.panel_margin`

```python
studio.panel_margin(
    document: Mapping[str, Any],
    label: str,
    angles: Sequence[float],
    shift: Sequence[float],
    poses: Mapping[str, Mapping[str, Sequence[float]]] | None = None,
) -> PanelContact
```

The tightest contact one guest makes at a pose, from the document alone.

`poses` is where the panel currently has every *other* guest; the one being measured takes `angles` and `shift` directly. Omit it and the other guests stay where their search left them. Returns `PanelContact`.

Refuses: `KeyError` no guest sits in cavity {label}; `ValueError` this scene document carries no contact radii.

#### `studio.PanelContact`

```python
studio.PanelContact(margin: float, distance: float, guest: str, framework: str)
```

The tightest atom pair of one pose, as the panel reports it.

#### `studio.PanelTransport`

```python
studio.PanelTransport(*args, **kwargs)
```

The interface a channel between one panel and the session that opened it implements (a notebook widget, a loopback server). It is a typing protocol: implement it, do not construct it.

| Member | What it does |
| --- | --- |
| `studio.PanelTransport.available()` | Whether this channel can carry state in the environment as it stands. Returns `bool`. |
| `studio.PanelTransport.bind_agent(handler)` | Called by the server a served page talks to, not by hand: take the callable that answers the agent channel's messages. |
| `studio.PanelTransport.bind_browse(handler)` | Called by the server a served page talks to, not by hand: take the callable that answers what the page asks about the filesystem. |
| `studio.PanelTransport.bind_compute(handler)` | Called by the server a served page talks to, not by hand: take the callable that runs a feature's Python. |
| `studio.PanelTransport.bind_device(handler)` | Called by the server a served page talks to, not by hand: take the callable that keeps the device profile the page measured. |
| `studio.PanelTransport.bind_export(handler)` | Called by the server a served page talks to, not by hand: take the callable that writes what the page asks to have written. |
| `studio.PanelTransport.bind_item(handler)` | Called by the server a served page talks to, not by hand: take the callable that hands over one member of a set on request. |
| `studio.PanelTransport.bind_search(handler)` | Called by the server a served page talks to, not by hand: take the callable that finds the cavities of the scene on request. |
| `studio.PanelTransport.receive()` | The most recent state the page reported, or None if it has said nothing. Returns `dict[str, Any] &#124; None`. |
| `studio.PanelTransport.send(message)` | Push one message towards the page. Never blocks on an answer. |

#### `studio.posed_structure`

```python
studio.posed_structure(
    document: Mapping[str, Any],
    poses: Mapping[str, Mapping[str, Sequence[float]]],
    structure: Any | None = None,
) -> Any
```

The framework with every guest moved to the pose the panel reports.

`structure` is the object the scene was built from. It is applied to rather than rebuilt whenever it is available, because a document carries element symbols and a structure carries species — oxidation states, site properties, partial labels — and none of that survives a round trip through JSON.

A pose is a fresh rotation of the body the search recorded, so re-applying the pose a search reported returns the guest exactly to where it left it.

Refuses: `ValueError` this structure is not the one the scene document describes.

#### `studio.scene_page`

```python
studio.scene_page(
    document: Mapping[str, Any],
    *,
    return_url: str | None = None,
    selection: Mapping[str, Any] | None = None,
    pieces: Any = None,
    urls: list[str] | None = None,
    defer_polyhedra: bool = False,
    features: str = '',
) -> str
```

Put one scene document inside the built application.

The document is written as JSON into a script tag ahead of the application's own, so it is already on the page when the application looks for it. `</` is escaped because a closing tag inside a script's text ends that script wherever it appears, including inside a string.

`return_url` is where the panel posts what it currently has, relative to wherever the page was fetched from. A page with none — one shown inline, or one written to disk — reports to whatever window is holding it instead, and a page with neither simply never speaks.

`pieces` (a `cavitas.studio.codec_blocks.ScenePieces`) takes the document's large blocks out of the page, for a page that fetches them from this kernel at `urls`; without it the page carries everything. `defer_polyhedra` (with `pieces`) sends polyhedra not solved yet as none, for a live page that asks for them when it shows them (`document_codec.packed`).

`selection` is a set of independent structures the page can step through, and it is written as its own global rather than inside the scene because it is not part of one: it holds a document per member, one of which is the scene already written here. A client that does not know about it still draws that scene.

`features` is the data block of the features the page runs (`cavitas/features/page.py`). Returns `str`.

Refuses: `ValueError` the Cavitas viewer bundle has no <head> to attach the scene to.

#### `studio.SequenceCutWarning`

Raised when a set handed over as one sequence is drawn as several.

#### `studio.trace_document`

```python
studio.trace_document(
    target: Any,
    *,
    threshold: float | None = None,
    most: int | None = None,
    movers: Sequence[int] | None = None,
    layers: int = 4,
    keep: Iterable[int] = (),
    ghost: float | Mapping[str, Any] = 0.6,
    outline: str = 'none',
    start: bool = True,
    home: bool | Sequence[int] = True,
    bonding: Any | None = None,
    bonds: Iterable[Bond] | None = None,
    **options: Any,
) -> dict[str, Any]
```

The whole band flattened into one scene document, ghosts and all.

Built in two passes because the first one is the only way to learn where the scene actually draws the reference frame: molecule reassembly moves atoms by a lattice vector from where the file stored them, and a ghost laid against the stored coordinates would stand a cell away from the atom it belongs to. `FrameSet.rebased` is the same correction playback makes, for the same reason. Returns `dict[str, Any]`.

Refuses: `ValueError` outline= is one of {', '.join(OUTLINES)}, not {outline}; `ValueError` a trace is one still with no frame either side to take a tangent from; draw arrows on a frame with save_frames(..., frames=[k], arrows=...); `ValueError` a trace renumbers the sites of the layers it draws, so a label's sites would name other atoms; label a frame with save_frames(..., frames=[k], text=... or atom_text=...); `ValueError` a trace draws no cavity markers to print on; print on a frame with save_frames(..., frames=[k], cavity_text=...).

#### `SymmetryOperation`

```python
SymmetryOperation(
    index: int,
    rotation: tuple[tuple[float, float, float], ...],
    translation: tuple[float, float, float],
    label_map: tuple[tuple[str, str], ...],
)
```

One space-group operation, as the record a result can carry.

`rotation` and `translation` are in fractional coordinates and act as `x' = W x + w`, which is the convention spglib and pymatgen both use. `label_map` is what that does to the cavity labels, modulo lattice translations — an operation may carry a cavity onto a periodic image of another, and the image is the same cavity.

| Member | What it does |
| --- | --- |
| `SymmetryOperation.describe()` | One line naming what this operation does, for a result to print. Returns `str`. |

#### `ToleranceRow`

```python
ToleranceRow(
    locator: str,
    symprec: float,
    spacegroup: str,
    operations: int,
    cavities: int,
    families: int,
    signature: str,
    labels: str,
)
```

One structure read at one tolerance.

#### `trace_band`

```python
trace_band(
    source: Any,
    path: str | Path,
    *,
    shift: float | None = None,
    turn: float | None = None,
    snap: bool = True,
    remember: str | Path | None = None,
    **figure: Any,
) -> Traced
```

Draw a band as one still, at the poses a reader can tell apart, and write it to `path`. `source` is a directory of `NN.cif` images, a list of paths or structures, or a `read_band` result. `shift` (Å, 1.2 by default) and `turn` (degrees, 35) are how far the molecule must slide or turn to be drawn again. `snap` squares the camera onto the nearest axis (`snap_camera`). `remember` is a JSON file that keeps each picture's settings under its file name, so a rerun with nothing given draws the same picture. Everything in `**figure` is a figure keyword or a viewer setting, passed to `save_trace`. Returns `Traced`, a named tuple of the `path` written and the frame indices of the `poses` drawn (`docs/band-trace.md`).

Refuses: `ValueError` {len(poses)} poses stand clear of each other, and outline='frame' outlines at most {MAX_SILHOUETTES}. Raise shift= or turn= to draw fewer, or pass outline='merged'.

#### `Trajectory`

```python
Trajectory(
    structure: Any,
    coordinates: Any,
    labels: Sequence[str] | None = None,
    stream: bool | None = None,
    properties: Properties | None = None,
    source: str | Path | None = None,
)
```

One structure's frames as an array of coordinates, not as structures, for `View` or `show`. `structure` (a pymatgen `Structure` or an `ase.Atoms`) says what the atoms are: species, site order, the cell. `coordinates` is where they stand in each frame: cartesian Å shaped `(frames, sites, 3)`, in the structure's site order; anything that slices like a NumPy array will do, and a `numpy.memmap` is read in place rather than copied. Bonds are perceived once, from the first frame.

`labels` is one caption per frame. `stream` is whether the frames are fetched as they play rather than carried in the page; `None` streams exactly the runs too large to embed. `properties` is each frame's energy, forces and stress (`Properties`); an extended XYZ's are read from it. `source` is the file these coordinates are the frames of, which the panel's frame card names; `read` sets it, and a file whose frame or site count differs is refused.

| Member | What it does |
| --- | --- |
| `Trajectory.read(path, *, topology=None, labels=None, stream=None)` | A trajectory file -- an XDATCAR, an extended XYZ, an ASE `.traj`, an XTC or a DCD -- read where it lies. The file is scanned once for where its frames start and a frame is parsed only when something asks for it. An XTC or a DCD holds positions only and is read through MDAnalysis with the `topology` it was written from. With `cavitas[native]` installed, a LAMMPS dump (`.lammpstrj`, `.lammpsdump`, `.dump`) is read too, and every format but DCD is indexed and parsed by the compiled reader. See `cavitas.studio.readers`. Returns `Trajectory`. |

#### `View`

```python
View(
    target: Any,
    *,
    query: str | None = None,
    of: int | None = None,
    value: str | None = None,
    sort: str | None = None,
    fps: float | None = None,
    autoplay: bool = False,
    labels: Iterable[str] | None = None,
    kind: str | None = None,
    structures: str | Path | None = None,
    cavities: Any = None,
    guest: str | None = None,
    embed: bool | None = None,
    guest_indices: Iterable[int] = (),
    parts: Mapping[str, Any] | None = None,
    title: str | None = None,
    width: int | str = '100%',
    height: int = 620,
    repeat: Mapping[str, Any] | None = None,
    layers: Mapping[str, Any] | None = None,
    link_group: str | None = None,
    link_scope: str | None = None,
    link: bool | str | Iterable[str] | None = None,
    features: Iterable[str | Path] | None = None,
    **options: Unpack[ViewOptions],
)
```

A prepared scene, and the ways to present it. In a notebook a `View` as a cell's last value draws it; elsewhere `show()` presents it and `serve()` serves it. Its `document` is the scene sent to the page, `summary` one line saying what it holds and `title` its name.

| Parameter | What it does |
| --- | --- |
| `target` | A path pymatgen or ASE reads (an extended XYZ, an ASE `.traj`, an XDATCAR or a LAMMPS dump of several frames opens as the run, `kind="structure"` as one frame), a pymatgen `Structure`, an `ase.Atoms`, a list of them (frames of one sequence, or a set), a `Trajectory`, a frame card, or a saved `.cavitas.json` scene |
| `query`, `of`, `value`, `sort` | Make a list a set: what produced it (`"margin < 0.2 A"`), how many it was filtered out of, the column shown beside each member, and the column it is sorted by |
| `fps`, `autoplay` | Frames a second for a sequence, and whether it starts playing as it opens (and loops) |
| `labels` | One caption per frame or member |
| `kind` | `"structure"` or `"frames"`, to settle by hand whether a list is a set or a sequence |
| `structures` | A directory a set's members are read from on request rather than embedded |
| `cavities` | `None` finds a single structure's cavities before it draws, but for a protein or a nucleic acid; `()` skips the search; a list of `Cavity` or a `CavityAnalysis` is drawn as given |
| `guest` | Size the cavity search to a guest such as `"CO2"` |
| `embed` | Embed every member of a set in the page (`True`) or build each on request (`False`); `None` decides by size |
| `guest_indices` | Site indices (from 0) to treat as guest atoms |
| `parts` | Named groups of atoms to outline (`docs/parts.md`) |
| `title` | The view's name, shown on the page and in `cavitas viewing` |
| `width`, `height` | The notebook frame's size: CSS width and pixel height |
| `repeat` | How many cells are drawn (`docs/cell-and-repeat.md`) |
| `layers` | Engine layers by id (`spec/engine/layers.md`); `view.layers` changes them later |
| `feature_settings` | Where the settings of features stand as the page opens, by a feature's id and a setting's name: `{"cavitas.bio": {"color": "structure"}}`; each is a keyword of its own too, `cavitas_bio_color="structure"` (`docs/proteins.md`) |
| `link_group`, `link_scope`, `link` | Join pages exported apart into one group that turns and plays together: the group's name, a scope keeping two boards apart, and which channels travel (`docs/static-export.md`) |
| `features` | The features this view runs: ids of installed ones, and `Path`s of folders where one is being written. `None` runs every installed feature that is on, `[]` none (`cavitas.features`) |
| `**options` | Every panel keyword (`docs/python-keywords.md`, `cavitas keywords`) and every figure keyword (`docs/figures.md`) |

A keyword it does not take, or a value it cannot use, is refused naming the spelling that works.

Refuses: `ValueError` link_scope= and link= say how a link group is shared; name the group with link_group= as well.

| Member | What it does |
| --- | --- |
| `View.agent` | This view's agent channel: an `agent.ViewAgent`, whose methods are listed under it. |
| `View.agent_request(request)` | Called by the server a served page talks to, not by hand: answer one agent channel message from the page. Returns `dict[str, Any]`. |
| `View.bind_members(selection, *, cavities=False, guest=None, options=None)` | Called by the server a served page talks to, not by hand: remember how to build a member of this set that was not embedded, for `item_request`. |
| `View.box` | The lattice box the panel holds, a drag by hand included: `origin`, `offset`, `tolerance` and the `corner` they make. Returns `dict[str, Any]`. |
| `View.browse_request(request)` | Called by the server a served page talks to, not by hand: say what is in one directory here, so the panel can offer a place to save. Returns `dict[str, Any]`. |
| `View.cavities` | The cavities as they were serialized, in the order they were given. Returns `list[dict[str, Any]]`. |
| `View.compute_request(request)` | Called by the server a served page talks to, not by hand: run a feature's Python (`cavitas.feature.command`), or say how far it is. Returns `dict[str, Any]`. |
| `View.covering(target, *, margin=0, margin_angstrom=0)` | What stands in front of `target` in this view as its open page shows it now (`spec/figure/covering.md`). Asked over the agent channel, so the page measures its own camera, canvas and drawn scene; the target forms and the result are those of `cavitas.covering`, which works the same out without a browser. From inside a running notebook cell the widget cannot answer until the cell ends: ask from a shell (`cavitas covering`) or use `cavitas.covering` there. Returns `dict[str, Any]`. |
| `View.cut` | The cut plane the panel holds, a drag by hand included: `hkl` and `distance`, or `None`. Returns `dict[str, Any] &#124; None`. |
| `View.cuts(frame=None)` | Where this view's box cuts, as `cavitas.box_cuts` reports it, for the box and frame on screen. `frame` defaults to the frame the page last reported (0 before it has). Returns `dict[str, Any]`. |
| `View.device_request(request)` | Called by the server a served page talks to, not by hand: keep the device profile the page measured, for every page opened on this machine after it. Returns `dict[str, Any]`. |
| `View.embed(path=None, *, features='auto', exclude=(), limit=16000)` | This scene as one HTML fragment of at most `limit` characters, with no library and no network, to rotate, zoom and play inside a host's sealed embed such as a claude.ai Whiteboard; written to `path` when given. `features` is `"auto"` (what the scene uses) or a list of names; `exclude` leaves names out. `cavitas.embed_features()` lists them with their characters (`spec/library/embed.md`). Returns `str`. |
| `View.embed_parts(*, features='auto', exclude=(), limit=16000)` | This scene's embed as a page and its data apart, each of at most `limit` characters: a host that keeps an embed's own state (a claude.ai Whiteboard's `html` element takes the page as `html` and the data as `state`) carries twice what one fragment can. `features` and `exclude` as for `embed`. Returns `tuple[str, str]`. |
| `View.export(path, player=None, *, features=False)` | Freeze this scene or split for offline viewing; a `.html` path selects one small inline file. `player`, an existing folder, holds the player that many folder exports served from one HTTP server share, so the browser fetches it once for all of them. `features=True` puts in the scripts of the features this view runs too, without their Python; the layers a scene holds always go in. Returns `Path`. |
| `View.export_request(request)` | Called by the server a served page talks to, not by hand: write what the panel's Export tab asked for, and answer where it landed. Returns `dict[str, Any]`. |
| `View.item_request(request)` | Called by the server a served page talks to, not by hand: build and hand over one member of the set, by index; the index is checked, not trusted. Returns `dict[str, Any]`. |
| `View.layers` | The view's engine layers (`View(layers=...)`, `spec/engine/layers.md`) as a mapping of id to description: `view.layers[id] = description` sets one, `del view.layers[id]` removes one, `view.layers.update(id, patch)` changes part of one; an open page follows at once. A bad id or description is refused naming the field. |
| `View.link_data(urls)` | Called by the server a served page talks to, not by hand: this scene as the cavitas app takes it from a linked session: the document, its large columns at `urls`, and the set it steps through. Returns `dict[str, Any] &#124; None`. |
| `View.move_box(box=Ellipsis, *, offset=None, tolerance=None)` | Move the lattice box of this view, on screen if it is shown, and return the box. `box` is what `View(box=...)` takes: `{"corner": (u, v, w)}` (fractional), `{"sites": [i, j]}` (atom indices from 0, standing on the low faces), a tuple or a list of ints for short, or `None` for the stored cell. Left out, the box keeps its anchor. `offset` slides it by a fraction of a cell along a, b, c and `tolerance` is in angstroms; each left out keeps what the page holds now, a drag by hand included (a new `box` starts from offset 0). The page applies it as its own panel would, except that periodic context is left as it is. Returns `dict[str, Any]`. |
| `View.move_cut(cut=Ellipsis, *, hkl=None, distance=None)` | Set the cut plane of this view, on screen if it is shown, and return it. `cut` is what `View(cut=...)` takes: `{"hkl": (h, k, l), "distance": d}`, or `None` for no cut. `hkl` and `distance` change one part; what is left out keeps what the page holds now, a drag by hand included. The page applies it as its own panel would. Returns `dict[str, Any] &#124; None`. |
| `View.open_link(state=None)` | Serve this page again for a second window, and return its address. Returns `str`. |
| `View.open_url` | The address to open in a browser: the served URL with `127.0.0.1` written `localhost`; empty before the page is served. Returns `str`. |
| `View.packed` | Whether this viewer's set rides as frames of one scene. The storage Python chose for the set, read back. It decides one thing and the same thing everywhere: whether an index names a member this session can build. `memberNamed` in `web/src/state/selection.ts` is the page's half of it, and the two have to say the same thing. Returns `bool`. |
| `View.page_bytes` | The page's length in characters; `None` was set to have it measured when first read, since measuring it writes the whole page. Returns `int`. |
| `View.page_html(*, return_url=None)` | Return the whole application with this scene inside it. Returns `str`. |
| `View.panel_state()` | What the panel currently has, as it reported it. Raises rather than guessing when nothing has been heard: a structure that silently dropped the user's adjustments would be worse than none. Returns `dict[str, Any]`. |
| `View.posed_frames()` | Every image of the sequence, each with its own hand adjustments. The way a band prepared by hand comes back: move the guest in the images that need it, then take them all, in order, as pymatgen structures. Returns `list[Any]`. |
| `View.preview_png()` | The panel's latest picture of itself as PNG bytes, if it has sent one. The same image the notebook keeps in the widget's output, handed over for a caller that wants to write it somewhere itself. Returns `bytes &#124; None`. |
| `View.relink()` | Serve this page on a fresh port that no forward stands on, and return the address. Returns `str`. |
| `View.save_model(filename, *, labels=False)` | Write the opening scene as a model: GLB, glTF or OBJ. The *opening* scene, deliberately. Once a panel is on screen it is the only thing that knows what is drawn -- a slider moved, a cavity hidden, a guest turned -- and its own Export tab writes that, through `cavitas.studio.panel_export.panel_scene`. This writes the picture the document describes, with no browser in the loop, which is what a script wants: it runs the same way in a notebook, over a tunnel, and in a job with no display at all. `labels=True` carries the cavity ID tags into the model as geometry, for a figure that is read away from the screen that could show them. Returns `Path &#124; tuple[Path, ...]`. |
| `View.save_structure(filename)` | Write the structure as it stands on screen, in any format ASE writes. The file lands beside the interpreter rather than beside the browser, which over a tunnel are two different machines; the panel's own Save button is the other way round. CIF when the path carries no extension. Returns `Path`. |
| `View.search_request(request)` | Called by the server a served page talks to, not by hand: find the cavities of the scene on screen, and hand the scene back. Returns `dict[str, Any]`. |
| `View.serve(*, host='127.0.0.1', port=0, block=False, link='')` | Serve this page over HTTP on `host`:`port` (0: a free port) until `stop`, with the panel able to answer back; `block=True` waits until Ctrl-C; `link` asks for an address that needs no forward (as `cavitas show --link`). Prints the address, and the `ssh -L` line over SSH. Returns the view itself. |
| `View.show(*, mode='auto', host='127.0.0.1', port=0, block=False, link='')` | Present this view: `mode` is `"auto"` (inline in a notebook, a popup window on a desktop, a served page over SSH), `"notebook"`, `"popup"` or `"serve"`; the other keywords are `serve`'s. Returns the view itself. Refuses: `ValueError` unknown display mode; use auto, notebook, popup, or serve. |
| `View.stop()` | Stop every server this page started, its window's included, and clear delivery state. |
| `View.to_ase(frame=None)` | The structure as it stands on screen, as `to_pymatgen` gives it, as an `ase.Atoms`. |
| `View.to_pymatgen(frame=None)` | The structure as it stands on screen, every hand adjustment included. A scene carrying a sequence hands back the **frame on screen**, adjusted, or the frame named by `frame`. A pose belongs to the frame it was set on, so each image comes back with its own adjustments and no other's. Nothing is written back to the files the frames were read from. Refuses: `ValueError` this scene carries no frames, so there is no frame {frame}; call to_pymatgen(). |
| `View.wait()` | Block until Ctrl-C on the server this page was last served on, answering `True` for one. Returns `bool`. |
| `View.write(path)` | Write this scene as data, to be shown again later or elsewhere. This is the route out of a batch job. Compute in the job, write the file to shared storage, and show it from the login node -- where loopback and one forwarded port already work -- rather than needing a server on a compute node at all. It carries the documents and the frames and nothing else: no page, no bundle, so a newer cavitas draws an older file with its own viewer. `cavitas.show` reads it back by suffix, so the way to look at one is the same call as the way to look at anything else. Returns `Path`. |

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
