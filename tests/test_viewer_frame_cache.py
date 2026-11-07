"""A streamed run's fetched frames kept in the browser, named by the bytes of its input."""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas
from cavitas.studio import stream_serving
from cavitas.studio.stream_store import layout_digest, run_id, run_sources
from cavitas.studio.serving import LoopbackServer

#: Ports the browser test serves on: the page, the kernel's frames, and the notebook around its frame.
PAGE_PORT, FRAMES_PORT, NOTEBOOK_PORT = 8900, 8901, 8902
FILL_PAGE_PORT, FILL_FRAMES_PORT = 8903, 8904


def _cell() -> Structure:
    return Structure(Lattice.cubic(9.0), ["Ni", "O", "C", "O", "O"], [[0, 0, 0], [1.5, 0, 0], [5, 5, 5], [6.16, 5, 5], [3.84, 5, 5]], coords_are_cartesian=True)


def _frames(structure: Structure, count: int) -> np.ndarray:
    steps = np.arange(count)[:, None, None]
    return (structure.cart_coords[None] + 0.05 * np.sin(0.3 * steps + np.arange(len(structure))[None, :, None])).astype(np.float32)


class Made:
    """Frames made by code on request: no bytes behind them."""

    def __init__(self, structure: Structure, count: int) -> None:
        self.held = _frames(structure, count)
        self.shape = self.held.shape

    def __getitem__(self, key):
        return np.array(self.held[key])


def _named(coordinates) -> str | None:
    sources = run_sources(coordinates)
    return run_id(sources) if sources else None


def test_the_same_bytes_name_the_same_run_and_one_byte_changes_it() -> None:
    frames = _frames(_cell(), 40)
    named = _named(frames)
    assert named == _named(frames.copy())
    assert len(named) == 64
    moved = frames.copy()
    moved[39, 4, 2] = np.nextafter(moved[39, 4, 2], np.float32(1))
    assert _named(moved) != named
    assert _named(frames.astype(np.float64)) != named
    assert _named(frames.reshape(5, 8, 5, 3)) != named


def test_an_array_run_is_named_as_spec_rust_columns_defines_run_id() -> None:
    frames = _frames(_cell(), 3)
    data = b"<f4 3,5,3\n" + frames.astype("<f4").tobytes()
    line = f"{hashlib.sha256(data).hexdigest()} {len(data)}\n"
    expected = hashlib.sha256(f"cavitas-run/1\n{line}".encode()).hexdigest()
    assert _named(frames) == expected
    assert _named(frames.astype(">f4")) == expected


def test_frames_made_by_code_have_no_identity() -> None:
    assert _named(Made(_cell(), 10)) is None


@pytest.mark.heavy
def test_a_file_read_in_place_is_named_by_its_bytes_under_any_name(tmp_path) -> None:
    from ase.io import write
    from pymatgen.io.ase import AseAtomsAdaptor

    structure = _cell()
    path = tmp_path / "run.extxyz"
    atoms = AseAtomsAdaptor.get_atoms(structure)
    images = []
    for frame in _frames(structure, 6):
        image = atoms.copy()
        image.positions = frame
        images.append(image)
    write(path, images)
    named = _named(cavitas.Trajectory.read(path).coordinates)
    body = path.read_bytes()
    assert named == hashlib.sha256(f"cavitas-run/1\n{hashlib.sha256(body).hexdigest()} {len(body)}\n".encode()).hexdigest()
    renamed = tmp_path / "copy.extxyz"
    renamed.write_bytes(body)
    assert _named(cavitas.Trajectory.read(renamed).coordinates) == named
    path.write_bytes(body.replace(b"Ni", b"Co", 1))
    assert _named(cavitas.Trajectory.read(path).coordinates) != named


@pytest.mark.heavy
def test_a_streamed_page_carries_its_run_and_a_rebuilt_one_the_same() -> None:
    structure = _cell()
    frames = _frames(structure, 200)
    views = [cavitas.View(cavitas.Trajectory(structure, frames.copy(), stream=True), cavities=[], title="walk") for _ in range(2)]
    documents = [view.document for view in views]
    runs = [document["frames"]["stream"]["run"] for document in documents]
    assert runs[0] == runs[1]
    assert runs[0]["identity"] == _named(frames)
    assert runs[0]["title"] == "walk"
    assert runs[0]["layout"] == layout_digest(views[0].stream)
    assert documents[0]["frames"]["stream"]["token"] != documents[1]["frames"]["stream"]["token"]
    made = cavitas.View(cavitas.Trajectory(structure, Made(structure, 200), stream=True), cavities=[]).document
    assert "run" not in made["frames"]["stream"]


