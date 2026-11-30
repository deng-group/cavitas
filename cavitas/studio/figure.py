"""The figure keywords every picture call shares, and what each short form means.

Five keywords make a figure, spelled the same in :class:`cavitas.View`,
:func:`cavitas.save_trace`, :func:`cavitas.save_frames`,
:func:`cavitas.save_movie`, :func:`cavitas.trace_band` and on the command line:

========  ==========================================================================
axes      ``"bottom-left"``, ``False``, or a dict of ``at``, ``size``, ``margin``,
          ``labels``; see :func:`axes_setting`
light     ``(right, up)`` in degrees, from the camera; ``(24, 30)`` is the default
theme     ``"light"``, ``"dark"`` or ``"print"``, applied once; keywords beside it win
size      ``(1280, 960)`` pixels of canvas, or ``"85mm"`` / ``("85mm", "60mm")`` with
          ``dpi=``, which fixes the written picture's width in print
margin    pixels of air kept around a cropped picture; 8 by default
========  ==========================================================================

A bad value is refused by name, with the spelling that works.
"""

from __future__ import annotations

import json
import re
import warnings
from functools import lru_cache
from pathlib import Path
from typing import Any, Mapping

from .widgets import widgets_setting

MM_PER_INCH = 25.4

#: The canvas a still is drawn on when no size is given, in CSS pixels.
DEFAULT_CANVAS = (1280, 960)

#: How large a picture draws the structure against the fit, when the call gives
#: no camera_zoom. Half, so the title and the axis display, which keep their
#: pixel size, stand in proportion to it (user, 2026-09-30).
PICTURE_ZOOM = 0.5

CORNERS = ("top-left", "top-right", "bottom-left", "bottom-right")

#: The fields of the page's own ``axes`` setting that no short form spells, so
#: a dict carrying them has already been expanded (as the panel's snippet or a
#: second pass through :func:`expand_figure` hands it back).
SETTING_ONLY = {"anchor", "corner", "point", "unit"}


def axes_setting(value: Any) -> dict[str, Any]:
    """The ``axes`` setting a short form stands for.

    ``False`` hides the display and ``True`` shows it as it is. A corner name
    puts it in that corner of the picture, ``"box <corner>"`` in that corner of
    the lattice box, and three numbers at that fractional point of the cell.
    A dict takes ``at``, ``size`` (``"auto"``, the default: on screen 12 % of the
    scene's shorter side, held between 72 and 96 pixels and left out on a scene
    shorter than 320, and 112 pixels in a saved picture; ``"20vmin"`` for another
    share; pixels; or ``"25%"`` of the box), ``margin``
    (pixels) and ``labels`` (``"abc"``, ``"xyz"``, or ``[(label, (u, v, w)), ...]``)
    and leaves the rest as they are.
    """
    if isinstance(value, bool):
        return {"show": value}
    if isinstance(value, (str, list, tuple)) and not _is_labels(value):
        return {"show": True, **_placement(value)}
    if not isinstance(value, Mapping):
        raise ValueError(f"axes must be a corner such as 'bottom-left', False, or a dict; not {value!r}")
    if set(value) & SETTING_ONLY and not set(value) & {"at"}:
        return dict(value)
    unknown = set(value) - {"show", "at", "size", "margin", "labels", "ink"}
    if unknown:
        raise ValueError(f"axes takes show, at, size, margin, labels and ink; not {', '.join(sorted(unknown))}")
    setting: dict[str, Any] = {"show": bool(value.get("show", True))}
    if "at" in value:
        setting.update(_placement(value["at"]))
    if "size" in value:
        setting.update(_size(value["size"]))
    if "margin" in value:
        setting["margin"] = float(value["margin"])
    if "labels" in value:
        setting["labels"] = _labels(value["labels"])
    if "ink" in value:
        setting["ink"] = str(value["ink"])
    return setting


def _is_labels(value: Any) -> bool:
    return isinstance(value, str) and value in ("abc", "xyz")


def _placement(at: Any) -> dict[str, Any]:
    if isinstance(at, str):
        words = at.split()
        if len(words) == 2 and words[0] in ("box", "picture") and words[1] in CORNERS:
            return {"anchor": words[0], "corner": words[1]}
        if len(words) == 1 and words[0] in CORNERS:
            return {"anchor": "picture", "corner": words[0]}
    elif isinstance(at, (list, tuple)) and len(at) == 3 and all(isinstance(v, (int, float)) for v in at):
        return {"anchor": "point", "point": [float(v) for v in at]}
    raise ValueError(
        f"axes at= must be a corner ({', '.join(CORNERS)}), 'box ' and a corner, "
        f"or three fractional coordinates; not {at!r}"
    )


def _size(size: Any) -> dict[str, Any]:
    if size == "auto":
        return {"size": 0.12, "unit": "view"}
    if isinstance(size, str) and re.fullmatch(r"\d+(\.\d+)?vmin", size.strip()):
        return {"size": float(size.strip()[:-4]) / 100, "unit": "view"}
    if isinstance(size, str) and re.fullmatch(r"\d+(\.\d+)?%", size.strip()):
        return {"size": float(size.strip()[:-1]) / 100, "unit": "box"}
    if isinstance(size, (int, float)) and not isinstance(size, bool) and size > 0:
        return {"size": float(size), "unit": "px"}
    raise ValueError(
        f"axes size= must be 'auto', a share of the picture's shorter side such as '12vmin', pixels such as 112, "
        f"or a share of the box such as '25%'; not {size!r}"
    )


