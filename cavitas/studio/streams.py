"""A trajectory too long to ride in the page, served to it a piece at a time.

A page carries a sequence's coordinates inline while they fit
:data:`~cavitas.studio.selection.EMBED_BUDGET`. A million sites is twelve
megabytes a frame, so a long run of a large cell fits nothing, and the page is
built with one frame -- the scene -- and fetches the rest from here as it plays.

**What travels.** The sites are grouped into *tiles*: an 8 angstrom brick of
the first frame for the framework, and each finite molecule as a tile of its
own. Tiles are packed into *groups* of about :data:`GROUP_SITES` sites, near
tiles together. A *chunk* is one group across one block of :data:`BLOCK`
frames (fewer, by halves, for a run of more than 174,762 sites: see
:data:`CHUNK_SET_BYTES`), each tile quantized to 16 bits of its own box over
that block (a fraction of a milliangstrom, however far a guest has wandered from
the rest of its group), delta-coded along the frames, the deltas' low bytes
apart from their high bytes, and gzipped by its Huffman code alone: 5.3 bytes a
site a frame for a 300 K run of the ALF cell, 4.7 for a framework jittering
0.07 angstrom a frame. A chunk also carries each of its tiles' boxes at every
frame, in the same 16 bits, so the page learns where a brick's atoms are without
passing over them. The page asks only for the groups it is drawing at full
detail.

**What arrives first.** Beside the chunks there is a *time pyramid*: for every
tile, its mean displacement from the first frame, at every ``2**level``-th
frame, twelve bytes a tile a frame. The coarsest level holds the whole run in one
request, so the rail can be dragged across every frame at once and the picture
under it is each tile where it was at the nearest sampled frame; the chunks
that make the frame exact follow it in.

**Where a run breaks.** An embedded sequence carries a verdict for every step;
a streamed one is judged a block at a time, as it is served. A *gaps* piece
is each step's worst framework displacement across one block, by the minimum
image -- the number an embedded run cuts on when it passes
:data:`~cavitas.studio.correspondence.MATCH_TOLERANCE` -- and the page's rail
marks a cut in every block it has heard about.

**Where an atom is drawn.** A framework site is placed at the image of itself
nearest where the first frame had it, which any frame can do on its own. A
molecule is whole, and on its own path through the periodic images: at each
frame, the image of its centre nearest where the frame before had it, so a
guest that diffuses three cells along *a* is drawn three cells along *a*, as
an embedded sequence is. That path needs the frames in order, so the first
request past what has been walked walks the molecules' centres up to it, once,
and keeps each molecule's image at every block's start
(:attr:`FrameStream.images`, three small integers a molecule a block); a
block is then placed from its own start without reading the frames before it.

**Where it is asked for.** :mod:`cavitas.studio.stream_serving` serves a
stream under the token its page carries.
"""

from __future__ import annotations

import gzip
import secrets
import struct
import threading
import zlib
from collections import OrderedDict
from typing import Any

import numpy as np

from .correspondence import MATCH_TOLERANCE
from .stream_whole import BOXES_KIND, WHOLE_FROM_SITES, WHOLE_KIND, WholeCache

#: Frames a chunk spans, and samples a pyramid request carries.
BLOCK = 64

#: What one chunk of every group may cost the page, decoded at six bytes a site a frame. A run of more than
#: ``CHUNK_SET_BYTES / (6 * BLOCK)`` sites (174,762) is sent in chunks of fewer frames than a block, by halves,
#: so the page holds less of it to draw a frame.
CHUNK_SET_BYTES = 64 * 2**20

#: About how many sites one group holds.
GROUP_SITES = 4096

#: The side of a framework tile, in angstroms. The browser's detail bricks are
#: these tiles, so the two agree on what "this part of the scene" means.
TILE = 8.0

#: A pyramid displacement's unit: 1/64 angstrom, in 32 bits, since a guest on
#: its own path through the periodic images may go any distance.
SHIFT_SCALE = 64.0

#: Bytes of built pieces a stream keeps, for a page scrubbing back over what it just saw.
CACHED_BYTES = 128 * 2**20

