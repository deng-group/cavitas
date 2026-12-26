"""One layer description from one call, for ``view.layers``: ``view.layers.set("path", cavitas.shapes.tube(points))``.

The same functions, arguments and defaults as ``web/src/engine/layers/shapes.ts``. A setting named with
:func:`setting` may stand where a number, a colour or on/off is expected. Arrays go in as they are; one with an axis
more than its place asks for holds the run's frames on its first axis, and the viewer reads it a frame at a time.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

import numpy as np

__all__ = ["arrows", "atom_colors", "field", "labels", "lines", "mesh", "ribbon", "setting", "spheres", "tube"]

#: The version of the layer description these return (``cavitas.studio.layer_binding.ENGINE_API``).
_ENGINE_API = "0.2.0"


def setting(name: str) -> dict[str, str]:
    """The declared setting ``name``, standing where its value would."""
    return {"setting": name}


def _placed(places: Any, space: str) -> Any:
    if isinstance(places, Mapping):
        sites = np.asarray(places["sites"], dtype=np.uint32)
        images = places.get("images")
        return {"space": "site", "sites": sites, **({} if images is None else {"images": np.asarray(images, dtype=np.int32)})}
    if not isinstance(places, np.ndarray):
        places = list(places)
        if places and isinstance(places[0], Mapping):
            return places
        for index, place in enumerate(places):
            if np.ndim(place) == 1 and len(place) != 3:
                raise ValueError(f"layers.places.{index}: expected x, y and z, not {list(place)}")
        places = np.asarray(places, dtype=float)
    if places.shape[-1] % 3 or places.ndim > 1 and places.shape[-1] != 3:
        raise ValueError(f"layers.places: expected x, y and z for each place, not an array shaped {places.shape}")
    return {"space": space, "values": places}


def _numbers(values: Any) -> Any:
    return values if isinstance(values, np.ndarray) else np.asarray(values)


def _transfer(values: Any, map: Any, range: Any, scale: str, palette: Any, label: str | None, unit: str | None) -> dict[str, Any]:
    values = _numbers(values)
    made: dict[str, Any] = {"values": values}
    if palette is not None:
        made["palette"] = [dict(entry) for entry in palette]
    else:
        ends = [float(np.min(values)), float(np.max(values))] if range is None and values.size else list(range or (0, 1))
        made["mapping"] = {"map": map if isinstance(map, str) else list(map), "range": ends, "scale": scale}
    if label is not None:
        made["legend"] = {"label": label, **({} if unit is None else {"unit": unit})}
    return made


def _given(**members: Any) -> dict[str, Any]:
    return {key: value for key, value in members.items() if value is not None}


def _framed(value: Any, key: str = "", parent: str = "") -> bool:
    from .studio.layer_arrays import _axes

    if isinstance(value, np.ndarray):
        return value.ndim > _axes(key, parent)
    if isinstance(value, Mapping):
        return set(value) == {"frames"} or any(_framed(entry, name, key) for name, entry in value.items())
    return isinstance(value, list) and any(_framed(entry) for entry in value[:1] if isinstance(entry, Mapping))


_OPTIONS = ("space", "periodicity", "color", "opacity", "visible", "values", "map", "range", "scale", "palette", "label", "unit")


def _layer(shape: Mapping[str, Any] | None, *, periodicity: str = "unwrapped", visible: Any = None, color: Any = None, opacity: Any = None,
           values: Any = None, map: Any = "viridis", range: Any = None, scale: str = "linear", palette: Any = None, label: str | None = None,
           unit: str | None = None, space: str = "cartesian", window: Any = None, channel: Mapping[str, Any] | None = None, **unknown: Any) -> dict[str, Any]:
    for name in unknown:
        raise TypeError(f"layers.{name}: expected one of the maker's own options, or of those every shape takes, {', '.join(_OPTIONS)}")
    data: dict[str, Any] = {"primitives": []}
    if shape is not None:
        style = _given(color=color, opacity=opacity)
        data["primitives"] = [{"id": shape["primitive"], **shape, **({"style": style} if style else {}),
                               **({} if values is None else {"paint": _transfer(values, map, range, scale, palette, label, unit)})}]
    if channel is not None:
        data["atomChannels"] = [{"target": "color", **channel, **_transfer(values, map, range, scale, palette, label, unit)}]
    framed = any(_framed(entry) for entries in data.values() for entry in entries)
    return {"engineApi": _ENGINE_API, "periodicity": periodicity, "time": {"mode": "perFrame" if framed else "static", "data": data},
            **_given(visible=visible, window=window)}


def tube(points: Any, *, frames: Any = None, radius: Any = 0.1, before: Any = None, after: Any = None, paths: Any = None, **options: Any) -> dict[str, Any]:
    """A path through ``points`` (Å, or anchors), ``radius`` Å thick.

    ``frames`` is the frame of each point; with ``before`` or ``after``, only the stretch that many frames either side
    of the playhead shows. ``paths`` holds the first point of each path where ``points`` holds several. The options
    every shape takes: ``color``, ``opacity``, ``visible``, ``periodicity`` (``"unwrapped"``, ``"cell"`` or ``"none"``),
    ``space`` (``"cartesian"`` or ``"fractional"``), and ``values`` with ``map``, ``range``, ``scale`` or ``palette``,
    and ``label`` and ``unit`` for the legend.
    """
    window = None if before is None and after is None else {"mode": "playhead", "before": before, "after": 0 if after is None else after}
    shape = {"primitive": "tube", "points": _placed(points, options.get("space", "cartesian")), "radius": radius,
             **_given(sampleFrames=None if frames is None else _numbers(frames), paths=None if paths is None else np.asarray(paths, dtype=np.uint32))}
    return _layer(shape, window=window, **options)


def ribbon(points: Any, guides: Any, *, width: Any = 2, thickness: Any = 0.4, square: Any = None, smooth: Any = None, paths: Any = None, **options: Any) -> dict[str, Any]:
    """A flat band along ``points``; the wide side of the stretch after each point lies towards its guide.

    ``width`` and ``thickness`` are lengths in Å, or two a point, shaped ``(points, 2)``: what the stretch after it
    begins and ends with. ``square`` is 1 for a stretch with flat faces and square edges, and ``smooth`` says how far,
    from 0 to 1, each point is drawn towards the middle of itself and its neighbours. ``paths`` holds the first point of
    each path where ``points`` holds several. The options are :func:`tube`'s.
    """

    def tapers(given: Any) -> Any:
        if isinstance(given, (int, float, Mapping)):
            return given
        held = _numbers(given)
        return held.reshape(*held.shape[:-2], -1) if held.ndim > 1 and held.shape[-1] == 2 else held

    space = options.get("space", "cartesian")
    return _layer({"primitive": "ribbon", "points": _placed(points, space), "guides": _placed(guides, space), "widths": tapers(width), "thicknesses": tapers(thickness),
                   **_given(square=None if square is None else np.asarray(square, dtype=np.uint32), smooth=None if smooth is None else _numbers(smooth),
                            paths=None if paths is None else np.asarray(paths, dtype=np.uint32))}, **options)


def spheres(centers: Any, *, radius: Any = 0.3, **options: Any) -> dict[str, Any]:
    """Spheres at ``centers``, of one ``radius`` in Å or one each. The options are :func:`tube`'s."""
    radii = radius if isinstance(radius, (int, float, Mapping)) else _numbers(radius)
    return _layer({"primitive": "spheres", "centers": _placed(centers, options.get("space", "cartesian")), "radii": radii}, **options)


