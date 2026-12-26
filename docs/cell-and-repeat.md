# The cell and its repeat

## How many cells

```python
cavitas.View(structure, repeat={"a": {"count": 3, "mode": "both"}, "c": {"count": 2, "mode": "positive"}})
```

Each axis takes a `count` and a `mode`: `"both"` grows outwards from the cell
under study, which stays in the middle; `"positive"` and `"negative"` grow to
one side, for a surface or an interface. The panel: **Structure** tab,
**Repeat** fold. In the viewer, the outer edges of the cell box can be pulled out
to add cells on that side and pushed in to take them back (Settings ›
Interaction › Drag cell edges, `drag_cell_edges`, on by default). Every cell is
drawn at full strength by default; `periodic_opacity` below 1 fades the cells
around the one under study.

## The lattice box: a window over the crystal

The crystal repeats without end; the box is a window of one cell laid over it.
Every atom is drawn exactly once — none added, none hidden — where its own
position is inside the window, as `ase.build.cut` keeps it. An atom within
`tolerance` angstroms of a face (default 1) is drawn instead just past the
opposite face when more of the atoms it is bonded to are there, so a face that
grazes a molecule does not leave an O alone on one side and its C on the other.
`tolerance=0` is ASE's cut exactly. A bond to an atom drawn elsewhere is not
drawn.

A guest is never split. Each guest molecule (the guest sites joined by their
bonds) is drawn whole, in the image that puts its centroid inside the box; a
centroid within 0.01 Å of a face counts as on it, low face in, so a guest lying
in a face stays in one image for a whole run. Whatever periodic context adds of
a guest, it adds the whole molecule.

```python
from pymatgen.core import Lattice, Structure

# A CO2 lying in the face a = 0, its atoms 1e-5 of a cell either side of it.
structure = Structure(Lattice.cubic(10.0), ["Zr", "C", "O", "O"],
                      [[0.25, 0.25, 0.25], [1e-5, 0.5, 0.5], [-1e-5, 0.5, 0.617], [1e-5, 0.5, 0.383]])
view = cavitas.View(structure, guest_indices=[1, 2, 3])
[atom["image"] for atom in cavitas.box_cuts(view)["atoms"][1:]]   # [[0, 0, 0]] * 3: the CO2 whole
```

`guests` picks which equivalent cavity such a guest is drawn in, for every
picture and still:

```python
cavitas.View(structure, guest_indices=[1, 2, 3], box={"guests": "high"})      # on the high face, a = 1
cavitas.View(structure, guest_indices=[1, 2, 3], box={"guests": (0, 1, 0)})   # one whole cell on along b
cavitas.View(band, box={"guests": {"sites": [32], "side": "high", "image": (0, 0, 1)}})  # only the guest holding atom 32
cavitas.View(band, box={"guests": ["high", {"sites": [32], "image": (-1, 0, 0)}]})      # the last rule naming a guest holds
cavitas.save_frames(band, "stills", frames=[24], trail="auto", box={"guests": "high"})
```

`"low"` (the default) and `"high"` say which face a centroid lying in a face
goes to; a guest whose centroid is not in a face is left where it is.
`(i, j, k)` steps the guest that many whole cells past where the side put it,
whether or not it lies in a face. A rule with `"sites"` (atom indices from 0)
moves only the guests holding one of those atoms. With no `corner` or `sites`
the box is the stored cell. A side other than `"low"` or `"high"`, a step that is
not three integers, or an unknown key is refused by name.

On a sequence, `show_periodic_context=False` crops every frame on its own, so an
atom near a face can change sides between frames. With periodic context on (the
default) the run is laid out once: every frame is cropped and every image any
frame shows is drawn from the first frame to the last, so the atoms in view do
not change as it plays. A single structure looks the same either way.

```python
cavitas.View(structure, box={"corner": (0.1, 0.25, 0.0)})          # the corner at a fractional point
cavitas.View(structure, box={"sites": [44, 20]})                   # those atoms on the low faces
cavitas.View(structure, box={"sites": [44, 20], "offset": (0.1, 0, 0)})
cavitas.View(structure, box={"corner": (0.1, 0.25, 0.0), "tolerance": 0})  # ASE's cut exactly
cavitas.View(structure, box=(0.1, 0.25, 0.0))                      # short for a corner
cavitas.View(structure, box=[44, 20])                              # short for sites
```

`corner` is fractional; `sites` are atom indices from 0, the set taken whole by
minimum image and stood on or just inside the low faces (its lowest coordinate
on each axis is the corner). `offset` slides the box by a fraction of a cell
along a, b and c; `tolerance` is in angstroms, measured square to a face. A list
of floats is refused: as JSON a corner and a list of atoms would read alike. An
atom exactly on a face belongs to the low face, inside. `window=` and
`center_on=` are the retired spellings, still taken; ASE's `extend` is not.

### Where a box cuts, before drawing it

