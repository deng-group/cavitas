"""Accepted layer wire validation, resource ownership and run-dependent bounds.

The structural schemas are generated from web/src/engine/layers, never restated
here. Semantic checks follow spec/engine/layers.md (accepted 2026-11-09).
"""
from __future__ import annotations

import base64
from copy import deepcopy
import hashlib
import json
import math
import re
from pathlib import Path
from typing import Any

import numpy as np


def refuse(path: str, expected: str) -> None:
    raise ValueError(f"layers.{path}: expected {expected}")


def structural(value: Any, name: str = "layers.schema.json") -> dict[str, Any]:
    try:
        from jsonschema import Draft202012Validator
    except ImportError as error:
        raise ImportError('Layer validation needs JSON Schema: pip install "cavitas[viewer]"') from error
    try:
        json.dumps(value, allow_nan=False)
    except (ValueError, TypeError):
        refuse("description", "serializable JSON with finite numbers")
    schema = json.loads((Path(__file__).parent / "assets" / name).read_text())
    errors = list(Draft202012Validator(schema).iter_errors(value))
    if errors:
        def messages(items):
            for error in items:
                yield f"{'.'.join(map(str, error.absolute_path))}: {error.message}"
                yield from messages(error.context)
        refuse("description", "valid fields\n" + "\n".join(messages(errors)))
    return deepcopy(value)


