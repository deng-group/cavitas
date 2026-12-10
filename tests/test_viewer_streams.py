"""A trajectory served to its page a piece at a time."""

from __future__ import annotations

import gzip
import json
import shutil
import struct
import subprocess
import urllib.request
from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas
from cavitas.studio import stream_serving, streams
from cavitas.studio.streams import BLOCK, SHIFT_SCALE, FrameStream


def _chain_and_guest() -> Structure:
    """An endless Ni-O chain along x, and one CO2 lying across the cell face at x = 0."""
    return Structure(
        Lattice.cubic(9.0),
        ["Ni", "O", "Ni", "O", "Ni", "O", "C", "O", "O"],
        [
            [0.0, 2.0, 2.0], [1.5, 2.0, 2.0], [3.0, 2.0, 2.0], [4.5, 2.0, 2.0], [6.0, 2.0, 2.0],
            [7.5, 2.0, 2.0], [0.2, 6.0, 6.0], [1.36, 6.0, 6.0], [8.04, 6.0, 6.0],
        ],
        coords_are_cartesian=True,
    )


class Walk:
    """Frames made on request: the chain vibrating, the guest drifting along x, all written into the cell."""

    def __init__(self, count: int) -> None:
        self.structure = _chain_and_guest()
        self.shape = (count, len(self.structure), 3)

    def frame(self, index: int) -> np.ndarray:
        moved = self.structure.cart_coords.copy()
        moved[:6] += 0.05 * np.sin(0.4 * index + np.arange(6))[:, None]
        moved[6:] += [0.03 * index, 0.0, 0.0]
        fractional = moved @ self.structure.lattice.inv_matrix
        return (fractional % 1.0) @ self.structure.lattice.matrix

    def __getitem__(self, key):
        if isinstance(key, slice):
            return np.stack([self.frame(index) for index in range(*key.indices(self.shape[0]))])
        return self.frame(int(key))


class Jump(Walk):
    """The same walk, with the whole chain knocked 3 A along y into frame 100."""

    def frame(self, index: int) -> np.ndarray:
        moved = super().frame(index)
        if index >= 100:
            moved[:6] += [0.0, 3.0, 0.0]
        return moved


def _streamed(count: int = 300) -> cavitas.View:
    walk = Walk(count)
    return cavitas.View(cavitas.Trajectory(walk.structure, walk, stream=True))


@pytest.mark.heavy
def test_a_streamed_run_carries_its_first_frame_and_how_to_ask_for_the_rest() -> None:
    view = _streamed()
    block = view.document["frames"]
    assert "storage=streamed" in repr(view)
    assert block["count"] == 300
    assert len(block["positions"]) == len(__import__("base64").b64encode(np.zeros(9 * 3, np.float32).tobytes()))
    assert block["stream"]["token"] == view.stream.token
    assert block["stream"]["urls"][0] == "frames"
    assert "steps" not in block and "rigidMoves" not in block


def test_a_molecule_is_its_own_tile_and_the_framework_is_bricked() -> None:
    stream = _streamed().stream
    assert len({int(stream.tile_of[site]) for site in (6, 7, 8)}) == 1
    assert int(stream.tile_of[6]) not in {int(stream.tile_of[site]) for site in range(6)}


def test_the_framework_is_placed_near_the_first_frame_and_the_guest_whole_on_its_path() -> None:
    stream = _streamed().stream
    for frame in (250, 1, 37):
        placed = stream.placed(frame)
        assert np.abs(placed[:6] - stream.reference[:6]).max() < 0.1
        carbon = placed[6]
        assert np.linalg.norm(placed[7] - carbon) == pytest.approx(1.16, abs=1e-6)
        assert np.linalg.norm(placed[8] - carbon) == pytest.approx(1.16, abs=1e-6)
        travel = placed[6:].mean(axis=0) - stream.reference[6:].mean(axis=0)
        assert travel == pytest.approx([0.03 * frame, 0.0, 0.0], abs=1e-6)


