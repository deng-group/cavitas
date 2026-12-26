"""numpy arrays inside a layer description: lifted out before the schema looks, put back after, and written as bytes only when saved.

The same rules as ``web/src/engine/layers/arrays.ts`` (``spec/engine/layers.md``, Arrays). An array stands wherever a
list of numbers may. One with an axis more than its place asks for holds the run's frames on its first axis, and a page
served by this process reads it a frame at a time.
"""
from __future__ import annotations

import base64
import hashlib
from collections.abc import Mapping
from typing import Any, NoReturn

import numpy as np

DTYPES = {"float32": "<f4", "float64": "<f8", "int32": "<i4", "uint32": "<u4"}
#: Lists longer than this are checked as arrays rather than entry by entry by the schema.
LONG_LIST = 256
ANCHOR_KEYS = frozenset(("centers", "points", "guides", "vertices", "starts", "ends"))
INDEX_KEYS = frozenset(("triangles", "segments", "paths", "sites", "labels", "square"))
#: Members the schema reads as they are, never as arrays.
PLAIN_KEYS = frozenset(("settings", "resources"))


def refuse(path: str, expected: str, got: Any = None) -> NoReturn:
    """Refuse a field by its path: what it should be, and what it is."""
    raise ValueError(f"layers.{path}: expected {expected}" + ("" if got is None else f", not {got}"))


def fitting(values: np.ndarray, count: int, path: str, expected: str, wrong: Any = None) -> None:
    """Refuse a column of another length than ``count``, or with a value where ``wrong`` says so, naming the number or the first of them."""
    if len(values) != count:
        refuse(path, expected, f"{len(values)} for {count}")
    if wrong is not None and np.any(wrong):
        at = int(np.argmax(wrong))
        refuse(path, expected, f"{values[at]:g} at {at}")


def is_framed(value: Any) -> bool:
    """Whether a column holds the run's frames on its first axis."""
    return isinstance(value, dict) and set(value) == {"frames"} and not isinstance(value["frames"], list)


def _bulk(value: Any, key: str) -> bool:
    return isinstance(value, list) and len(value) > LONG_LIST and (isinstance(value[0], (int, float)) or key in ANCHOR_KEYS)


def _axes(key: str, parent: str) -> int:
    """The axes an array has in its place when it holds no frames: a row a point, a grid's three, else one."""
    if key in ANCHOR_KEYS or key == "images" or (key == "values" and parent in ANCHOR_KEYS):
        return 2
    return 3 if parent == "field" else 1


def _frozen(array: np.ndarray, path: str) -> np.ndarray:
    if array.dtype.kind not in "fiu":
        refuse(path, "an array of numbers", f"of {array.dtype}")
    held = array.view()
    held.flags.writeable = False
    return held


def detached(value: Any) -> tuple[Any, dict[str, Any]]:
    """``value`` with a named reference where each array stood, and the arrays by name."""
    arrays: dict[str, Any] = {}
    taken = set((value.get("resources") or {}) if isinstance(value, Mapping) else ())

    def lift(array: Any) -> dict[str, str]:
        index = len(arrays)
        while f"array:{index}" in taken:
            index += 1
        name = f"array:{index}"
        taken.add(name)
        arrays[name] = array
        return {"resource": name}

    def walk(held: Any, key: str = "", parent: str = "", path: str = "") -> Any:
        if isinstance(held, np.ndarray):
            framed = held.ndim > _axes(key, parent) and key != "frames"
            made = lift(_frozen(held, path))
            made = {"frames": made} if framed else made
            return {"space": "cartesian", "values": made} if key in ANCHOR_KEYS else made
        if isinstance(held, np.generic):
            return held.item()
        if _bulk(held, key) and parent != "charts":
            made = lift(held)
            return {"space": "cartesian", "values": made} if key in ANCHOR_KEYS else made
        if isinstance(held, Mapping) and key not in PLAIN_KEYS:
            return {name: walk(entry, name, key, f"{path}.{name}" if path else str(name)) for name, entry in held.items()}
        if isinstance(held, (list, tuple)) and key not in PLAIN_KEYS:
            within = "charts" if key == "charts" or (key, parent) == ("lines", "charts") else ""  # a chart, or a line of one
            return [walk(entry, within, "", f"{path}.{index}") for index, entry in enumerate(held)]
        return held

    return walk(value), arrays


