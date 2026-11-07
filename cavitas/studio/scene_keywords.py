"""The keywords that set panel state which is not a setting: ``cavity_tolerance``, ``cavity_overrides`` and ``poses``.

Each is written into the scene document, checked against this scene's own cavities and guests, and outranks what the
browser remembers for the scene. Labels are the ones the cavities carry at the chosen tolerance.
"""

from __future__ import annotations

import math
import re
from collections.abc import Mapping
from typing import Any

STYLE_FIELDS = {"color": str, "opacity": (int, float), "hidden": bool}


def apply_scene_keywords(
    document: dict[str, Any],
    *,
    cavity_tolerance: float | None = None,
    cavity_overrides: Mapping[str, Mapping[str, Any]] | None = None,
    poses: Mapping[str, Mapping[str, Any]] | None = None,
) -> None:
    """Write the three keywords into ``document``, refusing any that names what this scene does not have."""
    if cavity_tolerance is not None:
        _choose_tolerance(document, float(cavity_tolerance))
    labels = _labels(document)
    if cavity_overrides is not None:
        document["cavityOverrides"] = _cavity_overrides(cavity_overrides, labels)
    if poses is not None:
        document["poses"] = _poses(document, poses, labels)


def _choose_tolerance(document: dict[str, Any], tolerance: float) -> None:
    grouping = document.get("grouping")
    if not grouping:
        raise ValueError("cavity_tolerance needs cavities in this view; this scene has none")
    measured = []
    for place, rung in enumerate(grouping["rungs"]):
        if math.isclose(rung["symprec"], tolerance, rel_tol=1e-6):
            grouping["index"] = place
            return
        measured.append(f"{rung['symprec']:g}")
    listed = ", ".join(sorted(set(measured), key=float))
    raise ValueError(f"cavity_tolerance must be one of the tolerances this search measured: {listed}; not {tolerance:g}")


def _labels(document: Mapping[str, Any]) -> dict[str, str]:
    """Every cavity's label at the chosen tolerance, keyed by the label the document was written with."""
    grouping = document.get("grouping")
    cavities = document.get("cavities", [])
    if not grouping:
        return {cavity["label"]: cavity["label"] for cavity in cavities}
    rung = grouping["rungs"][grouping.get("index", 0)]
    labels = {}
    for cavity in cavities:
        labels[cavity["label"]] = rung["labels"][cavity["index"]]
    return labels


def _family(label: str) -> str:
    return re.sub(r"\d+$", "", label) or label


def _cavity_overrides(given: Mapping[str, Mapping[str, Any]], labels: Mapping[str, str]) -> dict[str, dict[str, Any]]:
    cavities = set(labels.values())
    families = set()
    for label in cavities:
        families.add(_family(label))
    style: dict[str, dict[str, Any]] = {}
    for name, fields in given.items():
        if name not in cavities and name not in families:
            known = ", ".join(sorted(families | cavities)) or "none"
            raise ValueError(f"cavity_overrides names {name!r}, which is no family or cavity of this scene; it has {known}")
        if not isinstance(fields, Mapping):
            raise ValueError(f"cavity_overrides[{name!r}] must be a mapping of color, opacity and hidden")
        entry = {}
        for field, value in fields.items():
            kind = STYLE_FIELDS.get(field)
            if kind is None:
                raise ValueError(f"cavity_overrides[{name!r}] has {field!r}; it takes color, opacity and hidden")
            if not isinstance(value, kind) or (field == "opacity" and isinstance(value, bool)):
                raise ValueError(f"cavity_overrides[{name!r}][{field!r}] must be a {'number' if field == 'opacity' else kind.__name__}, not {value!r}")
            if field == "opacity" and not 0 <= value <= 1:
                raise ValueError(f"cavity_overrides[{name!r}]['opacity'] must lie between 0 and 1, not {value!r}")
            entry[field] = float(value) if field == "opacity" else value
        style[name] = entry
    return style


def _poses(document: Mapping[str, Any], given: Mapping[str, Mapping[str, Any]], labels: Mapping[str, str]) -> dict[str, dict[str, list[float]]]:
    if document.get("frames"):
        raise ValueError("poses sets the guests of one structure; a sequence's guests are moved per image with adjust_guest")
    guests = set()
    for guest in document.get("guests", []):
        guests.add(labels.get(guest["label"], guest["label"]))
    poses = {}
    for name, pose in given.items():
        if name not in guests:
            raise ValueError(f"poses names {name!r}, which holds no guest in this scene; guests sit in {', '.join(sorted(guests)) or 'no cavity'}")
        entry = {}
        for field, value in pose.items():
            if field not in ("angles", "shift"):
                raise ValueError(f"poses[{name!r}] has {field!r}; it takes angles and shift")
            numbers = [float(number) for number in value]
            if len(numbers) != 3:
                raise ValueError(f"poses[{name!r}][{field!r}] must be three numbers, one per axis")
            entry[field] = numbers
        poses[name] = entry
    return poses