@pytest.mark.heavy
def test_a_guest_walking_three_cells_is_drawn_three_cells_on_with_no_step_longer_than_its_own() -> None:
    walk = Walk(BLOCK * 15 + 5)
    stream = cavitas.View(cavitas.Trajectory(walk.structure, walk, stream=True)).stream
    # Asked out of order, as a page seeking about the rail asks.
    frames = [BLOCK * 15 + 4, 3, BLOCK * 7 + 30, *range(stream.count)]
    centres = {frame: stream.placed(frame)[6:].mean(axis=0) for frame in frames}
    path = np.stack([centres[frame] for frame in range(stream.count)])
    assert np.linalg.norm(np.diff(path, axis=0), axis=1).max() == pytest.approx(0.03, abs=1e-6)
    assert path[-1][0] - path[0][0] == pytest.approx(0.03 * (stream.count - 1)) and path[-1][0] - path[0][0] > 3 * 9.0
    assert len(stream.images) == 16 and int(stream.images[-1][0][0]) == 3


def _decoded(stream: FrameStream, block: int, group: int) -> tuple[int, np.ndarray]:
    frames, _tiles, _boxes, decoded = _decoded_with_boxes(stream, block, group)
    return frames, decoded


def _decoded_with_boxes(
    stream: FrameStream, block: int, group: int, piece: bytes | None = None
) -> tuple[int, np.ndarray, np.ndarray, np.ndarray]:
    """A chunk, or ``piece``, read as the page reads it: each site in its own tile's box."""
    raw = gzip.decompress(piece or stream.chunk(block, group))
    magic, _block, _group, frames, sites, tiles = struct.unpack("<4sIIIII", raw[:24])
    assert magic == b"CVC4"
    ids = np.frombuffer(raw, np.uint32, tiles, 24)
    extent = np.frombuffer(raw, np.float32, tiles * 6, 24 + 4 * tiles).reshape(tiles, 6).astype(float)
    low, span = extent[:, :3], extent[:, 3:] - extent[:, :3]
    at = 24 + 28 * tiles
    boxes = np.frombuffer(raw, np.uint16, frames * tiles * 6, at).reshape(frames, tiles, 6) / 65535
    boxes = np.concatenate([low + boxes[..., :3] * span, low + boxes[..., 3:] * span], axis=2)
    planes = np.frombuffer(raw, np.uint8, offset=at + 12 * frames * tiles).reshape(2, -1).astype(np.uint16)
    deltas = (planes[0] | planes[1] << 8).reshape(frames, sites, 3)
    running = np.cumsum(deltas.astype(np.int64), axis=0) & 0xFFFF
    tile_at = np.searchsorted(ids, stream.tile_of[stream.group_sites[group]])
    return frames, ids, boxes, low[tile_at] + running / 65535 * span[tile_at]


def test_a_frame_alone_costs_that_frame_and_decodes_to_within_a_quantum_of_its_chunk(monkeypatch) -> None:
    stream = _streamed().stream
    frame = BLOCK + 9
    placed: list[int] = []
    frames_placed = stream.frames_placed
    monkeypatch.setattr(stream, "frames_placed", lambda frames, sites=None: placed.append(len(frames)) or frames_placed(frames, sites))
    frames, _tiles, _boxes, alone = _decoded_with_boxes(stream, 0, 0, stream.frame_piece(frame, 0))
    assert (frames, placed) == (1, [1])
    _frames, chunked = _decoded(stream, 1, 0)
    assert np.abs(alone[0] - chunked[9]).max() < 2 * 9.0 / 65535
    assert stream_serving.answer(f"/frames/{stream.token}/frame/{frame}/0") == (200, stream.frame_piece(frame, 0))


