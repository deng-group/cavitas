"""A packed column's bytes: base64 chunks inside the document, or binary pages fetched beside it.

A block is ``{"dtype", "shape", "chunks"}``: little-endian values of ``dtype``,
row-major in ``shape``, cut into base64 chunks of at most :data:`CHUNK_ROWS`
rows. A block of values wider than a byte carries ``"planes": true``: each
chunk holds its values' first bytes, then their second bytes, and so on, which
gzip packs tighter.

A document packed for a page that can fetch (`document_codec.packed` with
``pieces``) carries a block of :data:`PAGE_FROM_BYTES` or more as
``{"dtype", "shape", "piece"}`` instead: the block is number ``piece`` of the
scene's :class:`ScenePieces`, served as pages of :data:`PAGE_ROWS` rows,
``scene/<piece>/<page>`` under the scene's token, each page laid out as a chunk
is (planes included) and gzipped on the wire. The page's ``pieces`` record says
where to ask (``web/src/document/pieces.ts``).
"""

from __future__ import annotations

import base64
import contextvars
import gzip
import secrets
import threading
from collections.abc import Mapping
from typing import Any

import numpy as np

CHUNK_ROWS = 65_536
_DTYPES = {"u8": "<u1", "u16": "<u2", "u32": "<u4", "i32": "<i4", "f32": "<f4", "f64": "<f8"}

#: Rows a binary page holds: a page of a million coordinates is 12 MB as ``f32``, few enough requests at ten million
#: sites and little enough held twice while the page decodes it.
PAGE_ROWS = 1 << 20
#: The smallest block sent as pages; anything less rides in the document as base64.
PAGE_FROM_BYTES = 1 << 16
#: gzip's level for a page. Level 1 packs planed coordinates within a few percent of level 6 at several times the speed.
PAGE_LEVEL = 1

_PIECES: contextvars.ContextVar["ScenePieces | None"] = contextvars.ContextVar("cavitas_scene_pieces", default=None)


def _same(a: np.ndarray, b: np.ndarray) -> bool:
    """Whether two arrays are one: the same memory read the same way."""
    return a.dtype == b.dtype and a.shape == b.shape and a.strides == b.strides and a.__array_interface__["data"][0] == b.__array_interface__["data"][0]


