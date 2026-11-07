"""A streamed run's pieces kept on disk: served from there as the bytes they were built as, and never rebuilt."""

from __future__ import annotations
import os

import json
import re
import weakref
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from pymatgen.core import Lattice

from cavitas.studio import stream_store
from cavitas.studio.streams import BLOCK, FrameStream

ALF_300K = Path(os.environ.get("CAVITAS_ALF_300K", "/nonexistent/empty-300K.extxyz"))
M2 = Path(os.environ.get("CAVITAS_BENCH", "/nonexistent/cavitas-bench")) / "M2"


@pytest.fixture(autouse=True)
def store_root(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    root = tmp_path / "store"
    monkeypatch.setenv("CAVITAS_STORE", str(root))
    return root


def _walk(path: Path, count: int = 3 * BLOCK + 9) -> np.memmap:
    """A Ni-O chain vibrating along x and one CO2 drifting across the cell face, written into the cell."""
    lattice = Lattice.cubic(9.0)
    start = np.array(
        [[0.0, 2.0, 2.0], [1.5, 2.0, 2.0], [3.0, 2.0, 2.0], [4.5, 2.0, 2.0], [6.0, 2.0, 2.0], [7.5, 2.0, 2.0],
         [0.2, 6.0, 6.0], [1.36, 6.0, 6.0], [8.04, 6.0, 6.0]]
    )
    frames = np.lib.format.open_memmap(path, mode="w+", dtype=np.float64, shape=(count, 9, 3))
    for index in range(count):
        moved = start.copy()
        moved[:6] += 0.05 * np.sin(0.4 * index + np.arange(6))[:, None]
        moved[6:] += [0.03 * index, 0.0, 0.0]
        frames[index] = ((moved @ lattice.inv_matrix) % 1.0) @ lattice.matrix
    frames.flush()
    return np.load(path, mmap_mode="r")


def _stream(frames: np.memmap) -> FrameStream:
    reference = np.array(frames[0], dtype=float)
    reference[7:] = reference[6] + [[1.16, 0.0, 0.0], [-1.16, 0.0, 0.0]]
    return FrameStream(Lattice.cubic(9.0), frames, reference, ((6, 7, 8),))


def _encoded(stream: FrameStream) -> stream_store.PieceStore:
    stream_store.encode_ahead(weakref.ref(stream), lambda: True)
    return stream.store


class Unreadable:
    """Frames nobody may read: a stream served from its store never asks."""

    shape = (0, 0, 3)

    def __getitem__(self, key):
        raise AssertionError(f"frame {key} was read")


def _without_mtime(key: tuple[str, int, int], piece: bytes) -> bytes:
    """A pyramid or gaps piece is gzipped with the time it was built in its header, today as in a store."""
    return piece[:4] + piece[8:] if key[0] in ("shifts", "gaps") else piece


@pytest.mark.heavy
def test_every_piece_is_served_from_disk_as_the_bytes_streams_builds(tmp_path: Path) -> None:
    frames = _walk(tmp_path / "run.npy")
    store = _encoded(_stream(frames))
    keys = stream_store.pieces(_stream(frames))
    served = _stream(frames)
    served.store, served.coordinates = store, Unreadable()
    today = _stream(np.asarray(frames))
    for key in keys:
        assert store.has(key)
        assert served.piece(key) == store.get(key)
        assert _without_mtime(key, served.piece(key)) == _without_mtime(key, today.piece(key))
    assert {key[0] for key in keys} == {"chunk", "shifts", "gaps"}


def test_a_piece_asked_for_is_kept_and_read_back_by_the_next_process(tmp_path: Path) -> None:
    frames = _walk(tmp_path / "run.npy")
    first = _stream(frames)
    first.store = stream_store.opened(first)
    built = first.frame_piece(70, 0)
    later = _stream(frames)
    later.store, later.coordinates = stream_store.opened(later), Unreadable()
    assert later.frame_piece(70, 0) == built


@pytest.mark.heavy
def test_an_interrupted_encode_resumes_where_it_stopped(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    frames = _walk(tmp_path / "run.npy")
    stream = _stream(frames)
    keys = stream_store.pieces(stream)
    built: list[tuple[str, int, int]] = []
    piece = FrameStream.piece
    monkeypatch.setattr(FrameStream, "piece", lambda self, key, remember=True: built.append(key) or piece(self, key))
    alive = iter([stream] * (len(keys) // 2) + [None] * len(keys))
    stream_store.encode_ahead(lambda: next(alive), lambda: True)
    stopped = list(built)
    assert 0 < len(stopped) < len(keys)
    _encoded(_stream(frames))
    assert sorted(built[len(stopped) :]) == sorted(set(keys) - set(stopped))
    assert all(stream.store.has(key) for key in keys)


@pytest.mark.heavy
def test_encoding_ahead_builds_nothing_while_a_page_is_being_answered(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    stream = _stream(_walk(tmp_path / "run.npy"))
    asked: list[bool] = []
    piece = FrameStream.piece

    def built_when_idle(self: FrameStream, key: tuple[str, int, int], remember: bool = True) -> bytes:
        assert asked[-1], f"{key} was built while a page was being answered"
        return piece(self, key, remember)

    monkeypatch.setattr(FrameStream, "piece", built_when_idle)
    stream_store.encode_ahead(weakref.ref(stream), lambda: asked.append(len(asked) % 3 == 2) or asked[-1], pause=0.0)
    assert asked.count(False) == 2 * asked.count(True) == 2 * len(stream_store.pieces(stream))


def test_the_run_is_named_by_its_bytes_not_its_file_name(tmp_path: Path) -> None:
    frames = _walk(tmp_path / "a.npy")
    (tmp_path / "b.npy").write_bytes((tmp_path / "a.npy").read_bytes())
    renamed = np.load(tmp_path / "b.npy", mmap_mode="r")
    changed = np.array(frames)
    changed[5, 3, 1] += 1e-9
    np.save(tmp_path / "c.npy", changed)
    ids = [stream_store.run_id(stream_store.sources_of(np.load(tmp_path / f"{name}.npy", mmap_mode="r"))) for name in "abc"]
    assert ids[0] == ids[1] != ids[2]
    assert stream_store.opened(_stream(renamed)).folder == stream_store.opened(_stream(frames)).folder


def test_a_store_written_for_another_layout_is_refused_by_name(tmp_path: Path) -> None:
    frames = _walk(tmp_path / "run.npy")
    folder = stream_store.opened(_stream(frames)).folder
    record = json.loads((folder / "run.json").read_text())
    (folder / "run.json").write_text(json.dumps({**record, "layout": "0" * 64}))
    with pytest.warns(UserWarning, match=f"{re.escape(str(folder))}.*layout"):
        assert stream_store.opened(_stream(frames)) is None
    assert (folder / "run.json").exists()


def test_frames_made_in_the_process_are_not_kept(tmp_path: Path) -> None:
    frames = np.asarray(_walk(tmp_path / "run.npy"))
    assert stream_store.sources_of(frames) is None
    assert stream_store.opened(_stream(frames)) is None


def test_the_store_is_under_cavitas_store_else_the_user_cache(store_root: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    assert stream_store.store_root() == store_root
    monkeypatch.delenv("CAVITAS_STORE")
    assert stream_store.store_root() == Path.home() / ".cache" / "cavitas" / "store"


def _identical_on(make: Any, keys: list[tuple[str, int, int]]) -> None:
    stream = make()
    store = stream_store.opened(stream)
    for key in keys:
        store.put(key, stream.piece(key))
    served = make()
    served.store, served.coordinates = store, Unreadable()
    today = make()
    for key in keys:
        assert _without_mtime(key, served.piece(key)) == _without_mtime(key, today.piece(key)), key


@pytest.mark.slow
@pytest.mark.skipif(not ALF_300K.exists(), reason="experiment 58's 300 K run is not on this machine")
def test_the_alf_300k_run_is_served_byte_for_byte() -> None:
    import cavitas
    from cavitas.studio.trajectory import _as_structure

    trajectory = cavitas.Trajectory.read(ALF_300K)
    lattice = _as_structure(trajectory.structure).lattice
    make = lambda: FrameStream(lattice, trajectory.coordinates, np.asarray(trajectory.coordinates[0], float), ())
    stream = make()
    last = (stream.count - 1) // BLOCK
    keys = [("chunk", 0, 0), ("chunk", last, 0), ("chunk", last // 2, 0), ("gaps", 0, 0), ("gaps", last, 0),
            ("shifts", 0, last), ("shifts", 5, 0)]
    _identical_on(make, keys)


@pytest.mark.slow
@pytest.mark.skipif(not M2.exists(), reason="experiment 60's million-site run is not on this machine")
def test_the_million_site_run_is_served_byte_for_byte() -> None:
    coordinates = np.load(M2 / "coords.npy", mmap_mode="r")
    lattice = Lattice(np.load(M2 / "cell.npz")["matrix"])
    make = lambda: FrameStream(lattice, coordinates, np.asarray(coordinates[0], float), ())
    stream = make()
    groups = len(stream.group_sites)
    keys = [("chunk", 0, 0), ("chunk", 7, groups - 1), ("chunk", 3, groups // 2), ("gaps", 0, 0), ("shifts", 0, 0)]
    _identical_on(make, keys)
