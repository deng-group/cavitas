"""A large scene document's sites, bonds and periodic context as typed columns, for the page.

``View.document`` stays records — ``document["sites"][i]["cartesian"]`` — and
is packed only where it leaves Python as text: the page, a split page, a
member or search answer, and a written scene file. A document under
``PACK_FROM_SITES`` sites is never packed, so a small scene's page reads as it
always did.

A packed collection is a JSON object carrying ``"columns": 1`` and one block per
column. A block is ``{"dtype", "shape", "chunks"}``: little-endian values of
``dtype`` (``u8``, ``u16``, ``u32``, ``i32`` or ``f64``), row-major in ``shape``,
cut into base64 chunks of at most ``CHUNK_ROWS`` rows. A block of values
wider than a byte carries ``"planes": true``: each chunk holds its values'
first bytes, then their second bytes, and so on, which gzip packs tighter; a
block without it holds each value's bytes together. A page's document
(``packed(..., display=True)``) carries its floats as ``f32``, since a page only
draws: a fractional coordinate is rounded so it keeps its whole part. Otherwise
nothing is rounded:
every coordinate, length and strain is the binary64 value the record held, and
every optional field keeps whether it was present.

- **sites:** ``symbols`` (first-seen order), ``symbolOf`` (an index into it a
  site), ``cartesian`` and ``fractional`` (``f64``, three a site).
- **bonds:** ``ends`` (``u32``, two a bond), ``length`` and ``strain``
  (``f64``), and ``order`` (``u8``, 0 where the record had no order).
- **periodicContext:** its own fields as they are, with ``"columns"`` and
  ``count`` (the document's sites) beside them, and its per-site lists as
  blocks: ``tracks`` (``u32``, a site each) and ``fractionalLow``,
  ``fractionalHigh``, ``low`` and ``high`` (``f64``, three a site).
- **polyhedra:** ``site`` (``u32``), ``symbols`` and ``symbolOf`` as the sites
  carry theirs, ``vertexStart`` and ``faceStart`` (``u32``, a solid each and one
  past the last: where its vertices and faces begin in the flat columns),
  ``vertices`` (``f64``, ``f32`` on a page, three a vertex), ``faces`` (three
  indices into the solid's own vertices a face), and where every record has
  them, ``corners`` (``i32``, the site and cell hop a vertex), ``rules`` with
  ``ruleOf``, ``bonded`` and ``declined``. Records holding anything else, or an optional
  field on some solids only, stay records.
- **metalSites:** on a page, one ``u32`` block.
- **frames:** ``positions`` as ``{"same": "sites.cartesian"}`` where it holds
  one frame that is the sites' cartesians in ``Float32``, bit for bit, as a
  streamed run's first frame is.

``web/src/document/codec.ts`` reads and writes the same shapes.
"""

from __future__ import annotations

import base64
import gzip
import json
from collections.abc import Mapping, Sequence
from typing import Any

import numpy as np

from .codec_blocks import CHUNK_ROWS, PAGE_LEVEL, ScenePieces, _block, _index_dtype, _is_block, _is_packed, _values, collecting, stop_collecting
from .codec_polyhedra import COLUMNS_VERSION, pack_polyhedra, unpack_polyhedra
from .layer_arrays import served_layers, written_layers
from .records import BondRecords, DeferredPolyhedra, PolyhedronRecords, SiteRecords

__all__ = ["CHUNK_ROWS", "PACK_FROM_SITES", "ScenePieces", "packed", "polyhedra_reply", "packed_selection", "unpacked", "unpacked_selection"]

PACK_FROM_SITES = 10_000

CONTEXT_POINTS = ("fractionalLow", "fractionalHigh", "low", "high")
#: The columns a box may travel as, the same bit for bit but for the rows sent beside it: a still atom's box is its own
#: point, and a one-frame scene's high box is its low one. One of these, named, with at most a quarter of its rows.
CONTEXT_SOURCES = {
    "fractionalLow": ("sites.fractional",),
    "fractionalHigh": ("fractionalLow", "sites.fractional"),
    "low": ("sites.cartesian",),
    "high": ("low", "sites.cartesian"),
}