def _vibrating(count: int, repeat: int = 6) -> tuple[Structure, np.ndarray]:
    """The ALF cell repeated `repeat` times along each axis (22,464 sites at 6), every site vibrating about its place, as one array."""
    structure = Structure.from_file(Path(__file__).parent / "data" / "Al_0co2_empty.cif")
    structure.make_supercell([repeat] * 3)
    phase = np.arange(len(structure))[:, None] * np.array([0.1, 0.2, 0.3])
    frames = np.empty((count, len(structure), 3), dtype=np.float32)
    for index in range(count):
        frames[index] = structure.cart_coords + 0.05 * np.sin(0.3 * index + phase)
    return structure, frames


def _replayed_in_the_browser(tmp_path: Path, *flags: str) -> None:
    kept = stream_serving._server
    stream_serving._server = LoopbackServer({("GET", "/frames"): stream_serving.route}, port=FRAMES_PORT, prefer=False)
    try:
        structure, frames = _vibrating(512)
        view = cavitas.View(cavitas.Trajectory(structure, frames, stream=True), cavities=[], title="vibrating ALF", height=380)
        view.document["frames"]["fps"] = 30.0
        notebook = tmp_path / "notebook.html"
        notebook.write_text(f"<!doctype html><html><body>{view._repr_html_()}</body></html>", encoding="utf-8")
        view.serve(port=PAGE_PORT)
        try:
            path = tmp_path / "expected.json"
            run = view.document["frames"]["stream"]["run"]
            path.write_text(json.dumps({"span": view.stream.chunk_frames, "count": view.stream.count, "folder": f"{run['identity']}-{run['layout']}"}))
            web = Path(cavitas.__file__).resolve().parents[1] / "web"
            result = subprocess.run(
                ["node", "scripts/frame-cache.test.mjs", view.url, str(path), str(notebook), str(NOTEBOOK_PORT), *flags],
                cwd=web,
                capture_output=True,
                text=True,
                timeout=600,
            )
            print(result.stdout)
            assert result.returncode == 0, result.stdout + result.stderr
        finally:
            view.stop()
    finally:
        stream_serving._server.stop()
        stream_serving._server = kept


@pytest.mark.slow
@pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")
def test_a_played_stretch_replays_after_a_reload_with_no_fetch_in_the_browser(chromium, tmp_path) -> None:
    _replayed_in_the_browser(tmp_path)


@pytest.mark.slow
@pytest.mark.performance
@pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")
def test_a_replay_from_the_store_presents_as_steadily_as_one_from_memory(chromium, tmp_path) -> None:
    _replayed_in_the_browser(tmp_path, "--timing")


@pytest.mark.slow
@pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")
def test_a_played_run_is_filled_into_the_store_so_no_view_asks_the_kernel_in_the_browser(chromium, tmp_path) -> None:
    """The ALF cell 12 x 12 x 12 (179,712 sites), 128 frames: few groups are drawn in detail in a small window."""
    kept = stream_serving._server
    stream_serving._server = LoopbackServer({("GET", "/frames"): stream_serving.route}, port=FILL_FRAMES_PORT, prefer=False)
    try:
        structure, frames = _vibrating(128, repeat=12)
        view = cavitas.View(cavitas.Trajectory(structure, frames, stream=True), cavities=[], title="vibrating ALF")
        view.document["frames"]["fps"] = 30.0
        view.serve(port=FILL_PAGE_PORT)
        try:
            path = tmp_path / "expected.json"
            path.write_text(json.dumps({"count": view.stream.count}))
            web = Path(cavitas.__file__).resolve().parents[1] / "web"
            result = subprocess.run(["node", "scripts/stream-fill.test.mjs", view.url, str(path)], cwd=web, capture_output=True, text=True, timeout=900)
            print(result.stdout)
            assert result.returncode == 0, result.stdout + result.stderr
        finally:
            view.stop()
    finally:
        stream_serving._server.stop()
        stream_serving._server = kept
