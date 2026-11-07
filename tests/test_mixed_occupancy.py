import os
from pathlib import Path

import pytest
from pymatgen.core import Lattice, Structure

import cavitas


MIXED = Path(os.environ.get("CAVITAS_MIXED_CIF", "/nonexistent/CoNi-mixed-occupancy.cif"))
ORDERED = MIXED.with_name("CoNi-ordered-Co1Ni2.cif")


def test_shared_site_is_one_site_with_both_occupancies():
    structure = Structure(Lattice.cubic(10), [{"Co": 0.5, "Ni": 0.5}], [[0, 0, 0]])
    document = cavitas.View(structure, cavities=False).document
    assert len(document["sites"]) == 1
    assert document["mixedSites"]["0"] == [
        {"symbol": "Co", "fraction": 0.5}, {"symbol": "Ni", "fraction": 0.5}
    ]


@pytest.mark.skipif(not MIXED.is_file(), reason="the local CoNi CIF is absent")
def test_mixed_site_keeps_both_species_and_one_position():
    structure = Structure.from_file(MIXED)
    document = cavitas.View(structure, cavities=False).document
    mixed = document["mixedSites"]
    assert len(document["sites"]) == 360
    assert len(mixed) == 24
    assert all(document["sites"][int(index)]["symbol"] == "Co" for index in mixed)
    assert all(occupancy == [
        {"symbol": "Co", "fraction": 0.5}, {"symbol": "Ni", "fraction": 0.5}
    ] for occupancy in mixed.values())


def test_ordered_site_keeps_its_old_document_shape():
    structure = Structure(Lattice.cubic(10), ["Co"], [[0, 0, 0]])
    document = cavitas.View(structure, cavities=False).document
    (site,) = document["sites"]
    assert site == {"symbol": "Co", "cartesian": [0.0, 0.0, 0.0], "fractional": [0.0, 0.0, 0.0]}
    assert "mixedSites" not in document


@pytest.mark.skipif(not ORDERED.is_file(), reason="the local ordered CoNi CIF is absent")
def test_ordered_sibling_has_no_mixed_drawing_data():
    document = cavitas.View(Structure.from_file(ORDERED), cavities=False).document
    assert len(document["sites"]) == 360
    assert "mixedSites" not in document


def test_single_partially_occupied_species_keeps_the_vacant_share():
    structure = Structure(Lattice.cubic(10), [{"Co": 0.7}], [[0, 0, 0]])
    document = cavitas.View(structure, cavities=False).document
    assert document["mixedSites"] == {"0": [{"symbol": "Co", "fraction": 0.7}]}