#: A first frame that is the sites' own cartesians, named rather than sent again.
FIRST_POSE = {"same": "sites.cartesian"}



def packed(
    document: Mapping[str, Any], *, display: bool = False, pieces: ScenePieces | None = None, defer_polyhedra: bool = False
) -> Mapping[str, Any]:
    """``document`` with its sites, bonds and periodic context as columns when it is large enough.

    ``display`` is for a page, which only draws: every float travels as ``f32``,
    a fractional coordinate rounded so it keeps its whole part (`_shown`), and the
    cross bonds travel as columns too. A document Python reads back, a written
    scene file, keeps every ``f64``. ``pieces`` takes every block too large to
    ride in the text (`codec_blocks.py`), for a page that fetches them.

    ``defer_polyhedra`` is for a live page that can ask this kernel for more
    (with ``pieces``): polyhedra not solved yet (`records.DeferredPolyhedra`) are
    sent as none, with ``polyhedraBuilt: false``, and :func:`polyhedra_reply`
    answers the page's ``polyhedra.json`` when it shows them. Anything else
    carries its polyhedra whole and never says ``polyhedraBuilt``.
    """
    if not isinstance(document, Mapping):
        return document
    # A live page asks for a layer's large arrays; anything else carries them whole.
    document = written_layers(document) if pieces is None else served_layers(document, pieces.serve)
    sites = document.get("sites")
    if not isinstance(sites, (list, SiteRecords)) or len(sites) < PACK_FROM_SITES:
        return document
    collected = collecting(pieces)
    try:
        return _packed(document, sites, display, pieces if defer_polyhedra else None)
    finally:
        stop_collecting(collected)


def _packed(document: Mapping[str, Any], sites: Sequence[Any], display: bool, deferring: ScenePieces | None = None) -> dict[str, Any]:
    out = {**document, "sites": pack_sites(sites, display=display)}
    bonds = document.get("bonds")
    if isinstance(bonds, (list, BondRecords)):
        out["bonds"] = pack_bonds(bonds, len(sites), display=display)
    crossing = document.get("crossBonds")
    if display and isinstance(crossing, (list, BondRecords)):
        out["crossBonds"] = pack_bonds(crossing, len(sites), display=display, images=True)
    elif isinstance(crossing, BondRecords):
        out["crossBonds"] = list(crossing)
    metal = document.get("metalSites")
    if display and isinstance(metal, list):
        out["metalSites"] = _block(np.asarray(metal, dtype=np.int64), "u32", (len(metal),))
    columns = _site_columns(sites, display=display)
    context = document.get("periodicContext")
    if isinstance(context, Mapping):
        out["periodicContext"] = pack_context(context, len(sites), columns, display=display)
    polyhedra = document.get("polyhedra")
    if isinstance(polyhedra, DeferredPolyhedra):
        if deferring is not None and not polyhedra.built:
            deferring.deferred_polyhedra = (polyhedra, len(sites))
            out["polyhedra"], out["polyhedraBuilt"] = [], False
        else:
            out["polyhedra"] = polyhedra = polyhedra.solids()
    if isinstance(polyhedra, (list, PolyhedronRecords)):
        out["polyhedra"] = pack_polyhedra(polyhedra, len(sites), display=display)
    frames = document.get("frames")
    if isinstance(frames, Mapping) and _first_pose(frames.get("positions"), columns["sites.cartesian"]):
        out["frames"] = {**frames, "positions": dict(FIRST_POSE)}
    return out


