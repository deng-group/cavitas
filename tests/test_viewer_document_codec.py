"""A large scene document's columns: exact both ways, and refused when malformed."""

from __future__ import annotations

import base64
import json
import math
from pathlib import Path

import numpy as np
import pytest

from cavitas.studio.document_codec import (
    CHUNK_ROWS,
    PACK_FROM_SITES,
    packed,
    packed_selection,
    unpacked,
    unpacked_selection,
)

pytestmark = pytest.mark.heavy


def _document(count: int) -> dict:
    rng = np.random.default_rng(7)
    symbols = ["Al", "O", "C", "H"]
    sites = [
        {
            "symbol": symbols[at % 4],
            "cartesian": [float(value) for value in rng.uniform(-50, 50, 3)],
            "fractional": [-0.0, 5e-324, float(rng.random())],
        }
        for at in range(count)
    ]
    bonds = [
        {"start": at, "end": at + 1, "length": 0.1 + 0.2, "strain": float(rng.normal()), **({"order": 2} if at % 3 else {})}
        for at in range(count - 1)
    ]
    boxes = rng.uniform(-50, 50, (4, count, 3))
    boxes[0, 0] = [-0.0, 5e-324, 1e300]
    context = {
        "id": "run",
        "index": 0,
        "tracks": rng.permutation(count).tolist(),
        **{key: box.tolist() for key, box in zip(("fractionalLow", "fractionalHigh", "low", "high"), boxes)},
        "units": [[1, 2]],
        "required": [{"site": 1, "image": [0, 0, 1]}],
    }
    return {
        "version": 10,
        "title": "t",
        "sites": sites,
        "bonds": bonds,
        "guestIndices": [1, 2],
        "periodicContext": context,
        "polyhedra": _polyhedra(count, rng),
    }


def _polyhedra(sites: int, rng: np.random.Generator) -> list[dict]:
    """A solid on every fifth site, four to six corners each, some across a cell face."""
    solids = []
    for site in range(0, sites, 5):
        corners = int(rng.integers(4, 7))
        vertices = rng.uniform(-50, 50, (corners, 3))
        if site == 0:
            vertices[0] = [-0.0, 5e-324, 1e300]
        solids.append(
            {
                "site": site,
                "symbol": "Al" if site % 2 else "Si",
                "vertices": vertices.tolist(),
                "corners": [[int(rng.integers(sites)), *rng.integers(-1, 2, 3).tolist()] for _ in range(corners)],
                "faces": rng.integers(0, corners, (2 * corners - 4, 3)).tolist(),
                "rule": "contacts" if site % 3 else "nearest",
                "bonded": corners - site % 2,
                "declined": site % 2,
            }
        )
    return solids


def test_a_large_document_comes_back_exactly_after_packing():
    document = _document(PACK_FROM_SITES + CHUNK_ROWS + 5)
    sent = json.loads(json.dumps(packed(document)))
    assert sent["sites"]["columns"] == 1
    assert sent["periodicContext"]["columns"] == 1
    assert sent["periodicContext"]["units"] == document["periodicContext"]["units"]
    assert sent["polyhedra"]["columns"] == 1 and len(sent["polyhedra"]["vertices"]["chunks"]) > 1
    assert len(sent["sites"]["cartesian"]["chunks"]) == math.ceil(len(document["sites"]) / CHUNK_ROWS)
    assert json.dumps(unpacked(sent)) == json.dumps(document)


def test_a_first_frame_equal_to_the_sites_travels_as_their_name():
    document = _document(PACK_FROM_SITES)
    cartesian = np.array([site["cartesian"] for site in document["sites"]], "<f4")
    first = base64.b64encode(cartesian.tobytes()).decode("ascii")
    document["frames"] = {"count": 2, "sites": len(cartesian), "positions": first, "stream": {"block": 64}}
    sent = json.loads(json.dumps(packed(document)))
    assert sent["frames"]["positions"] == {"same": "sites.cartesian"}
    assert unpacked(sent)["frames"]["positions"] == first
    cartesian[3, 1] = np.nextafter(cartesian[3, 1], np.float32(np.inf))
    document["frames"]["positions"] = base64.b64encode(cartesian.tobytes()).decode("ascii")
    assert packed(document)["frames"]["positions"] == document["frames"]["positions"]


