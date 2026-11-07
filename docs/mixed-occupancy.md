# Mixed-occupancy sites

Open a CIF with shared sites as usual:

```python
from pymatgen.core import Structure
import cavitas

structure = Structure.from_file("mixed.cif")
view = cavitas.View(structure, cavities=False)
view.show()
```

A site shared by Co at 0.5 and Ni at 0.5 is one sphere with equal Co and Ni sectors. When occupied fractions total less than one, the remaining sector is white. The same drawing appears in `cavitas.stills(...)` and `page.still(...)`.

The sphere keeps the radius of the most occupied element. Bonds and cavity analysis use that element too; mixed occupancy changes the atom drawing only. An atom legend includes every occupying element, even one present only in a minority sector:

```python
with cavitas.stills(structure, size=(900, 700), theme="light", cavities=False) as page:
    picture = page.still(density=2)
    page.marks(legend={"atoms": {"elements": ["Co", "Ni"]}})
    key = page.still(density=2)
```