def test_a_chunk_carries_each_of_its_tiles_boxes_as_its_sites_decode() -> None:
    stream = _streamed().stream
    frames, tiles, boxes, decoded = _decoded_with_boxes(stream, 1, 0)
    tile_of = stream.tile_of[stream.group_sites[0]]
    assert sorted(tiles.tolist()) == sorted(set(tile_of.tolist()))
    for at, tile in enumerate(tiles):
        mine = decoded[:, tile_of == tile]
        assert np.array_equal(boxes[:, at, :3], mine.min(axis=1)) and np.array_equal(boxes[:, at, 3:], mine.max(axis=1))


@pytest.mark.heavy
def test_a_chunk_is_its_frames_to_a_fraction_of_a_milliangstrom() -> None:
    stream = _streamed().stream
    frames, decoded = _decoded(stream, 2, 0)
    sites = stream.group_sites[0]
    exact = np.stack([stream.placed(frame, sites) for frame in range(2 * BLOCK, 2 * BLOCK + frames)])
    assert frames == BLOCK
    assert np.abs(decoded - exact).max() < 1e-3


def test_the_last_block_is_as_long_as_the_run_is() -> None:
    stream = _streamed(300).stream
    frames, _ = _decoded(stream, 300 // BLOCK, 0)
    assert frames == 300 - (300 // BLOCK) * BLOCK


@pytest.mark.heavy
def test_the_pyramid_holds_every_tile_at_every_sampled_frame() -> None:
    stream = _streamed().stream
    raw = gzip.decompress(stream.shifts(3, 0))
    magic, level, block, samples, tiles = struct.unpack("<4sIIII", raw[:20])
    shifts = np.frombuffer(raw[20:], np.int32).reshape(samples, tiles, 3) / SHIFT_SCALE
    assert (magic, level, block, tiles) == (b"CVS2", 3, 0, stream.tiles)
    assert samples == min(BLOCK, -(-300 // 8))
    moved = stream.placed(8 * 5) - stream.reference
    guest = int(stream.tile_of[6])
    assert shifts[5, guest] == pytest.approx(moved[6:].mean(axis=0), abs=1 / SHIFT_SCALE)


def test_a_piece_nobody_was_handed_is_not_there() -> None:
    view = _streamed()
    token = view.stream.token
    assert stream_serving.answer(f"/frames/{token}/chunk/0/0")[0] == 200
    assert stream_serving.answer(f"/secret/frames/{token}/chunk/0/0")[0] == 200
    assert stream_serving.answer(f"/frames/{'0' * 24}/chunk/0/0")[0] == 404
    assert stream_serving.answer(f"/frames/{token}/chunk/999/0")[0] == 404
    assert stream_serving.answer(f"/frames/{token}/nothing/0/0")[0] == 404


@pytest.mark.heavy
def test_the_kernel_serves_the_pieces_over_loopback() -> None:
    view = _streamed()
    base = view.document["frames"]["stream"]["urls"][1]
    answer = urllib.request.urlopen(f"{base}/{view.stream.token}/chunk/1/0", timeout=10)
    assert answer.read() == view.stream.chunk(1, 0)
    assert answer.headers["Cache-Control"] == "no-store"


@pytest.mark.heavy
def test_a_run_small_enough_to_embed_is_embedded_unless_asked() -> None:
    walk = Walk(20)
    assert "storage=packed" in repr(cavitas.View(cavitas.Trajectory(walk.structure, walk[0:20])))




def _hundred_thousand_frames_in_the_browser(tmp_path: Path, *flags: str) -> None:
    walk = Jump(100_000)
    view = cavitas.View(cavitas.Trajectory(walk.structure, walk, stream=True))
    assert "storage=streamed" in repr(view)
    view.serve()
    try:
        expected = {
            "count": 100_000,
            "frames": {str(f): view.stream.placed(f).tolist() for f in (12345, 99999)},
            "cuts": 1,
            "block": BLOCK,
        }
        path = tmp_path / "expected.json"
        path.write_text(json.dumps(expected))
        web = Path(cavitas.__file__).resolve().parents[1] / "web"
        result = subprocess.run(
            ["node", "scripts/stream.test.mjs", view.url, str(path), *flags],
            cwd=web,
            capture_output=True,
            text=True,
            timeout=300,
        )
        assert result.returncode == 0, result.stdout + result.stderr
    finally:
        view.stop()


class Vibrating:
    """The ALF cell repeated 6 x 6 x 6 (22,464 sites), every site vibrating about its place, made on request."""

    def __init__(self, count: int) -> None:
        self.structure = Structure.from_file(Path(__file__).parent / "data" / "Al_0co2_empty.cif")
        self.structure.make_supercell([6, 6, 6])
        self.reference = self.structure.cart_coords
        self.phase = np.arange(len(self.structure))[:, None] * np.array([0.1, 0.2, 0.3])
        self.shape = (count, len(self.structure), 3)

    def frame(self, index: int) -> np.ndarray:
        return self.reference + 0.05 * np.sin(0.3 * index + self.phase)

    def __getitem__(self, key):
        if isinstance(key, slice):
            return np.stack([self.frame(index) for index in range(*key.indices(self.shape[0]))])
        return self.frame(int(key))


#: What the page may hold of `Vibrating`'s run in the buffering test: about three chunks of every group.
BUFFER_TEST_BUDGET = 32 * 2**20

@pytest.mark.slow
@pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")
def test_a_streamed_run_buffers_ahead_follows_a_seek_and_waits_for_its_frames_in_the_browser(chromium, tmp_path) -> None:
    walk = Vibrating(2048)
    view = cavitas.View(cavitas.Trajectory(walk.structure, walk, stream=True), cavities=[])
    view.document["frames"]["fps"] = 30.0
    view.serve()
    try:
        path = tmp_path / "expected.json"
        path.write_text(json.dumps({"sites": view.stream.sites, "span": view.stream.chunk_frames, "budget": BUFFER_TEST_BUDGET}))
        web = Path(cavitas.__file__).resolve().parents[1] / "web"
        result = subprocess.run(
            ["node", "scripts/stream-buffer.test.mjs", view.url, str(path)],
            cwd=web,
            capture_output=True,
            text=True,
            timeout=300,
        )
        assert result.returncode == 0, result.stdout + result.stderr
    finally:
        view.stop()


@pytest.mark.slow
@pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")
def test_a_run_composed_in_a_worker_plays_from_memory_without_composing_on_the_page_in_the_browser(chromium, tmp_path) -> None:
    walk = Vibrating(256)
    view = cavitas.View(cavitas.Trajectory(walk.structure, walk, stream=True), cavities=[])
    view.document["frames"]["fps"] = 30.0
    view.serve()
    try:
        path = tmp_path / "expected.json"
        path.write_text(json.dumps({"count": view.stream.count}))
        web = Path(cavitas.__file__).resolve().parents[1] / "web"
        result = subprocess.run(
            ["node", "scripts/stream-composer.test.mjs", view.url, str(path)],
            cwd=web,
            capture_output=True,
            text=True,
            timeout=300,
        )
        assert result.returncode == 0, result.stdout + result.stderr
    finally:
        view.stop()


@pytest.mark.slow
@pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")
def test_a_run_composed_in_a_worker_and_drawn_by_webgpu_plays_round_the_seam_in_the_browser(chromium, tmp_path) -> None:
    walk = Vibrating(64)
    view = cavitas.View(cavitas.Trajectory(walk.structure, walk, stream=True), cavities=[])
    view.document["frames"]["fps"] = 30.0
    view.serve()
    try:
        path = tmp_path / "expected.json"
        path.write_text(json.dumps({"count": view.stream.count}))
        web = Path(cavitas.__file__).resolve().parents[1] / "web"
        result = subprocess.run(
            ["node", "scripts/webgpu-playback.test.mjs", view.url, str(path)],
            cwd=web,
            capture_output=True,
            text=True,
            timeout=300,
        )
        assert result.returncode == 0, result.stdout + result.stderr
    finally:
        view.stop()


@pytest.mark.slow
@pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")
def test_a_split_of_two_streamed_runs_waits_and_plays_on_together_in_the_browser(chromium, tmp_path) -> None:
    views = []
    for title in ("left", "right"):
        walk = Vibrating(1024)
        view = cavitas.View(cavitas.Trajectory(walk.structure, walk, stream=True), cavities=[], title=title)
        view.document["frames"]["fps"] = 30.0
        views.append(view)
    split = cavitas.Split(*views)
    split.serve()
    try:
        path = tmp_path / "expected.json"
        path.write_text(json.dumps({"span": views[0].stream.chunk_frames, "tokens": [view.stream.token for view in views]}))
        web = Path(cavitas.__file__).resolve().parents[1] / "web"
        result = subprocess.run(
            ["node", "scripts/stream-split.test.mjs", split.url, str(path)],
            cwd=web,
            capture_output=True,
            text=True,
            timeout=300,
        )
        assert result.returncode == 0, result.stdout + result.stderr
    finally:
        split.stop()


@pytest.mark.slow
@pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")
def test_a_hundred_thousand_frames_seek_play_and_stay_bounded_in_the_browser(chromium, tmp_path) -> None:
    _hundred_thousand_frames_in_the_browser(tmp_path)


@pytest.mark.slow
@pytest.mark.performance
@pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")
def test_a_hundred_thousand_frames_seek_and_play_in_time(chromium, tmp_path) -> None:
    _hundred_thousand_frames_in_the_browser(tmp_path, "--timing")


@pytest.mark.heavy
def test_a_block_s_gaps_say_where_the_framework_jumped() -> None:
    walk = Jump(300)
    stream = cavitas.View(cavitas.Trajectory(walk.structure, walk, stream=True)).stream
    raw = gzip.decompress(stream.gaps(1))
    magic, block, frames = struct.unpack("<4sII", raw[:12])
    worst = np.frombuffer(raw, np.float32, frames, 12)
    assert (magic, block, frames) == (b"CVG1", 1, BLOCK)
    assert worst[100 - BLOCK] == pytest.approx(3.0, abs=0.2)
    assert np.delete(worst, 100 - BLOCK).max() < 0.2
    first = np.frombuffer(gzip.decompress(stream.gaps(0)), np.float32, BLOCK, 12)
    assert first[0] == 0.0 and first.max() < 0.2
    assert stream_serving.answer(f"/frames/{stream.token}/gaps/1/0") == (200, stream.gaps(1))
    assert stream.document(["frames"])["matchTolerance"] == streams.MATCH_TOLERANCE


@pytest.mark.heavy
def test_a_streamed_run_s_cavities_are_not_followed_and_it_says_so() -> None:
    answer = _streamed().search_request({"track": True})
    assert not answer["ok"]
    assert "streamed" in answer["error"] and "cavitas.show(frames" in answer["error"]


def test_a_large_run_s_shorter_chunks_decode_to_the_whole_block_s_values(monkeypatch) -> None:
    walk = Walk(BLOCK * 2 + 5)
    whole = cavitas.View(cavitas.Trajectory(walk.structure, walk, stream=True)).stream
    monkeypatch.setattr(streams, "CHUNK_SET_BYTES", whole.sites * 8 * 6)
    parted = cavitas.View(cavitas.Trajectory(walk.structure, walk, stream=True)).stream
    assert (whole.chunk_frames, parted.chunk_frames) == (BLOCK, 8)
    assert parted.document(["frames"])["chunk"] == 8
    for block in (0, 2):
        frames, _tiles, boxes, decoded = _decoded_with_boxes(whole, block, 0)
        parts = [_decoded_with_boxes(parted, index, 0) for index in range(block * 8, block * 8 + -(-frames // 8))]
        assert sum(part[0] for part in parts) == frames
        assert np.array_equal(np.concatenate([part[3] for part in parts]), decoded)
        assert np.array_equal(np.concatenate([part[2] for part in parts]), boxes)


def test_what_a_stream_keeps_built_is_bounded_in_bytes(monkeypatch) -> None:
    stream = _streamed(BLOCK * 6).stream
    size = len(stream.chunk(0, 0))
    monkeypatch.setattr(streams, "CACHED_BYTES", 2 * size + 1)
    for block in range(6):
        stream.chunk(block, 0)
    assert sum(len(piece) for piece in stream._cache.values()) <= 2 * size + 1 < 6 * size


def test_a_block_s_tile_boxes_outlive_the_pieces_scrubbed_through_after_them(monkeypatch) -> None:
    walk = Walk(BLOCK * 6)
    monkeypatch.setattr(streams, "CHUNK_SET_BYTES", len(walk.structure) * 8 * 6)
    stream = cavitas.View(cavitas.Trajectory(walk.structure, walk, stream=True)).stream
    stream.chunk(0, 0)
    monkeypatch.setattr(streams, "CACHED_BYTES", 2 * len(stream.chunk(1, 0)) + 1)
    for index in range(8, 6 * 8):
        stream.chunk(index, 0)
    placed: list[int] = []
    frames_placed = stream.frames_placed
    monkeypatch.setattr(stream, "frames_placed", lambda frames, sites=None: placed.append(len(frames)) or frames_placed(frames, sites))
    stream.chunk(2, 0)
    assert placed == [8]


@pytest.mark.heavy
def test_a_piece_the_page_cancelled_while_it_waited_its_turn_is_never_built(monkeypatch) -> None:
    import socket
    import time

    view = _streamed()
    built: list[tuple[int, int]] = []
    monkeypatch.setattr(view.stream, "chunk", lambda index, group: built.append((index, group)) or b"")
    host, port = stream_serving.standalone_url().split("//")[1].split("/")[0].split(":")
    with stream_serving._building:
        cancelled = socket.create_connection((host, int(port)))
        cancelled.sendall(f"GET /frames/{view.stream.token}/chunk/1/0 HTTP/1.1\r\nHost: x\r\n\r\n".encode())
        time.sleep(0.2)
        cancelled.close()
    answered = urllib.request.urlopen(f"{stream_serving.standalone_url()}/{view.stream.token}/chunk/2/0", timeout=10)
    assert answered.status == 200
    assert built == [(2, 0)]


def test_a_stream_is_served_while_its_view_lives_and_not_after() -> None:
    """Once its view goes, a stream stops being served as soon as the background walk and encoder finish the block they hold it for."""
    import gc
    import time

    view = _streamed()
    token = view.stream.token
    assert stream_serving.answer(f"/frames/{token}/chunk/0/0")[0] == 200
    del view
    deadline = time.monotonic() + 10
    while stream_serving.answer(f"/frames/{token}/chunk/0/0")[0] == 200 and time.monotonic() < deadline:
        gc.collect()
        time.sleep(0.05)
    assert stream_serving.answer(f"/frames/{token}/chunk/0/0")[0] == 404


def test_the_minimum_image_is_the_nearest_of_every_image_in_a_skewed_cell() -> None:
    from itertools import product

    from cavitas.studio.trajectory import _minimum_image_lengths

    lattice = Lattice.from_parameters(7.0, 9.0, 11.0, 70, 80, 110)
    rng = np.random.default_rng(3)
    steps = np.concatenate([rng.normal(0, 0.3, (500, 3)), rng.uniform(-12, 12, (500, 3))])
    reduced = lattice.lll_matrix
    fractional = steps @ np.linalg.inv(reduced)
    fractional -= np.round(fractional)
    best = np.full(len(steps), np.inf)
    for image in product((-1, 0, 1), repeat=3):
        cartesian = (fractional + image) @ reduced
        best = np.minimum(best, np.einsum("ij,ij->i", cartesian, cartesian))
    assert np.array_equal(_minimum_image_lengths(lattice, steps), np.sqrt(best))