def test_a_column_written_before_byte_planes_reads_as_the_same_values():
    document = _document(PACK_FROM_SITES + 3)
    sent = json.loads(json.dumps(packed(document)))
    block = sent["sites"]["cartesian"]
    assert block["planes"] is True
    together = [np.frombuffer(base64.b64decode(chunk), np.uint8).reshape(8, -1).T.tobytes() for chunk in block["chunks"]]
    sent["sites"]["cartesian"] = {"dtype": "f64", "shape": block["shape"], "chunks": [base64.b64encode(raw).decode() for raw in together]}
    assert json.dumps(unpacked(sent)["sites"]) == json.dumps(document["sites"])


def test_a_page_document_travels_in_f32_and_keeps_every_atom_in_its_cell():
    document = _document(PACK_FROM_SITES)
    document["sites"][5]["fractional"] = [0.99999999999, -1e-12, 2.9999999999]
    sent = json.loads(json.dumps(packed(document, display=True)))
    assert {sent["sites"][key]["dtype"] for key in ("cartesian", "fractional")} == {"f32"}
    assert {sent["bonds"][key]["dtype"] for key in ("length", "strain")} == {"f32"}
    back = unpacked(sent)
    shown = np.array([site["fractional"] for site in back["sites"]])
    exact = np.array([site["fractional"] for site in document["sites"]])
    assert np.array_equal(np.floor(shown), np.floor(exact))
    assert np.allclose(shown, exact, rtol=1e-7, atol=1e-7)
    cartesian = np.array([site["cartesian"] for site in document["sites"]])
    assert np.array_equal(np.array([site["cartesian"] for site in back["sites"]]), cartesian.astype(np.float32))
    assert json.dumps(unpacked(json.loads(json.dumps(packed(document))))) == json.dumps(document)


def test_a_small_document_is_left_as_records():
    document = _document(PACK_FROM_SITES - 1)
    assert packed(document) is document
    assert unpacked(document) == document


def test_a_selection_packs_every_member_and_keeps_its_gaps():
    large = _document(PACK_FROM_SITES)
    selection = {"documents": [large, None], "rows": []}
    sent = json.loads(json.dumps(packed_selection(selection)))
    assert sent["documents"][1] is None
    assert json.dumps(unpacked_selection(sent)["documents"][0]) == json.dumps(large)


@pytest.mark.parametrize(
    "spoil, message",
    [
        (lambda context: context["low"].update(shape=[1, 3]), "shaped"),
        (lambda context: context["high"]["chunks"].pop(), "holds"),
        (lambda context: context.update(count=1), "covers 1 sites"),
        (lambda context: context["tracks"].update(dtype="f64"), "holds"),
    ],
)
def test_a_malformed_context_column_is_refused_by_name(spoil, message):
    sent = json.loads(json.dumps(packed(_document(PACK_FROM_SITES))))
    spoil(sent["periodicContext"])
    with pytest.raises(ValueError, match=message):
        unpacked(sent)


def test_a_high_box_equal_to_its_low_box_travels_as_its_name():
    document = _document(PACK_FROM_SITES)
    context = document["periodicContext"]
    context["high"] = [list(point) for point in context["low"]]
    context["fractionalHigh"][0] = [0.0, 5e-324, 1e300]
    context["fractionalLow"][0] = [-0.0, 5e-324, 1e300]
    sent = json.loads(json.dumps(packed(document)))["periodicContext"]
    assert sent["high"] == "low"
    # -0 and 0 differ in their bits, so a box that differs only there still travels whole.
    assert isinstance(sent["fractionalHigh"], dict)
    assert unpacked(json.loads(json.dumps(packed(document)))) == document


def test_a_box_that_is_a_column_but_for_a_few_rows_travels_as_its_name_and_those_rows():
    document = _document(PACK_FROM_SITES)
    sites, context = document["sites"], document["periodicContext"]
    context["low"] = [list(site["cartesian"]) for site in sites]
    context["low"][3] = [1.0, 2.0, 3.0]
    context["low"][7] = [-0.0, 0.0, 5e-324]
    context["high"] = [list(point) for point in context["low"]]
    context["high"][9] = [4.0, 5.0, 6.0]
    context["fractionalLow"] = [list(site["fractional"]) for site in sites]
    context["fractionalHigh"] = [list(point) for point in context["fractionalLow"]]
    sent = json.loads(json.dumps(packed(document)))["periodicContext"]
    assert sent["low"]["same"] == "sites.cartesian" and sent["low"]["rows"]["shape"] == [2]
    assert sent["high"]["same"] == "low" and sent["high"]["rows"]["shape"] == [1]
    assert sent["fractionalLow"] == "sites.fractional" and sent["fractionalHigh"] == "fractionalLow"
    back = unpacked(json.loads(json.dumps(packed(document))))
    assert json.dumps(back) == json.dumps(document)