def _labels(labels: Any) -> Any:
    if _is_labels(labels):
        return labels
    if isinstance(labels, (list, tuple)) and len(labels) == 3 and all(
        isinstance(entry, (list, tuple)) and len(entry) == 2 and isinstance(entry[0], str)
        and len(entry[1]) == 3 for entry in labels
    ):
        return [{"label": label, "vector": [float(v) for v in vector]} for label, vector in labels]
    raise ValueError(
        f"axes labels= must be 'abc', 'xyz', or three [(label, (u, v, w)), ...] fractional directions; not {labels!r}"
    )


@lru_cache(maxsize=1)
def themes() -> dict[str, dict[str, Any]]:
    """The themes the page defines, as the settings each one writes."""
    table = Path(__file__).with_name("assets") / "themes.json"
    return json.loads(table.read_text(encoding="utf-8"))


def expand_figure(options: dict[str, Any]) -> None:
    """Turn the figure keywords' short forms into settings, in place.

    ``theme`` goes first so any keyword given beside it wins, and its halo
    colour joins whatever ``axes`` was given rather than replacing it.
    """
    theme = options.pop("theme", None)
    if "axes" in options:
        options["axes"] = axes_setting(options["axes"])
    if "widgets" in options:
        options["widgets"] = widgets_setting(options["widgets"])
    if theme is not None:
        for name, value in theme_settings(theme).items():
            if name == "axes":
                options["axes"] = {**value, **options.get("axes", {})}
            else:
                options.setdefault(name, value)


def theme_settings(theme: str) -> dict[str, Any]:
    """The settings one theme writes, refused by name if there is no such theme."""
    table = themes()
    if theme not in table:
        raise ValueError(f"theme must be {', '.join(repr(name) for name in table)}; not {theme!r}")
    return table[theme]


def transparent_for(options: Mapping[str, Any], transparent: bool | None) -> bool:
    """Whether a still has a clear ground: as asked, else as its theme says, else clear."""
    if transparent is not None:
        return transparent
    theme = options.get("theme")
    return bool(theme_settings(theme)["image_transparent"]) if theme else True


def picture_size(size: Any = None, dpi: float | None = None, *, scale: int = 2) -> tuple[int, int, int, int | None]:
    """The canvas and capture scale to draw at, and the width to resample the file to.

    Pixels are the canvas itself. Millimetres fix the written picture's printed
    width at ``dpi``: the canvas keeps the default width (and the given shape,
    when both sides are named), the capture is enlarged until even a picture
    cropped to half the canvas still has the pixels it needs, and the file
    is then resampled to exactly that many pixels across.
    """
    if size is None:
        return (*DEFAULT_CANVAS, scale, None)
    sides = list(size) if isinstance(size, (list, tuple)) else [size]
    if len(sides) == 2 and all(isinstance(side, (int, float)) and not isinstance(side, bool) for side in sides):
        return int(sides[0]), int(sides[1]), scale, None
    if len(sides) not in (1, 2):
        raise ValueError(f"size must be (width, height) in pixels, '85mm', or ('85mm', '60mm'); not {size!r}")
    millimetres = [_millimetres(side) for side in sides]
    if dpi is None or not dpi > 0:
        raise ValueError(f"size={size!r} is in millimetres, so it needs dpi=, e.g. dpi=600")
    across = round(millimetres[0] / MM_PER_INCH * dpi)
    width = DEFAULT_CANVAS[0]
    aspect = millimetres[1] / millimetres[0] if len(millimetres) == 2 else DEFAULT_CANVAS[1] / DEFAULT_CANVAS[0]
    return width, round(width * aspect), max(scale, -(-2 * across // width)), across


def canvas(options: dict[str, Any], size: Any, dpi: float | None, scale: int) -> tuple[int, int, int, int | None]:
    """:func:`picture_size`, taking the retired ``width=``/``height=`` spelling out of ``options``.

    Every picture call passes through here, so this is also where a picture's
    default zoom is set.
    """
    options.setdefault("camera_zoom", PICTURE_ZOOM)
    width, height = options.pop("width", None), options.pop("height", None)
    if width is not None or height is not None:
        if size is not None:
            raise ValueError("give size=(width, height), not width= and height= beside it")
        warnings.warn("width= and height= are written size=(width, height) now", DeprecationWarning, stacklevel=3)
        size = (width or DEFAULT_CANVAS[0], height or DEFAULT_CANVAS[1])
    return picture_size(size, dpi, scale=scale)


def margin_of(options: Mapping[str, Any]) -> float:
    """The margin a cropped picture keeps, in CSS pixels."""
    return float(options.get("margin", 8))


def _millimetres(side: Any) -> float:
    match = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*mm\s*", side) if isinstance(side, str) else None
    if not match:
        raise ValueError(f"a printed size is written in millimetres such as '85mm'; not {side!r}")
    return float(match.group(1))


def finish(paths: list[Path], *, across: int | None, dpi: float | None) -> None:
    """Resample written pictures to their printed width, and record the dpi."""
    if across is None:
        return
    from PIL import Image

    for path in paths:
        with Image.open(path) as picture:
            height = max(1, round(picture.height * across / picture.width))
            picture.resize((across, height), Image.LANCZOS).save(path, dpi=(dpi, dpi))
