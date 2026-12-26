"""Accepted layer wire validation, resource ownership and run-dependent bounds.

The structural schemas are generated from web/src/engine/layers, never restated
here. Semantic checks follow spec/engine/layers.md, as binding.ts and payload.ts do.
"""
from __future__ import annotations

import base64
from collections.abc import Callable, Mapping
import hashlib
import json
import math
import re
from pathlib import Path
from typing import Any

import numpy as np

from ..features.versions import ENGINE_API
from .layer_arrays import DTYPES, attached, detached, fitting, is_framed, refuse

#: What each older line of the API changes to reach the next, as web/src/engine/layers/migrate.ts has it.
CONVERSIONS: dict[str, Callable[[dict[str, Any]], dict[str, Any]]] = {
    "0.1": lambda value: {**value, "engineApi": "0.2.0"},
}


def migrate(value: Any) -> Any:
    """A description an older engine wrote, as this one writes it; a newer engine's is refused by both versions."""
    while isinstance(value, Mapping) and re.fullmatch(r"\d+\.\d+\.\d+", str(value.get("engineApi"))) and value["engineApi"] != ENGINE_API:
        version = value["engineApi"]
        parts = tuple(map(int, version.split(".")))
        if parts > tuple(map(int, ENGINE_API.split("."))):
            refuse("engineApi", f"version {ENGINE_API} or older; this layer was written by version {version}")
        convert = CONVERSIONS.get(f"{parts[0]}.{parts[1]}")
        if convert is None:
            refuse("engineApi", f"version {ENGINE_API}, or one it can convert; this layer was written by version {version}")
        value = convert(dict(value))
    return value


def structural(value: Any, name: str = "layers.schema.json") -> dict[str, Any]:
    """``value`` checked against a published schema, its arrays aside; a new description holding the same arrays."""
    try:
        from jsonschema import Draft202012Validator
    except ImportError as error:
        raise ImportError('Layer validation needs JSON Schema: pip install "cavitas[viewer]"') from error
    if isinstance(value, Mapping) and "operation" in value:
        value = {key: migrate(field) if key in ("description", "patch") else field for key, field in value.items()}
    skeleton, arrays = detached(migrate(value))
    try:
        json.dumps(skeleton, allow_nan=False)
    except (ValueError, TypeError):
        refuse("description", "serializable JSON with finite numbers")
    schema = json.loads((Path(__file__).parent / "assets" / name).read_text())
    errors = list(Draft202012Validator(schema).iter_errors(skeleton))
    if errors:
        def messages(items):
            for error in items:
                yield f"{'.'.join(map(str, error.absolute_path))}: {error.message}"
                yield from messages(error.context)
        refuse("description", "valid fields\n" + "\n".join(messages(errors)))
    return attached(skeleton, arrays)


def _resources(declared: Mapping[str, Any]) -> dict[str, np.ndarray]:
    held = {}
    for key, resource in declared.items():
        if resource["encoding"] != "base64":
            refuse(f"resources.{key}", "an available layer Source, or embedded base64 bytes")
        raw = base64.b64decode(resource["data"], validate=True)
        dtype = np.dtype(DTYPES[resource["dtype"]])
        if len(raw) != math.prod(resource["shape"]) * dtype.itemsize:
            refuse(f"resources.{key}", "byte count matching shape and dtype", len(raw))
        if hashlib.sha256(raw).hexdigest() != resource["sha256"]:
            refuse(f"resources.{key}.sha256", "the digest of the supplied bytes")
        held[key] = _finite(np.frombuffer(raw, dtype=dtype).reshape(resource["shape"]), f"resources.{key}")
    return held


def _finite(values: np.ndarray, path: str) -> np.ndarray:
    # A frame of a run read from disk is checked as it is served, not all of them here.
    if not isinstance(values, np.memmap) and not np.all(np.isfinite(values)):
        flat = values.reshape(-1)
        at = int(np.argmax(~np.isfinite(flat)))
        refuse(path, "finite numbers", f"{flat[at]} at {at}")
    return values


