"""A streamed run past the points path's threshold, as the 10.1 M-site run M4 is: its pieces arrive at once, and it
opens and plays through the points path though its first frame declines a contact."""

from __future__ import annotations

import http.client
import json
import shutil
import struct
import subprocess
import time
from pathlib import Path
from urllib.parse import urlsplit

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas

#: Kept-alive answers slower than this were held back by Nagle until the page acknowledged the headers (40 ms).
PROMPT_S = 0.02


class Declining:
    """The ALF cell repeated `repeat` times along each axis, one Al-O pair stretched past the bonding rule's cutoff to
    2.55 A, so the first frame declines a contact, and every site vibrating about its place, made on request."""

    def __init__(self, count: int, repeat: int) -> None:
        self.structure = Structure.from_file(Path(__file__).parent / "data" / "Al_0co2_empty.cif")
        self.structure.make_supercell([repeat] * 3)
        coords = self.structure.cart_coords
        middle = self.structure.lattice.get_cartesian_coords([0.5, 0.5, 0.5])
        of = lambda symbol: [site for site, specie in enumerate(self.structure.species) if specie.symbol == symbol]  # noqa: E731
        aluminium = min(of("Al"), key=lambda site: np.linalg.norm(coords[site] - middle))
        oxygen = min(of("O"), key=lambda site: np.linalg.norm(coords[site] - coords[aluminium]))
        reach = self.structure[oxygen].coords - self.structure[aluminium].coords
        self.structure.replace(oxygen, "O", self.structure[aluminium].coords + reach / np.linalg.norm(reach) * 2.55,
                               coords_are_cartesian=True)
        self.reference = self.structure.cart_coords
        self.phase = np.arange(len(self.structure))[:, None] * np.array([0.1, 0.2, 0.3])
        self.shape = (count, len(self.structure), 3)

    def frame(self, index: int) -> np.ndarray:
        return self.reference + 0.03 * np.sin(0.3 * index + self.phase)

    def __getitem__(self, key):
        if isinstance(key, slice):
            return np.stack([self.frame(index) for index in range(*key.indices(self.shape[0]))])
        return self.frame(int(key))


