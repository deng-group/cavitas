"""Where a page's streamed frames are asked for: the ``/frames`` route every server mounts.

A :class:`~cavitas.studio.streams.FrameStream` builds the bytes; this serves
them. A stream is registered under the token its page carries and answered for
as long as the view holding it lives. A request is
``/frames/<token>/<chunk|frame|shifts|gaps|whole|boxes>/<a>/<b>``, under whatever path the
server mounts it at. A large scene's columns are asked for the same way, as
``/frames/<token>/scene/<piece>/<page>`` (`codec_blocks.ScenePieces`), an array
its layers are drawn from as ``/frames/<token>/layer/<array>``, or one frame of
it as ``.../<array>/<frame>``, and the
polyhedra a live page was sent none of as ``/frames/<token>/polyhedra.json``. An array a feature's Python answered with
is ``/frames/<token>/compute/<number>/0`` (`feature_requests.Works`).
"""

from __future__ import annotations

import contextlib
import select
import socket
import threading
import time
import weakref
from typing import Any

from .stream_store import encode_ahead
from .streams import BLOCK, FrameStream
from .stream_whole import WHOLE_FROM_SITES

#: The streams the running process serves, by the token their page carries: each one for as long as a view
#: holding it lives, and not after.
_streams: "weakref.WeakValueDictionary[str, FrameStream]" = weakref.WeakValueDictionary()
_lock = threading.Lock()


#: The scenes whose large columns the running process serves as binary pages (`codec_blocks.ScenePieces`), by token,
#: for as long as the view holding them lives.
_scenes: "weakref.WeakValueDictionary[str, Any]" = weakref.WeakValueDictionary()


def register_scene(pieces: Any) -> str:
    """Serve a scene's pages from every server of this process and over every widget's comm, for as long as its view
    lives."""
    with _lock:
        _scenes[pieces.token] = pieces
    return pieces.token


#: The answers of features' Python that the running process serves, by token, for as long as their view lives.
_answers: "weakref.WeakValueDictionary[str, Any]" = weakref.WeakValueDictionary()


def register_answers(works: Any) -> None:
    with _lock:
        _answers[works.token] = works


def register(stream: FrameStream) -> str:
    """Serve this stream from every server of this process, under its token, for as long as its view lives."""
    with _lock:
        _streams[stream.token] = stream
    if len(stream.members):
        name = f"cavitas-walk-{stream.token[:6]}"
        threading.Thread(target=_walk, args=(weakref.ref(stream),), name=name, daemon=True).start()
    ahead = (weakref.ref(stream), idle)
    threading.Thread(target=encode_ahead, args=ahead, name=f"cavitas-store-{stream.token[:6]}", daemon=True).start()
    return stream.token


#: How long after a page's last request the kernel counts as idle, so encoding ahead never stands in a page's way.
IDLE_SECONDS = 0.5

_answering = 0
_last_answered = 0.0


def idle() -> bool:
    """Whether no request is being answered and none has been for :data:`IDLE_SECONDS`."""
    with _lock:
        return not _answering and time.monotonic() - _last_answered > IDLE_SECONDS


def _walk(held: "weakref.ref[FrameStream]") -> None:
    """Walk every molecule's path to the run's end, a block at a time, so no request waits on it; stop if its view
    goes."""
    block = 0
    while (stream := held()) is not None and block * BLOCK < stream.count:
        stream._image(block * BLOCK)
        del stream
        block += 1


def answer(path: str) -> tuple[int, bytes]:
    """The bytes a ``/frames/<token>/<chunk|frame|shifts|gaps>/<a>/<b>`` request asks for."""
    global _answering, _last_answered
    with _lock:
        _answering += 1
    try:
        return _answer(path)
    finally:
        with _lock:
            _answering -= 1
            _last_answered = time.monotonic()


def _answer(path: str) -> tuple[int, bytes]:
    parts = [part for part in path.split("?")[0].split("/") if part]
    if len(parts) >= 3 and parts[-3] == "frames" and parts[-1] == "polyhedra.json":
        return _scene_polyhedra(parts[-2])
    if (layer := _layer_array(parts)) is not None:
        return layer
    # Whatever the server mounts it under -- a secret path, a scene's name --
    # the request ends in `frames/<token>/<kind>/<a>/<b>`.
    if len(parts) < 5 or parts[-5] != "frames":
        return 404, b""
    token, kind, first, second = parts[-4:]
    if kind == "scene":
        return _scene_page(token, first, second)
    if kind == "compute":
        works = _answers.get(token)
        array = works.array(int(first)) if works is not None and first.isdigit() else None
        return (404, b"") if array is None else (200, array)
    stream = _streams.get(token)
    if stream is None or not (first.isdigit() and second.isdigit()):
        return 404, b""
    a, b = int(first), int(second)
    if kind == "chunk" and a * stream.chunk_frames < stream.count and b < len(stream.group_sites):
        return 200, stream.chunk(a, b)
    if kind == "frame" and a < stream.count and b < len(stream.group_sites):
        return 200, stream.frame_piece(a, b)
    if kind == "shifts" and a <= 30:
        return 200, stream.shifts(a, b)
    if kind == "whole" and a < stream.count and b == 0 and stream.sites >= WHOLE_FROM_SITES:
        return 200, stream.whole(a)
    if kind == "boxes" and a * BLOCK < stream.count and b == 0 and stream.sites >= WHOLE_FROM_SITES:
        return 200, stream.boxes(a)
    if kind == "gaps" and a * BLOCK < stream.count:
        return 200, stream.gaps(a)
    return 404, b""


