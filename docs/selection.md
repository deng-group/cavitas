# Selection: picking atoms, measuring them, finding them

```python
cavitas.View("structure.cif")
```

Open **Selection** in the panel and click an atom. Clicks pick atoms only while
this tab is open; with it shut, a click does what it always did.

## Picking

| Do | And |
|---|---|
| Click an atom | it is the selection |
| Shift-click an atom | it is added, or taken back if it was picked |
| Click empty space | the selection is cleared |
| Drag | the scene turns, and the selection stays |

A click never turns the scene: the scene waits until the pointer has moved 4
pixels before it turns. On a touch screen, turn on **Add on tap**, and every
tap adds or takes back, as shift-click does.

The atom picked is the one drawn in front under the pointer. Every drawn copy
can be picked, including a repeated cell, a periodic copy and an atom drawn to
finish a bond. The list says `cell 1 0 0` for a copy that is not in the cell
under study. `#12` is the atom's index, counted from 0 in the file's order.

## Measuring

| Picked | The tab reads |
|---|---|
| 2 atoms | the distance, in Å |
| 3 atoms | the angle at the second, in degrees |
| 4 atoms | the dihedral about the middle two, in degrees, from −180 to 180 |

The atoms are measured in the order you picked them, as in ASE's GUI, PyMOL
and Mol\*. The scene draws a numbered ring on each, and dashed lines between
them with the value beside.

In a periodic cell a distance is between the two copies you clicked. When the
same two atoms are nearer through a cell face, the tab adds that too:

```
Distance                                   9.500 Å
Nearest image 2.500 Å, the second atom moved -1 0 0
```

With a run of frames the reading follows the playhead, including between frames.

## Copying the atoms, for an agent

**Copy**, beside Clear, puts the selection on the clipboard as text you can
paste to an agent or into a note. For the water's H, O and H picked in that
order:

```
3 atoms selected in "water", in the order picked.
#n is the site index: 0-based, in the order of the structure file. Positions in Å.

#1 H (guest) at 6.960 6.000 6.200, fractional 0.5800 0.5000 0.5167; bonded to #0 O
#0 O (guest) at 6.000 6.000 6.000, fractional 0.5000 0.5000 0.5000; bonded to #1 H, #2 H
#2 H (guest) at 5.700 6.900 5.600, fractional 0.4750 0.5750 0.4667; bonded to #0 O

Angle #1–#0–#2: 111.38°

sites = [1, 0, 2]
```

The positions are the ones on screen, on the frame on screen. A copy in
another cell says so (`cell -1 0 0`) and gives where that copy is drawn. The
last line is also shown under the count, where one click selects it. It goes
straight into `parts=`:

```python
cavitas.View(structure, parts={"picked": {"sites": [1, 0, 2]}})
```

## Find

Type a few words and press Enter. What matches becomes the selection.

| Type | Finds |
|---|---|
| `O` &nbsp; `Zn` | atoms of that element |
| `12` &nbsp; `3-10` | atoms by index, from 0, both ends included |
| `guest` &nbsp; `framework` &nbsp; `all` | as `parts=` reads them |
| `selected` | what is picked now |
| `O, 12` or `O 12` | either |
| `O and guest` | both |
| `not H` | everything else |
| `within 3 of 12` | atoms within 3 Å of atom 12, through the nearest image, atom 12 included |
| `bonded to 12` | atom 12's bonded neighbours, across cell faces too, atom 12 left out |

`and`, `not`, `within … of` and `bonded to` are read before the comma, and
parentheses group:

```
H, Ne and 4          every H, and atom 4 if it is a Ne
(H, Ne) and not 1    every H and Ne except atom 1
Zn or bonded to Zn   the zinc atoms and everything bonded to them
within 3 of selected the atoms near what you clicked
```

A word it cannot read is named back: `"Xx" is not an element or a word I
know`. `within` measures the frame on screen when Enter is pressed.

## Selection only

The tab describes atoms. It does not move, delete, add or retype them. Editing
selected atoms is planned, not shipped. A guest's pose is still set on its
cavity's page.

## Split panes

Each pane of a split has its own selection. Picking in one pane leaves the
others alone.

The rings are not drawn in a saved picture.
