"""A window through ALF, recorded once for the page's own checks of what it draws.

``web/scripts/cut.test.ts`` reads ``web/scripts/cut.fixture.json``: the scene
document of the empty ALF framework and five lattice windows — anchored on a
formate C, on that C and its H, on a point, the set again slid by an offset,
and a point whose faces graze formates — each with what
``ase.build.cut(atoms, origo=corner)`` keeps, and the images
``cavitas/studio/box.py`` places each site in with the tolerance, as
symbols and fractional positions in the original cell. The page draws exactly
those atoms with tolerance 0, every atom once. This file asserts the
recording is still what Python produces. Regenerate it with
``python tests/test_viewer_cut_fixture.py`` after any change to the document or
to the anchor.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Structure

from ase.build import cut
from pymatgen.io.ase import AseAtomsAdaptor

from cavitas import View
from cavitas.studio.box import placement
from cavitas.studio.cell_origin import resolved_window

pytestmark = pytest.mark.heavy

DATA = Path(__file__).resolve().parent / "data"
FIXTURE = Path(__file__).resolve().parents[1] / "web" / "scripts" / "cut.fixture.json"
FORMATE_C = (0.5, 0.761, 0.741)


def _recording() -> dict:
    framework = Structure.from_file(DATA / "Al_0co2_empty.cif")
    document = View(framework).document
    offsets = framework.frac_coords - np.asarray(FORMATE_C)
    carbon = int(np.argmin(np.linalg.norm((offsets - np.round(offsets)) @ framework.lattice.matrix, axis=1)))
    hydrogen = next(index for index, site in enumerate(framework)
                    if site.specie.symbol == "H" and framework.get_distance(carbon, index) < 1.2)
    windows = [
        ("atom", {"origo": carbon}),
        ("set", {"origo": [carbon, hydrogen]}),
        ("point", {"origo": (0.1, 0.37, 0.62)}),
        ("offset", {"origo": [carbon, hydrogen], "offset": (0.13, -0.21, 0.05)}),
        ("face", {"origo": (-0.234, -0.052, 0.0)}),
    ]
    cuts = []
    for name, asked in windows:
        window = resolved_window(asked, framework)
        corner = np.asarray(window["origin"]) + np.asarray(window["offset"])
        sliced = cut(AseAtomsAdaptor.get_atoms(framework), origo=tuple(corner))
        cuts.append({
            "name": name, "window": window,
            # The images Python's copy of the page's rule places each site in
            # (`cavitas/studio/box.py`), tolerance included: the page must agree.
            "placed": placement(document, window, np.asarray([site["cartesian"] for site in document["sites"]])).tolist(),
            "ase": sorted([symbol, *(np.round(position + corner, 6) + 0.0).tolist()]
                          for symbol, position in zip(sliced.get_chemical_symbols(), sliced.get_scaled_positions(wrap=False))),
        })
    return {"document": document, "cuts": cuts}


def test_the_recorded_cuts_are_what_python_resolves() -> None:
    recorded = json.loads(FIXTURE.read_text(encoding="utf-8"))
    fresh = json.loads(json.dumps(_recording()))
    assert recorded["cuts"] == fresh["cuts"]
    assert [site["fractional"] for site in recorded["document"]["sites"]] == [
        site["fractional"] for site in fresh["document"]["sites"]
    ]
    assert recorded["document"]["bonds"] == fresh["document"]["bonds"]
    assert recorded["document"]["crossBonds"] == fresh["document"]["crossBonds"]


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(_recording(), separators=(",", ":")), encoding="utf-8")
    print(f"wrote {FIXTURE}")
