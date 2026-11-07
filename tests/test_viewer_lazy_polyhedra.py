"""A large scene's polyhedra solved when first read, and a live page sent none until it asks for them.

`spec/rendering/scene-document.md` (deferred polyhedra) and `spec/desktop/launch.md`: the document defers its hulls,
anything written or copied carries them whole, and a live page told ``polyhedraBuilt: false`` asks the kernel for
``polyhedra.json``, the document's packed block with its large columns as pages under the scene's token.
"""

from __future__ import annotations

import base64
import gzip
import json
import threading
import time
from pathlib import Path

import numpy as np
import pytest

from cavitas.studio import document as scene_document
from cavitas.studio import polyhedra as polyhedra_module
from cavitas.studio import stream_serving
from cavitas.studio.bundle import scene_page
from cavitas.studio.codec_blocks import ScenePieces, _is_block, _values
from cavitas.studio.codec_polyhedra import unpack_polyhedra
from cavitas.studio.document_codec import PACK_FROM_SITES, packed, polyhedra_reply
from cavitas.studio.records import DeferredPolyhedra, PolyhedronRecords

pytestmark = pytest.mark.heavy

DATA = Path(__file__).parent / "data"


@pytest.fixture(scope="module")
def structure():
    from pymatgen.core import Structure

    from cavitas.site_arrays import ArrayStructure

    cell = Structure.from_file(DATA / "Al_0co2_empty.cif") * (5, 5, 5)
    moved = cell.cart_coords + np.random.default_rng(3).normal(0, 0.05, cell.cart_coords.shape)
    built = ArrayStructure.of(cell.lattice, [site.specie.symbol for site in cell], moved)
    assert len(built) >= PACK_FROM_SITES
    return built


def _lazy(structure):
    return scene_document.build_scene_document(structure)


def _eager(structure, monkeypatch):
    """The document as it was built before the hulls were deferred: solved at once."""
    monkeypatch.setattr(scene_document, "_parts_ask_for_polyhedra", lambda parts: True)
    document = scene_document.build_scene_document(structure)
    monkeypatch.undo()
    assert isinstance(document["polyhedra"], PolyhedronRecords)
    return document


def _text(document) -> str:
    return json.dumps(document, separators=(",", ":"), sort_keys=True)


def _fetched(block, token: str):
    """``block`` with every column named as a piece read back through the served route, as the page reads it."""
    if isinstance(block, dict) and _is_block(block) and "piece" in block:
        pages, at = [], 0
        while True:
            status, body = stream_serving.answer(f"frames/{token}/scene/{block['piece']}/{at}")
            if status != 200:
                break
            pages.append(base64.b64encode(gzip.decompress(body)).decode("ascii"))
            at += 1
        return {key: value for key, value in block.items() if key != "piece"} | {"chunks": pages}
    if isinstance(block, dict):
        return {key: _fetched(value, token) for key, value in block.items()}
    return block


def _columns(block) -> dict:
    """Each column of a packed polyhedra block as its values' bytes, and every other field as it is."""
    return {
        key: (value["dtype"], _values(value, tuple(value["shape"])).tobytes()) if _is_block(value) else value
        for key, value in block.items()
    }


def test_a_large_document_holds_its_polyhedra_unsolved_until_read(structure):
    document = _lazy(structure)
    polyhedra = document["polyhedra"]
    assert isinstance(polyhedra, DeferredPolyhedra) and not polyhedra.built
    assert len(polyhedra) > 0 and polyhedra.built
    assert isinstance(polyhedra.solids(), PolyhedronRecords)
    assert polyhedra[0]["rule"] == "contacts"


def test_a_part_that_asks_for_polyhedra_has_them_solved_at_open(structure):
    document = scene_document.build_scene_document(structure, parts={"metal": {"sites": [0], "polyhedra_color": "#4f9dde"}})
    assert isinstance(document["polyhedra"], PolyhedronRecords)


def test_a_live_page_is_sent_no_polyhedra_and_told_they_are_not_built(structure):
    document = _lazy(structure)
    pieces = ScenePieces()
    shown = packed(document, display=True, pieces=pieces, defer_polyhedra=True)
    assert shown["polyhedra"] == [] and shown["polyhedraBuilt"] is False
    assert not document["polyhedra"].built
    assert pieces.deferred_polyhedra is not None
    # Sent without pieces to answer from, the page could never ask: it gets them whole.
    whole = packed(_lazy(structure), display=True, defer_polyhedra=True)
    assert "polyhedraBuilt" not in whole and whole["polyhedra"]["count"] > 0


