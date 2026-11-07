"""Saving from the panel: the browser says what it drew, Python writes it."""

from __future__ import annotations

import json
import re
from pathlib import Path
from urllib.request import urlopen, Request

import numpy as np
from pymatgen.core import Lattice, Structure
import pytest

import cavitas
from cavitas import Cavity
from cavitas.studio.panel_export import PANEL_EXPORT_VERSION, _style, panel_scene, run_export
from cavitas.studio.transport import LoopbackTransport
from cavitas.studio.web import View

DATA = Path(__file__).parent / "data"


@pytest.fixture()
def viewer():
    structure = Structure(Lattice.cubic(10.0), ["C", "O"], [[0.4, 0.5, 0.5], [0.6, 0.5, 0.5]])
    cavity = Cavity((0.5, 0.5, 0.5), (5.0, 5.0, 5.0), 2.5, 0, "A1")
    return View(structure, cavities=[cavity])


def _gltf_document(path: Path) -> dict:
    """The JSON chunk of a GLB, read without going back through trimesh."""
    import struct

    data = path.read_bytes()
    length = struct.unpack("<I", data[12:16])[0]
    return json.loads(data[20 : 20 + length])


def _request(viewer, **changes) -> dict:
    document = viewer.document
    cavity = document["cavities"][0]
    request = {
        "version": PANEL_EXPORT_VERSION,
        "id": "request-1",
        "kind": "model",
        "format": "glb",
        "name": "panel-scene",
        "poses": {},
        "scene": {
            "cells": [
                {"index": [0, 0, 0], "offset": [0.0, 0.0, 0.0], "alpha": 1.0, "guestAlpha": 1.0},
                {"index": [1, 0, 0], "offset": [10.0, 0.0, 0.0], "alpha": 0.4, "guestAlpha": 0.4},
            ],
            "markers": [
                {
                    "label": cavity["label"],
                    "color": "#e63946",
                    "center": cavity["cartesian"],
                    "alpha": 0.3,
                    "radius": 2.1,
                }
            ],
            "showUnitCell": True,
            "completeBondsAcrossFaces": False,
            "colors": {"C": "#101010", "O": "#ff0000"},
            "atomRadii": "covalent",
            "guestAtomRadii": "vdw",
            "atomScale": 0.3,
            "guestAtomScale": 0.3,
            "stickRadius": 0.12,
            "guestStickRadius": 0.12,
        },
    }
    return {**request, **changes}


@pytest.mark.heavy
def test_the_scene_python_builds_is_the_one_the_panel_reported(viewer) -> None:
    scene = panel_scene(_request(viewer), viewer.document, viewer.structure, viewer.geometry)

    assert [cell.alpha for cell in scene.cells] == [1.0, 0.4]
    assert scene.show_unit_cell is True
    # The marker is placed where the panel put it, at the opacity it drew it.
    assert scene.markers[0].alpha == 0.3
    assert scene.markers[0].color == "#e63946"
    assert scene.markers[0].cavity.free_radius == 2.1
    assert np.allclose(scene.markers[0].offset, (0.0, 0.0, 0.0))
    # A tag is text in front of a marker; a model never carries one.
    assert scene.markers[0].label is False
    assert scene.style.element_colors == {"C": "#101010", "O": "#ff0000"}
    assert scene.style.atom_scale == 0.3
    assert (scene.style.atom_radii, scene.style.guest_atom_radii) == ("covalent", "vdw")
    # The panel draws whole molecules where they stand, so its single-cell
    # export is not unwrapped the way the notebook viewer's is.
    assert scene.style.unwrap_single_cell is False


def test_panel_scene_keeps_viewer_only_bond_orders() -> None:
    structure = Structure(Lattice.cubic(10.0), ["C", "O"], [[0.4, 0.5, 0.5], [0.6, 0.5, 0.5]])
    cavity = Cavity((0.5, 0.5, 0.5), (5.0, 5.0, 5.0), 2.5, 0, "A1")
    viewer = View(
        structure,
        cavities=(cavity,),
        bonds=[(0, 1, (0, 0, 0))],
        bond_orders=[(0, 1, (0, 0, 0), 2)],
    )
    request = _request(viewer)

    scene = panel_scene(request, viewer.document, viewer.structure, viewer.geometry)

    assert scene.bond_orders == ((0, 1, (0, 0, 0), 2),)


@pytest.mark.heavy
def test_the_model_is_written_in_the_palette_the_panel_drew_with(viewer, tmp_path) -> None:
    viewer.save_directory = tmp_path

    answer = run_export(
        _request(viewer),
        document=viewer.document,
        structure=viewer.structure,
        geometry=viewer.geometry,
        directory=tmp_path,
    )
    document = _gltf_document(tmp_path / "panel-scene.glb")

    assert answer["ok"] and answer["path"] == str(tmp_path / "panel-scene.glb")
    colors = {
        tuple(round(255 * channel) for channel in material["pbrMetallicRoughness"]["baseColorFactor"][:3])
        for material in document["materials"]
    }
    assert {(16, 16, 16), (255, 0, 0)} <= colors


