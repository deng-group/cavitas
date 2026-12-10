"""What a scene document is asked for, checked: the lattice repeat, the opening camera, and a site's species."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any


#: Cells drawn along each lattice vector, and which side of the origin they take.
#: One cell along each is the scene as it was asked about; repeating the lattice
#: is a reading of it, so the panel offers it rather than starting there.
DEFAULT_REPEAT = {
    "a": {"count": 1, "mode": "both"},
    "b": {"count": 1, "mode": "both"},
    "c": {"count": 1, "mode": "both"},
}

REPEAT_MODES = ("both", "positive", "negative")


def _floats(values: Iterable[Any]) -> list[float]:
    return [float(value) for value in values]


def _ints(values: Iterable[Any]) -> list[int]:
    return [int(value) for value in values]


def _symbol(site: Any) -> str:
    species, _occupancy = max(site.species.items(), key=lambda item: item[1])
    return str(species.symbol)


def _occupancy(site: Any) -> list[dict[str, Any]] | None:
    species = [
        {"symbol": str(element.symbol), "fraction": float(fraction)}
        for element, fraction in site.species.items()
        if fraction > 0
    ]
    if len(species) == 1 and abs(species[0]["fraction"] - 1.0) < 1e-6:
        return None
    return species


def validate_repeat(repeat: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    """Check a repeat specification and return it as plain, complete data."""
    resolved = {}
    for axis in ("a", "b", "c"):
        entry = dict(DEFAULT_REPEAT[axis])
        entry.update(repeat.get(axis) or {})
        count = int(entry["count"])
        mode = str(entry["mode"])
        if not 1 <= count <= 9:
            raise ValueError(f"repeat[{axis!r}]['count'] must be between 1 and 9")
        if mode not in REPEAT_MODES:
            raise ValueError(f"repeat[{axis!r}]['mode'] must be one of: {', '.join(REPEAT_MODES)}")
        resolved[axis] = {"count": count, "mode": mode}
    return resolved


#: The camera keys a caller may ask for, and what each one is measured against.
CAMERA_KEYS = ("angles", "offset", "zoom", "scale", "view", "fit")


def validate_camera(camera: Mapping[str, Any]) -> dict[str, Any]:
    """Check an opening camera and return it as plain, complete data.

    All three are relative to the framing the scene opens at — square on,
    centred, the whole structure in view — so an omitted key means "leave that
    part of the camera alone" rather than "put it at the origin". ``angles`` are
    extrinsic x-y-z degrees, the same convention :func:`cavitas.rotation_from_angles`
    and every guest pose use; ``offset`` is in angstroms; ``zoom`` multiplies the
    opening framing, so 2 is twice as close. ``scale`` (``View(length_scale=...)``) replaces ``zoom``: CSS pixels one
    ångström is drawn across at the rotation centre, whatever the canvas and the structure.
    """
    unknown = sorted(set(camera) - set(CAMERA_KEYS))
    if unknown:
        raise ValueError(f"unknown camera settings: {', '.join(unknown)}")
    resolved: dict[str, Any] = {}
    for key in ("angles", "offset"):
        values = camera.get(key)
        if values is None:
            continue
        numbers = _floats(values)
        if len(numbers) != 3:
            raise ValueError(f"camera {key!r} must be three numbers, one per axis")
        resolved[key] = numbers
    zoom = camera.get("zoom")
    if zoom is not None:
        zoom = float(zoom)
        if zoom <= 0:
            raise ValueError("camera 'zoom' must be greater than zero")
        resolved["zoom"] = zoom
    scale = camera.get("scale")
    if scale is not None:
        if zoom is not None:
            raise ValueError("length_scale sets how large the structure is drawn, so it replaces camera_zoom; give one of them")
        resolved["scale"] = _view_scale(scale)
    for key, choices in (("view", ("x", "y", "z", "iso")), ("fit", ("all", "central"))):
        if key not in camera:
            continue
        if camera[key] not in choices:
            raise ValueError(f"camera_{key} must be {', '.join(repr(choice) for choice in choices)}, not {camera[key]!r}")
        resolved[key] = camera[key]
    return resolved


def _view_scale(value: Any) -> float:
    """``length_scale`` as a live view takes it: canvas pixels, since a view on screen has no printed size."""
    from .figure import _length

    number, unit = _length(value)
    if unit != "px":
        raise ValueError(
            f"length_scale={value!r} is a printed length, which a View on screen has none of: give it canvas pixels "
            "such as 40, or pass the printed length with dpi= to save_frames, save_trace or trace_band"
        )
    return number


def repeat_range(count: int, mode: str) -> list[int]:
    """Return the cell indices one axis contributes under this repeat setting.

    ``both`` grows outwards from the cell under study, which keeps that cell in
    the middle of the picture; the other two modes grow to one side of it, so a
    surface or an interface can be shown without the cells behind it.
    """
    if mode == "positive":
        return list(range(count))
    if mode == "negative":
        return list(range(-(count - 1), 1))
    return list(range(-((count - 1) // 2), (count // 2) + 1))
