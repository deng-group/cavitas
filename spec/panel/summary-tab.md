# Panel: the Summary tab — the structure's basic numbers, as tables

## Demand

- A new app in the right panel showing basic data: the number of atoms, an
  element table, the energy, and the stress where the frame has one, laid out
  as good-looking tables in the panel's current style. *(user, 2026-10-05:
  "can u add a new app to the right panel to show some basic data such as atom
  number, element table, energy, stress if possible, and pls plan for a good
  looking table that fits the current design style")*
- The rest of what the tab holds — the formula and its reduced form, each
  element's share of the atoms and of the mass, the cell's six parameters,
  volume, mass and density, the forces, the stress as a tensor, and a copy of
  the whole tab as text — was added by the agent to round the demand out.
  *(from code, 2026-10-05)*

## Behaviour

- A tile on home, **Summary**, between Selection and Properties, on every
  scene. It reads the frame on screen and changes nothing.
- **Head**: the cell's formula in Hill order (C, H, then alphabetical;
  alphabetical with no carbon) as a `Formula`; under it, faint, the atom
  count, how many are a guest's when there are guests, and the reduced formula
  `× Z` when the counts share a divisor. A copy button at the trailing edge
  puts the whole tab on the clipboard as plain ASCII text, one fact a line,
  with the notice "Summary copied".
- **Composition** (a fold, open by default; its value is how many elements):
  a 6 px bar split in the elements' own colours, as wide as each one's share
  of the atoms, then a table — element (a round swatch in the element's drawn
  colour, after the palette filter, and its symbol), count, a guest column
  only when the scene has guests, at.%, wt.% — and a Total row. Weights are
  `ase.data.atomic_masses`, carried in `cavitas/data/atomic-masses.json`; an
  element with no weight leaves wt.%, mass and density as `–` or out.
- **Cell** (a fold, open by default; its value is the volume): `a b c` in Å
  and `α β γ` in ° as two triplets, then volume (Å³), the cell's mass (g/mol)
  and its density (g/cm³) from the stored lattice.
- **Energy and forces** (a fold, open by default; its value is the energy),
  only when the frame carries one of them: energy, per atom, from the first
  frame (a sequence only), largest force, RMS force.
- **Stress** (a fold, open by default; its value is the pressure), only when
  the frame carries stress or pressure: the symmetric 3 × 3 tensor in GPa
  between brackets, axes `x y z` along the top and the side, the repeated
  lower half in faint ink; then the pressure. ASE's sign: positive is
  tensile; pressure is `−tr σ / 3`.
- With no energy, forces or stress, one note says where they are read from
  and how to pass them with `properties=`.
- The values are the Properties tab's, read the same way
  (`state/properties.ts`): the frame on screen's when the properties are one
  a frame of what the playhead moves through, else the scene's one value.
  Only the energy and stress folds read the playhead; the composition is
  recounted per frame only in a loading series, whose frames hold different
  sites (`FramesDocument.present`).
- Style (`design.md`): hairlines and whitespace, no fill and no shadow; the
  10 px uppercase caption for column heads; every number mono, tabular and
  right-aligned; the minus sign is U+2212 on screen and ASCII in the copy. The
  only colour is the elements', which is chemistry.

## Never

- A frame number, a "frame of N" or any control that moves the playhead
  (`playhead-stays-out.md`). The tab reads the frame; the rail chooses it.
- A plot. The plot over a sequence is the Properties tab's.

## Where it lives

- `web/src/panels/tabs/SummaryTab.tsx` (the tab), `web/src/lib/summary.ts`
  (composition, Hill order, density, the tensor, the copied text),
  `web/src/styles.css` (`.summary-*`), `web/src/panels/Panel.tsx` (the tile),
  `cavitas/data/atomic-masses.json`.

## Checks

- `web/scripts/summary.test.ts`: Hill order, the reduced formula, the shares
  summing to 100, guests and a frame's presence, case of a symbol, no weight,
  diamond silicon's density, the Voigt-to-tensor layout, the minus sign, the
  copied text.
- `web/scripts/summary.test.mjs` (`pnpm test:summary`): on pages Python
  builds, the tile, the counts, the cell, the density against pymatgen's, the
  energy and the tensor of frame 0 and of frame 1 after a step, the copy, and
  a scene with no values.
- `tests/test_atomic_masses.py`: the weights are ASE's.