@pytest.mark.heavy
def test_a_structure_request_is_written_by_ase(viewer, tmp_path) -> None:
    from ase.io import read

    answer = run_export(
        _request(viewer, kind="structure", format="xyz"),
        document=viewer.document,
        structure=viewer.structure,
        directory=tmp_path,
    )

    assert answer["ok"]
    assert read(answer["path"]).get_chemical_symbols() == ["C", "O"]


@pytest.mark.heavy
def test_a_request_cannot_write_outside_the_session_directory(viewer, tmp_path) -> None:
    answer = run_export(
        _request(viewer, kind="structure", format="cif", name="../../etc/passwd"),
        document=viewer.document,
        structure=viewer.structure,
        directory=tmp_path,
    )

    assert answer["ok"]
    assert Path(answer["path"]).parent == tmp_path.resolve()
    assert Path(answer["path"]).name == "passwd.cif"


@pytest.mark.heavy
def test_a_request_is_written_in_the_directory_the_save_dialog_named(viewer, tmp_path) -> None:
    """The whole point of the dialog: a folder on this machine, chosen in a browser."""
    chosen = tmp_path / "results"
    chosen.mkdir()

    answer = run_export(
        _request(viewer, kind="structure", format="cif", directory=str(chosen)),
        document=viewer.document,
        structure=viewer.structure,
        directory=tmp_path,
    )

    assert answer["ok"]
    assert Path(answer["path"]) == chosen / "panel-scene.cif"


@pytest.mark.heavy
def test_a_named_directory_has_to_be_one_that_is_already_there(viewer, tmp_path) -> None:
    """A folder is made by the button that says so, so a mistyped path is a mistake."""
    answer = run_export(
        _request(viewer, kind="structure", format="cif", directory=str(tmp_path / "nowhere")),
        document=viewer.document,
        structure=viewer.structure,
        directory=tmp_path,
    )

    assert not answer["ok"]
    assert "not a directory" in answer["error"]


@pytest.mark.heavy
def test_a_name_cannot_carry_a_path_out_of_the_directory_that_was_chosen(viewer, tmp_path) -> None:
    chosen = tmp_path / "results"
    chosen.mkdir()

    answer = run_export(
        _request(viewer, kind="structure", format="cif", name="../passwd", directory=str(chosen)),
        document=viewer.document,
        structure=viewer.structure,
        directory=tmp_path,
    )

    assert answer["ok"]
    assert Path(answer["path"]) == chosen / "passwd.cif"


@pytest.mark.heavy
def test_a_file_the_page_built_is_written_where_the_dialog_left_it(viewer, tmp_path) -> None:
    """A capture and a CIF are made in the browser; only the place is Python's."""
    import base64

    answer = run_export(
        _request(
            viewer,
            kind="file",
            format="png",
            directory=str(tmp_path),
            data=base64.b64encode(b"\x89PNG\r\n\x1a\n").decode("ascii"),
        ),
        document=viewer.document,
        structure=viewer.structure,
        directory=tmp_path,
    )

    assert answer["ok"]
    assert Path(answer["path"]).read_bytes() == b"\x89PNG\r\n\x1a\n"


@pytest.mark.heavy
def test_a_file_that_is_not_readable_base64_is_refused(viewer, tmp_path) -> None:
    answer = run_export(
        _request(viewer, kind="file", format="png", data="not base64 at all"),
        document=viewer.document,
        structure=viewer.structure,
        directory=tmp_path,
    )

    assert not answer["ok"]
    assert "base64" in answer["error"]
    assert list(tmp_path.iterdir()) == []


@pytest.mark.heavy
def test_a_failure_comes_back_as_an_answer_rather_than_an_exception(viewer, tmp_path) -> None:
    """Nothing here has a traceback anyone would see: the panel is the only reader."""
    answers = [
        run_export(
            _request(viewer, kind="structure", format=format_name),
            document=viewer.document,
            structure=viewer.structure,
            directory=tmp_path,
        )
        for format_name in ("zzz", "")
    ]

    assert [answer["ok"] for answer in answers] == [False, False]
    assert "ASE cannot write" in answers[0]["error"]
    assert list(tmp_path.iterdir()) == []


def _browser_export_version() -> int:
    """The version the shipped page stamps on every request it sends."""
    source = (Path(cavitas.__file__).parents[1] / "web" / "src" / "lib" / "exportRequest.ts").read_text(
        encoding="utf-8"
    )
    return int(re.search(r"PANEL_EXPORT_VERSION\s*=\s*(\d+)", source).group(1))


