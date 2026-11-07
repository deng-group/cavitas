"""The atomic weights the Summary tab weighs a cell with, and that they are ASE's.

The panel says a cell's mass, each element's share of it and the density, and
the browser cannot ask Python for a mass between frames, so the weights ride in
``cavitas/data/atomic-masses.json``, which ``web/src/lib/summary.ts`` imports.
They were written from ``ase.data.atomic_masses``; this holds them there, so a
density on the panel is the one ``atoms.get_masses().sum() / atoms.get_volume()``
says in the notebook.
"""

from __future__ import annotations

import json
from pathlib import Path

from ase.data import atomic_masses, chemical_symbols

import cavitas


def _table() -> dict[str, float]:
    path = Path(cavitas.__file__).parent / "data" / "atomic-masses.json"
    return json.loads(path.read_text(encoding="utf-8"))["masses"]


def test_every_element_ase_weighs_is_in_the_table_at_its_weight():
    table = _table()
    expected = {symbol: float(atomic_masses[number]) for number, symbol in enumerate(chemical_symbols) if number}
    assert table.keys() == expected.keys()
    for symbol, mass in expected.items():
        assert abs(table[symbol] - mass) < 1e-6, symbol