def _ordered(values: Any, path: str, strict: bool = False) -> None:
    listed = np.asarray(values, dtype=float)
    falls = np.diff(listed) <= 0 if strict else np.diff(listed) < 0
    if np.any(falls):
        at = int(np.argmax(falls))
        refuse(path, "strictly increasing values" if strict else "nondecreasing values", f"{listed[at]:g} then {listed[at + 1]:g}")


class _Columns:
    """A description's arrays and settings, read for one frame."""

    def __init__(self, held: Mapping[str, np.ndarray], settings: Mapping[str, Any] | None, sites: int, frames: int) -> None:
        self.held, self.sites, self.frames = held, sites, frames
        self.settings = settings or {}
        self.framed = False

    def setting(self, name: str) -> Any:
        values, properties = self.settings.get("values", {}), self.settings.get("schema", {}).get("properties", {})
        return values.get(name, properties.get(name, {}).get("default"))

    def value(self, held: Any) -> Any:
        return self.setting(held["setting"]) if isinstance(held, dict) and "setting" in held else held

    def check(self, held: Any, wanted: str, path: str) -> None:
        if not (isinstance(held, dict) and "setting" in held):
            return
        value = self.value(held)
        number = isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
        known, called = {
            "colour": (isinstance(value, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", value) is not None, "a colour setting, #rrggbb"),
            "length": (number and value > 0, "a positive number setting"),
            "number": (number, "a number setting"),
            "count": (number and value >= 0, "a setting of zero or more"),
            "share": (number and 0 <= value <= 1, "a setting from 0 to 1"),
            "switch": (isinstance(value, bool), "an on/off setting"),
        }[wanted]
        if not known:
            refuse(f"{path}.setting", f"{held['setting']} to be {'a declared setting' if value is None else called}", None if value is None else json.dumps(value))

    def column(self, value: Any, path: str, kind: str = "float", axes: int = 1) -> np.ndarray:
        """A column's numbers, flat; of one that holds every frame, the first frame's."""
        if is_framed(value):
            if not self.framed:
                refuse(path, "an array of one frame: only the data of perFrame may hold every frame")
            whole = value["frames"] if isinstance(value["frames"], np.ndarray) else self._named(value["frames"], path, kind)
            if len(whole) != self.frames:
                refuse(path, f"the values of {self.frames} frames", len(whole))
            values = np.asarray(whole[0])
        elif isinstance(value, dict):
            values = self._named(value, path, kind)
        else:
            values = np.asarray(value)
            if values.dtype.kind not in "fiu" and values.size:
                refuse(path, f"a {kind} array", f"of {values.dtype}")
        values = _finite(values.reshape(-1), path)
        if kind != "float" and values.dtype.kind != "u":
            fitting(values, len(values), path, "an index" if kind == "index" else "an integer", (values != np.floor(values)) | ((values < 0) if kind == "index" else False))
        return values

    def _named(self, value: Mapping[str, Any], path: str, kind: str) -> np.ndarray:
        if value["resource"] not in self.held:
            refuse(path, "an existing resource id", json.dumps(value["resource"]))
        found = self.held[value["resource"]]
        wanted = {"float": ("f",), "index": ("u",), "image": ("i",)}[kind]
        if found.dtype.kind not in wanted:
            refuse(path, f"a {kind} array resource", found.dtype)
        return found

    def anchors(self, value: Any, path: str) -> int:
        """How many points ``value`` holds, each checked against the run's sites."""
        if isinstance(value, list):
            for index, anchor in enumerate(value):
                site = anchor.get("site") if isinstance(anchor, dict) else None
                point = None if not isinstance(anchor, dict) else anchor.get("image", (0, 0, 0)) if site is not None else anchor.get("fractional", anchor.get("cartesian"))
                if not isinstance(point, (list, tuple)) or len(point) != 3 or len(anchor) != (2 if "image" in anchor else 1) or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in point):
                    refuse(f"{path}.{index}", "a site, with its image or alone, a fractional or a cartesian point", anchor)
                if site is not None and not 0 <= site < self.sites:
                    refuse(f"{path}.{index}.site", f"a site from 0 to {self.sites - 1}", site)
            return len(value)
        if value["space"] == "site":
            ids = self.column(value["sites"], f"{path}.sites", "index")
            images = self.column(value["images"], f"{path}.images", "image") if "images" in value else np.zeros(3 * len(ids))
            if len(images) != 3 * len(ids):
                refuse(path, "one image triple per site", f"{len(images)} numbers for {len(ids)} sites")
            if np.any(ids >= self.sites):
                at = int(np.argmax(ids >= self.sites))
                refuse(f"{path}.{at}.site", f"a site from 0 to {self.sites - 1}", int(ids[at]))
            return len(ids)
        values = self.column(value["values"], f"{path}.values")
        if len(values) % 3:
            refuse(path, "packed coordinate triples", f"{len(values)} numbers")
        return len(values) // 3

    def mapping(self, held: Mapping[str, Any], values: np.ndarray, path: str) -> None:
        for index, end in enumerate(held["range"]):
            self.check(end, "number", f"{path}.range.{index}")
        ends = [self.value(end) for end in held["range"]]
        if ends[0] > ends[1]:
            refuse(f"{path}.range", "an ascending range", f"{ends[0]:g} to {ends[1]:g}")
        if "window" in held:
            _ordered(held["window"], f"{path}.window")
        if held["scale"] == "log":
            if ends[0] <= 0:
                refuse(path, "positive log range and values", f"a range from {ends[0]:g}")
            fitting(values, len(values), path, "positive log range and values", values <= 0)

    def palette(self, entries: list[Mapping[str, Any]], values: np.ndarray, path: str) -> None:
        listed = [entry["value"] for entry in entries]
        if len(set(listed)) != len(listed):
            refuse(path, "each value once", f"{len(listed)} entries for {len(set(listed))} values")
        missing = values[~np.isin(values, listed)]
        if len(missing):
            refuse(path, f"an entry for every value; there is none for {missing[0]:g}, and there are {', '.join(f'{value:g}' for value in listed)}")

    def paint(self, paint: Mapping[str, Any], count: int, path: str) -> None:
        values = self.column(paint["values"], f"{path}.values")
        fitting(values, count, f"{path}.values", "one value per point/center/arrow/vertex")
        if "mapping" in paint:
            self.mapping(paint["mapping"], values, f"{path}.mapping")
        else:
            self.palette(paint["palette"], values, f"{path}.palette")


LENGTHS = ("radius", "radii", "width", "widths", "thicknesses", "headLength", "headRadius", "size")


def _texts(labels: Mapping[str, Any]) -> list[list[dict[str, Any]]]:
    """A labels shape's entries, a list a frame where they change, else the one list."""
    return labels["entries"]["frames"] if isinstance(labels["entries"], dict) else [labels["entries"]]


def _primitive(columns: _Columns, p: Mapping[str, Any], at: str) -> int:
    """Check one shape and return how many points a label may name on it."""
    kind, count = p["primitive"], 1
    for key in LENGTHS:
        columns.check(p.get(key), "length", f"{at}.{key}")
    columns.check(p.get("style", {}).get("color"), "colour", f"{at}.style.color")
    columns.check(p.get("style", {}).get("opacity"), "share", f"{at}.style.opacity")
    for key in ("ends", "starts", "vertices", "points", "centers"):
        if key in p:
            count = columns.anchors(p[key], f"{at}.{key}")
    if kind == "spheres" and not isinstance(p["radii"], (int, float)) and not (isinstance(p["radii"], dict) and "setting" in p["radii"]):
        values = columns.column(p["radii"], f"{at}.radii")
        fitting(values, count, f"{at}.radii", "one positive radius per center", values <= 0)
    if kind in ("tube", "ribbon"):
        firsts = columns.column(p["paths"], f"{at}.paths", "index") if "paths" in p else np.array([0])
        if count < 2 or not len(firsts) or firsts[0] != 0:
            refuse(f"{at}.points", "at least two points a path, the first path from point 0", f"{count} points" if count < 2 else f"paths from {firsts[0] if len(firsts) else None}")
        lengths = np.diff([*firsts, count])
        if np.any(lengths < 2):
            short = int(np.argmax(lengths < 2))
            refuse(f"{at}.{'paths' if 'paths' in p else 'points'}", "at least two points a path", f"{lengths[short]:g} in path {short}")
        if kind == "ribbon":
            _sections(columns, p, count, at)
        if "sampleFrames" in p:
            values = columns.column(p["sampleFrames"], f"{at}.sampleFrames")
            fitting(values, count, f"{at}.sampleFrames", f"one in-range frame per point, 0 to {columns.frames - 1}", (values < 0) | (values > columns.frames - 1))
            for path in np.split(values, firsts[1:].astype(int)):
                _ordered(path, f"{at}.sampleFrames", True)
    if kind in ("lines", "mesh"):
        key, width = ("triangles", 3) if kind == "mesh" else ("segments", 2)
        values = columns.column(p[key], f"{at}.{key}", "index")
        complete = f"complete in-range triangle/segment indices, 0 to {count - 1}"
        if len(values) % width:
            refuse(f"{at}.{key}", complete, f"{len(values)} numbers")
        fitting(values, len(values), f"{at}.{key}", complete, values >= count)
    if kind == "arrows":
        ends = columns.anchors(p["ends"], f"{at}.ends")
        if ends != count:
            refuse(at, "one end per arrow start", f"{ends} for {count}")
    if kind == "box":
        columns.anchors([p["corner"]], f"{at}.corner")
        if abs(np.linalg.det(p["edges"])) < 1e-12:
            refuse(f"{at}.edges", "nonsingular box edges")
    if kind == "ellipsoid":
        columns.anchors([p["center"]], f"{at}.center")
        if np.max(np.abs(np.asarray(p["axes"]) @ np.asarray(p["axes"]).T - np.eye(3))) > 1e-6:
            refuse(f"{at}.axes", "orthonormal Cartesian unit axes")
    if kind == "labels":
        for key, wanted in (("leader", "switch"), ("halo", "colour"), ("haloWidth", "count")):
            columns.check(p.get(key), wanted, f"{at}.{key}")
        if isinstance(p["entries"], dict):
            if not columns.framed:
                refuse(f"{at}.entries", "a list of texts with their places; one of every frame goes in the data of perFrame")
            if len(p["entries"]["frames"]) != columns.frames:
                refuse(f"{at}.entries", f"the texts of {columns.frames} frames", len(p["entries"]["frames"]))
        for texts in _texts(p):
            columns.anchors([entry["at"] for entry in texts if "element" not in entry["at"]], f"{at}.entries")
    if kind == "field-surface":
        _field(columns, p["field"], f"{at}.field")
    if "paint" in p:
        columns.paint(p["paint"], count, f"{at}.paint")
    return count


def _sections(columns: _Columns, p: Mapping[str, Any], count: int, at: str) -> None:
    """Check what a ribbon has at each of its ``count`` points."""
    guides = columns.anchors(p["guides"], f"{at}.guides")
    if guides != count:
        refuse(f"{at}.guides", "one guide a point", f"{guides} for {count}")
    for key in ("widths", "thicknesses"):
        if isinstance(p[key], (int, float)) or isinstance(p[key], dict) and "setting" in p[key]:
            continue
        values = columns.column(p[key], f"{at}.{key}")
        fitting(values, 2 * count, f"{at}.{key}", "two positive lengths a point", values <= 0)
    for key, sort, wanted in (("square", "index", "a 0 or a 1 a point"), ("smooth", "float", "a number in [0,1] a point")):
        if key in p:
            values = columns.column(p[key], f"{at}.{key}", sort)
            fitting(values, count, f"{at}.{key}", wanted, (values < 0) | (values > 1))


def _field(columns: _Columns, field: Mapping[str, Any], at: str) -> None:
    total = math.prod(field["shape"])
    columns.check(field["level"], "number", f"{at}.level")
    held = len(columns.column(field["values"], f"{at}.values"))
    if held != total:
        refuse(f"{at}.values", f"grid shape product samples, {' x '.join(map(str, field['shape']))} = {total}", held)
    if field["kind"] != "labelled":
        return
    labels = columns.column(field["labels"], f"{at}.labels", "index")
    fitting(labels, total, f"{at}.labels", "one label per sample")
    listed = [entry["label"] for entry in field["palette"]]
    if len(set(listed)) != len(listed) or not np.all(np.isin(labels, [0, *listed])):
        refuse(f"{at}.palette", "unique palette entries covering nonzero labels")
    if "strengths" in field:
        values = columns.column(field["strengths"], f"{at}.strengths")
        fitting(values, total, f"{at}.strengths", "one strength in [0,1] per sample", (values < 0) | (values > 1))


def _channel(columns: _Columns, channel: Mapping[str, Any], owned: dict[str, np.ndarray], path: str, at: str) -> None:
    values = columns.column(channel["values"], f"{at}.values")
    selected = columns.column(channel["sites"], f"{at}.sites", "index").astype(np.int64) if "sites" in channel else np.arange(columns.sites)
    each = "one value per unique in-range site"
    if len(values) != len(selected):
        refuse(at, each, f"{len(values)} values for {len(selected)} sites")
    fitting(selected, len(selected), at, f"{each}, 0 to {columns.sites - 1}", selected >= columns.sites)
    if len(np.unique(selected)) != len(selected):
        refuse(at, each, f"{len(selected)} sites of which {len(np.unique(selected))} differ")
    taken = owned.setdefault(channel["target"], np.zeros(columns.sites, dtype=bool))
    if np.any(taken[selected]):
        refuse(f"{path}.atomChannels.{channel['target']}", f"exclusive ownership of site {int(selected[np.argmax(taken[selected])])} within this layer")
    taken[selected] = True
    if channel["target"] == "color":
        if ("mapping" in channel) == ("palette" in channel):
            refuse(at, "a mapping or a palette, one of them", "both" if "mapping" in channel else "neither")
        if "mapping" in channel:
            columns.mapping(channel["mapping"], values, f"{at}.mapping")
        else:
            columns.palette(channel["palette"], values, f"{at}.palette")
    if "range" in channel:
        for index, end in enumerate(channel["range"]):
            columns.check(end, "number", f"{at}.range.{index}")
        for index, end in enumerate(channel["output"]):
            columns.check(end, "share" if channel["target"] == "opacity" else "count", f"{at}.output.{index}")
        low, high = (columns.value(end) for end in channel["range"])
        if low > high:
            refuse(f"{at}.range", "an ascending range", f"{low:g} to {high:g}")
    columns.check(channel.get("threshold"), "number", f"{at}.threshold")


def _settings(settings: Mapping[str, Any]) -> None:
    from jsonschema import Draft202012Validator

    schema = settings["schema"]
    if schema.get("type") != "object":
        refuse("settings.schema.type", "object")

    def inspect(value: Any) -> None:
        if isinstance(value, dict):
            for key in ("$ref", "$dynamicRef"):
                if key in value and not value[key].startswith("#"):
                    refuse("settings.schema", "local JSON Schema references only")
        for entry in value.values() if isinstance(value, dict) else value if isinstance(value, list) else ():
            inspect(entry)

    inspect(schema)
    if schema.get("$schema", "https://json-schema.org/draft/2020-12/schema") != "https://json-schema.org/draft/2020-12/schema":
        refuse("settings.schema", "draft 2020-12 JSON Schema")
    Draft202012Validator.check_schema(schema)
    for error in Draft202012Validator(schema).iter_errors(settings["values"]):
        refuse("settings.values", error.message)
    registry = json.loads((Path(__file__).parent / "assets/settings.schema.json").read_text())
    names = {v.get("python", key) for key, v in registry["properties"].items()}
    for name, definition in schema.get("properties", {}).items():
        if not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]*", name):
            refuse(f"settings.{name}", "a registry identifier")
        if not isinstance(definition.get("label"), str):
            refuse(f"settings.{name}.label", "the name its row shows")
        if "default" not in definition and name not in settings["values"]:
            refuse(f"settings.{name}.default", "a value to start from")
        keyword = setting_keyword(settings["namespace"], name)
        if keyword in names:
            refuse(f"settings.{name}", "a unique normalized keyword")
        names.add(keyword)


