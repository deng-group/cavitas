# Summary: the structure's basic numbers

```python
import numpy as np
from pymatgen.core import Structure
import cavitas

base = Structure.from_file("tests/data/Al_0co2_empty.cif")
frames = [base.copy() for _ in range(3)]
cavitas.View(frames, cavities=False, properties={
    "energy": [-512.25, -512.5, -511.75],
    "forces": [np.full((len(base), 3), 0.1 * (i + 1)) for i in range(3)],
    "stress": [[1.0 + i, 2.0, 3.0, 0.25, -0.5, 0.75] for i in range(3)],
})
```

Open **Summary** in the panel. It reads the frame on screen and changes
nothing; step the frames with the rail or the arrow keys and the energy and
stress follow.

## What it shows

| Section | Holds |
|---|---|
| Head | The cell's formula in Hill order, the atom count (and how many are a guest's), the reduced formula × Z |
| Composition | A bar of each element's share of the atoms, in its drawn colour; a table of count, guest atoms (when there are guests), at.% and wt.%, with a total |
| Cell | a b c in Å, α β γ in °, the volume, the cell's mass in g/mol and its density in g/cm³ |
| Energy and forces | Energy, per atom, from the first frame (a sequence only), largest and RMS force |
| Stress | The 3 × 3 stress tensor in GPa, then the pressure |

Each section is a fold; closed, it still shows its headline number on the
right. Energy, forces and stress appear only when the frames carry them. They
are read exactly as the **Properties** tab reads them: from an ASE
calculator, `info` and `arrays`, a pymatgen `Vasprun`, an extended XYZ file,
or `properties=` as above. A structure with none still gets its composition
and cell.

Masses are ASE's standard atomic weights, so the density is the one
`atoms.get_masses().sum() / atoms.get_volume()` gives (here 1.4348 g/cm³,
which pymatgen's `Structure.density` agrees with).

Stress uses ASE's sign: a positive component is tensile, and the pressure is
`−(σxx + σyy + σzz) / 3`, positive under compression. The tensor is
symmetric, so its lower half is drawn faint.

## Copying it

The copy button beside the formula puts the tab on the clipboard as plain
text, ready to paste into a notebook or a message. For frame 1 of the example
above:

```
formula  C24H24Al8O48 (C3H3AlO6 x 8)
atoms    104

element  count    at.%    wt.%
C           24   23.08   22.24
H           24   23.08    1.87
Al           8    7.69   16.65
O           48   46.15   59.24

cell     a 11.4477  b 11.4477  c 11.4477 A
         alpha 90.000  beta 90.000  gamma 90.000 deg
volume   1500.219 A^3
mass     1296.260 g/mol
density  1.4348 g/cm^3

energy   -512.500000 eV, -4.927885 eV/atom
         -0.250000 eV relative to frame 0
fmax     0.3464 eV/A
frms     0.3464 eV/A
pressure -2.3333 GPa
stress   xx 2.0000  yy 2.0000  zz 3.0000  yz 0.2500  xz -0.5000  xy 0.7500 GPa (Voigt, ASE sign)
```
