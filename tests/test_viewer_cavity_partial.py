"""Progressive geometry reads cached searches and preserves the final tracker."""
from collections import OrderedDict
from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Structure

import cavitas
from cavitas.studio import cavity_track


@pytest.mark.heavy
def test_prefetched_geometry_arrives_without_repeating_searches(monkeypatch):
    monkeypatch.setattr(cavity_track, "_found", OrderedDict())
    structure = Structure.from_file(Path(__file__).parent / "data/Al_0co2_empty.cif")
    coordinates = np.stack([structure.cart_coords + [0.001 * frame, 0, 0] for frame in range(6)])
    viewer = cavitas.View(cavitas.Trajectory(structure, coordinates, stream=False), cavity_accuracy="low")
    assert viewer.search_request({"id": "reference", "opening": True})["ok"]
    searched = []

    def count_searches(search, structures, guests):
        searched.extend(structures)
        return list(map(search, structures, guests))

    monkeypatch.setattr(cavity_track, "search_frames", count_searches)
    first = viewer.search_request({"prefetch": [0, 3], "opening": True})
    assert first["ok"], first
    first = viewer.search_request({"cachedTrack": 3, "opening": True})
    assert first["ok"], first
    assert len(searched) == 2
    assert first["cavityTrack"]["pending"]
    assert len(first["cavityTrack"]["frames"]) == 3
    assert len(first["cavityTrack"]["regions"]) == 3
    assert len(first["cavityTrack"]["frames"][1]) > 0
    # A preview must not mutate the session's canonical document or frame bytes.
    assert "cavityTrack" not in viewer.document["frames"]
    assert viewer.document["frames"]["count"] == 6
    second = viewer.search_request({"prefetch": [3, 6], "opening": True})
    assert second["ok"], second
    assert len(searched) == 5
    final = viewer.search_request({"track": True, "opening": True})
    assert final["ok"], final
    assert len(searched) == 5
    assert len(final["document"]["frames"]["cavityTrack"]["frames"]) == 6
    assert "pending" not in final["document"]["frames"]["cavityTrack"]
    # An evicted prefix must not be recomputed to make a progress preview.
    cavity_track._found.clear()
    uncached = viewer.search_request({"prefetch": [3, 5], "opening": True})
    assert uncached["ok"], uncached
    uncached = viewer.search_request({"cachedTrack": 5, "opening": True})
    assert uncached["ok"], uncached
    assert uncached["cavityTrack"] is None
    assert len(searched) == 7