@pytest.mark.heavy
def test_a_kept_alive_connection_answers_each_piece_at_once() -> None:
    run = Declining(16, 2)
    view = cavitas.View(cavitas.Trajectory(run.structure, run, stream=True), cavities=[])
    base = urlsplit(view.document["frames"]["stream"]["urls"][1])
    connection = http.client.HTTPConnection(base.hostname, base.port, timeout=10)
    took = []
    for frame in range(6):
        began = time.perf_counter()
        connection.request("GET", f"{base.path}/{view.stream.token}/frame/{frame}/0")
        answer = connection.getresponse()
        assert answer.status == 200
        answer.read()
        took.append(time.perf_counter() - began)
    connection.close()
    assert sorted(took)[len(took) // 2] < PROMPT_S, took


@pytest.mark.heavy
def test_a_whole_frame_is_every_site_packed_in_its_block_s_boxes_as_the_card_decodes_it_and_sent_ungzipped(monkeypatch) -> None:
    from cavitas.studio import stream_serving
    from cavitas.studio.stream_whole import boxes_piece, whole_frame

    run = Declining(16, 2)
    view = cavitas.View(cavitas.Trajectory(run.structure, run, stream=True), cavities=[])
    stream = view.stream
    body, boxes = whole_frame(stream, 5), boxes_piece(stream, 0)
    magic, frame, sites, block = struct.unpack_from("<4sIII", body)
    assert (magic, frame, sites, block) == (b"CVW2", 5, stream.sites, 0)
    magic, block, tiles, _ = struct.unpack_from("<4sIII", boxes)
    assert (magic, block, tiles) == (b"CVB1", 0, stream.tiles)
    meta = np.frombuffer(boxes, "<f4", tiles * 8, 16).reshape(tiles, 8)
    integers = np.frombuffer(body, "<u2", sites * 3, 16).reshape(sites, 3).astype(np.float32)
    order = np.concatenate(stream.group_sites)
    tile = stream.tile_of[order]
    decoded = meta[tile, 0:3] + integers * (meta[tile, 4:7] / np.float32(65535))
    half = meta[:, 4:7].max() / 65535 / 2
    assert np.abs(decoded - stream.placed(5)[order]).max() <= 1.5 * half + 1e-6
    assert view.document["frames"]["stream"]["whole"] is False
    assert stream_serving.answer(f"/frames/{stream.token}/whole/5/0")[0] == 404
    monkeypatch.setattr(stream_serving, "WHOLE_FROM_SITES", 0)
    assert stream_serving.answer(f"/frames/{stream.token}/whole/5/0") == (200, body)
    assert stream_serving.answer(f"/frames/{stream.token}/boxes/0/0") == (200, boxes)
    base = urlsplit(view.document["frames"]["stream"]["urls"][1])
    connection = http.client.HTTPConnection(base.hostname, base.port, timeout=10)
    for piece, sent in ((f"whole/5/0", body), ("boxes/0/0", boxes)):
        connection.request("GET", f"{base.path}/{stream.token}/{piece}")
        answer = connection.getresponse()
        assert answer.getheader("Content-Encoding") is None and answer.read() == sent
    connection.close()


class Disordered:
    """Not the ALF framework: 97,336 Si and Ge atoms at random in a triclinic box, each a random 0.3 A off a 2.45 A
    grid, so the first frame bonds one network and declines many contacts, and every frame moves every atom a fresh
    random 0.05 A."""

    def __init__(self, count: int, side: int = 46) -> None:
        rng = np.random.default_rng(23)
        lattice = Lattice.from_parameters(side * 2.45, side * 2.45 * 1.1, side * 2.45 * 0.9, 80, 95, 105)
        grid = np.stack(np.meshgrid(*[np.arange(side)] * 3, indexing="ij"), -1).reshape(-1, 3) / side
        self.reference = lattice.get_cartesian_coords(grid) + rng.normal(0, 0.3, (len(grid), 3))
        self.structure = Structure(lattice, rng.choice(["Si", "Ge"], len(grid)), self.reference,
                                   coords_are_cartesian=True)
        self.shape = (count, len(grid), 3)

    def frame(self, index: int) -> np.ndarray:
        return self.reference + np.random.default_rng(index).normal(0, 0.05, self.reference.shape)

    def __getitem__(self, key):
        if isinstance(key, slice):
            return np.stack([self.frame(index) for index in range(*key.indices(self.shape[0]))])
        return self.frame(int(key))


@pytest.mark.slow
@pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")
@pytest.mark.parametrize(
    ("make", "whole"),
    [(lambda: Declining(16, 10), False), (lambda: Disordered(16), False), (lambda: Declining(16, 10), True)],
    ids=["alf-one-declined", "disordered-triclinic", "alf-whole-frames"],
)
def test_a_streamed_run_declining_contacts_opens_and_plays_through_the_points_path_in_the_browser(
    make, whole, chromium, tmp_path, monkeypatch
) -> None:
    from cavitas.studio import stream_serving, stream_whole, streams

    # Whole frames from the first site, as a run past the points path's threshold has them (`stream_whole.py`).
    for module in (stream_serving, stream_whole, streams):
        monkeypatch.setattr(module, "WHOLE_FROM_SITES", 0 if whole else stream_whole.WHOLE_FROM_SITES)
    run = make()
    view = cavitas.View(cavitas.Trajectory(run.structure, run, stream=True), cavities=[])
    assert view.document["frames"]["stream"]["whole"] is whole
    declined = view.document["declined"]
    assert declined, "the run must decline a contact"
    view.document["frames"]["fps"] = 30.0
    view.serve()
    try:
        path = tmp_path / "expected.json"
        within = next(contact for contact in declined if not any(contact.get("image") or [0, 0, 0]))
        dash = (run.reference[within["start"]] + run.reference[within["end"]]) / 2
        path.write_text(json.dumps({"count": view.stream.count, "sites": view.stream.sites, "declined": len(declined),
                                    "dash": dash.tolist()}))
        web = Path(cavitas.__file__).resolve().parents[1] / "web"
        result = subprocess.run(
            ["node", "scripts/points-md.test.mjs", view.url, str(path)],
            cwd=web,
            capture_output=True,
            text=True,
            timeout=300,
        )
        assert result.returncode == 0, result.stdout + result.stderr
    finally:
        view.stop()
