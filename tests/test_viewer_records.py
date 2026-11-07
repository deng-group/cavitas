"""A large scene's records held as columns: the same document, byte for byte, as records give."""

from __future__ import annotations

import json
import warnings
from pathlib import Path

import numpy as np
import pytest

from cavitas.native import native
from cavitas.studio import document as scene_document
from cavitas.studio.document_codec import packed
from cavitas.studio.records import BondRecords, DeferredPolyhedra, PolyhedronRecords, SiteRecords

pytestmark = pytest.mark.heavy

DATA = Path(__file__).parent / "data"


def _jittered_supercell(cells: int, jitter: float):
    from pymatgen.core import Structure

    from cavitas.site_arrays import ArrayStructure

    structure = Structure.from_file(DATA / "Al_0co2_empty.cif") * (cells, cells, cells)
    moved = structure.cart_coords + np.random.default_rng(3).normal(0, jitter, structure.cart_coords.shape)
    return ArrayStructure.of(structure.lattice, [site.specie.symbol for site in structure], moved)


def _built(structure, monkeypatch, *, records: bool) -> tuple[str, list[str]]:
    """The document as a scene file carries it, and what the bond check said about it."""
    if not records:
        monkeypatch.setattr(scene_document, "RECORDS_FROM_SITES", 10**12)
    with warnings.catch_warnings(record=True) as said:
        warnings.simplefilter("always")
        document = scene_document.build_scene_document(structure)
    monkeypatch.undo()
    return json.dumps(packed(document), separators=(",", ":"), sort_keys=True), [str(warning.message) for warning in said]


@pytest.mark.skipif(native is None, reason="the near misses come from cavitas_native")
def test_a_large_document_held_as_columns_is_the_one_records_give(monkeypatch):
    structure = _jittered_supercell(5, 0.15)
    assert len(structure) >= scene_document.RECORDS_FROM_SITES
    document = scene_document.build_scene_document(structure)
    assert isinstance(document["sites"], SiteRecords)
    assert isinstance(document["bonds"], BondRecords) and isinstance(document["crossBonds"], BondRecords)
    assert isinstance(document["polyhedra"], DeferredPolyhedra) and isinstance(document["polyhedra"].solids(), PolyhedronRecords)
    assert document["declined"], "the jitter is meant to leave contacts the rule declined"
    assert _built(structure, monkeypatch, records=True) == _built(structure, monkeypatch, records=False)


def test_a_record_is_read_as_a_record_and_a_copy():
    sites = SiteRecords.of(["O", "Al", "O"], np.arange(9.0).reshape(3, 3), np.zeros((3, 3)))
    assert sites.symbols == ["O", "Al"]
    assert sites[-1] == {"symbol": "O", "cartesian": [6.0, 7.0, 8.0], "fractional": [0.0, 0.0, 0.0]}
    sites[0]["cartesian"][0] = 99.0
    assert sites[0]["cartesian"][0] == 0.0
    assert [site["symbol"] for site in sites[1:]] == ["Al", "O"]
    with pytest.raises(IndexError):
        sites[3]
    bonds = BondRecords([[0, 1]], [1.5], [0.0], [2], [[1, 0, 0]])
    assert list(bonds) == [{"start": 0, "end": 1, "length": 1.5, "strain": 0.0, "order": 2, "image": [1, 0, 0]}]
