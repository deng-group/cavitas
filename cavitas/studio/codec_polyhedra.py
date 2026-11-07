"""Coordination polyhedra as columns (`document_codec.py` states the shapes), and back."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

import numpy as np

from .codec_blocks import _block, _column, _index_dtype, _is_block, _named, _names, _ragged, _starts
from .records import PolyhedronRecords

COLUMNS_VERSION = 1
POLYHEDRON_FIELDS = ("site", "symbol", "vertices", "faces")
POLYHEDRON_OPTIONAL_FIELDS = ("corners", "rule", "bonded", "declined")


def pack_polyhedra(polyhedra: Sequence[Any], sites: int, *, display: bool = False) -> dict[str, Any] | Sequence[Any]:
    """The polyhedra as columns, or the records as they are where the columns cannot say all they hold."""
    arrays = _polyhedron_arrays(polyhedra)
    if arrays is None:
        return polyhedra
    count = len(polyhedra)
    if arrays["site"].max() >= sites:
        raise ValueError("a polyhedron is centred on a site the document does not have")
    corners = arrays.get("corners")
    if corners is not None and corners.size and not 0 <= corners[:, 0].min() <= corners[:, 0].max() < sites:
        raise ValueError("a polyhedron's corner stands on a site the document does not have")
    vertices, faces = arrays["vertices"], arrays["faces"]
    out = {
        "columns": COLUMNS_VERSION,
        "count": count,
        "site": _block(arrays["site"], "u32", (count,)),
        **_names(_field(polyhedra, "symbol"), "symbols", "symbolOf"),
        "vertexStart": _block(arrays["vertexStart"], "u32", (count + 1,)),
        "vertices": _block(vertices, "f32" if display else "f64", vertices.shape),
        "faceStart": _block(arrays["faceStart"], "u32", (count + 1,)),
        "faces": _block(faces, _index_dtype(int(faces.max(initial=0)) + 1), faces.shape),
    }
    if corners is not None:
        out["corners"] = _block(corners, "i32", corners.shape)
    if "rule" in polyhedra[0]:
        out.update(_names(_field(polyhedra, "rule"), "rules", "ruleOf"))
    for key in ("bonded", "declined"):
        if key in arrays:
            out[key] = _block(arrays[key], _index_dtype(int(arrays[key].max(initial=0)) + 1), (count,))
    return out


def _field(polyhedra: Sequence[Any], key: str) -> list[str]:
    """Each solid's ``symbol`` or ``rule``."""
    if isinstance(polyhedra, PolyhedronRecords):
        return list(polyhedra.symbols) if key == "symbol" else [polyhedra.rule] * len(polyhedra)
    return [solid[key] for solid in polyhedra]


def _polyhedron_arrays(polyhedra: Sequence[Any]) -> dict[str, np.ndarray] | None:
    """The records' fields as flat arrays, or None where one holds what the columns cannot say."""
    if isinstance(polyhedra, PolyhedronRecords):
        return {
            "site": polyhedra.site, "vertices": polyhedra.vertices, "faces": polyhedra.faces, "corners": polyhedra.corners,
            "vertexStart": polyhedra.vertex_start, "faceStart": polyhedra.face_start,
            "bonded": polyhedra.bonded, "declined": polyhedra.declined,
        }
    if not polyhedra or not all(isinstance(solid, Mapping) for solid in polyhedra):
        return None
    optional = [key for key in POLYHEDRON_OPTIONAL_FIELDS if key in polyhedra[0]]
    fields = {*POLYHEDRON_FIELDS, *optional}
    if any(set(solid) != fields for solid in polyhedra):
        return None
    if not all(isinstance(solid["symbol"], str) and isinstance(solid.get("rule", ""), str) for solid in polyhedra):
        return None
    try:
        vertex_counts = np.asarray([len(solid["vertices"]) for solid in polyhedra], np.int64)
        face_counts = np.asarray([len(solid["faces"]) for solid in polyhedra], np.int64)
        arrays = {
            "site": _flat([solid["site"] for solid in polyhedra], None, "iu"),
            "vertices": _flat([point for solid in polyhedra for point in solid["vertices"]], 3, "f"),
            "faces": _flat([face for solid in polyhedra for face in solid["faces"]], 3, "iu"),
            "vertexStart": np.concatenate(([0], np.cumsum(vertex_counts))),
            "faceStart": np.concatenate(([0], np.cumsum(face_counts))),
        }
        if "corners" in optional:
            if any(len(solid["corners"]) != len(solid["vertices"]) for solid in polyhedra):
                return None
            arrays["corners"] = _flat([corner for solid in polyhedra for corner in solid["corners"]], 4, "iu")
        for key in ("bonded", "declined"):
            if key in optional:
                arrays[key] = _flat([solid[key] for solid in polyhedra], None, "iu")
    except (TypeError, ValueError):
        return None
    if any(arrays[key].size and arrays[key].min() < 0 for key in ("site", "faces", "bonded", "declined") if key in arrays):
        return None
    if arrays["faces"].size and (arrays["faces"] >= np.repeat(vertex_counts, face_counts)[:, None]).any():
        return None
    return arrays


def _flat(values: list[Any], width: int | None, kinds: str) -> np.ndarray:
    """``values`` as one array, ``width`` to a row, refused unless its numbers are of ``kinds``."""
    shape = (len(values),) if width is None else (len(values), width)
    array = np.asarray(values) if values else np.zeros(shape, np.float64 if kinds == "f" else np.int64)
    if array.shape != shape or array.dtype.kind not in kinds:
        raise ValueError("not columns")
    return array


def unpack_polyhedra(packed_polyhedra: Mapping[str, Any], sites: int) -> list[dict[str, Any]]:
    count = int(packed_polyhedra["count"])
    site = _column(packed_polyhedra, "site", (count,))
    if count and site.max() >= sites:
        raise ValueError("a packed polyhedron is centred on a site the document does not have")
    symbols = _named(packed_polyhedra, "symbols", "symbolOf", count)
    vertex_start = _starts(packed_polyhedra, "vertexStart", count)
    face_start = _starts(packed_polyhedra, "faceStart", count)
    if not _is_block(packed_polyhedra.get("vertices")) or packed_polyhedra["vertices"]["dtype"] not in ("f64", "f32"):
        raise ValueError("a packed vertices column is not f64 or f32")
    vertices = _column(packed_polyhedra, "vertices", (int(vertex_start[-1]), 3)).astype(np.float64)
    faces = _column(packed_polyhedra, "faces", (int(face_start[-1]), 3))
    if faces.size and (faces >= np.repeat(np.diff(vertex_start), np.diff(face_start))[:, None]).any():
        raise ValueError("a packed polyhedron's face names a vertex the solid does not have")
    fields: dict[str, list[Any]] = {
        "site": site.tolist(),
        "symbol": symbols,
        "vertices": _ragged(vertices, vertex_start),
    }
    if "corners" in packed_polyhedra:
        corners = _column(packed_polyhedra, "corners", (int(vertex_start[-1]), 4))
        if corners.size and not 0 <= corners[:, 0].min() <= corners[:, 0].max() < sites:
            raise ValueError("a packed polyhedron's corner stands on a site the document does not have")
        fields["corners"] = _ragged(corners, vertex_start)
    fields["faces"] = _ragged(faces, face_start)
    if "rules" in packed_polyhedra:
        fields["rule"] = _named(packed_polyhedra, "rules", "ruleOf", count)
    for key in ("bonded", "declined"):
        if key in packed_polyhedra:
            fields[key] = _column(packed_polyhedra, key, (count,)).tolist()
    return [dict(zip(fields, values)) for values in zip(*fields.values())]