def polyhedra_reply(pieces: ScenePieces) -> bytes | None:
    """The gzipped ``polyhedra.json`` a live page asks for when it shows polyhedra it was sent none of.

    ``{"polyhedra": <the packed block, as the page's document would have carried it>}``, its large columns as pages
    of ``pieces`` under the scene's token, and ``pieces`` naming them, as the Rust session answers it
    (``rust/cavitas-scene/src/pack.rs``, ``display_polyhedra``). Built on the first request and kept; a second
    request waits for the first. None where the scene deferred none.
    """
    with pieces.polyhedra_lock:
        if pieces.polyhedra_reply is not None:
            return pieces.polyhedra_reply
        if pieces.deferred_polyhedra is None:
            return None
        polyhedra, sites = pieces.deferred_polyhedra
        solids = polyhedra.solids()
        first = len(pieces.blocks)
        collected = collecting(pieces)
        try:
            block = pack_polyhedra(solids, sites, display=True)
        finally:
            stop_collecting(collected)
        reply: dict[str, Any] = {"polyhedra": block}
        if len(pieces.blocks) > first:
            reply["pieces"] = pieces.record(pieces.urls, first)
        text = json.dumps(reply, separators=(",", ":")).encode("utf-8")
        pieces.polyhedra_reply = gzip.compress(text, compresslevel=PAGE_LEVEL, mtime=0)
        return pieces.polyhedra_reply


def unpacked(document: Mapping[str, Any]) -> Mapping[str, Any]:
    """``document`` with any packed sites, bonds and periodic context back as records."""
    if not isinstance(document, Mapping):
        return document
    out = dict(document)
    if _is_packed(out.get("sites")):
        out["sites"] = unpack_sites(out["sites"])
    if _is_packed(out.get("bonds")):
        out["bonds"] = unpack_bonds(out["bonds"])
    if _is_packed(out.get("crossBonds")):
        out["crossBonds"] = unpack_bonds(out["crossBonds"])
    if _is_block(out.get("metalSites")):
        out["metalSites"] = _values(out["metalSites"], tuple(out["metalSites"]["shape"])).tolist()
    if _is_packed(out.get("periodicContext")):
        out["periodicContext"] = unpack_context(out["periodicContext"], len(out["sites"]), _site_columns(out["sites"]))
    if _is_packed(out.get("polyhedra")):
        out["polyhedra"] = unpack_polyhedra(out["polyhedra"], len(out["sites"]))
    frames = out.get("frames")
    if isinstance(frames, Mapping) and frames.get("positions") == FIRST_POSE:
        cartesian = _site_columns(out["sites"])["sites.cartesian"].astype("<f4")
        out["frames"] = {**frames, "positions": base64.b64encode(cartesian.tobytes()).decode("ascii")}
    return out


