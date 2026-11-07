"""A streamed run's pieces carried over the widget's comm as binary buffers."""

from __future__ import annotations

import threading
import time
from typing import Any

import pytest

from cavitas.studio import comm_pieces, stream_serving
from cavitas.studio.comm_pieces import PieceCarrier


class Outbox:
    """What a carrier sent, as the widget's ``send`` would have carried it."""

    def __init__(self) -> None:
        self.sent: list[tuple[dict, list[bytes]]] = []
        self.arrived = threading.Condition()

    def __call__(self, content: dict, buffers: list[bytes]) -> None:
        with self.arrived:
            self.sent.append((content, list(buffers)))
            self.arrived.notify_all()

    def wait_for(self, pieces: int, timeout: float = 10.0) -> dict:
        """Every piece answered so far, by id, once there are ``pieces`` of them."""
        with self.arrived:
            self.arrived.wait_for(lambda: len(self.answers()) >= pieces, timeout)
        return self.answers()

    def answers(self) -> dict:
        found = {}
        for content, buffers in self.sent:
            for piece, status, body in zip(content.get("ids", ()), content.get("status", ()), buffers):
                found[piece] = (status, body)
        return found


def _streamed() -> Any:
    """A Ni-O chain vibrating for 300 frames, streamed."""
    import numpy as np
    from pymatgen.core import Lattice, Structure

    import cavitas

    chain = Structure(Lattice.cubic(9.0), ["Ni", "O"] * 3, [[1.5 * at, 2.0, 2.0] for at in range(6)], coords_are_cartesian=True)
    wobble = 0.05 * np.sin(0.4 * np.arange(300)[:, None, None] + np.arange(6)[None, :, None])
    return cavitas.View(cavitas.Trajectory(chain, chain.cart_coords[None] + wobble, stream=True))


def _ask(carrier: PieceCarrier, *asks: tuple[int, str]) -> None:
    assert carrier.take({"cavitas": "pieces", "ask": [list(asked) for asked in asks]})


@pytest.mark.heavy
def test_a_piece_over_the_comm_is_the_served_routes_bytes() -> None:
    view = _streamed()
    token = view.stream.token
    outbox = Outbox()
    carrier = PieceCarrier(outbox)
    paths = ["chunk/0/0", "chunk/2/0", "frame/7/0", "shifts/0/1", "gaps/1/0", "chunk/999/0"]
    _ask(carrier, *[(at, f"{token}/{path}") for at, path in enumerate(paths)])
    answers = outbox.wait_for(len(paths))
    for at, path in enumerate(paths):
        status, body = stream_serving.answer(f"/frames/{token}/{path}")
        assert answers[at] == (status, body if status == 200 else b"")
    assert answers[5][0] == 404


def test_a_piece_cancelled_while_it_waits_is_never_built() -> None:
    release = threading.Event()
    built: list[str] = []

    def build(path: str) -> tuple[int, bytes]:
        built.append(path)
        release.wait(5)
        return 200, path.encode()

    outbox = Outbox()
    carrier = PieceCarrier(outbox, build)
    _ask(carrier, *[(piece, f"t/chunk/{piece}/0") for piece in range(5)])
    time.sleep(0.1)
    carrier.take({"cavitas": "pieces", "cancel": [2, 3]})
    release.set()
    answers = outbox.wait_for(3)
    assert sorted(answers) == [0, 1, 4]
    assert built == ["frames/t/chunk/0/0", "frames/t/chunk/1/0", "frames/t/chunk/4/0"]


def test_no_more_than_a_window_of_bytes_is_unacknowledged(monkeypatch) -> None:
    monkeypatch.setattr(comm_pieces, "WINDOW", 3000)
    monkeypatch.setattr(comm_pieces, "BATCH_BYTES", 1000)
    outbox = Outbox()
    carrier = PieceCarrier(outbox, lambda path: (200, b"x" * 1000))
    _ask(carrier, *[(piece, f"t/chunk/{piece}/0") for piece in range(10)])
    outbox.wait_for(3)
    time.sleep(0.3)
    assert len(outbox.answers()) == 3
    assert carrier.in_flight() == 3000
    for content, _ in list(outbox.sent):
        carrier.take({"cavitas": "pieces", "ack": content["batch"]})
    assert len(outbox.wait_for(6)) == 6


def test_small_pieces_ride_together_in_one_message() -> None:
    gate = threading.Event()
    outbox = Outbox()

    def build(path: str) -> tuple[int, bytes]:
        gate.wait(5)
        return 200, b"y" * 100

    carrier = PieceCarrier(outbox, build)
    _ask(carrier, *[(piece, f"t/frame/{piece}/0") for piece in range(20)])
    gate.set()
    outbox.wait_for(20)
    assert len(outbox.sent) < 20
    assert all(len(buffers) == len(content["ids"]) for content, buffers in outbox.sent)


def test_a_pyramid_block_being_built_does_not_hold_up_a_frame() -> None:
    pyramid = threading.Event()

    def build(path: str) -> tuple[int, bytes]:
        if "/shifts/" in path:
            pyramid.wait(5)
        return 200, b"z"

    outbox = Outbox()
    carrier = PieceCarrier(outbox, build)
    _ask(carrier, (0, "t/shifts/3/0"), (1, "t/frame/9/0"))
    assert list(outbox.wait_for(1, timeout=2)) == [1]
    pyramid.set()
    assert sorted(outbox.wait_for(2)) == [0, 1]


def test_a_message_that_is_not_about_pieces_is_left_alone() -> None:
    carrier = PieceCarrier(Outbox())
    assert not carrier.take({"cavitas": "state"})
    assert not carrier.take("pieces")


def test_the_page_is_told_a_cell_runs_only_when_its_messages_wait_for_cells() -> None:
    held, free = Outbox(), Outbox()
    carriers = [PieceCarrier(held), PieceCarrier(free)]
    for carrier, on_main_thread in zip(carriers, (True, False)):
        carrier.take({"cavitas": "pieces", "ack": 0}, on_main_thread)
        comm_pieces._carriers.add(carrier)
    comm_pieces._tell_all(busy=True)
    comm_pieces._tell_all(busy=False)
    assert held.sent == [({"cavitas": "pieces", "busy": True}, []), ({"cavitas": "pieces", "busy": False}, [])]
    assert free.sent == [({"cavitas": "pieces", "busy": False}, [])]


def test_the_widget_forwards_pieces_and_names_the_comm_to_its_frame() -> None:
    from cavitas.studio.transport import _WIDGET_JS

    assert 'window.__CAVITAS_PIECES__="comm"' in _WIDGET_JS
    assert 'data?.cavitas === "pieces"' in _WIDGET_JS
    assert 'model.on("msg:custom", onPieces)' in _WIDGET_JS
