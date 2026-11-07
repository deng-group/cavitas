"""A streamed run's pieces kept on disk: each built once by :class:`~cavitas.studio.streams.FrameStream`, then read back.

A page asks a stream for pieces by what they are and where: ``chunk/<index>/<group>``, ``frame/<frame>/<group>``,
``shifts/<level>/<block>`` and ``gaps/<block>/0``. Each is built from the trajectory once and written as one file of
exactly the bytes that were sent, under ``<root>/<RunId>/<kind>/<a>/<b>``, and every later request for it, in this
process or the next, is that file. The root is ``$CAVITAS_STORE``, else ``~/.cache/cavitas/store``.

A file a piece rather than an array store: a piece is opaque gzip bytes of its own length, served verbatim, so a file
is the exact store with nothing to decode, and a piece written to a temporary name and renamed is either whole or
absent, which is what makes an interrupted encode resume where it stopped.

The run is named by its :func:`run_id` (``spec/rust/columns.md``): the digest of its input bytes, so a changed
trajectory has a folder of its own. ``run.json`` beside the pieces names the sources and a digest of the stream's
layout -- the tiles and groups the pieces are cut along, and the formats they are written in -- and a folder whose
record disagrees is refused by name and served from the trajectory instead. Nothing here deletes a store.

Only a run read from a file is kept: a :class:`~cavitas.studio.readers.FrameFile` or a :class:`numpy.memmap`. Frames
made in the process die with it, and there is nothing to read again.
"""

from __future__ import annotations

import hashlib
import json
import time
import warnings
from pathlib import Path
from typing import Any

import numpy as np

# The run's identity, its digests and the remembered digests are the core's (`cavitas/identity.py`); the store
# keeps its own spellings of them.
from ..identity import RUN_SCHEMA, array_digest, file_source, store_root  # noqa: F401 - the store's public names
from ..identity import remembered as _remembered
from ..identity import run_id_of as run_id
from ..identity import write_whole as _write

SCHEMA = "cavitas-store/1"
#: The wire formats a stored piece is written in. A new format is a new layout, so an older store is refused.
FORMATS = ("CVC4", "CVS2", "CVG1")

def sources_of(coordinates: Any) -> list[dict[str, Any]] | None:
    """The input a run's frames are read from, each with its byte length and digest; ``None`` for frames held only
    in this process."""
    if isinstance(coordinates, np.memmap) and coordinates.filename:
        return [_array_source(coordinates)]
    paths = getattr(coordinates, "paths", None) or ([coordinates.path] if getattr(coordinates, "path", None) else [])
    return [file_source(Path(path)) for path in paths] or None


def run_sources(coordinates: Any) -> list[dict[str, Any]] | None:
    """The inputs that name a run for the page's own store of what it fetched (``web/src/state/frame-store.ts``):
    :func:`sources_of`, or an array held only in this process, hashed as a memmap is and never remembered, since no
    file names it. The kernel keeps no store of such a run; the page may, since it can read its pieces back."""
    found = sources_of(coordinates)
    if found is None and isinstance(coordinates, np.ndarray):
        data = np.ascontiguousarray(coordinates, dtype=coordinates.dtype.newbyteorder("<"))
        header = f"{data.dtype.str} {','.join(str(length) for length in data.shape)}\n".encode()
        found = [{"name": "", "bytes": len(header) + data.nbytes, "sha256": array_digest(header, data)}]
    return found


def _array_source(array: np.memmap) -> dict[str, Any]:
    """An array is hashed as ``"<dtype> <shape>\\n"`` and its bytes, C-contiguous and little-endian."""
    data = np.ascontiguousarray(array, dtype=array.dtype.newbyteorder("<"))
    header = f"{data.dtype.str} {','.join(str(length) for length in data.shape)}\n".encode()
    path = Path(array.filename)
    status = path.stat()
    key = f"array {path.resolve()} {status.st_size} {status.st_mtime_ns} {array.offset} {header.decode().strip()}"
    digest = _remembered(key, lambda: array_digest(header, data))
    return {"name": path.name, "bytes": len(header) + data.nbytes, "sha256": digest}


def layout_digest(stream: Any) -> str:
    """What a stream's pieces depend on besides its frames: the formats, the block and chunk lengths, the tiles, the
    groups and the first frame they were cut from."""
    from .streams import BLOCK, SHIFT_SCALE

    digest = hashlib.sha256(json.dumps([FORMATS, BLOCK, stream.chunk_frames, SHIFT_SCALE, stream.count]).encode())
    for part in (stream.reference, stream.tile_of, stream.group_of_tile, stream.members, stream.unit_starts):
        digest.update(np.ascontiguousarray(part, dtype=part.dtype.newbyteorder("<")).tobytes())
    for sites in stream.group_sites:
        digest.update(np.asarray(sites, dtype="<i8").tobytes())
    return digest.hexdigest()


