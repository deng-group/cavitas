"""Arrows: a vector of any quantity the caller names (a force, a velocity, a displacement, a normal mode, a stress's principal axis), drawn from each atom or from points of the caller's own.

``View(..., vectors=forces)`` with ``forces`` shaped ``(sites, 3)``, or ``(frames, sites, 3)`` for one set a frame, in
the unit the caller names: an arrow from every atom, periodic copies included. With ``origins`` (``(n, 3)``, Cartesian
ångström in the cell's frame) the arrows stand at those points instead, one a vector, ``values`` shaped ``(n, 3)`` or
``(frames, n, 3)``. A mapping sets how the arrows look: ``{"values": forces, "label": "force", "unit": "eV/A",
"scale": 2.0, "radius": 0.07, "color": "#f59f00", "head": 0.3}``. ``scale`` is ångström of arrow per unit of vector;
left out, the 95th percentile of the lengths is drawn 1.5 Å long. The page reads it as ``viewer/vectors.ts`` does.
"""

import re
from collections.abc import Mapping
from typing import Any

import numpy as np

from .codec_blocks import _block

KEYS = ("values", "origins", "label", "unit", "scale", "radius", "color", "head")


def site_count(document: Mapping[str, Any]) -> int:
    """How many sites a scene document holds, as a list of records or as a table."""
    sites = document["sites"]
    return int(sites["count"]) if isinstance(sites, Mapping) else len(sites)


def vector_document(given: Any, sites: int) -> dict[str, Any]:
    """The ``vectors`` record of a scene document, or a refusal that names what was wrong."""
    spec = dict(given) if isinstance(given, Mapping) else {"values": given}
    unknown = sorted(set(spec) - set(KEYS))
    if unknown:
        raise ValueError(f"vectors= takes {', '.join(KEYS)}; not {', '.join(map(str, unknown))}")
    if "values" not in spec:
        raise ValueError("vectors= as a mapping needs values=, shaped (sites, 3) or (frames, sites, 3)")
    origins = None
    if spec.get("origins") is not None:
        origins = np.asarray(spec["origins"], dtype=np.float32)
        if origins.ndim != 2 or origins.shape[1] != 3 or len(origins) == 0:
            raise ValueError(f"vectors origins= is shaped (n, 3), one point an arrow, in Cartesian angstrom; got {origins.shape}")
        if not np.isfinite(origins).all():
            raise ValueError("vectors origins= holds a value that is not finite")
    count = sites if origins is None else len(origins)
    values = np.asarray(spec["values"], dtype=np.float32)
    given_shape = values.shape
    if values.ndim == 2:
        values = values[None]
    if values.ndim != 3 or values.shape[1:] != (count, 3):
        what = f"this scene's {count} sites" if origins is None else f"the {count} origins given"
        raise ValueError(f"vectors= is shaped (n, 3) or (frames, n, 3) for {what}; got {given_shape}")
    if not np.isfinite(values).all():
        raise ValueError("vectors= holds a value that is not finite; replace NaN and infinity before drawing")
    record: dict[str, Any] = {"values": _block(values.reshape(-1, 3), "f32", (values.shape[0] * count, 3))}
    if origins is not None:
        record["origins"] = _block(origins, "f32", origins.shape)
    for key in ("label", "unit"):
        if key in spec and spec[key] is not None:
            record[key] = str(spec[key])
    if spec.get("color") is not None:
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", str(spec["color"])):
            raise ValueError(f"vectors color= is a colour written #rrggbb; not {spec['color']!r}")
        record["color"] = str(spec["color"])
    for key in ("scale", "radius", "head"):
        if key in spec and spec[key] is not None:
            number = float(spec[key])
            if not number > 0:
                raise ValueError(f"vectors {key}= is a positive number; not {spec[key]!r}")
            record[key] = number
    return record
