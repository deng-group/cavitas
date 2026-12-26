# Panel: the Selection tab — picking atoms, measuring them, finding them

## Demand

- A right-panel tab for atom selection, with distance, angle and the like as
  its first features, modelled on how open-source viewers select atoms.
  *(user, 2026-10-01: "can u add a new panel for atom selection, and for now
  add some default feature such as distance, degree, etc. learn how current
  opensource methods does atom selection and then implement.")*
- Two picked atoms give a distance, three an angle, four a dihedral, in the
  order picked — as ASE's GUI, PyMOL and Mol\* do. *(user, 2026-10-01: "Angle
  + dihedral")*
- A click picks an atom, shift-click adds or takes one back, a drag still
  turns the scene; a small typed query as well, after VMD, PyMOL and OVITO.
  *(user, 2026-10-01: "Click + small query")*
- A distance in a periodic structure is given as drawn, between the copies
  clicked, and also through the nearest image when that is shorter. *(user,
  2026-10-01: "Both")*
- `bonded to X` leaves X out, as `with_bonded` does. *(user, 2026-10-01)*
- A click picks only while the Selection tab is open. *(user, 2026-10-01:
  "Only while tab is open")*
- A touch screen adds with an "Add on tap" toggle in the tab. *(user,
  2026-10-01)*
- Simple enough to learn without reading a grammar. *(user, 2026-10-01: "make
  the interface simpler (code interface) so that its easier to learn")*
- A feature and a host hear every click whatever page is open (`../engine/extensions.md`); what a click picks here is
  unchanged. *(user, 2026-12-26)*
- **Selection only.** The tab is a set of tools for describing atoms to an
  agent; it does not edit or move them, and no framework-editing control is
  shown in the frontend until that ships. *(user, 2026-10-01: "can we have
  selection on only? the goal is to have a set of tools for easy descirption
  of atoms to agents … dont show framework edit relevant api on frontend …
  just ship these features later and include this in spec as well")*
- The selected atoms can be copied as a list. *(user, 2026-10-01: "when I
  seelcted certain atoms, the panel gives the list of atoms selected so that I
  can easy copy")*

## Behaviour

With the Selection tab open in a pane's panel:

| Action | Result |
|---|---|
| Click an atom | Selects it, replacing what was selected |
| Shift-click, or any click or tap with "Add on tap" on | Adds the atom, or takes it back if it is selected |
| Click empty space | Clears the selection |
| Drag | Turns the scene, as with the tab closed |

- A click is a press released within 4 px (10 px for a finger) and 500 ms of
  where it began, with the primary button, one pointer, and no ctrl, alt or
  meta. The scene does not turn until the pointer has left that 4 px; a drag
  then catches up from where it began.
- While somebody listens for clicks, a press waits the same 4 px before it turns the scene, whatever page is open.
- The atom picked is the front-most drawn sphere under the pointer; with none
  under it, the nearest drawn centre within the pivot's reach (26 px, 44 px
  for a finger). Every drawn copy can be picked — a repeated cell, a periodic
  copy, a completion atom — and the tab says which image it is in.
- The tab lists the selection in order: element, `#index` (0-based, the
  file's own order), and the cell image when it is not `0 0 0`. A selection
  holds at most 5000 atoms; the list names the first 40 and counts the rest.

| Atoms selected | Measured |
|---|---|
| 2 | distance in Å; "nearest image" in Å and its shift when that is shorter by more than 0.001 Å |
| 3 | the angle at the middle atom, in ° |
| 4 | the dihedral about the middle two, in °, IUPAC sign, (−180, 180] |

- Points in a line give "undefined" rather than a number.
- The measurement and the rings follow the picture: the camera, playback and
  a drag on the rail. Between two frames the selected sites are read from the
  frames either side, so the cost per frame is in the selected atoms only.
- With the tab open, each selected atom carries a numbered ring in the scene,
  and two to four of them are joined by dashed lines. The marks are the
  outline colour of the background, with a halo; there is no accent colour.
  At most 200 rings are drawn.

The Find box replaces the selection with what matches, on Enter:

| Type | Selects |
|---|---|
| `O` &nbsp; `Zn` | atoms of that element |
| `12` &nbsp; `3-10` | atoms by index, 0-based, inclusive |
| `guest` &nbsp; `framework` &nbsp; `all` | the words `parts=` uses |
| `O, 12` or `O 12` | either |
| `O and guest` | both |
| `not H` | everything but |
| `within 3 of 12` | within 3 Å of atom 12 through the nearest image, atom 12 included |
| `bonded to 12` | atom 12's bonded neighbours, across faces too, not atom 12 |

- `and`, `not`, `within … of` and `bonded to` bind before the comma (or
  space); parentheses group. Words are case-blind; an element is read in its
  proper case.
- A word it does not know is named back: `"Xx" is not an element or a word I
  know`. Under the box: how many atoms matched.
- A query is matched against the frame the scene rests on, never per frame.

**Copy** (beside Clear) puts the selection on the clipboard as text for a
reader who cannot see the screen. One line per atom, in pick order: the site
index (`#n`, 0-based, the file's order), element, guest or framework, the
cell when it is a copy, the position in Å and in fractions of the cell, and
its bonded neighbours (up to eight). Then the title and the frame, what two to
four atoms measure, and the indices as `sites = [1, 0, 2]`, each site once,
which `parts=` takes as it is. The same `sites = […]` line stands under the
count, selectable with one click. At most 200 atoms are written out one by
one; the list holds them all.
- The selection is each pane's own: a split's panes do not share it.

## Never

- A click that turns the scene, however slightly.
- The tab moving the playhead (`playhead-stays-out.md`); it reads it.
- The selection kept in `Settings` or remembered: it is what is being looked at
  now, not how the figure is drawn.
- A cost per drawn frame in the number of atoms. The pick itself is O(drawn
  atoms), once per click (`spec/rendering/scale-target.md`).
- An edit in this tab: moving, deleting, adding or retyping a selected atom.
  The tab describes atoms; editing them is not yet (Status).
- A query grammar a user must learn first: no required `element`/`index`
  keywords, no implicit precedence beyond "the comma is last".

## Status

- **Not yet: editing selected atoms.** Moving, deleting, adding or retyping a
  framework atom from the frontend is deferred, to ship later as its own
  feature; it has to reach the scene document, every frame of a run,
  `to_pymatgen` and the saved files together. There is no such control in the
  frontend today, so nothing was hidden for it; `SelectionTab.tsx` carries the
  note that keeps one from being added before this line changes. A guest's
  pose is still edited on its cavity's page, as before *(from code: the user's
  request named framework edits; whether guest poses should go too is not
  yet confirmed)*.

- The marks are not in an exported picture.
- How long a click takes at 10⁶ drawn atoms has not been measured; it lists
  every drawn atom once per click.
- Between two frames the rings are placed on the straight line between the
  frames either side, not on the playback curve.
- A slide between two members of a set, and a guest turned by hand, move the
  rings when the motion ends rather than during it.
- No Python API for the selection yet; parts are still named in Python
  (`spec/figure/parts-and-borders.md`).

## Where it lives

- `web/src/panels/tabs/SelectionTab.tsx` (the tab), `web/src/state/picked.ts`
  (the selection, one per pane), `web/src/lib/measure.ts` (distance, angle,
  dihedral, nearest image), `web/src/lib/query.ts` (the Find box),
  `web/src/viewer/pick.ts` (`pickAtom`), `web/src/viewer/controls.ts` (the
  click), `web/src/viewer/PickMarks.tsx` (the rings),
  `web/src/lib/describe-atoms.ts` (Copy).

## Checks

- `web/scripts/measure.test.ts`, `web/scripts/query.test.ts`,
  `web/scripts/describe-atoms.test.ts` (vitest);
  `web/scripts/picking.test.mjs` (clicks in a browser: the angle against
  numpy, the view unchanged by a click, the nearest image, a split pane's own
  selection, the Find box, Copy onto the clipboard).