def _identity(record: dict[str, Any], name: str) -> Any:
    """A record's field as it bears on identity: a source by its length and digest, never its name."""
    if name == "sources":
        return [(source.get("bytes"), source.get("sha256")) for source in record.get(name) or []]
    return record.get(name)


class PieceStore:
    """One run's folder of pieces."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder

    @classmethod
    def open(cls, stream: Any, sources: list[dict[str, Any]], root: Path | None = None) -> "PieceStore | None":
        """The store of this stream's run, made if there is none; ``None``, and a warning naming why, for a folder
        that belongs to another run or another layout."""
        run = run_id(sources)
        folder = (root or store_root()) / run
        record = {
            "schema": SCHEMA,
            "run": run,
            "sources": sources,
            "frames": stream.count,
            "sites": stream.sites,
            "layout": layout_digest(stream),
        }
        written = folder / "run.json"
        if not written.exists():
            _write(written, json.dumps(record, indent=1).encode())
            return cls(folder)
        found = json.loads(written.read_text())
        differs = [name for name in record if _identity(found, name) != _identity(record, name)]
        if differs:
            warnings.warn(
                f"the frame store at {folder} disagrees with this run on {', '.join(differs)}, so its pieces are "
                f"not served and the frames are read from the trajectory. Move {folder} aside to encode it again.",
                stacklevel=2,
            )
            return None
        return cls(folder)

    def _path(self, key: tuple[str, int, int]) -> Path:
        kind, first, second = key
        return self.folder / kind / str(first) / str(second)

    def get(self, key: tuple[str, int, int]) -> bytes | None:
        try:
            return self._path(key).read_bytes()
        except FileNotFoundError:
            return None

    def has(self, key: tuple[str, int, int]) -> bool:
        return self._path(key).exists()

    def put(self, key: tuple[str, int, int], value: bytes) -> None:
        if not self.has(key):
            _write(self._path(key), value)


def opened(stream: Any) -> PieceStore | None:
    """The store a stream's pieces are kept in, or ``None`` for frames held only in this process or a store refused."""
    sources = sources_of(stream.given)
    return PieceStore.open(stream, sources) if sources else None


def pieces(stream: Any) -> list[tuple[str, int, int]]:
    """Every piece a page can ask a stream for but a seek's frame: the coarser pyramid levels first, one of which a
    page asks for on opening, then each block's gaps, finest samples and chunks, in the order the frames lie; past
    :data:`~cavitas.studio.stream_whole.WHOLE_FROM_SITES`, whose page asks for whole frames, its frames whole."""
    from .streams import BLOCK
    from .stream_whole import BOXES_KIND, WHOLE_FROM_SITES, WHOLE_KIND

    blocks = -(-stream.count // BLOCK)
    chunks = -(-stream.count // stream.chunk_frames)
    per_block = BLOCK // stream.chunk_frames
    levels = max(0, int(np.ceil(np.log2(max(1, stream.count / BLOCK)))))
    coarse = [("shifts", level, at) for level in range(levels, 0, -1) for at in range(-(-blocks // 2**level))]
    fine = []
    for block in range(blocks):
        fine += [("gaps", block, 0), ("shifts", 0, block)]
        indices = range(block * per_block, min(chunks, (block + 1) * per_block))
        if stream.sites >= WHOLE_FROM_SITES:
            fine += [(BOXES_KIND, block, 0)]
            fine += [(WHOLE_KIND, frame, 0) for frame in range(block * BLOCK, min(stream.count, (block + 1) * BLOCK))]
        else:
            fine += [("chunk", index, group) for group in range(len(stream.group_sites)) for index in indices]
    return coarse + fine


def encode_ahead(held: Any, idle: Any, pause: float = 0.05) -> None:
    """Keep every piece of a stream's run on disk, in the order of :func:`pieces`, building each one only while
    ``idle()`` says no page is waiting on a piece; stops when the view holding the stream goes."""
    stream = held()
    if stream is None or (store := opened(stream)) is None:
        return
    stream.store = store
    keys = pieces(stream)
    del stream
    for key in keys:
        if store.has(key):
            continue
        while not idle():
            time.sleep(pause)
        if (stream := held()) is None:
            return
        store.put(key, stream.piece(key, remember=False))
        del stream