def _scene_page(token: str, piece: str, page: str) -> tuple[int, bytes]:
    """Page ``page`` of block ``piece`` of the scene under ``token``: ``scene/<piece>/<page>``."""
    pieces = _scenes.get(token)
    if pieces is None or not (piece.isdigit() and page.isdigit()) or int(piece) >= len(pieces.blocks):
        return 404, b""
    if int(page) >= pieces.pages(int(piece)):
        return 404, b""
    return 200, pieces.page(int(piece), int(page))


def _layer_array(parts: list[str]) -> tuple[int, bytes] | None:
    """An array a layer is drawn from, ``frames/<token>/layer/<array>``, or one frame of it, ``.../<array>/<frame>``."""
    at = max((index for index in range(2, len(parts)) if parts[index] == "layer" and parts[index - 2] == "frames"), default=None)
    if at is None:
        return None
    pieces, numbers = _scenes.get(parts[at - 1]), parts[at + 1 :]
    if pieces is None or not 1 <= len(numbers) <= 2 or not all(one.isdigit() for one in numbers) or int(numbers[0]) >= len(pieces.arrays) or pieces.arrays[int(numbers[0])] is None:
        return 404, b""
    frame = int(numbers[1]) if len(numbers) == 2 else None
    if frame is not None and frame >= len(pieces.arrays[int(numbers[0])][0]):
        return 404, b""
    return 200, pieces.layer(int(numbers[0]), frame)


def _scene_polyhedra(token: str) -> tuple[int, bytes]:
    """The polyhedra a live page of the scene under ``token`` was sent none of: ``polyhedra.json``, gzipped, its
    large columns as pages of the same scene (`document_codec.polyhedra_reply`)."""
    from .document_codec import polyhedra_reply

    pieces = _scenes.get(token)
    reply = None if pieces is None else polyhedra_reply(pieces)
    return (404, b"") if reply is None else (200, reply)


#: Chunks and frames are built one at a time, so a request the page cancels while it waits its turn is never built:
#: at a million sites a seek cancels pieces faster than the kernel builds them, and each one built for nobody is
#: time taken from the frame under the playhead. A pyramid or gaps block, seconds of work at a million sites, is
#: built beside them rather than in their line.
_building = threading.Lock()
_IN_LINE = ("/chunk/", "/frame/")


def _hung_up(handler: Any) -> bool:
    """Whether the page has closed the request's connection, which is how it cancels one."""
    connection = handler.connection
    try:
        readable, _, _ = select.select([connection], [], [], 0)
        return bool(readable) and connection.recv(1, socket.MSG_PEEK) == b""
    except OSError:
        return True


def route(handler: Any) -> None:
    """The loopback route every server mounts at ``/frames``."""
    with _building if any(kind in handler.path for kind in _IN_LINE) else contextlib.nullcontext():
        if _hung_up(handler):
            handler.close_connection = True
            return
        status, body = answer(handler.path)
    handler.send_response(status)
    handler.send_header("Content-Type", "application/octet-stream")
    # Said, so the browser's network process inflates it rather than the page's own thread. A whole frame is sent as
    # it is kept: six bytes a site that nothing at either end codes (`stream_whole.py`). So is a feature's array.
    if body and not any(kind in handler.path for kind in ("/whole/", "/boxes/", "/compute/")):
        handler.send_header("Content-Encoding", "gzip")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Access-Control-Allow-Origin", "*")
    # The browser's frame store is the cache: kept in the HTTP cache too, every piece was written twice, and two
    # requests for one URL waited on each other.
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    handler.wfile.write(body)


_server: Any = None


def standalone_url() -> str:
    """A loopback server of its own for streams, for a page no server of ours delivered."""
    global _server
    from .serving import LoopbackServer

    with _lock:
        if _server is None:
            _server = LoopbackServer({("GET", "/frames"): route})
    return f"http://127.0.0.1:{_server.port}/frames"