def test_the_browser_stamps_the_version_this_module_accepts() -> None:
    """The one check that would have caught a whole release of refused saves.

    Every request carries a version and this module refuses any other before it
    looks at what was asked for, so the two constants disagreeing is not a
    degraded save -- it is no save at all, of any kind. That is what shipped:
    the client went to 3 and this stayed at 2. Every test in this file builds
    its request from Python's own constant, which is the right thing for a test
    about behaviour and is exactly why none of them could notice. So the
    browser's copy is read off the browser.
    """
    assert _browser_export_version() == PANEL_EXPORT_VERSION


def test_the_table_the_panel_sized_its_spheres_from_travels_with_the_request() -> None:
    """A scale is a fraction of a table, so a request carrying one without the other says nothing.

    Covalent over van der Waals runs from 0.20 to 0.87 across the periodic
    table, so no single factor turns a request written against one into the
    other: a model exported without knowing which the panel was on is a model
    of a structure nobody drew.
    """
    style = _style({"atomRadii": "covalent", "guestAtomRadii": "vdw", "atomScale": 0.5})

    assert (style.atom_radii, style.guest_atom_radii) == ("covalent", "vdw")


def test_a_page_that_predates_the_tables_is_read_as_the_drawing_it_made() -> None:
    """Silence means van der Waals, because that is what such a page drew."""
    style = _style({"atomScale": 0.28})

    assert (style.atom_radii, style.guest_atom_radii) == ("vdw", "vdw")


@pytest.mark.heavy
def test_a_page_from_another_version_is_refused(viewer, tmp_path) -> None:
    answer = run_export(
        _request(viewer, version=PANEL_EXPORT_VERSION + 1),
        document=viewer.document,
        structure=viewer.structure,
        directory=tmp_path,
    )

    assert not answer["ok"]
    assert "version" in answer["error"]


@pytest.mark.heavy
def test_the_served_page_posts_a_request_and_is_told_where_the_file_landed(viewer, tmp_path) -> None:
    """The whole loop over the channel a served page has: POST, write, answer."""
    viewer.save_directory = tmp_path
    handle = viewer.serve(port=0)
    try:
        posted = Request(
            f"{handle.url}export",
            data=json.dumps(_request(viewer, kind="structure", format="cif")).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urlopen(posted, timeout=10) as answer:
            result = json.loads(answer.read())
    finally:
        handle.stop()

    assert result["ok"]
    assert Path(result["path"]) == tmp_path / "panel-scene.cif"
    assert (tmp_path / "panel-scene.cif").exists()


def test_a_loopback_channel_with_no_session_behind_it_says_so() -> None:
    transport = LoopbackTransport()

    assert transport.export(b"{}") == {"ok": False, "error": "this viewer has no session to save from"}


@pytest.mark.heavy
def test_the_widget_writes_when_the_kernel_next_reads_its_traits(viewer, tmp_path) -> None:
    pytest.importorskip("anywidget")
    from cavitas.studio.transport import WidgetTransport

    viewer.save_directory = tmp_path
    transport = WidgetTransport(viewer.page_html(), "")
    if not transport.available():
        pytest.skip("no live kernel to carry widget traits")
    transport.bind_export(viewer.export_request)

    transport.widget.request = _request(viewer, kind="structure", format="xyz")

    assert transport.widget.result["ok"]
    assert (tmp_path / "panel-scene.xyz").exists()


@pytest.mark.heavy
def test_a_linked_window_saves_through_the_session_it_was_served_from(viewer, tmp_path) -> None:
    """The second view has a name of its own on the hub, and saving is a route under it."""
    from cavitas.studio.session import serve_link

    viewer.save_directory = tmp_path
    transport = LoopbackTransport()
    transport.bind_export(viewer.export_request)
    link = serve_link(lambda: "<html></html>", session="one", on_export=transport.export)
    try:
        posted = Request(
            f"{link.url}export",
            data=json.dumps(_request(viewer, kind="structure", format="xyz")).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urlopen(posted, timeout=10) as answer:
            result = json.loads(answer.read())
    finally:
        link.stop()

    assert result["ok"]
    assert result["id"] == "request-1"
    assert Path(result["path"]) == tmp_path / "panel-scene.xyz"


def test_a_session_with_no_saving_behind_it_answers_no_such_route(tmp_path) -> None:
    from urllib.error import HTTPError

    from cavitas.studio.session import serve_link

    link = serve_link(lambda: "<html></html>", session="one")
    try:
        posted = Request(f"{link.url}export", data=b"{}", headers={"Content-Type": "application/json"})
        with pytest.raises(HTTPError) as refused:
            urlopen(posted, timeout=10)
    finally:
        link.stop()

    assert refused.value.code == 404