def bind(value: Any, sites: int, frames: int) -> dict[str, Any]:
    """``value`` accepted for a run of ``frames`` frames of ``sites`` sites, its arrays in place."""
    d = structural(value)
    if "settings" in d:
        _settings(d["settings"])
    columns = _Columns(_resources(d.get("resources", {})), d.get("settings"), sites, frames)
    columns.check(d.get("visible"), "switch", "visible")
    window = d.get("window", {})
    for key in ("start", "end", "before", "after"):
        columns.check(window.get(key), "count", f"window.{key}")
    if window.get("mode") == "absolute" and columns.value(window["start"]) > columns.value(window["end"]):
        refuse("window", "start <= end", f"{columns.value(window['start']):g} to {columns.value(window['end']):g}")
    time = d["time"]
    columns.framed = time["mode"] == "perFrame" and "data" in time
    if time["mode"] == "perFrame" and ("data" in time) == ("frames" in time):
        refuse("time", "frames, a payload a frame, or data, whose arrays hold every frame", "both" if "data" in time else "neither")
    batch = [time["data"]] if "data" in time else time["frames"]
    if "frames" in time and len(batch) != frames:
        refuse("time.frames", f"{frames} chronological entries", len(batch))
    used: set[str] = set()
    for frame, payload in enumerate(batch):
        if payload is None:
            continue
        path = "time.data" if "data" in time else f"time.frames.{frame}"
        items = payload["primitives"]
        ids = [p["id"] for p in items]
        if len(set(ids)) != len(ids):
            refuse(path, "unique primitive ids")
        counts = {p["id"]: _primitive(columns, p, f"{path}.primitives.{index}") for index, p in enumerate(items)}
        kinds = {p["id"]: p["primitive"] for p in items}
        for p in items:
            for entry in (entry for texts in _texts(p) for entry in texts) if p["primitive"] == "labels" else ():
                at = entry["at"]
                if "element" in at and (at["element"] not in counts or at["point"] >= counts[at["element"]] or kinds[at["element"]] == "labels"):
                    refuse(path, "a label reference to an existing non-label element point", f'point {at["point"]} of "{at["element"]}"')
            if time["mode"] == "series":
                parents = p["parents"]
                previous = batch[frame - 1]["primitives"] if frame and batch[frame - 1] is not None else None
                if len(set(parents)) != len(parents) or not frame and parents or previous is not None and any(v not in [q["id"] for q in previous] for v in parents):
                    refuse(f"{path}.{p['id']}.parents", "unique ids in the preceding chronological frame")
                continues = len(parents) == 1 and sum(parents[0] in q["parents"] for q in items) == 1
                if continues and p["id"] != parents[0] or not continues and p["id"] in used:
                    refuse(f"{path}.{p['id']}.id", "parent identity for continuation, fresh identity for events")
        used.update(ids)
        owned: dict[str, np.ndarray] = {}
        for index, channel in enumerate(payload.get("atomChannels", [])):
            _channel(columns, channel, owned, path, f"{path}.atomChannels.{index}")
    _charts(columns, d.get("charts", []))
    return d


