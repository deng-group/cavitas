"""A large streamed run's frames whole, packed as the page's card reads them, for a page reading a disk near it.

A chunk is one group of about 4,096 sites (:mod:`cavitas.studio.streams`), so a frame of 10.1 million sites is
2,483 requests, each delta-coded and gzipped. Past
:data:`WHOLE_FROM_SITES` a frame is also served whole, as ``whole/<frame>/0``: every site's xyz as three 16-bit
integers, 65535ths of its tile's box over the block of frames it lies in, in the groups' order, which is the packing
the page's card decodes (``web/src/viewer/gl/packed-positions.ts``) byte for byte; each block's boxes are
``boxes/<block>/0``, asked for once. Both are built once with array arithmetic over whole frames, kept in the run's
store on disk (:mod:`cavitas.studio.stream_store`) and sent as they are, ungzipped: six bytes a site against a chunk's
5.3, and nothing for either end to code. A box over the block, as a chunk's is, rather than the frame's own: at
10.1 M sites the boxes are 287,000 tiles, 9.2 MB a frame sent again with every frame.

``CVW2``: magic, frame, sites, block (four ``uint32``); each site's three integers in the groups' order
(``sites × 3`` ``uint16``). ``CVB1``: magic, block, tiles, 0 (four ``uint32``); each tile's origin xyz, 0, span xyz, 0
over the block (``tiles × 8`` ``float32``).
"""

from __future__ import annotations

import struct
import threading
from collections import OrderedDict
from typing import Any

import numpy as np

#: Sites from which a run's frames are served whole: the page's points path (`viewer/points/eligible.ts`
#: `POINTS_FROM_SITES`), whose frames are drawn packed and every tile of which is listed while it plays.
WHOLE_FROM_SITES = 2_000_000

STEPS = 65535

#: What a whole frame and a block's boxes are filed under in the run's store: named for their formats, so a store
#: written in another keeps its pieces apart and no layout is refused for them.
WHOLE_KIND = "whole-cvw2"
BOXES_KIND = "boxes-cvb1"


class WholeCache:
    """Packing data owned by one stream, with block boxes bounded like its chunk extents."""

    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.layout: tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray] | None = None
        self.boxes: OrderedDict[int, np.ndarray] = OrderedDict()
        self.bytes = 0


def _layout(stream: Any) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """The sites in the groups' order, each one's tile, that order sorted by tile, and where each tile starts."""
    cache = stream._whole_cache
    with cache.lock:
        if cache.layout is not None:
            return cache.layout
        order = np.concatenate(stream.group_sites).astype(np.int64)
        tile = stream.tile_of[order].astype(np.int64)
        by_tile = np.argsort(tile, kind="stable")
        starts = np.searchsorted(tile[by_tile], np.arange(stream.tiles))
        made = (order, tile, by_tile, starts)
        cache.layout = made
        return made


def block_meta(stream: Any, block: int) -> np.ndarray:
    """Each tile's origin and span over the block, ``tiles × 8`` float32 as the page's packing holds them."""
    from .streams import EXTENT_BYTES

    cache = stream._whole_cache
    with cache.lock:
        if block in cache.boxes:
            cache.boxes.move_to_end(block)
            return cache.boxes[block]
        meta = _block_meta(stream, block)
        if meta.nbytes <= EXTENT_BYTES:
            cache.boxes[block] = meta
            cache.bytes += meta.nbytes
            while cache.bytes > EXTENT_BYTES:
                cache.bytes -= cache.boxes.popitem(last=False)[1].nbytes
        return meta


def _block_meta(stream: Any, block: int) -> np.ndarray:
    """Build one block's boxes while holding the stream's packing lock."""
    from .streams import BLOCK

    order, tile, by_tile, starts = _layout(stream)
    present = np.zeros(stream.tiles, dtype=bool)
    present[tile] = True
    edges = starts[present]
    low = np.full((stream.tiles, 3), np.inf)
    high = np.full((stream.tiles, 3), -np.inf)
    for frame in range(block * BLOCK, min(stream.count, (block + 1) * BLOCK)):
        grouped = stream.placed(frame)[order][by_tile]
        low[present] = np.minimum(low[present], np.minimum.reduceat(grouped, edges, axis=0))
        high[present] = np.maximum(high[present], np.maximum.reduceat(grouped, edges, axis=0))
    low[~present] = high[~present] = 0
    meta = np.zeros((stream.tiles, 8), dtype="<f4")
    meta[:, 0:3] = low
    meta[:, 4:7] = np.maximum(high - meta[:, 0:3].astype(float), 0)
    return meta


def boxes_piece(stream: Any, block: int) -> bytes:
    """Block ``block``'s tile boxes as ``CVB1``."""
    return struct.pack("<4sIII", b"CVB1", block, stream.tiles, 0) + block_meta(stream, block).tobytes()


def whole_frame(stream: Any, frame: int) -> bytes:
    """Frame ``frame`` of ``stream``, every site placed as its chunks place it, packed in its block's boxes as ``CVW2``."""
    from .streams import BLOCK

    order, tile, _by_tile, _starts = _layout(stream)
    block = frame // BLOCK
    meta = block_meta(stream, block)
    origin, span = meta[:, 0:3].astype(float), meta[:, 4:7].astype(float)
    inverse = np.divide(STEPS, span, out=np.zeros_like(span), where=span > 0)
    positions = stream.placed(frame)[order]
    quantized = np.floor((positions - origin[tile]) * inverse[tile] + 0.5)
    integers = np.clip(quantized, 0, STEPS).astype("<u2")
    return struct.pack("<4sIII", b"CVW2", frame, stream.sites, block) + integers.tobytes()