def _first_pose(positions: Any, cartesian: np.ndarray) -> bool:
    """Whether ``positions`` is one frame equal, bit for bit, to the sites' cartesians in ``Float32``."""
    if not isinstance(positions, str) or len(positions) != 4 * -(-cartesian.size * 4 // 3):
        return False
    return np.frombuffer(base64.b64decode(positions), "<f4").tobytes() == cartesian.astype("<f4").tobytes()


def _shown(values: Any, *, fractional: bool = False) -> np.ndarray:
    """``values`` rounded to ``f32``, held as ``f64``; a fractional coordinate that rounding would carry across a whole
    number is moved one ``f32`` step back, so every atom stays in the cell it is in."""
    exact = np.asarray(values, np.float64)
    with np.errstate(over="ignore"):
        shown = exact.astype(np.float32)
    if fractional:
        crossed = np.floor(shown) != np.floor(exact)
        shown[crossed] = np.nextafter(shown[crossed], np.float32(-np.inf))
    return shown.astype(np.float64)


def pack_sites(sites: Sequence[Mapping[str, Any]], *, display: bool = False) -> dict[str, Any]:
    count = len(sites)
    if isinstance(sites, SiteRecords):
        symbols, which = sites.symbols, sites.symbol_of
    else:
        symbols = list(dict.fromkeys(str(site["symbol"]) for site in sites))
        index = {symbol: at for at, symbol in enumerate(symbols)}
        which = [index[str(site["symbol"])] for site in sites]
    columns = _site_columns(sites, display=display)
    return {
        "columns": COLUMNS_VERSION,
        "count": count,
        "symbols": symbols,
        "symbolOf": _block(np.asarray(which, dtype=np.int64), _index_dtype(len(symbols)), (count,)),
        **{key: _block(columns[f"sites.{key}"], "f32" if display else "f64", (count, 3)) for key in ("cartesian", "fractional")},
    }


def unpack_sites(packed_sites: Mapping[str, Any]) -> list[dict[str, Any]]:
    count = int(packed_sites["count"])
    symbols = list(packed_sites["symbols"])
    which = _values(packed_sites["symbolOf"], (count,))
    if count and (which.min() < 0 or which.max() >= len(symbols)):
        raise ValueError("a packed site names a symbol the document does not list")
    cartesian = _values(packed_sites["cartesian"], (count, 3))
    fractional = _values(packed_sites["fractional"], (count, 3))
    return [
        {"symbol": symbols[which[at]], "cartesian": cartesian[at].tolist(), "fractional": fractional[at].tolist()}
        for at in range(count)
    ]


def pack_bonds(bonds: Sequence[Mapping[str, Any]], sites: int, *, display: bool = False, images: bool = False) -> dict[str, Any]:
    """Bonds as columns; ``images`` for cross bonds, which carry the hop to the second atom's cell."""
    count = len(bonds)
    if isinstance(bonds, BondRecords):
        ends, length, strain, order, image = bonds.ends, bonds.length, bonds.strain, bonds.order, bonds.image
    else:
        ends = np.asarray([[bond["start"], bond["end"]] for bond in bonds], dtype=np.int64).reshape(-1, 2)
        length = [bond["length"] for bond in bonds]
        strain = [bond["strain"] for bond in bonds]
        order = [bond.get("order", 0) for bond in bonds]
        image = [bond["image"] for bond in bonds] if images else None
    if ends.size and not (0 <= ends.min() and ends.max() < sites):
        raise ValueError("a bond names a site the document does not have")
    floats = "f32" if display else "f64"
    out = {
        "columns": COLUMNS_VERSION,
        "count": count,
        "ends": _block(ends, "u32", (count, 2)),
        "length": _block(length, floats, (count,)),
        "strain": _block(strain, floats, (count,)),
        "order": _block(order, "u8", (count,)),
    }
    if images:
        out["image"] = _block(image, "i32", (count, 3))
    return out


def unpack_bonds(packed_bonds: Mapping[str, Any]) -> list[dict[str, Any]]:
    count = int(packed_bonds["count"])
    ends = _values(packed_bonds["ends"], (count, 2))
    length = _values(packed_bonds["length"], (count,))
    strain = _values(packed_bonds["strain"], (count,))
    order = _values(packed_bonds["order"], (count,))
    image = _values(packed_bonds["image"], (count, 3)).tolist() if "image" in packed_bonds else None
    bonds = []
    for at in range(count):
        bond = {"start": int(ends[at, 0]), "end": int(ends[at, 1]), "length": float(length[at]), "strain": float(strain[at])}
        if order[at]:
            bond["order"] = int(order[at])
        if image is not None:
            bond["image"] = image[at]
        bonds.append(bond)
    return bonds


def _site_columns(sites: Sequence[Mapping[str, Any]], *, display: bool = False) -> dict[str, np.ndarray]:
    if isinstance(sites, SiteRecords):
        cartesian, fractional = sites.cartesian, sites.fractional
    else:
        cartesian = np.asarray([site["cartesian"] for site in sites], np.float64).reshape(-1, 3)
        fractional = np.asarray([site["fractional"] for site in sites], np.float64).reshape(-1, 3)
    if display:
        cartesian, fractional = _shown(cartesian), _shown(fractional, fractional=True)
    return {"sites.cartesian": cartesian, "sites.fractional": fractional}


def _as_source(values: np.ndarray, source: np.ndarray) -> np.ndarray | None:
    """The rows where ``values`` differ from ``source`` bit for bit, or None where too many do to be worth naming."""
    rows = np.flatnonzero((values.view(np.uint64) != source.view(np.uint64)).any(axis=1))
    return rows if rows.size <= len(values) // 4 else None


def pack_context(context: Mapping[str, Any], sites: int, columns: Mapping[str, np.ndarray], *, display: bool = False) -> dict[str, Any]:
    out = {**context, "columns": COLUMNS_VERSION, "count": sites}
    if "tracks" in context:
        tracks = np.asarray(context["tracks"])
        if tracks.size and (tracks.min() < 0 or tracks.max() >= sites):
            raise ValueError("a periodic context tracks a site the document does not have")
        out["tracks"] = _block(context["tracks"], "u32", (sites,))
    boxes = dict(columns)
    for key in CONTEXT_SOURCES:
        if key not in context:
            continue
        values = np.asarray(context[key], np.float64).reshape(sites, 3)
        if display:
            values = _shown(values, fractional=key.startswith("fractional"))
        boxes[key] = values
        named = [(name, _as_source(values, boxes[name])) for name in CONTEXT_SOURCES[key] if name in boxes]
        named = [(name, rows) for name, rows in named if rows is not None]
        floats = "f32" if display else "f64"
        if not named:
            out[key] = _block(values, floats, (sites, 3))
            continue
        name, rows = min(named, key=lambda pair: pair[1].size)
        out[key] = name if rows.size == 0 else {
            "same": name, "rows": _block(rows, "u32", (rows.size,)), "values": _block(values[rows], floats, (rows.size, 3)),
        }
    return out


def unpack_context(packed_context: Mapping[str, Any], sites: int, columns: Mapping[str, np.ndarray]) -> dict[str, Any]:
    count = int(packed_context["count"])
    if count != sites:
        raise ValueError(f"a packed periodic context covers {count} sites, the document has {sites}")
    out = {key: value for key, value in packed_context.items() if key not in ("columns", "count")}
    if "tracks" in out:
        tracks = _values(out["tracks"], (count,))
        if count and tracks.max() >= count:
            raise ValueError("a periodic context tracks a site the document does not have")
        out["tracks"] = tracks.tolist()
    boxes = dict(columns)
    for key in CONTEXT_SOURCES:
        if key not in out:
            continue
        held = out[key]
        if isinstance(held, (str, Mapping)) and not _is_block(held):
            name = held if isinstance(held, str) else held.get("same")
            if name not in CONTEXT_SOURCES[key] or name not in boxes:
                raise ValueError(f"a packed periodic context's {key} names {name!r}, which it cannot be")
            values = boxes[name].copy()
            if isinstance(held, Mapping):
                shape = held["rows"].get("shape") if isinstance(held.get("rows"), Mapping) else None
                if not (isinstance(shape, list) and len(shape) == 1):
                    raise ValueError(f"a packed periodic context's {key} names its changed rows wrongly")
                rows = _values(held["rows"], (int(shape[0]),))
                if rows.size and rows.max() >= count:
                    raise ValueError(f"a packed periodic context's {key} changes a row past the last site")
                values[rows] = _values(held["values"], (rows.size, 3))
        else:
            values = _values(held, (count, 3)).astype(np.float64)
        boxes[key] = values
        out[key] = values.tolist()
    return out


def packed_selection(selection: Mapping[str, Any] | None, *, display: bool = False) -> Mapping[str, Any] | None:
    """A selection manifest with each of its member documents packed."""
    if not selection or not selection.get("documents"):
        return selection
    return {**selection, "documents": [None if one is None else packed(one, display=display) for one in selection["documents"]]}


def unpacked_selection(selection: Mapping[str, Any] | None) -> Mapping[str, Any] | None:
    """A selection manifest with each of its member documents back as records."""
    if not selection or not selection.get("documents"):
        return selection
    return {**selection, "documents": [None if one is None else unpacked(one) for one in selection["documents"]]}
