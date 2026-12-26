# Properties tab

## What the user asked for

A right-panel app, beside Cavities, Structure, Scene and Export, for the values
a calculation left on each frame. The user runs MACE and VASP through ASE and
pymatgen.

1. **Plot the energy**, and the forces and stress when they are provided.
2. **Draw a spline** through the points, with a **marker that rides the curve**
   as the frames play.
3. **Interactive**: a click or a drag on the curve moves to that frame.
4. **One frame is a table** instead of a plot.
5. **Follows the scene background** the way the panel does.

It is a **building block for NEB**. The x axis defaults to the frame index, but
each frame's x can be set through a parameter, and the spline takes optional
slopes so a band's tangent forces can be plugged in later.

The user accepted that this breaks "no playhead control in the right panel";
it is the one exception.

## Behaviour

- The tile is always on the panel's home screen, beside Cavities, Structure,
  Scene and Export, because it is the way to the plot *(user, 2026-09-30:
  "just bring the plot tab icon"; it used to appear only for a scene that
  carried properties)*. A scene whose frames carry none opens the tab on a
  line saying what the tab reads and how to pass values with `properties=`.
- Values are read, never computed: an ASE calculator is asked with
  `allow_calculation=False`, then `info`/`arrays` keys (`energy`, `forces`,
  `stress`, `virial`, with `REF_` and `MACE_` spellings). pymatgen `Structure`
  (calculator and `properties` kept from ASE), pymatgen `Vasprun` ionic steps,
  and extended XYZ comment lines and force columns are read the same way.
- `View(x, properties=...)` takes a `cavitas.Properties` or a dict of its
  fields (`energy`, `forces`, `fmax`, `frms`, `stress`, `x`, `x_label`,
  `slopes`), overriding what the frames said field by field. `x` must be
  strictly increasing. A set of structures that do not correspond refuses it.
- Units: eV, eV/Å, GPa; stress Voigt `xx yy zz yz xz xy` in ASE's sign;
  pressure is `-trace/3`. Forces are reduced to `fmax` (largest atomic force)
  and `frms` (RMS of the atomic force norms) before they reach the page.
- Series offered: energy, fmax, frms, pressure — only those present.
  Energy is plotted from the first frame's by default (`propertyRelative`).
- The line above every plot names its y axis and unit, for a layer's chart as
  for these series (`panels/Quantity.tsx`).
- The curve is Fritsch–Carlson monotone unless slopes are given; it never shows
  a barrier or dip no frame measured. It is always the spline: there is no
  Smooth toggle *(user, 2026-09-30: "hide this button and make it default
  on")*. Straight lines are drawn only when the frames outnumber the plot's
  pixels, where no one could tell the two apart.
  A frame with no value is a gap.
- The marker follows every movement of the picture between frames: playback,
  a step by hand, a drag on the rail, a drag on the plot, a split's motion.
- A drag on the plot behaves as a drag on the rail: the picture follows the
  hand between frames and settles on the nearest frame on release. In a split
  it moves every linked pane at once. The drag reaches the playhead through
  the one owner every widget that moves the playhead uses
  (`sync/playhead.ts`, `spec/split/link-design.md`), not a path of its own.
- **In a notebook split** the plot is the pane's own, as on a served page: it
  runs in the split's document, moves every pane's playhead from the pointer
  in the task the pointer is heard in, and draws its own marker and guide in
  the frame every pane's scene is drawn. Until 2026-10-01 a sandboxed pane's
  plot was gripped by the page through a registered handle
  (`sync/handles.ts`) and its marker drawn by the page.
  - A closed panel keeps its plot laid out, hidden and moved off the pane's
    right edge; the pane clips it (`.shell-pane { overflow: hidden }`), so no
    marker or guide shows over the pane beside it. *(user, 2026-09-30: with
    the panels closed, a stray guide and dot stood near the left edge of the
    second and third pane)* `properties.test.mjs` closes one pane's panel and
    checks that nothing of its plot is what the page shows at its marker.
- An open tab costs a rail scrub no more than the open panel does *(from code,
  2026-09-30)*. Only the values table reads the playhead; the plotted series is
  built once per series, so a frame change does not refit the curve, and the
  marker's per-frame `transform` and
  the slider's `aria-valuenow` do not make a pane re-measure its chrome for the
  page.
- Below the plot, the current frame's values; for one frame, only the table
  (energy, energy per atom, fmax, frms, pressure, the six stress components).