def test_the_served_reply_is_the_block_an_eager_page_carries(structure, monkeypatch):
    document = _lazy(structure)
    pieces = ScenePieces()
    page = scene_page(document, pieces=pieces, urls=["frames"], defer_polyhedra=True)
    assert '"polyhedraBuilt":false' in page
    stream_serving.register_scene(pieces)
    status, body = stream_serving.answer(f"/somewhere/frames/{pieces.token}/polyhedra.json")
    assert status == 200
    reply = json.loads(gzip.decompress(body))
    assert set(reply) == {"polyhedra", "pieces"}
    assert {key: reply["pieces"][key] for key in ("token", "urls")} == {"token": pieces.token, "urls": ["frames"]}
    block = _fetched(reply["polyhedra"], pieces.token)

    eager = _eager(structure, monkeypatch)
    expected = packed(eager, display=True)["polyhedra"]
    assert _columns(block) == _columns(expected)
    sites = len(eager["sites"])
    assert unpack_polyhedra(block, sites) == unpack_polyhedra(expected, sites)
    # Asked again, the same bytes, and no second build.
    assert stream_serving.answer(f"frames/{pieces.token}/polyhedra.json") == (200, body)


def test_written_and_copied_documents_carry_their_polyhedra_whole_as_before(structure, monkeypatch):
    eager = _eager(structure, monkeypatch)
    lazy = _lazy(structure)
    assert _text(packed(lazy)) == _text(packed(eager))
    assert "polyhedraBuilt" not in _text(packed(lazy))
    # A page that cannot ask, and a page whose columns are fetched but which is not live, are whole too.
    assert _text(packed(_lazy(structure), display=True)) == _text(packed(eager, display=True))
    fetched = packed(_lazy(structure), display=True, pieces=ScenePieces())
    assert "polyhedraBuilt" not in fetched and fetched["polyhedra"]["count"] == len(eager["polyhedra"])
    # Once read, a deferred scene's live page carries them whole as well.
    read = _lazy(structure)
    len(read["polyhedra"])
    again = packed(read, display=True, pieces=ScenePieces(), defer_polyhedra=True)
    assert "polyhedraBuilt" not in again and again["polyhedra"]["count"] == len(eager["polyhedra"])


def test_two_requests_at_once_solve_the_polyhedra_once(structure, monkeypatch):
    solved = []
    solver = "_native_solids" if polyhedra_module.native is not None else "_solids"
    original = getattr(polyhedra_module, solver)

    def slow(*arguments):
        solved.append(threading.current_thread().name)
        time.sleep(0.2)
        return original(*arguments)

    monkeypatch.setattr(polyhedra_module, solver, slow)
    document = _lazy(structure)
    pieces = ScenePieces()
    packed(document, display=True, pieces=pieces, defer_polyhedra=True)
    stream_serving.register_scene(pieces)
    answers = []
    threads = [
        threading.Thread(target=lambda: answers.append(stream_serving.answer(f"frames/{pieces.token}/polyhedra.json")))
        for _ in range(2)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(solved) == 1
    assert [status for status, _ in answers] == [200, 200] and answers[0][1] == answers[1][1]
    assert polyhedra_reply(pieces) == answers[0][1]


def test_polyhedra_json_is_not_found_where_nothing_was_deferred(structure):
    assert stream_serving.answer("frames/nobody/polyhedra.json")[0] == 404
    pieces = ScenePieces()
    packed(_lazy(structure), display=True, pieces=pieces)
    stream_serving.register_scene(pieces)
    assert stream_serving.answer(f"frames/{pieces.token}/polyhedra.json")[0] == 404


def test_a_live_view_defers_and_its_synchronized_copy_does_not(structure, monkeypatch):
    import cavitas
    from cavitas.studio import web

    monkeypatch.setattr(web, "LAZY_LIVE_POLYHEDRA", True)
    view = cavitas.View(structure, cavities=[])
    assert not view.document["polyhedra"].built
    live = view._fetching_page(urls=["frames"], live=True)
    assert '"polyhedraBuilt":false' in live and not view.document["polyhedra"].built
    token = view._pieces[1].token
    assert stream_serving.answer(f"frames/{token}/polyhedra.json")[0] == 200
    assert view.document["polyhedra"].built
    # The synchronized window's page, and the inline page, carry them whole.
    assert '"polyhedraBuilt":false' not in view._fetching_page(urls=["frames"])
    assert '"polyhedraBuilt":false' not in view.page_html()


def test_with_the_switch_off_a_live_view_carries_its_polyhedra_whole(structure, monkeypatch):
    import cavitas
    from cavitas.studio import web

    monkeypatch.setattr(web, "LAZY_LIVE_POLYHEDRA", False)
    view = cavitas.View(structure, cavities=[])
    assert '"polyhedraBuilt":false' not in view._fetching_page(urls=["frames"], live=True)
    assert view.document["polyhedra"].built
