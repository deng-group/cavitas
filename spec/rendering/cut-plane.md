# Rendering: the cut plane

## Demand

- **A plane slices the lattice box, on a page of its own entered from the
  Structure tab, after the Lattice box page.** *(user, 2026-10-02: "in
  structure now we have this lattice box reposition, I want u to add another,
  basically slicing the lattice box with a plane, and basically this is a
  special panel as well, ideally enter from the structure panel. u can check
  what a special panel is (by checking the cavity panel when there is a cavity
  clcked)")*
- **The plane stands at any angle, and what is past it is not seen.** *(user,
  2026-10-02: "build a plane that can be psoitinoed in any angle and we can
  then not see a part of the structure")*
- **A cut atom's bonds are not drawn.** *(user, 2026-10-02: "when cut, dont
  display the bond of the cutted atom")* Read as a clean cut: an atom past the
  plane is hidden with all its bonds, and a kept atom's bond to a hidden one is
  not drawn. *(user, 2026-10-02: chose "Clean cut" over also stripping the
  bonds of an atom the plane passes through)*
- **Set by h k l and a distance; a drag turns it to any angle; "Face the
  screen" lays it square to the camera; while the page is open the plane is
  drawn as a see-through sheet clipped to the box.** *(user, 2026-10-02: chose
  "hkl + drag", after VESTA's cutoff planes and OVITO's Slice modifier)*
- **The plane is fixed to the box**: it passes through the box's centre plus
  the distance along its normal, and moves with the box. *(user, 2026-10-02:
  chose "The box")*
- **Python sets it too**, with one keyword shaped like `box=`. *(user,
  2026-10-02: chose "Yes")*

## Behaviour

- One setting, `cut`: `null` for no cut, or `{hkl: [h, k, l], distance: d}`.
  It is a figure setting, as `window` is: it comes from the call or the panel
  and is not remembered on the device.
  - `hkl` are real numbers, not all zero. The plane is the lattice plane
    (h k l): its normal `n` is `h a* + k b* + l c*`, made unit length, so
    `(0 0 1)` is the ab plane and `(1 1 0)` cuts a and b equally.
  - `distance` is in Å along `n`, from the centre of the drawn box (the
    lattice box from its corner, the repeat included).
- **What is hidden.** Every drawn atom whose centre stands past the plane on
  the side `n` points to: `(r − centre) · n > distance`. An atom on the plane
  is kept. It applies to everything drawn as an atom: the box's own atoms, a
  repeat, periodic context, guests, and the atoms around a moving box.
- **No bond at the cut.** A bond is drawn only between two drawn atoms, so a
  kept atom's bond to a hidden atom is not drawn, and no half stick stands out
  of the cut face.
- A hidden atom is not drawn, picked, measured or counted (`drawnPoints`,
  the Selection tab), as an atom outside the box is not.
- **A sequence is cut at the frame on screen**, and cut again whenever the
  frame changes, playing or not. Between two frames a morph may carry an atom
  across the plane before the next frame cuts it, as with the box's faces.
- **A cut never fades.** *(user, 2026-10-02: "u see when in cut atoms
  disappear, disappearing atom beomes block ... I mean black"; "fog works for
  atoms near background, they need to be right on the background"; offered a
  pass that dissolves a fading atom into what is behind it, a shrink, or no
  fade, chose "No fade for cuts at all")* A change to the cut (a drag, the
  slider, a field, Flip, Face the screen, Remove, Cut, a patch from Python)
  takes atoms away and brings them back at once, and so does a frame stepped
  with a cut on. A box move with a cut on still fades the atoms the box gains
  and loses, by fog (`lattice-window.md`).
- **The Cut plane page.** The Structure tab's Repeat fold has a **Cut plane**
  row under Lattice box: `Off`, or the plane as `(h k l) at d Å`, and a
  **Cut** button. The button opens a page that replaces the panel's body, as
  the Lattice box page does; the back button and Esc return to the Structure
  tab. Opening it with no cut puts in `(0 0 1)` at 0 Å. The page shows:
  - h, k and l, three number fields, in the order typed;
  - Distance, a slider from minus to plus half the box's depth along `n`,
    step 0.01 Å;
  - **Flip**: the other side hidden, by the same plane (`hkl` and `distance`
    negated);
  - **Face the screen**: `n` turned to point at the camera through the plane's
    point nearest the box centre, so the half nearer the eye is cut away;
  - **Remove**: no cut (`null`); the page stays open on `Off`.
- While the page is open the plane is drawn as a see-through sheet in the
  accent colour, clipped to the drawn box, with its edge in the accent colour;
  playback is paused, as on the Lattice box page.
- **Turning the plane by hand.** While the page is open a left drag in the
  viewer turns the plane about its point nearest the box centre, as a
  trackball: the side of the sheet under the hand follows the hand, a drag of
  the box's half diagonal on screen turning it one radian. Shift snaps the
  normal to the nearest lattice plane with indices up to 3. A right drag still
  pans and the wheel still zooms; the camera does not turn while the page is
  open. After a drag `hkl` reads as the normal's own indices, scaled so the
  largest is 1, to three decimals.
- **From Python**:
  - `View(structure, cut={"hkl": (1, 1, 0), "distance": 2.0})`; `distance`
    left out is 0; `cut=None` is no cut. An unknown key, an `hkl` that is not
    three finite numbers or is all zero, and a distance that is not finite are
    refused by name.
  - `view.move_cut(hkl=..., distance=...)` on a view on screen sends the page
    a settings patch, applied as the panel's own write; what is left out keeps
    what the page holds now, a drag by hand included. `view.move_cut(None)`
    removes the cut.
  - `view.cut` reads the plane the page holds, a drag included, or `None`.
- **The density layer** is cut too: dots, surface and contour fragments past the plane are dropped on the card, exactly at the plane; what is left is not renormalised (`rendering/volume-data.md`). *(2026-10-29)*
- **A layer's shapes** are cut solids: the plane closes each with a flat face, lit as one (`engine/layers.md`, "Pieces").

## Never

- Fading the atoms a cut takes away by fog: they stand over other atoms, and
  an opaque atom mixed to the background colour there is a black disc
  (2026-10-02).

## Status

- Cavity markers and their badges are not cut: a marker past the plane is
  still drawn. *(from code: not asked for or against)*
- Coordination polyhedra are not cut.
- A sequence playing with a cut is cut again every frame, which is a rebuild
  of the scene a frame, as a moved box with periodic context off already is.
- A declined contact's dashes go with the atoms the plane hides
  (`viewer/shapes.ts`), but on a sequence they are cut by the positions the
  scene was built from, not the frame on screen. *(from code)*
- A guest posed by hand across the plane is cut again at the next rebuild, not
  as it moves.

## Where it lives

- `web/src/state/schema.ts` (`cut`), `web/src/viewer/cut-plane.ts` (the
  plane, what it keeps, the sheet's polygon, the indices of a turned normal),
  `web/src/viewer/periodic-context.ts` (`contextEntries` cuts every drawn
  atom), `web/src/viewer/Viewport.tsx` (the frame a run is cut at, the sheet,
  the drag), `web/src/viewer/cut-turn.ts` (live or held, the turn, Face the
  screen, Flip).
- `web/src/panels/CutPage.tsx`, `web/src/panels/Panel.tsx`,
  `web/src/panels/tabs/StructureTab.tsx`, `web/src/state/store.ts` (the page),
  `web/src/App.tsx` (Esc).
- `cavitas/studio/cut_plane.py` (the value checked), `cavitas/studio/web.py`
  (`cut=`, `move_cut`, `cut`), `web/src/lib/bridge.ts` (the plane reported
  back).

## Checks

- `web/scripts/cut-plane.test.ts`: the normal against the reciprocal vectors;
  on ALF, for three planes with periodic context on and off, the atoms drawn
  are exactly the uncut drawing's atoms on the kept side, and the bonds drawn
  exactly its bonds with both ends kept; Flip; the plane moves with the box; a
  frame is cut by the coordinates it is handed; the sheet is a convex polygon
  in the plane; a declined contact's dashes go with the atoms hidden. Fails 9
  of 12 with the cut switched off.
- `web/scripts/cut-page.test.mjs`: the page in a browser, counted from
  `window.cavitas.points()` against `window.cavitas.cutPlane()`: Cut, a drag,
  Flip, Face the screen, a patch from Python, Remove, Esc.
- On `band.html` (5 frames), a plane put midway between where one atom stands
  at frame 0 and at frame 4: 6 atoms drawn at frame 0 and 5 at frame 4, each
  the count the frame's own coordinates keep, none past the plane.
- `tests/test_cut_plane.py`: the refusals, `View(cut=)`, `move_cut` reaching
  the page and `cut` reading back.