def attached(value: Any, arrays: Mapping[str, Any]) -> Any:
    """``value`` with every array back in its place; its dicts and lists are new, its arrays the ones given."""
    if isinstance(value, dict):
        if value.get("resource") in arrays:
            return arrays[value["resource"]]
        made = {key: attached(entry, arrays) for key, entry in value.items()}
        if made.get("space") == "cartesian" and _bulk(made.get("values"), "centers") and isinstance(made["values"][0], dict):
            return made["values"]
        return made
    return [attached(entry, arrays) for entry in value] if isinstance(value, list) else value


def copied(value: Any) -> Any:
    """A description whose dicts and lists are the caller's own to change; its arrays are shared, and read-only."""
    if isinstance(value, dict):
        return {key: copied(entry) for key, entry in value.items()}
    return [copied(entry) for entry in value] if isinstance(value, list) and not _bulk(value, "centers") else value


def _written(array: np.ndarray, key: str) -> tuple[np.ndarray, str]:
    kind = "uint32" if key in INDEX_KEYS else "int32" if key == "images" else "float32" if array.dtype == np.float32 else "float64"
    return array.astype(DTYPES[kind], copy=False), kind


def bytes_resource(array: np.ndarray, key: str = "") -> dict[str, Any]:
    """An array as a saved layer holds it: raw little-endian bytes in base64, and their digest."""
    held, kind = _written(array, key)
    raw = np.ascontiguousarray(held).tobytes()
    return {"encoding": "base64", "dtype": kind, "shape": list(array.shape), "sha256": hashlib.sha256(raw).hexdigest(),
            "data": base64.b64encode(raw).decode("ascii")}


def written(description: Mapping[str, Any], resource=lambda array, key, framed: bytes_resource(array, key)) -> dict[str, Any]:
    """``description`` with every array in place written as a named resource, as ``resource`` makes one."""
    resources = dict(description.get("resources") or {})
    names: dict[tuple[int, str], str] = {}

    def name(array: np.ndarray, key: str, framed: bool) -> dict[str, str]:
        kind = _written(array[:0], key)[1]
        found = names.get((id(array), kind))
        if found is None:
            index = 0
            while f"array:{index}" in resources:
                index += 1
            found = names[(id(array), kind)] = f"array:{index}"
            resources[found] = resource(array, key, framed)
        return {"resource": found}

    def walk(held: Any, key: str = "") -> Any:
        if isinstance(held, np.ndarray):
            return name(held, key, False)
        if isinstance(held, dict) and key not in PLAIN_KEYS:
            if is_framed(held) and isinstance(held["frames"], np.ndarray):
                return {"frames": name(held["frames"], key, True)}
            return {entry: walk(value, entry) for entry, value in held.items()}
        if isinstance(held, list) and not _bulk(held, key):
            return [walk(entry) for entry in held]
        return held

    made = walk(dict(description))
    return {**made, "resources": resources} if resources else made


def holds_arrays(value: Any) -> bool:
    if isinstance(value, np.ndarray):
        return True
    if isinstance(value, dict):
        return any(holds_arrays(entry) for entry in value.values())
    return isinstance(value, list) and not _bulk(value, "centers") and any(holds_arrays(entry) for entry in value)


def written_layers(document: Mapping[str, Any]) -> Mapping[str, Any]:
    """``document`` with its layers as they are saved."""
    layers = document.get("layers") if isinstance(document, Mapping) else None
    if not layers or not holds_arrays(layers):
        return document
    return {**document, "layers": {key: written(layer) for key, layer in layers.items()}}


#: The smallest array a live page asks this process for; anything less rides in the page.
SERVED_FROM_BYTES = 1 << 16


def served(description: Mapping[str, Any], serve) -> dict[str, Any]:
    """``description`` for a page of this process: ``serve(array, dtype)`` names each large array the page asks for."""

    def resource(array: np.ndarray, key: str, framed: bool) -> dict[str, Any]:
        if not framed and array.nbytes < SERVED_FROM_BYTES:
            return bytes_resource(array, key)
        kind = _written(array[:0], key)[1]
        kind = "float32" if kind == "float64" else kind
        return {"encoding": "source", "dtype": kind, "shape": list(array.shape), "key": str(serve(array, DTYPES[kind]))}

    return written(description, resource)


def served_layers(document: Mapping[str, Any], serve) -> Mapping[str, Any]:
    """``document`` with its layers as :func:`served` writes them."""
    layers = document.get("layers") if isinstance(document, Mapping) else None
    if not layers or not holds_arrays(layers):
        return document
    return {**document, "layers": {key: served(layer, serve) for key, layer in layers.items()}}
