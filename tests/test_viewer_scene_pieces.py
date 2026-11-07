"""A large scene's columns as binary pages beside the page: the same values, served by token, and only where fetched."""

from __future__ import annotations

import gzip
import json

import numpy as np
import pytest

from cavitas.studio import stream_serving
from cavitas.studio.codec_blocks import PAGE_FROM_BYTES, ScenePieces, _unplaned, _values
from cavitas.studio.document_codec import PACK_FROM_SITES, packed, unpacked

pytestmark = pytest.mark.heavy


def _document(count: int) -> dict:
    rng = np.random.default_rng(11)
    sites = [
        {"symbol": "Al" if at % 3 else "O", "cartesian": rng.uniform(-50, 50, 3).tolist(), "fractional": rng.random(3).tolist()}
        for at in range(count)
    ]
    bonds = [{"start": at, "end": at + 1, "length": 1.5, "strain": float(rng.normal()), "order": 1} for at in range(count - 1)]
    crossing = [{"start": at, "end": at + 2, "length": 1.75, "strain": 0.5, "image": [1, 0, -1]} for at in range(0, 40, 4)]
    return {"version": 10, "title": "t", "sites": sites, "bonds": bonds, "crossBonds": crossing, "guestIndices": []}


def _blocks(value, path=()):
    if isinstance(value, dict):
        if "dtype" in value:
            yield path, value
        else:
            for key, inner in value.items():
                yield from _blocks(inner, (*path, key))


def test_a_fetching_page_names_its_large_blocks_and_serves_the_same_values_by_token():
    document = _document(PACK_FROM_SITES + 5)
    whole = packed(document, display=True)
    pieces = ScenePieces()
    fetched = packed(document, display=True, pieces=pieces)
    stream_serving.register_scene(pieces)
    named = dict(_blocks(fetched))
    assert {path for path, block in named.items() if "piece" in block} == {
        ("sites", "cartesian"), ("sites", "fractional"), ("bonds", "ends"),
    }
    for path, block in _blocks(whole):
        shape = tuple(block["shape"])
        held = named[path]
        if "piece" not in held:
            assert held == block
            assert np.asarray(_values(block, shape)).nbytes < PAGE_FROM_BYTES
            continue
        assert {key: held[key] for key in ("dtype", "shape")} == {key: block[key] for key in ("dtype", "shape")}
        width = np.dtype(np.asarray(_values(block, shape)).dtype).itemsize
        pages = []
        for page in range(pieces.pages(held["piece"])):
            status, body = stream_serving.answer(f"frames/{pieces.token}/scene/{held['piece']}/{page}")
            assert status == 200
            pages.append(_unplaned(gzip.decompress(body), width) if held.get("planes") else gzip.decompress(body))
        assert b"".join(pages) == _values(block, shape).tobytes()
    assert stream_serving.answer(f"frames/{pieces.token}/scene/9/0")[0] == 404
    assert stream_serving.answer(f"frames/{pieces.token}/scene/0/1")[0] == 404
    assert stream_serving.answer("frames/nobody/scene/0/0")[0] == 404
    assert pieces.record(["frames"])["bytes"] == sum(block.nbytes for block in pieces.blocks)


def test_a_page_carries_its_cross_bonds_as_columns_and_a_scene_file_as_records():
    document = _document(PACK_FROM_SITES)
    shown = packed(document, display=True)
    assert shown["crossBonds"]["columns"] == 1 and shown["crossBonds"]["image"]["dtype"] == "i32"
    back = unpacked(json.loads(json.dumps(shown)))["crossBonds"]
    assert [(bond["start"], bond["end"], bond["image"]) for bond in back] == [
        (bond["start"], bond["end"], bond["image"]) for bond in document["crossBonds"]
    ]
    assert "order" not in back[0]
    assert packed(document)["crossBonds"] == document["crossBonds"]


def test_a_page_carries_its_metal_sites_as_one_column():
    document = {**_document(PACK_FROM_SITES), "metalSites": list(range(1, PACK_FROM_SITES, 3))}
    shown = packed(document, display=True)
    assert shown["metalSites"]["dtype"] == "u32"
    assert unpacked(json.loads(json.dumps(shown)))["metalSites"] == document["metalSites"]
    assert packed(document)["metalSites"] == document["metalSites"]


def test_only_a_page_that_fetches_leaves_its_columns_out():
    from cavitas.studio.web import View, scene_page

    small = View._from_document({**_document(50), "crossBonds": []})
    assert "\"pieces\":{" not in small._fetching_page(urls=["frames"])
    large = View._from_document(_document(PACK_FROM_SITES + 5))
    page = large._fetching_page(urls=["frames"])
    assert '"pieces":{"token":' in page and len(page) < len(scene_page(large.document)) - 200_000
    assert large._fetching_page(urls=["frames"]).count('"piece":') == page.count('"piece":')
    assert '"pieces":{' not in large.page_html()
