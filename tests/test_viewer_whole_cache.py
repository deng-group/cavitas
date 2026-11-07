"""Whole-frame packing caches cannot cross runs or outlive their owning stream."""

from __future__ import annotations

import gc
import weakref

import numpy as np
import pytest
from pymatgen.core import Lattice

from cavitas.studio import stream_whole, streams
from cavitas.studio.streams import BLOCK, FrameStream


@pytest.fixture(params=["dense-triclinic", "disordered"])
def make_stream(request):
    lattice = Lattice.from_parameters(18, 20, 22, 80, 95, 105)
    if request.param == "dense-triclinic":
        fractions = np.indices((2, 2, 2)).reshape(3, -1).T * 0.08 + 0.3
    else:
        fractions = np.random.default_rng(27).uniform(0.1, 0.9, (8, 3))
    reference = lattice.get_cartesian_coords(fractions)

    def make(offset=0.0, reverse=False):
        first = reference + offset
        coordinates = first + np.arange(BLOCK * 3)[:, None, None] * np.array([0.003, -0.002, 0.001])
        stream = FrameStream(lattice, coordinates, first, ())
        if reverse:
            stream.group_sites = [np.arange(stream.sites - 1, -1, -1)]
        return stream

    return make


def test_equal_size_runs_keep_their_own_layout_and_boxes_when_object_ids_repeat(make_stream, monkeypatch):
    # Model an address reused after a run is discarded, without relying on allocator timing.
    monkeypatch.setattr(stream_whole, "id", lambda _stream: 1, raising=False)
    first = make_stream()
    before = stream_whole.boxes_piece(first, 0)
    stream_whole.whole_frame(first, 5)
    second = make_stream(offset=1.0, reverse=True)
    order = np.concatenate(second.group_sites)
    meta = stream_whole.block_meta(second, 0)
    body = stream_whole.whole_frame(second, 5)
    integers = np.frombuffer(body, "<u2", second.sites * 3, 16).reshape(-1, 3)
    tile = second.tile_of[order]
    decoded = meta[tile, :3] + integers * (meta[tile, 4:7].astype(float) / 65535)
    error = meta[:, 4:7].max() / 65535 / 2 + 1e-6
    np.testing.assert_allclose(decoded, second.placed(5)[order], atol=error, rtol=0)
    assert stream_whole.boxes_piece(second, 0) != before
    assert stream_whole.boxes_piece(first, 0) == before


def test_discarding_a_stream_releases_its_cached_packing_arrays(make_stream):
    stream = make_stream()
    layout = stream_whole._layout(stream)
    meta = stream_whole.block_meta(stream, 0)
    references = [weakref.ref(array) for array in (*layout, meta)]
    del layout, meta, stream
    gc.collect()
    assert all(reference() is None for reference in references)


def test_block_boxes_evict_least_recently_used_and_rebuild_identically(make_stream, monkeypatch):
    stream = make_stream()
    calls = []
    placed = stream.placed

    def counted(frame):
        calls.append(frame)
        return placed(frame)

    monkeypatch.setattr(stream, "placed", counted)
    monkeypatch.setattr(streams, "EXTENT_BYTES", stream.tiles * 32 * 2)
    original = stream_whole.boxes_piece(stream, 0)
    stream_whole.boxes_piece(stream, 1)
    calls.clear()
    assert stream_whole.boxes_piece(stream, 0) == original
    assert calls == []
    original_two = stream_whole.boxes_piece(stream, 2)
    calls.clear()
    assert stream_whole.boxes_piece(stream, 0) == original
    assert calls == []  # Reading block zero refreshed it; block one was evicted.
    stream_whole.boxes_piece(stream, 1)
    assert calls == list(range(BLOCK, BLOCK * 2))
    calls.clear()
    rebuilt = stream_whole.boxes_piece(stream, 2)
    assert calls == list(range(BLOCK * 2, BLOCK * 3))
    assert rebuilt == original_two
    assert stream._whole_cache.bytes <= streams.EXTENT_BYTES


def test_a_block_larger_than_the_cache_bound_is_returned_without_retention(make_stream, monkeypatch):
    stream = make_stream()
    monkeypatch.setattr(streams, "EXTENT_BYTES", stream.tiles * 32 - 1)
    original = stream_whole.boxes_piece(stream, 0)
    assert stream._whole_cache.bytes == 0
    assert not stream._whole_cache.boxes
    assert stream_whole.boxes_piece(stream, 0) == original