```python
report = cavitas.box_cuts(structure, {"corner": (0.1, 0.37, 0.62)})
report["summary"]          # {'atoms': 104, 'moved': 0, 'cut': 12}
report["cut"][0]           # {'sites': [0, 64], 'symbols': ['Al', 'O'], 'images': [[0, 1, 1], [1, 1, 1]], 'faces': ['a-']}
quiet = cavitas.quiet_box(structure, keep=[44], clearance=1.0)
quiet["box"], quiet["cut"] # the corner whose faces cut fewest bonds, ready for View(box=...)
cavitas.View(structure, box=quiet["box"])
```

`box_cuts` works the box out by the page's own rule, tolerance included: every
atom with the lattice image it is drawn in and how far past a face the
tolerance moved it, and every bond the box cuts with the face it leaves by
(`"a+"`, past the high face along a). `frame=` picks a frame of a sequence.
`quiet_box` counts, for each axis, the bonds a face plane at each position cuts
(`planes`, the worst frame of a sequence), scores the quietest corners by that
same rule and returns the one that cuts fewest; `keep=` atoms must stand
`clearance` angstroms inside every face, and when no corner manages that the
refusal says how close the best came. The numbers above are the empty ALF cell
in `tests/data/Al_0co2_empty.cif`.

The cell edges, the repeated cells, the cavity markers and their copies, the
polyhedra and the camera move with the box.

### Sliding the box by hand

**Structure** tab, **Repeat** fold, **Lattice box**: the row shows where the box
starts; **Move box** opens a page of its own (the back arrow or Esc returns).
On it, the sliders **a**, **b**, **c** slide the box from its anchor,
**Tolerance** sets how far past a face an atom may stand, and **Reset** puts the
box back on its anchor. While the page is
open the box is drawn in blue and a left drag in the viewer moves it in the
plane of the screen (Shift snaps to 0.01 of a cell); a right drag still pans and
the wheel still zooms. On a large structure the box follows the hand at once and
the atoms catch up as fast as the scene can be rebuilt, or when the hand rests.

### From Python, on a view on screen

```python
view = cavitas.View(structure)
view                                                   # shown
view.move_box({"sites": [44, 20]}, offset=(0.1, 0, 0))  # the box moves on screen
view.move_box(offset=(0.2, 0, 0))                      # slide from the same anchor
view.move_box(tolerance=0.5)                           # the rest stays where the page holds it
view.move_box(None)                                    # back to the stored cell
view.box                                               # the box the panel holds, a drag included
view.cuts()                                            # box_cuts for the box and frame on screen
```

`move_box` takes `box` as `View(box=...)` does (left out, the anchor stays;
`None`, the stored cell), `offset` and `tolerance`; whatever is left out keeps
what the page holds now, a drag by hand included, and a new `box` starts from
offset 0. It returns the box it sent, with its `corner`. `box` reads the box the
page reports. `cuts()` is `box_cuts` for that box and the frame on screen.

`center_on="cell"`, `"corner"` and `(u, v, w)` are retired spellings: the cell
drawn around its centre, a lattice corner or that point. `center_on` by sites and
a face is refused; give `box={"sites": [...]}` instead.

## The cut plane

A plane through the lattice box at any angle; every atom past it is not drawn,
and no bond reaches one that is not, so the cut face carries no half sticks.

```python
view = cavitas.View(structure, cut={"hkl": (1, 1, 0), "distance": 2.0})
view.cut                        # {'hkl': [1.0, 1.0, 0.0], 'distance': 2.0}
view.move_cut(distance=-1.0)    # {'hkl': [1.0, 1.0, 0.0], 'distance': -1.0}
view.move_cut(hkl=(0, 0, 1))    # {'hkl': [0.0, 0.0, 1.0], 'distance': -1.0}
view.move_cut(None)             # no cut
```

`hkl` is the lattice plane (h k l): its normal is `h a* + k b* + l c*`, so
`(0, 0, 1)` is the ab plane. `distance` (angstroms, default 0) is how far along
that normal the plane stands from the centre of the drawn box, and the atoms on
the side the normal points to are the ones hidden; the plane moves with the box.
An `hkl` of three zeros, anything but three finite numbers, a distance that is
not finite and a key other than these two are refused by name. A cut does not
fade: the atoms it takes away and brings back go and come at once (a box move
with a cut on still fades the atoms the box gains and loses). On a sequence the
cut is made at the frame on screen, again at every frame. `move_cut` on a view on
screen sets the plane there; what it leaves out keeps what the page holds, a
drag by hand included, and `view.cut` reads the plane back. The numbers above
are the empty ALF cell in `tests/data/Al_0co2_empty.cif`.

**Structure** tab, **Repeat** fold, **Cut plane**: the row shows the plane or
`Off`; **Cut** opens a page of its own (the back arrow or Esc returns), with
(0 0 1) at 0 Å put in when there was no cut. On it, **h**, **k**, **l** set the
plane, **Distance** slides it, **Flip** hides the other side by the same plane,
**Face the screen** turns it square to the camera so the half nearer you is cut
away, and **Remove** takes the cut off. While the page is open the plane is
drawn as a blue see-through sheet clipped to the box, and a left drag in the
viewer turns it (Shift snaps to the nearest plane with indices up to 3); a right
drag still pans and the wheel still zooms. The cavity markers and the polyhedra
are not cut.

