"""Portable exports are complete, atomic and byte-identical to kernel resources."""

import copy
import hashlib
import json
from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas
from cavitas import __main__ as cli
from cavitas.studio import static_export, stream_serving
from cavitas.studio.static_document import prepare
from cavitas.studio.stream_store import PieceStore
from cavitas.studio.web import View


@pytest.fixture
def view():
    document = json.loads(Path("web/scripts/contacts.fixture.json").read_text())["document"]
    return View._from_document(copy.deepcopy(document))


def test_manifest_names_every_resource_and_its_digest(view, tmp_path):
    folder = view.export(tmp_path / "scene")
    manifest = json.loads((folder / "manifest.json").read_text())
    assert manifest["format"] == "cavitas-static/1"
    assert manifest["cavitasVersion"] == cavitas.__version__
    assert manifest["kind"] == "scene"
    assert manifest["frameCount"] == 1
    assert manifest["playerSha256"] == hashlib.sha256(static_export.PLAYER.read_bytes()).hexdigest()
    assert (folder / "index.html").read_bytes() == static_export.PLAYER.read_bytes()
    total = (folder / "index.html").stat().st_size
    for name, record in manifest["resources"].items():
        content = (folder / name).read_bytes()
        assert record == {"bytes": len(content), "sha256": hashlib.sha256(content).hexdigest()}
        total += len(content)
    assert manifest["totalBytes"] == total


@pytest.mark.parametrize("field,value,word", [("version", 99, "version"), ("camera", {"zoom": -1}, "zoom"), ("repeat", {"a": {"count": 0}}, "count")])
def test_invalid_scene_leaves_no_output_or_partial_folder(view, tmp_path, field, value, word):
    view.document[field] = value
    with pytest.raises(ValueError, match=word) as error:
        view.export(tmp_path / "invalid")
    assert "Rebuild" in str(error.value)
    assert list(tmp_path.iterdir()) == []


def test_inline_refusal_names_bytes_bound_and_folder_remedy(view, tmp_path, monkeypatch):
    monkeypatch.setattr(static_export, "INLINE_MAX_BYTES", 1)
    with pytest.raises(ValueError, match=r"big.html: [\d,]+ bytes.*bound of 1 bytes.*folder"):
        view.export(tmp_path / "big.html")
    assert list(tmp_path.iterdir()) == []


def test_inline_has_manifest_and_resources_and_no_relative_script(view, tmp_path):
    file = view.export(tmp_path / "scene.html")
    text = file.read_text()
    assert '<script id="cavitas-static-data" type="application/json">' in text
    assert '"document.json"' in text and '"manifest.json"' in text
    assert '<script src=' not in text


def test_destination_is_never_overwritten(view, tmp_path):
    folder = view.export(tmp_path / "kept")
    before = (folder / "manifest.json").read_bytes()
    with pytest.raises(FileExistsError, match="Choose a new path"):
        view.export(folder)
    assert (folder / "manifest.json").read_bytes() == before


def test_write_failure_cleans_staging(view, tmp_path, monkeypatch):
    def broken(*_):
        raise OSError("disk full")
    monkeypatch.setattr(static_export.shutil, "copyfile", broken)
    # Make a page resource whose cached file fails to copy.
    from cavitas.studio.static_document import ResourceFile
    cached = tmp_path / "cached"
    cached.write_bytes(b"kernel bytes")
    payload, _, kind, count = prepare(view)
    monkeypatch.setattr(static_export, "prepare", lambda _: (payload, [ResourceFile("scene/0/0", lambda: b"", cached)], kind, count))
    with pytest.raises(OSError, match="disk full"):
        view.export(tmp_path / "broken")
    assert list(tmp_path.iterdir()) == [cached]


def test_split_preserves_layout_camera_link_and_alignment(view, tmp_path):
    split = cavitas.Split(view, view, link=("rotation",), direction="column", sizes=(1, 2))
    folder = split.export(tmp_path / "split")
    manifest = json.loads((folder / "manifest.json").read_text())
    page = json.loads((folder / "document.json").read_text())["split"]
    assert manifest["kind"] == "split"
    assert page["layout"] == split.layout()
    assert page["link"]["camera"] == ["rotation"]
    assert len(page["panes"]) == 2