def bind(value: Any, sites: int, frames: int) -> dict[str, Any]:
    from jsonschema import Draft202012Validator
    d = structural(value)
    held = {}
    for key, resource in d.get("resources", {}).items():
        if resource["encoding"] != "base64":
            refuse(f"resources.{key}", "an available layer Source, or embedded base64 bytes")
        raw = base64.b64decode(resource["data"], validate=True)
        dtype = np.dtype({"float32": "<f4", "float64": "<f8", "int32": "<i4", "uint32": "<u4"}[resource["dtype"]])
        if len(raw) != math.prod(resource["shape"]) * dtype.itemsize:
            refuse(f"resources.{key}", "byte count matching shape and dtype")
        if hashlib.sha256(raw).hexdigest() != resource["sha256"]:
            refuse(f"resources.{key}.sha256", "the digest of the supplied bytes")
        data = np.frombuffer(raw, dtype=dtype)
        if not np.all(np.isfinite(data)):
            refuse(f"resources.{key}", "finite numbers")
        held[key] = (resource["dtype"], data.tolist())

    def column(value, path, kind="float"):
        if isinstance(value, list):
            return value
        key = value["resource"]
        if key not in held:
            refuse(path, "an existing resource id")
        dtype, data = held[key]
        wanted = {"float": ("float32", "float64"), "index": ("uint32",), "image": ("int32",)}[kind]
        if dtype not in wanted:
            refuse(path, f"a {kind} array resource")
        return data

    def anchors(value, path):
        if isinstance(value, list):
            result = value
        elif value["space"] == "site":
            ids, images = column(value["sites"], path, "index"), column(value["images"], path, "image")
            if len(images) != 3 * len(ids):
                refuse(path, "one image triple per site")
            result = [{"site": site, "image": images[3*i:3*i+3]} for i, site in enumerate(ids)]
        else:
            data = column(value["values"], path)
            if len(data) % 3:
                refuse(path, "coordinate triples")
            result = [{value["space"]: data[i:i+3]} for i in range(0, len(data), 3)]
        for i, anchor in enumerate(result):
            if "site" in anchor and anchor["site"] >= sites:
                refuse(f"{path}.{i}.site", f"a site from 0 to {sites-1}")
        return result

    def ordered(values, path, strict=False):
        if any(b <= a if strict else b < a for a, b in zip(values, values[1:])):
            refuse(path, "strictly increasing values" if strict else "nondecreasing values")

    def mapping(m, values, path):
        ordered(m["range"], path)
        if "window" in m:
            ordered(m["window"], path)
        if m["scale"] == "log" and any(v <= 0 for v in [*m["range"], *values]):
            refuse(path, "positive log range and values")

    time = d["time"]
    batch = [time["data"]] if time["mode"] == "static" else time["frames"]
    if time["mode"] != "static" and len(batch) != frames:
        refuse("time.frames", f"{frames} chronological entries")
    window = d.get("window")
    if window and window["mode"] == "absolute" and window["start"] > window["end"]:
        refuse("window", "start <= end")
    used = set()
    for frame, payload in enumerate(batch):
        if payload is None:
            continue
        path = "time.data" if time["mode"] == "static" else f"time.frames.{frame}"
        items = payload["primitives"]
        ids = [p["id"] for p in items]
        if len(set(ids)) != len(ids):
            refuse(path, "unique primitive ids")
        counts = {}
        for index, p in enumerate(items):
            at = f"{path}.primitives.{index}"
            count = 1
            for key in ("centers", "points", "vertices", "starts", "ends"):
                if key in p:
                    count = len(anchors(p[key], f"{at}.{key}"))
            counts[p["id"]] = count
            kind = p["primitive"]
            if kind == "spheres" and not isinstance(p["radii"], (int, float)):
                values = column(p["radii"], f"{at}.radii")
                if len(values) != count or any(v <= 0 for v in values):
                    refuse(f"{at}.radii", "one positive radius per center")
            if kind == "tube":
                if count < 2:
                    refuse(f"{at}.points", "at least two points")
                if "sampleFrames" in p:
                    values = column(p["sampleFrames"], f"{at}.sampleFrames")
                    if len(values) != count or any(v < 0 or v > frames - 1 for v in values):
                        refuse(f"{at}.sampleFrames", "one in-range frame per point")
                    ordered(values, f"{at}.sampleFrames", True)
            if kind in ("lines", "mesh"):
                key, width = ("triangles", 3) if kind == "mesh" else ("segments", 2)
                values = column(p[key], f"{at}.{key}", "index")
                if len(values) % width or any(v >= count for v in values):
                    refuse(f"{at}.{key}", "complete in-range indices")
            if kind == "arrows" and len(anchors(p["starts"], at)) != count:
                refuse(at, "one end per arrow start")
            if kind in ("box", "ellipsoid"):
                anchors([p["corner" if kind == "box" else "center"]], at)
                if kind == "box" and abs(np.linalg.det(p["edges"])) < 1e-12:
                    refuse(f"{at}.edges", "nonsingular box edges")
                if kind == "ellipsoid" and np.max(np.abs(np.asarray(p["axes"]) @ np.asarray(p["axes"]).T - np.eye(3))) > 1e-6:
                    refuse(f"{at}.axes", "orthonormal Cartesian unit axes")
            if kind == "labels":
                for entry in p["entries"]:
                    if "element" not in entry["at"]:
                        anchors([entry["at"]], f"{at}.entries.at")
            if kind == "field-surface":
                field = p["field"]
                total = math.prod(field["shape"])
                for key in ("values", "labels", "strengths"):
                    if key in field:
                        values = column(field[key], f"{at}.field.{key}", "index" if key == "labels" else "float")
                        if len(values) != total or key == "strengths" and any(v < 0 or v > 1 for v in values):
                            refuse(f"{at}.field.{key}", "one valid sample per grid point")
                if field["kind"] == "labelled":
                    palette = [v["label"] for v in field["palette"]]
                    if len(set(palette)) != len(palette) or any(v and v not in palette for v in column(field["labels"], at, "index")):
                        refuse(f"{at}.field.palette", "unique palette entries covering nonzero labels")
            if "paint" in p:
                values = column(p["paint"]["values"], f"{at}.paint.values")
                if len(values) != count:
                    refuse(f"{at}.paint.values", "one value per point/center/vertex")
                mapping(p["paint"]["mapping"], values, f"{at}.paint.mapping")
        for p in items:
            if p["primitive"] == "labels":
                for entry in p["entries"]:
                    at = entry["at"]
                    if "element" in at and (at["element"] not in counts or at["point"] >= counts[at["element"]] or next(v for v in items if v["id"] == at["element"])["primitive"] == "labels"):
                        refuse(path, "a label reference to an existing non-label element point")
            if time["mode"] == "series":
                parents = p["parents"]
                previous = batch[frame-1]["primitives"] if frame and batch[frame-1] is not None else None
                if len(set(parents)) != len(parents) or not frame and parents or previous is not None and any(v not in [q["id"] for q in previous] for v in parents):
                    refuse(f"{path}.{p['id']}.parents", "unique ids in the preceding chronological frame")
                continues = len(parents) == 1 and sum(parents[0] in q["parents"] for q in items) == 1
                if continues and p["id"] != parents[0] or not continues and p["id"] in used:
                    refuse(f"{path}.{p['id']}.id", "parent identity for continuation, fresh identity for events")
        used.update(ids)
        channel_sites = set()
        for i, channel in enumerate(payload.get("atomChannels", [])):
            at = f"{path}.atomChannels.{i}"
            values = column(channel["values"], f"{at}.values")
            selected = column(channel["sites"], f"{at}.sites", "index") if "sites" in channel else range(sites)
            if len(values) != len(selected) or len(set(selected)) != len(selected) or any(v >= sites for v in selected):
                refuse(at, "one value per unique in-range site")
            for site in selected:
                key = (channel["target"], int(site))
                if key in channel_sites:
                    refuse(at, f"exclusive ownership of site {site} within this layer")
                channel_sites.add(key)
            if "mapping" in channel:
                mapping(channel["mapping"], values, f"{at}.mapping")
            if "range" in channel:
                ordered(channel["range"], f"{at}.range")
    ids = set()
    for chart in d.get("charts", []):
        if chart["id"] in ids:
            refuse("charts.id", "unique chart ids")
        ids.add(chart["id"])
        ordered([p["x"] for p in chart["points"]], f"charts.{chart['id']}.points.x", True)
        values = column(chart["frames"], "charts.frames") if "frames" in chart else list(range(len(chart["points"])))
        if len(values) != len(chart["points"]) or any(v < 0 or v >= frames for v in values):
            refuse("charts.frames", "one in-range frame per point")
        ordered(values, "charts.frames", True)
    if "settings" in d:
        settings = d["settings"]
        schema = settings["schema"]
        if schema.get("type") != "object":
            refuse("settings.schema.type", "object")
        def inspect(value):
            if isinstance(value, dict):
                for key in ("$ref", "$dynamicRef"):
                    if key in value and not value[key].startswith("#"):
                        refuse("settings.schema", "local JSON Schema references only")
                for v in value.values():
                    inspect(v)
            elif isinstance(value, list):
                for v in value:
                    inspect(v)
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
            for key in ("label", "help", "scope", "place"):
                if not isinstance(definition.get(key), str):
                    refuse(f"settings.{name}.{key}", "registry metadata")
            keyword = setting_keyword(settings["namespace"], name)
            if keyword in names:
                refuse(f"settings.{name}", "a unique normalized keyword")
            names.add(keyword)
    return d


def setting_keyword(namespace, name):
    return re.sub(r"[A-Z]", lambda m: "_" + m[0].lower(), f"{namespace}.{name}".replace(".", "_"))