def test_a_twin_naming_another_box_is_refused():
    document = _document(PACK_FROM_SITES)
    document["periodicContext"]["high"] = [list(point) for point in document["periodicContext"]["low"]]
    sent = json.loads(json.dumps(packed(document)))
    sent["periodicContext"]["high"] = "fractionalLow"
    with pytest.raises(ValueError, match="names"):
        unpacked(sent)


def test_a_context_tracking_a_missing_site_is_refused():
    document = _document(PACK_FROM_SITES)
    document["periodicContext"]["tracks"][0] = PACK_FROM_SITES
    with pytest.raises(ValueError, match="tracks a site"):
        packed(document)


@pytest.mark.parametrize(
    "spoil, message",
    [
        (lambda sites: sites["cartesian"].update(shape=[1, 3]), "shaped"),
        (lambda sites: sites.update(symbols=["Al"]), "symbol"),
        (lambda sites: sites["fractional"].update(dtype="f16"), "f16"),
        (lambda sites: sites["cartesian"]["chunks"].pop(), "holds"),
    ],
)
def test_a_malformed_column_is_refused_by_name(spoil, message):
    sent = json.loads(json.dumps(packed(_document(PACK_FROM_SITES))))
    spoil(sent["sites"])
    with pytest.raises(ValueError, match=message):
        unpacked(sent)


def test_a_bond_to_a_missing_site_is_refused():
    document = _document(PACK_FROM_SITES)
    document["bonds"][0]["end"] = PACK_FROM_SITES
    with pytest.raises(ValueError, match="site"):
        packed(document)


def test_a_large_scene_is_written_packed_and_reads_back_as_records(tmp_path):
    from cavitas.studio.web import View, _read_view

    document = _document(PACK_FROM_SITES)
    written = View._from_document(document).write(tmp_path / "scene")
    on_disk = json.loads(written.read_text(encoding="utf-8"))["document"]
    assert on_disk["sites"]["columns"] == 1
    assert json.dumps(_read_view(written).document) == json.dumps(document)


def test_a_large_scene_page_carries_its_columns():
    from cavitas.studio.web import scene_page

    page = scene_page(_document(PACK_FROM_SITES))
    assert '"sites":{"columns":1' in page
    assert '"symbol":"Al"' not in page


def test_polyhedra_written_before_corners_and_rules_come_back_without_them():
    document = _document(PACK_FROM_SITES)
    for solid in document["polyhedra"]:
        for key in ("corners", "rule", "bonded", "declined"):
            del solid[key]
    sent = json.loads(json.dumps(packed(document)))["polyhedra"]
    assert not {"corners", "rules", "ruleOf", "bonded", "declined"} & set(sent)
    assert json.dumps(unpacked(json.loads(json.dumps(packed(document))))) == json.dumps(document)


@pytest.mark.parametrize(
    "spoil",
    [
        lambda solids: solids[3].pop("corners"),
        lambda solids: solids[3].update(note="kept"),
        lambda solids: solids[3]["faces"].append([0, 1]),
        lambda solids: solids[3]["faces"].append([0, 1, 9]),
        lambda solids: solids[3].update(bonded=1.5),
    ],
)
def test_polyhedra_the_columns_cannot_say_stay_records(spoil):
    document = _document(PACK_FROM_SITES)
    spoil(document["polyhedra"])
    sent = json.loads(json.dumps(packed(document)))
    assert sent["sites"]["columns"] == 1
    assert sent["polyhedra"] == document["polyhedra"]
    assert unpacked(sent)["polyhedra"] == document["polyhedra"]


def test_a_polyhedron_on_a_missing_site_is_refused():
    document = _document(PACK_FROM_SITES)
    document["polyhedra"][2]["corners"][1][0] = PACK_FROM_SITES
    with pytest.raises(ValueError, match="corner stands on a site"):
        packed(document)