class ScenePieces:
    """A scene's large blocks, held as the arrays they are and served as gzipped binary pages under a token."""

    def __init__(self) -> None:
        self.token = secrets.token_hex(8)
        self.blocks: list[np.ndarray] = []
        #: The arrays its layers are drawn from and the type each is sent as, asked for whole or a frame at a time (`layer`).
        self.arrays: list[tuple[np.ndarray, str] | None] = []
        #: Where the page was told to ask (`record`), which a deferred polyhedra reply names again.
        self.urls: list[str] = []
        #: The polyhedra a live page was sent none of yet, and how many sites they stand on
        #: (`document_codec.polyhedra_reply`); the reply once built, gzipped; and what lets one request build it.
        self.deferred_polyhedra: tuple[Any, int] | None = None
        self.polyhedra_reply: bytes | None = None
        self.polyhedra_lock = threading.Lock()
        self._adding = threading.Lock()

    def add(self, array: np.ndarray) -> int:
        with self._adding:
            self.blocks.append(array)
            return len(self.blocks) - 1

    def serve(self, array: np.ndarray, dtype: str) -> int:
        """Take one array of a layer, sent as ``dtype``; its number is what the page asks for it by."""
        with self._adding:
            known = next((at for at, held in enumerate(self.arrays) if held and _same(held[0], array) and held[1] == dtype), None)
            if known is None:
                self.arrays.append((array, dtype))
            return len(self.arrays) - 1 if known is None else known

    def layer(self, number: int, frame: int | None = None) -> bytes:
        """Array ``number``, or one frame of it, as raw little-endian values, gzipped."""
        array, dtype = self.arrays[number]
        values = np.asarray(array if frame is None else array[frame]).astype(dtype, copy=False)
        return gzip.compress(np.ascontiguousarray(values).tobytes(), compresslevel=PAGE_LEVEL, mtime=0)

    def pages(self, piece: int) -> int:
        return -(-len(self.blocks[piece]) // PAGE_ROWS)

    def page(self, piece: int, at: int) -> bytes:
        """Page ``at`` of block ``piece``, laid out as a chunk is and gzipped."""
        array = self.blocks[piece][at * PAGE_ROWS : (at + 1) * PAGE_ROWS]
        return gzip.compress(_planed(array.tobytes(), array.dtype.itemsize), compresslevel=PAGE_LEVEL, mtime=0)

    def record(self, urls: list[str], first: int = 0) -> dict[str, Any]:
        """What the page needs to fetch them: the token, where to ask, the rows a page, and how much there is, from
        block ``first`` on."""
        self.urls = list(urls)
        blocks = range(first, len(self.blocks))
        return {
            "token": self.token,
            "urls": urls,
            "rows": PAGE_ROWS,
            "pages": sum(self.pages(piece) for piece in blocks),
            "bytes": int(sum(self.blocks[piece].nbytes for piece in blocks)),
        }


def collecting(pieces: "ScenePieces | None") -> contextvars.Token:
    """Write large blocks into ``pieces`` until :func:`stop_collecting` is given the returned token."""
    return _PIECES.set(pieces)


def stop_collecting(token: contextvars.Token) -> None:
    _PIECES.reset(token)


def _is_block(held: Any) -> bool:
    return isinstance(held, Mapping) and "dtype" in held


def _is_packed(collection: Any) -> bool:
    return isinstance(collection, Mapping) and "columns" in collection


def _index_dtype(size: int) -> str:
    return "u8" if size <= 0xFF else "u16" if size <= 0xFFFF else "u32"


def _block(values: Any, dtype: str, shape: tuple[int, ...]) -> dict[str, Any]:
    array = np.asarray(values)
    if array.dtype != np.dtype(_DTYPES[dtype]):
        array = np.asarray(values, dtype=np.float64 if dtype in ("f32", "f64") else np.int64)
        if dtype not in ("f32", "f64"):
            limits = np.iinfo(np.dtype(_DTYPES[dtype]))
            if array.size and (array.min() < limits.min or array.max() > limits.max):
                raise ValueError(f"a value does not fit {dtype}")
        array = array.astype(_DTYPES[dtype])
    array = np.ascontiguousarray(array.reshape(shape))
    width = array.dtype.itemsize
    sink = _PIECES.get()
    if sink is not None and array.nbytes >= PAGE_FROM_BYTES:
        return {"dtype": dtype, "shape": list(shape), "piece": sink.add(array), **({"planes": True} if width > 1 else {})}
    chunks = [
        base64.b64encode(_planed(array[start : start + CHUNK_ROWS].tobytes(), width)).decode("ascii")
        for start in range(0, shape[0], CHUNK_ROWS)
    ]
    return {"dtype": dtype, "shape": list(shape), "chunks": chunks, **({"planes": True} if width > 1 else {})}


def _planed(raw: bytes, width: int) -> bytes:
    return np.frombuffer(raw, np.uint8).reshape(-1, width).T.tobytes() if width > 1 else raw


def _unplaned(raw: bytes, width: int) -> bytes:
    if len(raw) % width:
        raise ValueError("a packed column's chunk ends inside a value")
    return np.frombuffer(raw, np.uint8).reshape(width, -1).T.tobytes()


def _values(block: Mapping[str, Any], shape: tuple[int, ...]) -> np.ndarray:
    dtype = block.get("dtype")
    if dtype not in _DTYPES:
        raise ValueError(f"a packed column is {dtype!r}, not one of {', '.join(_DTYPES)}")
    if tuple(block.get("shape", ())) != shape:
        raise ValueError(f"a packed column is shaped {block.get('shape')}, expected {list(shape)}")
    width = np.dtype(_DTYPES[dtype]).itemsize
    chunks = (base64.b64decode(chunk) for chunk in block.get("chunks", []))
    raw = b"".join(_unplaned(chunk, width) for chunk in chunks) if block.get("planes") else b"".join(chunks)
    array = np.frombuffer(raw, dtype=_DTYPES[dtype])
    if array.size != int(np.prod(shape)):
        raise ValueError(f"a packed column holds {array.size} values, expected {int(np.prod(shape))}")
    return array.reshape(shape)


def _names(values: list[str], names: str, index: str) -> dict[str, Any]:
    """``values`` as the list of distinct ones, first-seen, and a column of indices into it."""
    listed = list(dict.fromkeys(values))
    at = {name: place for place, name in enumerate(listed)}
    return {names: listed, index: _block([at[value] for value in values], _index_dtype(len(listed)), (len(values),))}


def _ragged(rows: np.ndarray, starts: np.ndarray) -> list[list[Any]]:
    """``rows`` cut at ``starts``, a list of rows a solid."""
    listed = rows.tolist()
    bounds = starts.tolist()
    return [listed[low:high] for low, high in zip(bounds[:-1], bounds[1:])]


def _named(packed_collection: Mapping[str, Any], names: str, index: str, count: int) -> list[str]:
    """Each row's name, from the list ``names`` and a column ``index`` into it."""
    listed = list(packed_collection[names])
    which = _column(packed_collection, index, (count,))
    if count and which.max() >= len(listed):
        raise ValueError(f"a packed {index} names past the {len(listed)} {names} it lists")
    return [listed[at] for at in which]


def _starts(packed_collection: Mapping[str, Any], key: str, count: int) -> np.ndarray:
    """Offsets into a flat column, a row each and one past the last: from 0, never going back."""
    starts = _column(packed_collection, key, (count + 1,)).astype(np.int64)
    if starts[0] != 0 or (np.diff(starts) < 0).any():
        raise ValueError(f"a packed {key} does not start at 0 and only grow")
    return starts


def _column(packed_collection: Mapping[str, Any], key: str, shape: tuple[int, ...]) -> np.ndarray:
    """The block at ``key``, a malformed one refused by that name."""
    held = packed_collection.get(key)
    if not _is_block(held):
        raise ValueError(f"a packed {key} is not a column")
    try:
        return _values(held, shape)
    except ValueError as error:
        raise ValueError(f"a packed {key}: {error}") from error