#: Bytes of tile boxes over a block a stream keeps apart from its pieces, so pieces scrubbed through never push out
#: the boxes every chunk of a block is quantized in: rebuilt, a box costs eight chunks' work at a million sites.
EXTENT_BYTES = 32 * 2**20


class FrameStream:
    """One trajectory, answering for its frames by block, group and level."""

    def __init__(self, lattice: Any, coordinates: Any, reference: np.ndarray, units: tuple[tuple[int, ...], ...]):
        #: The frames as they were handed over, which name the file a store is kept for.
        self.given = coordinates
        self.coordinates = frames_of(coordinates)
        self.count = int(coordinates.shape[0])
        self.sites = int(coordinates.shape[1])
        self.matrix = np.asarray(lattice.matrix, dtype=float)
        self.inverse = np.linalg.inv(self.matrix)
        self.reference = np.asarray(reference, dtype=float)
        self.units = units
        self.tile_of, self.tiles = _tiles(self.reference, units)
        self.group_of_tile, self.group_sites = _groups(self.reference, self.tile_of, self.tiles)
        self.members = np.concatenate([np.asarray(unit, dtype=int) for unit in units]) if units else np.zeros(0, int)
        self.anchors = (
            np.concatenate([np.full(len(unit), unit[0], dtype=int) for unit in units]) if units else np.zeros(0, int)
        )
        self.unit_of = (
            np.concatenate([np.full(len(unit), at, dtype=int) for at, unit in enumerate(units)]) if units else np.zeros(0, int)
        )
        #: Each site's place in ``members``, or -1 for a framework site.
        self.member_of = np.full(self.sites, -1, dtype=int)
        self.member_of[self.members] = np.arange(len(self.members))
        self.unit_centres = (
            np.stack([self.reference[list(unit)].mean(axis=0) for unit in units]) if units else np.zeros((0, 3))
        )
        #: Each molecule's lattice image at the start of every block walked so far.
        self.images: list[np.ndarray] = []
        self._blocks: OrderedDict[int, np.ndarray] = OrderedDict()
        self._walk_lock = threading.Lock()
        self.unit_sizes = np.asarray([len(unit) for unit in units], dtype=float)
        self.unit_starts = np.cumsum([0] + [len(unit) for unit in units[:-1]]).astype(int)
        self.token = secrets.token_hex(12)
        halvings = int(np.ceil(np.log2(max(1.0, self.sites * BLOCK * 6 / CHUNK_SET_BYTES))))
        #: Frames a chunk spans: a block, or a power of two less for a large run.
        self.chunk_frames = BLOCK >> min(halvings, int(np.log2(BLOCK)))
        self._cache: OrderedDict[tuple[str, int, int], bytes] = OrderedDict()
        self._cached_bytes = 0
        self._cache_lock = threading.Lock()
        self._extents: OrderedDict[tuple[int, int], tuple[np.ndarray, np.ndarray]] = OrderedDict()
        self._extent_bytes = 0
        self._whole_cache = WholeCache()
        #: Where built pieces are kept on disk (:mod:`cavitas.studio.stream_store`), once one is opened.
        self.store: Any = None

    def placed(self, frame: int, sites: np.ndarray | None = None) -> np.ndarray:
        """One frame's positions, of ``sites`` or of all: the framework near the first frame, each molecule on its
        path."""
        return self.frames_placed([frame], sites)[0]

    def frames_placed(self, frames: Any, sites: np.ndarray | None = None) -> np.ndarray:
        """Positions ``(frames, sites, 3)`` of ``sites`` or of all, placed as :meth:`placed` places one frame.

        Each frame is read alone and only for the sites asked for, so a group's chunk costs its group rather than
        its frames, and the frames are then placed together.
        """
        chosen = slice(None) if sites is None else sites
        member = self.member_of[chosen]
        inside = member >= 0
        at = member[inside]
        raw, anchors = [], []
        for frame in frames:
            rows = self.coordinates[frame]
            raw.append(np.asarray(rows[chosen], dtype=float))
            if len(at):
                anchors.append(np.asarray(rows[self.anchors[at]], dtype=float))
        raw = np.stack(raw)
        reference = self.reference[chosen]
        step = (raw - reference) @ self.inverse
        placed = reference + (step - np.round(step)) @ self.matrix
        if len(at):
            anchors = np.stack(anchors)
            offsets = (raw[:, inside] - anchors) @ self.inverse
            whole = anchors + (offsets - np.round(offsets)) @ self.matrix
            images = np.stack([self._image(frame) for frame in frames]) @ self.matrix
            placed[:, inside] = whole + images[:, self.unit_of[at]]
        return placed

    def _whole(self, members: np.ndarray, anchors: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """Molecules whole about their first atom, and each one's centre, over any leading frames."""
        offsets = (members - anchors) @ self.inverse
        whole = anchors + (offsets - np.round(offsets)) @ self.matrix
        centres = np.add.reduceat(whole, self.unit_starts, axis=-2) / self.unit_sizes[:, None]
        return whole, centres

    def _block_images(self, block: int) -> np.ndarray:
        """Each molecule's image at every frame of `block`, and at the next block's first frame.

        Its path is where it stood plus each step's minimum image, which is the
        image nearest where it stood a frame before, taken for the whole block
        at once. Needs the block's own start, so blocks are walked in order.
        """
        kept = self._blocks.get(block)
        if kept is not None:
            self._blocks.move_to_end(block)
            return kept
        first = block * BLOCK
        # A frame at a time and only the molecules' atoms: a slice of a file read in place would stack whole frames.
        frames = range(first, min(self.count, first + BLOCK + 1))
        members = np.stack([np.asarray(self.coordinates[frame][self.members], dtype=float) for frame in frames])
        centres = self._whole(members, members[:, self.unit_starts[self.unit_of]])[1]
        steps = np.diff(centres, axis=0)
        steps -= np.round(steps @ self.inverse) @ self.matrix
        path = centres[0] + self.images[block] @ self.matrix
        path = np.concatenate([path[None], path + np.cumsum(steps, axis=0)])
        images = np.round((path - centres) @ self.inverse).astype(np.int32)
        if len(self.images) == block + 1 and len(images) > BLOCK:
            self.images.append(images[BLOCK])
        self._blocks[block] = images
        while len(self._blocks) > 4:
            self._blocks.popitem(last=False)
        return images

    def _image(self, frame: int) -> np.ndarray:
        """Each molecule's image at `frame`, on its path from the first frame."""
        block = frame // BLOCK
        with self._walk_lock:
            if not self.images:
                # The first frame stands where the scene has it.
                raw = self.coordinates[0]
                centres = self._whole(
                    np.asarray(raw[self.members], dtype=float), np.asarray(raw[self.anchors], dtype=float)
                )[1]
                self.images.append(np.round((self.unit_centres - centres) @ self.inverse).astype(np.int32))
            while len(self.images) <= block:
                self._block_images(len(self.images) - 1)
            return self._block_images(block)[frame - block * BLOCK]

    def chunk(self, index: int, group: int) -> bytes:
        """One group across chunk ``index`` of ``chunk_frames`` frames, quantized, delta-coded and gzipped.

        Each tile is quantized in its box over the whole block the chunk lies in, so a frame decodes to the same
        values however many frames a chunk spans.
        """
        key = ("chunk", index, group)
        cached = self._cached(key)
        if cached is not None:
            return cached
        first = index * self.chunk_frames
        frames = range(first, min(self.count, first + self.chunk_frames))
        positions = self.frames_placed(frames, self.group_sites[group])
        low, high = self._extent(first // BLOCK, group, positions if self.chunk_frames == BLOCK else None)
        return self._keep(key, self._packed(index, group, positions, low, high))

    def frame_piece(self, frame: int, group: int) -> bytes:
        """One group at one frame alone, which the page asks for first after a seek, before the chunk it lies in.

        Its tiles are quantized in their own boxes at that frame, so it costs that frame and no other: a box over
        the block would cost the block's frames. It decodes to within a quantum of what its chunk gives.
        """
        key = ("frame", frame, group)
        cached = self._cached(key)
        if cached is not None:
            return cached
        positions = self.frames_placed([frame], self.group_sites[group])
        _tiles, _tile_at, by_tile, starts = self._layout(group)
        grouped = positions[0, by_tile]
        low = np.minimum.reduceat(grouped, starts, axis=0).astype(np.float32).astype(float)
        high = np.maximum.reduceat(grouped, starts, axis=0).astype(np.float32).astype(float)
        return self._keep(key, self._packed(frame, group, positions, low, high))

    def _packed(self, index: int, group: int, positions: np.ndarray, low: np.ndarray, high: np.ndarray) -> bytes:
        """A group's sites at consecutive frames, each tile quantized in its box ``low``..``high``, as a ``CVC4``."""
        sites = self.group_sites[group]
        tiles, tile_at, by_tile, starts = self._layout(group)
        span = np.maximum(high - low, 1e-6)
        quantized = np.clip(np.round((positions - low[tile_at]) / span[tile_at] * 65535), 0, 65535).astype(np.uint16)
        # Sixteen-bit differences wrap, as the page's sixteen-bit sums do.
        deltas = np.diff(quantized, axis=0, prepend=np.zeros_like(quantized[:1]))
        grouped = quantized[:, by_tile]
        boxes = np.concatenate(
            [np.minimum.reduceat(grouped, starts, axis=1), np.maximum.reduceat(grouped, starts, axis=1)], axis=2
        )
        header = struct.pack("<4sIIIII", b"CVC4", index, group, len(positions), len(sites), len(tiles))
        body = tiles.astype(np.uint32).tobytes() + np.concatenate([low, high], axis=1).astype(np.float32).tobytes()
        # Every delta's low byte, then every high byte: the high bytes of small steps are a few values, which the
        # Huffman code alone packs, at three times the speed of a search for repeats in bytes that have none.
        planes = deltas.astype("<u2").view(np.uint8).reshape(-1, 2).T.tobytes()
        packer = zlib.compressobj(1, zlib.DEFLATED, 31, 8, zlib.Z_HUFFMAN_ONLY)
        return packer.compress(header + body + boxes.astype("<u2").tobytes() + planes) + packer.flush()

    def _layout(self, group: int) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
        """A group's tiles, each of its sites' tile among them, its sites in tile order, and where each tile starts."""
        tiles, tile_at = np.unique(self.tile_of[self.group_sites[group]], return_inverse=True)
        by_tile = np.argsort(tile_at, kind="stable")
        return tiles, tile_at, by_tile, np.searchsorted(tile_at[by_tile], np.arange(len(tiles)))

    def _extent(self, block: int, group: int, positions: np.ndarray | None = None) -> tuple[np.ndarray, np.ndarray]:
        """Each of a group's tiles' box over one block of frames, at ``float32`` precision: from ``positions`` when
        they are the whole block, else placed once and kept."""
        key = (block, group)
        if positions is None:
            with self._cache_lock:
                if key in self._extents:
                    self._extents.move_to_end(key)
                    return self._extents[key]
            sites = self.group_sites[group]
            positions = self.frames_placed(range(block * BLOCK, min(self.count, (block + 1) * BLOCK)), sites)
        _tiles, _tile_at, by_tile, starts = self._layout(group)
        grouped = positions[:, by_tile]
        low = np.minimum.reduceat(grouped, starts, axis=1).min(axis=0).astype(np.float32).astype(float)
        high = np.maximum.reduceat(grouped, starts, axis=1).max(axis=0).astype(np.float32).astype(float)
        if self.chunk_frames < BLOCK:
            with self._cache_lock:
                if key not in self._extents:
                    self._extent_bytes += low.nbytes + high.nbytes
                self._extents[key] = (low, high)
                while self._extent_bytes > EXTENT_BYTES:
                    gone = self._extents.popitem(last=False)[1]
                    self._extent_bytes -= gone[0].nbytes + gone[1].nbytes
        return low, high

    def whole(self, frame: int, _second: int = 0) -> bytes:
        """Frame ``frame`` whole, packed as the page's card reads it (:mod:`cavitas.studio.stream_whole`): from the
        store once built, and never kept among the pieces in memory, which one frame of ten million sites would
        empty."""
        from .stream_whole import whole_frame

        return self._stored((WHOLE_KIND, frame, 0), lambda: whole_frame(self, frame))

    def boxes(self, block: int, _second: int = 0) -> bytes:
        """Block ``block``'s tile boxes, which its whole frames are packed in (:mod:`cavitas.studio.stream_whole`)."""
        from .stream_whole import boxes_piece

        return self._stored((BOXES_KIND, block, 0), lambda: boxes_piece(self, block))

    def _stored(self, key: tuple[str, int, int], build: Any) -> bytes:
        found = self.store.get(key) if self.store is not None else None
        if found is not None:
            return found
        built = build()
        if self.store is not None:
            self.store.put(key, built)
        return built

    def gaps(self, block: int) -> bytes:
        """Each step into a frame of this block: its framework's worst displacement, by the minimum image."""
        from .trajectory import _minimum_image_lengths
        from pymatgen.core import Lattice

        key = ("gaps", block, 0)
        cached = self._cached(key)
        if cached is not None:
            return cached
        lattice = Lattice(self.matrix)
        host = np.ones(self.sites, dtype=bool)
        host[self.members] = False
        first = block * BLOCK
        frames = range(first, min(self.count, first + BLOCK))
        worst = np.zeros(len(frames), dtype=np.float32)
        if host.any():
            before = np.asarray(self.coordinates[max(0, first - 1)], dtype=float)[host]
            for at, frame in enumerate(frames):
                now = np.asarray(self.coordinates[frame], dtype=float)[host]
                if frame:
                    worst[at] = _minimum_image_lengths(lattice, now - before).max()
                before = now
        header = struct.pack("<4sII", b"CVG1", block, len(frames))
        return self._keep(key, gzip.compress(header + worst.tobytes(), compresslevel=3, mtime=0))

    def shifts(self, level: int, block: int) -> bytes:
        """Every tile's mean displacement at ``BLOCK`` frames spaced ``2**level`` apart."""
        key = ("shifts", level, block)
        cached = self._cached(key)
        if cached is not None:
            return cached
        stride = 2**level
        frames = [frame for frame in range((block * BLOCK) * stride, (block + 1) * BLOCK * stride, stride) if frame < self.count]
        counts = np.bincount(self.tile_of, minlength=self.tiles).astype(float)
        out = np.zeros((len(frames), self.tiles, 3), dtype=np.int32)
        for at, frame in enumerate(frames):
            moved = self.placed(frame) - self.reference
            means = np.stack(
                [np.bincount(self.tile_of, weights=moved[:, axis], minlength=self.tiles) for axis in range(3)], axis=1
            ) / np.maximum(counts, 1)[:, None]
            out[at] = np.round(means * SHIFT_SCALE)
        header = struct.pack("<4sIIII", b"CVS2", level, block, len(frames), self.tiles)
        return self._keep(key, gzip.compress(header + out.tobytes(), compresslevel=3, mtime=0))

    def document(self, urls: list[str]) -> dict[str, Any]:
        """What the page needs to ask for its frames: the tiles, the groups, where."""
        import base64

        order = np.concatenate(self.group_sites).astype(np.int32)
        starts = np.cumsum([0] + [len(sites) for sites in self.group_sites]).astype(np.int32)
        levels = max(0, int(np.ceil(np.log2(max(1, self.count / BLOCK)))))
        return {
            "token": self.token,
            "urls": urls,
            "block": BLOCK,
            "chunk": self.chunk_frames,
            "levels": levels,
            "tiles": self.tiles,
            "tileOf": base64.b64encode(self.tile_of.astype(np.int32).tobytes()).decode("ascii"),
            "groupSites": base64.b64encode(order.tobytes()).decode("ascii"),
            "groupStarts": base64.b64encode(starts.tobytes()).decode("ascii"),
            "groupOfTile": base64.b64encode(self.group_of_tile.astype(np.int32).tobytes()).decode("ascii"),
            "shiftScale": SHIFT_SCALE,
            "matchTolerance": MATCH_TOLERANCE,
            # Past the points path's threshold every frame is also served whole (`stream_whole.py`).
            "whole": self.sites >= WHOLE_FROM_SITES,
        }

    def piece(self, key: tuple[str, int, int], remember: bool = True) -> bytes:
        """The piece a ``(kind, a, b)`` request names; with ``remember`` false, built without displacing what the
        page is scrubbing over."""
        kind, first, second = key
        held = self._held(key)
        builders = {"chunk": self.chunk, "frame": self.frame_piece, "shifts": self.shifts, WHOLE_KIND: self.whole, BOXES_KIND: self.boxes}
        value = builders[kind](first, second) if kind in builders else self.gaps(first)
        if not (remember or held):
            with self._cache_lock:
                self._cached_bytes -= len(self._cache.pop(key, b""))
        return value

    def _held(self, key: tuple[str, int, int]) -> bool:
        with self._cache_lock:
            return key in self._cache

    def _cached(self, key: tuple[str, int, int]) -> bytes | None:
        with self._cache_lock:
            found = self._cache.get(key)
            if found is not None:
                self._cache.move_to_end(key)
                return found
        found = self.store.get(key) if self.store is not None else None
        return self._remember(key, found) if found is not None else None

    def _keep(self, key: tuple[str, int, int], value: bytes) -> bytes:
        if self.store is not None:
            self.store.put(key, value)
        return self._remember(key, value)

    def _remember(self, key: tuple[str, int, int], value: bytes) -> bytes:
        with self._cache_lock:
            self._cached_bytes += len(value) - len(self._cache.pop(key, b""))
            self._cache[key] = value
            while self._cached_bytes > CACHED_BYTES and len(self._cache) > 1:
                self._cached_bytes -= len(self._cache.popitem(last=False)[1])
        return value


def frames_of(coordinates: Any) -> Any:
    """What a stream reads its frames from: what was given, which :mod:`~cavitas.studio.readers` already opened
    through ``cavitas_native`` where it reads the format, and a memmap as the plain array it is a view of (the same
    pages, without a Python call per index)."""
    return np.asarray(coordinates) if isinstance(coordinates, np.memmap) else coordinates


def _tiles(reference: np.ndarray, units: tuple[tuple[int, ...], ...]) -> tuple[np.ndarray, int]:
    """Each site's tile: its 8 angstrom brick of the first frame, or its molecule."""
    cells = np.floor(reference / TILE).astype(np.int64)
    # Even for a brick, odd for a molecule, so the two never share a key.
    keys = 2 * ((cells[:, 0] + 512) * 1_048_576 + (cells[:, 1] + 512) * 1024 + (cells[:, 2] + 512))
    for at, unit in enumerate(units):
        keys[list(unit)] = 2 * at + 1
    # First-seen order over the sites, which is the order the browser's detail
    # bricks are numbered in when it is handed these tiles.
    _keys, first, inverse = np.unique(keys, return_index=True, return_inverse=True)
    rank = np.empty(len(first), dtype=np.int64)
    rank[np.argsort(first)] = np.arange(len(first))
    return rank[inverse], len(first)


def _groups(reference: np.ndarray, tile_of: np.ndarray, tiles: int) -> tuple[np.ndarray, list[np.ndarray]]:
    """Tiles packed into groups of about ``GROUP_SITES`` sites, near tiles together."""
    counts = np.bincount(tile_of, minlength=tiles)
    centres = np.stack([np.bincount(tile_of, weights=reference[:, axis], minlength=tiles) for axis in range(3)], axis=1)
    centres /= np.maximum(counts, 1)[:, None]
    cells = np.floor((centres - centres.min(axis=0)) / (TILE * 4)).astype(np.int64)
    order = np.lexsort((cells[:, 2], cells[:, 1], cells[:, 0]))
    group_of_tile = np.empty(tiles, dtype=np.int64)
    group, filled = 0, 0
    for tile in order:
        if filled and filled + counts[tile] > GROUP_SITES:
            group, filled = group + 1, 0
        group_of_tile[tile] = group
        filled += counts[tile]
    by_group = np.argsort(group_of_tile[tile_of], kind="stable")
    bounds = np.searchsorted(group_of_tile[tile_of][by_group], np.arange(group + 2))
    return group_of_tile, [by_group[bounds[at] : bounds[at + 1]] for at in range(group + 1)]