def lines(points: Any, *, width: Any = 0.05, segments: Any = None, **options: Any) -> dict[str, Any]:
    """Lines between the pairs of point numbers in ``segments``; left out, every two points are a line."""
    held = _placed(points, options.get("space", "cartesian"))
    if segments is None:
        count = len(held) if isinstance(held, list) else held["sites"].shape[-1] if "sites" in held else held["values"].shape[-2]
        segments = np.arange(count // 2 * 2)
    return _layer({"primitive": "lines", "points": held, "segments": np.asarray(segments, dtype=np.uint32).reshape(-1), "width": width}, **options)


def arrows(starts: Any, ends: Any, *, radius: Any = 0.08, head_length: Any = 0.4, head_radius: Any = 0.2, **options: Any) -> dict[str, Any]:
    """Arrows from ``starts`` to ``ends``; ``values`` holds one number an arrow."""
    space = options.get("space", "cartesian")
    return _layer({"primitive": "arrows", "starts": _placed(starts, space), "ends": _placed(ends, space), "radius": radius,
                   "headLength": head_length, "headRadius": head_radius}, **options)


def mesh(vertices: Any, triangles: Any, **options: Any) -> dict[str, Any]:
    """Triangles, three vertex numbers each; ``values`` holds one number a vertex."""
    return _layer({"primitive": "mesh", "vertices": _placed(vertices, options.get("space", "cartesian")),
                   "triangles": np.asarray(triangles, dtype=np.uint32).reshape(-1)}, **options)


def labels(places: Any, texts: Sequence[str] | Sequence[Sequence[str]], *, size: Any = 12, leader: Any = False, halo: Any = None, halo_width: Any = None, **options: Any) -> dict[str, Any]:
    """One text of ``texts`` a place, ``size`` CSS pixels tall. A text at an atom follows it.

    ``places`` shaped ``(frames, texts, 3)``, or a list of texts for each frame, changes them as the run plays.
    """
    space = options.get("space", "cartesian")
    array = None if isinstance(places, Mapping) or isinstance(places, (list, tuple)) and places and isinstance(places[0], Mapping) else np.asarray(places, dtype=float)
    said_by_frame, placed_by_frame = bool(len(texts)) and not isinstance(texts[0], str), array is not None and array.ndim == 3
    if said_by_frame or placed_by_frame:
        count = len(texts) if said_by_frame else len(array)
        if placed_by_frame and len(array) != count:
            raise ValueError(f"layers.texts: expected the texts of every frame, not {count} for {len(array)}")
        entries: Any = {"frames": [_entries(array[frame] if placed_by_frame else places, texts[frame] if said_by_frame else texts, space) for frame in range(count)]}
    else:
        entries = _entries(places, texts, space)
    return _layer({"primitive": "labels", "entries": entries, "size": size, "leader": leader, **_given(halo=halo, haloWidth=halo_width)}, **options)


def _entries(places: Any, texts: Sequence[str], space: str) -> list[dict[str, Any]]:
    held = _placed(places, space)
    if isinstance(held, list):
        stands = held
    elif held["space"] == "site":
        images = held.get("images")
        stands = [{"site": int(site), **({} if images is None else {"image": images[at].tolist()})} for at, site in enumerate(held["sites"])]
    else:
        stands = [{held["space"]: place} for place in held["values"].reshape(-1, 3).tolist()]
    if len(stands) != len(texts):
        raise ValueError(f"layers.texts: expected one text a place, not {len(texts)} for {len(stands)}")
    return [{"at": at, "text": text} for at, text in zip(stands, texts, strict=True)]


def atom_colors(values: Any, *, sites: Iterable[int] | None = None, **options: Any) -> dict[str, Any]:
    """Colour atoms by a value each, in file order, or only the atoms of ``sites``. Shape ``(frames, atoms)`` colours each frame by its own."""
    return _layer(None, values=values, channel=_given(sites=None if sites is None else np.asarray(sites, dtype=np.uint32)), **options)


def field(values: Any, *, level: Any, shape: Sequence[int] | None = None, **options: Any) -> dict[str, Any]:
    """The surface where a grid over the cell crosses ``level``; ``shape`` is read off a three-axis array."""
    values = _numbers(values)
    return _layer({"primitive": "field-surface", "field": {"kind": "scalar", "shape": [int(size) for size in shape or values.shape[-3:]], "values": values, "level": level}}, **options)