@pytest.mark.parametrize(
    "spoil, message",
    [
        (lambda solids: solids["vertexStart"].update(shape=[3]), "vertexStart: a packed column is shaped"),
        (lambda solids: solids["faces"]["chunks"].pop(), "faces: a packed column holds"),
        (lambda solids: solids["vertices"].update(dtype="u32"), "vertices column is not f64 or f32"),
        (lambda solids: solids.update(symbols=["Al"]), "symbolOf names past the 1 symbols"),
        (lambda solids: solids.update(corners="none"), "corners is not a column"),
        (lambda solids: solids.update(count=solids["count"] - 1), "site: a packed column is shaped"),
    ],
)
def test_a_malformed_polyhedra_column_is_refused_by_name(spoil, message):
    sent = json.loads(json.dumps(packed(_document(PACK_FROM_SITES))))
    spoil(sent["polyhedra"])
    with pytest.raises(ValueError, match=message):
        unpacked(sent)


def test_polyhedra_offsets_that_go_back_or_faces_past_a_solid_are_refused():
    from cavitas.studio.document_codec import _block

    sent = json.loads(json.dumps(packed(_document(PACK_FROM_SITES))))
    solids = sent["polyhedra"]
    starts = list(range(solids["count"] + 1))
    starts[2] = 0
    solids["faceStart"] = _block(starts, "u32", (len(starts),))
    with pytest.raises(ValueError, match="faceStart does not start at 0 and only grow"):
        unpacked(sent)
    solids = json.loads(json.dumps(packed(_document(PACK_FROM_SITES))))
    faces = solids["polyhedra"]["faces"]
    faces["chunks"][0] = base64.b64encode(b"\xff" + base64.b64decode(faces["chunks"][0])[1:]).decode()
    with pytest.raises(ValueError, match="face names a vertex the solid does not have"):
        unpacked(solids)


POLYHEDRA_FIXTURE = Path(__file__).resolve().parents[1] / "web" / "scripts" / "polyhedra.fixture.json"


def _polyhedra_scene() -> dict:
    """The aluminium framework's cell with its octahedra drawn, as records and packed whatever its size."""
    from pymatgen.core import Structure

    from cavitas.studio import document_codec
    from cavitas.studio.document import build_scene_document

    records = build_scene_document(Structure.from_file(Path(__file__).parent / "data" / "Al_0co2_empty.cif"))
    records["style"] = {"showPolyhedra": True, "polyhedraOpacity": 0.8}
    records = json.loads(json.dumps(records))
    floor, document_codec.PACK_FROM_SITES = document_codec.PACK_FROM_SITES, 0
    try:
        twin = json.loads(json.dumps(packed(records)))
    finally:
        document_codec.PACK_FROM_SITES = floor
    return {"records": records, "packed": twin}


def test_the_page_draws_polyhedra_from_a_fixture_python_still_packs_the_same_way():
    """``web/scripts/polyhedra.test.mjs`` draws both forms; regenerate with ``python tests/test_viewer_document_codec.py``."""
    fixture = json.loads(POLYHEDRA_FIXTURE.read_text(encoding="utf-8"))
    assert fixture["packed"]["polyhedra"]["columns"] == 1 and fixture["packed"]["polyhedra"]["count"] > 1
    assert unpacked(fixture["packed"]) == fixture["records"]
    assert _polyhedra_scene()["packed"]["polyhedra"] == fixture["packed"]["polyhedra"]


if __name__ == "__main__":
    POLYHEDRA_FIXTURE.write_text(json.dumps(_polyhedra_scene()), encoding="utf-8")


def test_a_page_carries_polyhedron_vertices_as_f32_and_a_scene_file_as_f64():
    document = _document(PACK_FROM_SITES)
    shown = json.loads(json.dumps(packed(document, display=True)))
    assert shown["polyhedra"]["vertices"]["dtype"] == "f32"
    exact = [point for solid in document["polyhedra"] for point in solid["vertices"]]
    read = [point for solid in unpacked(shown)["polyhedra"] for point in solid["vertices"]]
    assert np.asarray(read).tobytes() == np.asarray(exact, np.float32).astype(np.float64).tobytes()
    assert json.loads(json.dumps(packed(document)))["polyhedra"]["vertices"]["dtype"] == "f64"