@pytest.mark.heavy
@pytest.mark.parametrize("whole", [False, True])
def test_stream_bytes_equal_kernel_and_existing_disk_store_is_copied(tmp_path, monkeypatch, whole):
    if whole:
        from cavitas.studio import stream_whole, streams
        monkeypatch.setattr(stream_whole, "WHOLE_FROM_SITES", 2)
        monkeypatch.setattr(streams, "WHOLE_FROM_SITES", 2)
        monkeypatch.setattr(stream_serving, "WHOLE_FROM_SITES", 2)
    monkeypatch.setattr(stream_serving, "standalone_url", lambda: "frames")
    monkeypatch.setattr(stream_serving, "register", lambda stream: stream_serving._streams.__setitem__(stream.token, stream))
    structure = Structure(Lattice.cubic(10), ["C", "O"], [[.2, .3, .4], [.31, .3, .4]])
    positions = np.stack([structure.cart_coords + [.01 * at, 0, 0] for at in range(137)])
    run = cavitas.View(cavitas.Trajectory(structure, positions, stream=True), cavities=())
    run.stream.store = PieceStore(tmp_path / "store")
    original = run.stream.chunk(0, 0)
    # Prove a cache hit never invokes the encoder again.
    packed = run.stream._packed
    def encode(index, group, *args):
        assert (index, group, len(args[0])) != (0, 0, run.stream.chunk_frames)
        return packed(index, group, *args)
    monkeypatch.setattr(run.stream, "_packed", encode)
    folder = run.export(tmp_path / "run")
    assert (folder / "chunk/0/0").read_bytes() == original
    manifest = json.loads((folder / "manifest.json").read_text())
    assert manifest["kind"] == "streamed-run" and manifest["frameCount"] == 137
    for name in manifest["resources"]:
        if name == "document.json":
            continue
        status, kernel = stream_serving.answer(f"/frames/{run.stream.token}/{name}")
        assert status == 200 and (folder / name).read_bytes() == kernel, name
    assert (folder / "chunk/2/0").is_file() and (folder / "frame/136/0").is_file()
    if whole:
        assert (folder / "whole/136/0").is_file() and (folder / "boxes/2/0").is_file()


@pytest.mark.heavy
def test_large_scene_pages_equal_kernel_pages(tmp_path, monkeypatch):
    structure = Structure(Lattice.cubic(5), ["He"], [[.2, .3, .4]])
    structure.make_supercell((24, 24, 24))
    view = cavitas.View(structure, cavities=(), bonds=())
    folder = view.export(tmp_path / "large")
    view._fetching_page(urls=["frames"])
    pieces = view._pieces[1]
    assert pieces.blocks, "The fixture must exercise fetched columns"
    for piece in range(len(pieces.blocks)):
        for at in range(pieces.pages(piece)):
            status, kernel = stream_serving.answer(f"/frames/{pieces.token}/scene/{piece}/{at}")
            assert status == 200 and (folder / f"scene/{piece}/{at}").read_bytes() == kernel


def test_cli_exports_a_saved_scene(view, tmp_path, capsys):
    scene = view.write(tmp_path / "scene")
    target = tmp_path / "portable"
    assert cli.main(["static", str(scene), str(target)]) == 0
    assert str(target) in capsys.readouterr().out
    assert (target / "manifest.json").is_file()


def test_missing_selection_member_is_named_before_output(view, tmp_path):
    view.selection = {"documents": [None], "items": [{}]}
    with pytest.raises(ValueError, match="selection member.*Rebuild"):
        view.export(tmp_path / "missing")
    assert list(tmp_path.iterdir()) == []


def test_evicted_auxiliary_pieces_are_byte_stable():
    from cavitas.studio.streams import FrameStream
    lattice = Lattice.cubic(10)
    coordinates = np.array([[[1., 2., 3.]], [[1.1, 2., 3.]]])
    stream = FrameStream(lattice, coordinates, coordinates[0], ())
    for kind, key in [("gaps", ("gaps", 0, 0)), ("shifts", ("shifts", 0, 0))]:
        original = stream.piece(key)
        assert original[4:8] == b"\0\0\0\0", kind
        with stream._cache_lock:
            stream._cache.clear()
            stream._cached_bytes = 0
        assert stream.piece(key) == original


@pytest.mark.heavy
def test_documented_calls_with_the_sample_structure(tmp_path):
    view = cavitas.View("sample_data/Al_0co2-1.cif", cavities=())
    view.export(tmp_path / "formate-player")
    view.export(tmp_path / "formate.html")
    cavitas.Split(view, view).export(tmp_path / "comparison-player")
    saved = view.write(tmp_path / "formate")
    assert cli.main(["static", str(saved), str(tmp_path / "cli-player")]) == 0
    assert cli.main(["static", str(saved), str(tmp_path / "cli.html")]) == 0