## Boundary copies and bonds across faces

| Setting | Default | What it does |
|---|---|---|
| `show_periodic_context` | `True` | Off, the box draws every atom once and nothing else. On, it may add atoms past the faces, as the rows below say. |
| `periodic_context` | `"auto"` | `"manual"` also draws every image within `boundary_padding` angstroms of the box. |
| `boundary_padding` | `2` | That shell's depth. |
| `show_guest_periodic_context` | `True` | Include the guests in what is added; a guest is always added whole. |
| `complete_bonds_across_faces` | `True` | One layer: the atom at the far end of each bond the box cuts, as VESTA does. |
| `periodic_context_opacity` | `1` | How solid the added atoms are. |

A single frame opens with periodic context off. Turned on, it draws every image
within `boundary_padding` angstroms of the box, without the guests unless
`show_guest_periodic_context=True` asks for them; from Python that is
`periodic_context="manual"`, which the panel's switch turns on and off. With `"auto"` coverage a single frame adds nothing, as it has no run
to cover. A sequence of more than one frame opens with it on, and drawn as below; in
the app that includes a run whose cell changes, shown one scene a frame. The
switch is kept for each structure: a run you turned it off on reopens with it off,
and every other run still opens with it on.

The stored cell is a box at the corner 0 and follows the same rule as a moved
one. On a sequence, periodic context also draws, from the first frame to the
last, every place any frame's crop puts an atom, so the atoms in view do not
change while it plays; a run whose frames are not all at hand (one document per
member, one fetched as it plays, or more than 20 million coordinates) is laid out
from the box each atom travels in over the run instead. In a run fetched as it
plays, a molecule or a lone atom that travels a cell or more is drawn on its own
path and in every drawn cell it passes through, so a guest that diffuses away is
still seen in the cell.

Moving the box on the Lattice box page (a slider, a drag or Reset) turns
periodic context off while the page is open, so what is on screen is the atoms
the box holds; the atoms context adds stand on the moved box's faces and look
like the cell's own. Leaving the page (the back button, Esc, another tab, a
cavity or the cut page) turns it back on. If you set periodic context yourself
while the page is open, it stays as you set it. A tolerance change alone, and
`view.move_box` from Python, leave it as it is. The atoms a move adds come in out of the fog, and the
ones it drops go into it, over a quarter of a second: they stay opaque and are
mixed towards the background colour, whatever background is set. The atoms the
box keeps do not change. While you drag or slide the box, the atoms inside it
stay clear and the atoms around it (up to 3 Å out) are shown too, in fog (60 %
of the way to the background colour at a face, all the way 3 Å out), except
those past a face turned towards you, which would stand between you and the box;
they go again once the box rests, leaving the atoms the box holds.
Opening the Lattice box page pauses playback until you leave it.

The panel: **Structure** tab, **Neighbouring cells** fold.

## What is imposed on the picture

One icon in the top-right corner, a stack of squares, stands whenever the
picture is not the plain cell, so a setting carried in from elsewhere (by
**Sync all settings**, say) is not missed. Hover it (or press it, on a touch
screen) and it lists what is in force:

| Line | Listed while | Pressing it opens |
|---|---|---|
| Interpolated frame | a pane of a split stands between two of its own frames | (a reading only) |
| Cut plane (h k l) at d Å | a cut plane is on | the Cut plane page, on that plane |
| Lattice box changed | the box is not the stored cell's (`corner`, `offset`, `tolerance` or `guests` changed) | the Lattice box page |
| Periodic context on | periodic context is on, which it is by default | the Structure tab, **Periodic context** unfolded |

It stands in the panel header beside its own buttons, or past the panel
button while the panel is closed, in every pane of a split; it goes with the
rest of the controls in a quiet scene, and a picture never carries it.

```python
view = cavitas.View(structure, cut={"hkl": (0, 0, 1), "distance": 2.0}, box=(0.5, 0, 0))
view.document["style"]["cut"]     # {'hkl': [0.0, 0.0, 1.0], 'distance': 2.0}: a Cut plane line
view.document["style"]["window"]  # {'origin': [0.5, 0.0, 0.0], 'offset': [0.0, 0.0, 0.0], 'tolerance': 1.0}: a Lattice box line
```

That view opens with the icon listing all three, periodic context being on.

## Cell edges

| Setting | Default | What it does |
|---|---|---|
| `show_unit_cell` | `False` | Draw the edges of the lattice box. |
| `cell_color` | `"#555b66"` | Their colour. |
| `cell_width` | `0` | Their width in angstrom; `0` is a one-pixel hairline that does not scale with the figure. |

The panel: **Structure** tab, **Cell edges** fold, with the switch on its line.