def _charts(columns: _Columns, charts: list[Mapping[str, Any]]) -> None:
    ids = set()
    for chart in charts:
        if chart["id"] in ids:
            refuse("charts.id", "unique chart ids", json.dumps(chart["id"]))
        ids.add(chart["id"])
        at, lines, bars = f"charts.{chart['id']}", chart.get("lines"), chart.get("bars", False)
        if ("points" in chart) == (lines is not None) or (bars and "points" not in chart):
            refuse(at, "points for its bars" if bars else "points for one line, or lines for several", "both" if "points" in chart else "lines" if lines is not None else "neither")
        xs = [p["x"] for p in (chart["points"] if lines is None else lines[0]["points"])]
        _ordered(xs, f"{at}.points.x", True)
        for line in lines or ():
            if [p["x"] for p in line["points"]] != xs:
                refuse(f"{at}.lines", f'every line at the same x; "{line["label"]}" is not at those of the first')
        if bars and chart.get("frames") is not None:
            refuse(f"{at}.frames", "none: bars belong to no frame")
        if bars or ("frames" in chart and chart["frames"] is None):
            continue
        values = columns.column(chart["frames"], f"{at}.frames") if "frames" in chart else np.arange(len(xs))
        fitting(values, len(xs), f"{at}.frames", f"one in-range frame per point, 0 to {columns.frames - 1}, or null where they belong to none", (values < 0) | (values >= columns.frames))
        _ordered(values, f"{at}.frames", True)


def setting_keyword(namespace, name):
    return re.sub(r"[A-Z]", lambda m: "_" + m[0].lower(), f"{namespace}.{name}".replace(".", "_"))
