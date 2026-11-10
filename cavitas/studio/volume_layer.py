"""The ``volume=`` keyword: a :class:`cavitas.Density` prepared as the document's ``volume`` record
(``spec/rendering/volume-data.md``)."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import numpy as np

from .codec_blocks import _block

VOLUME_RECORD_VERSION = 1
STYLE_KEYS = ("mode", "opacity", "color", "levels", "source", "density", "scale", "seed", "dot")
MODES = ("cloud", "surface", "contours")
#: A dot's diameter, CSS pixels: small and constant on screen, as a pointillist orbital is drawn.
DOT_PIXELS = 1.5
#: A dot travels as its fractional coordinates in sixteen bits each: 6 bytes a dot, 0.0005 Å on a 30 Å edge.
DOT_STEPS = 65535


def _floats(array: np.ndarray) -> dict[str, Any]:
    flat = np.asarray(array, dtype=np.float32).reshape(-1, 3)
    return _block(flat, "f32", flat.shape)


def volume_record(density: Any, style: Mapping[str, Any] | None = None) -> dict[str, Any]:
    """The document record of ``density`` under ``style`` (the keys of ``volume_style``), every mode it can give."""
    from ..volume import DEFAULT_LEVELS, Density

    if not isinstance(density, Density):
        raise TypeError(f"volume= takes a cavitas.Density, not {type(density).__name__}")
    style = dict(style or {})
    if "plane" in style:
        raise ValueError("volume_style plane is gone: contours are each level's outline as the camera sees it, and follow the view")
    if "count" in style:
        raise ValueError("volume_style count is now density: the number of dots in the cell, e.g. density=200_000")
    unknown = set(style) - set(STYLE_KEYS)
    if unknown:
        raise ValueError(f"volume_style takes {', '.join(STYLE_KEYS)}; not {', '.join(sorted(unknown))}")
    has_grid = density.grid is not None
    mode = style.get("mode", "surface" if has_grid else "cloud")
    if mode not in MODES:
        raise ValueError(f"volume_style mode is one of {', '.join(MODES)}, not {mode!r}")
    if mode != "cloud" and not has_grid:
        raise ValueError(f"volume_style mode {mode!r} needs a grid; this Density holds samples alone")
    levels = tuple(float(level) for level in style.get("levels", DEFAULT_LEVELS))
    if not levels or not all(0 < level < 1 for level in levels):
        raise ValueError(f"volume_style levels are fractions of the peak between 0 and 1, not {levels}")
    dot = float(style.get("dot", DOT_PIXELS))
    if not dot > 0:
        raise ValueError(f"volume_style dot is a diameter in CSS pixels above zero, not {dot}")
    points, source = density.cloud(source=style.get("source"), density=style.get("density"),
                                   scale=style.get("scale", "linear"), seed=int(style.get("seed", 0)))
    record: dict[str, Any] = {
        "version": VOLUME_RECORD_VERSION,
        "cell": density.matrix.tolist(),
        "dot": dot,
        "cloud": {"points": _block(np.rint(points * DOT_STEPS), "u16", points.shape), "count": len(points), "source": source,
                  "of": None if density.samples is None else len(density.samples)},
    }
    if has_grid:
        record["peak"] = density.peak
        record["integral"] = density.integral
        record["grid"] = list(density.shape)
        record["field"] = _block(np.asarray(density.grid, dtype=np.float32), "f32", density.shape)
        record["origin"] = density.origin_fractional.tolist()
        record["surfaces"] = [
            {"fraction": surface["fraction"], "value": surface["value"], "enclosed": surface["enclosed"],
             "positions": _floats(surface["positions"]), "normals": _floats(surface["normals"])}
            for surface in density.surfaces(levels)
        ]
    return record


def volume_settings(density: Any, style: Mapping[str, Any] | None) -> dict[str, Any]:
    """The view settings ``volume_style`` sets: the mode, and the opacity and colour where given."""
    style = dict(style or {})
    settings: dict[str, Any] = {"show_volume": True,
                                "volume_mode": style.get("mode", "surface" if density.grid is not None else "cloud")}
    if "opacity" in style:
        opacity = float(style["opacity"])
        if not 0 <= opacity <= 1:
            raise ValueError(f"volume_style opacity is between 0 and 1, not {opacity}")
        settings["volume_opacity"] = opacity
    if "color" in style:
        settings["volume_color"] = style["color"]
    return settings


def with_volume(options: dict[str, Any]) -> dict[str, Any] | None:
    """Take ``volume`` and ``volume_style`` out of ``options``, put their settings in, and return the record."""
    density = options.pop("volume", None)
    style = options.pop("volume_style", None)
    if density is None:
        if style is not None:
            raise ValueError("volume_style without volume= draws nothing; give the Density as volume=")
        return None
    record = volume_record(density, style)
    for key, value in volume_settings(density, style).items():
        options.setdefault(key, value)
    return record
