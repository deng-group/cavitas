"""Motion arrows: which way each chosen atom moves at the frame a picture shows.

``arrows=`` is a figure keyword of :func:`cavitas.save_frames` and of
:class:`cavitas.View`::

    arrows=True                      # every atom moving at least half as far as the fastest
    arrows="H"                       # an element, or the name of a part
    arrows=[20, 21, 22]              # sites
    arrows={"sites": "H", "color": "#d1495b", "size": 1.5}
    arrows=[{"sites": [20, 21]}, {"sites": [44], "style": "line"}]

The direction is the sequence's tangent at the frame, from the frame before to
the frame after. Motion within 60 degrees of the page is an arrow, placed
wherever it covers least next to its atom; motion further out of the page is
a dot (towards the viewer) or a cross (away) on the atom. Two alike marks
within ``merge`` pixels are drawn once. ``web/src/viewer/arrows.ts`` plans
them; ``docs/arrows.md`` is the guide.

A caller that plans its own marks names them outright: ``direction`` (a world
vector drawn instead of the tangent, so the scene needs no neighbouring frames),
``foreshorten=False`` (an in-page arrow drawn flat: its screen direction, the
full ``length``, no taper) and ``tail`` (where the arrow starts, ``[right, up]``
angstrom in the camera's plane from the atom's centre). A dot or cross given
``ring`` (a fixed radius in CSS pixels) or ``tail`` draws a ring of its own
rather than borrowing its atom's part edge, at the tail when one is given.

A dict takes ``sites`` and any of :data:`DEFAULTS`.

``arrow_legend`` sets what the marks mean on the picture: ``True`` for
:data:`LEGEND`, or a dict of any of its keys. It lists only the kinds a picture
inks, each glyph drawn as that picture draws its first mark of the kind.
"""

from __future__ import annotations

import math
import numbers
from typing import Any, Mapping

#: What one arrow spec is when the call leaves a key out.
DEFAULTS: dict[str, Any] = {
    "style": "solid",
    "color": None,
    "size": 1.0,
    "length": 1.1,
    "margin": 3.0,
    "orientation": "forward",
    "place": "auto",
    "overlap": True,
    "merge": 12.0,
    "direction": None,
    "foreshorten": True,
    "tail": None,
    "ring": None,
}

CHOICES = {
    "style": ("solid", "dart", "line"),
    "orientation": ("forward", "backward"),
    "place": ("auto", "ahead", "beside"),
}

#: The legend when ``arrow_legend=True``; a dict overrides any of these.
LEGEND: dict[str, Any] = {
    "corner": "top-right",
    "place": "outside",
    "gap": 8.0,
    "size": 12.0,
    "labels": {
        "arrow": "motion in the page",
        "toward": "out of the page (towards you)",
        "away": "into the page (away from you)",
    },
    "kinds": "inked",
    "layout": "column",
}

LEGEND_CHOICES = {
    "corner": ("top-left", "top-right", "bottom-left", "bottom-right"),
    "place": ("inside", "outside", "alone"),
    "layout": ("column", "row"),
}

#: Each numeric key: whether 0 is allowed, and what it means in a refusal.
NUMBERS = {
    "size": (False, "a multiplier above 0"),
    "length": (False, "angstrom above 0"),
    "margin": (True, "pixels, 0 or more"),
    "merge": (True, "pixels, 0 or more, or True/False"),
}


def arrow_specs(value: Any, document: Mapping[str, Any]) -> list[dict[str, Any]]:
    """The ``arrows`` a document carries for ``value``, refused by name if it is not one."""
    if value is None or value is False or (isinstance(value, (list, tuple)) and not len(value)):
        return []
    many = isinstance(value, (list, tuple)) and all(isinstance(entry, Mapping) for entry in value)
    return [_spec(entry, document) for entry in (value if many else [value])]


def _number(value: Any) -> bool:
    """Whether ``value`` is a finite real number, numpy's included, and not a bool."""
    return isinstance(value, numbers.Real) and not isinstance(value, bool) and math.isfinite(value)


def _index(value: Any) -> bool:
    return isinstance(value, numbers.Integral) and not isinstance(value, bool)


def _spec(entry: Any, document: Mapping[str, Any]) -> dict[str, Any]:
    given = dict(entry) if isinstance(entry, Mapping) else {"sites": entry}
    unknown = sorted(set(given) - {"sites", *DEFAULTS})
    if unknown:
        raise ValueError(f"arrows takes sites and {', '.join(DEFAULTS)}; not {', '.join(unknown)}")
    spec = {**DEFAULTS, **given}
    if isinstance(spec["merge"], bool):
        spec["merge"] = DEFAULTS["merge"] if spec["merge"] else 0.0
    for key, choices in CHOICES.items():
        if spec[key] not in choices:
            raise ValueError(f"arrows {key}= is one of {', '.join(map(repr, choices))}; not {spec[key]!r}")
    for key, (zero, meaning) in NUMBERS.items():
        number = spec[key]
        if not _number(number) or number < 0 or (number == 0 and not zero):
            raise ValueError(f"arrows {key}= is {meaning}; not {number!r}")
        spec[key] = float(number)
    if spec["color"] is not None and not isinstance(spec["color"], str):
        raise ValueError(f"arrows color= is a CSS colour such as '#d1495b', or None; not {spec['color']!r}")
    for key in ("foreshorten", "overlap"):
        if not isinstance(spec[key], bool):
            raise ValueError(f"arrows {key}= is True or False; not {spec[key]!r}")
    ring = spec["ring"]
    if ring is not None and (not _number(ring) or ring <= 0):
        raise ValueError(f"arrows ring= is a radius in pixels above 0, or None for the atom's own size; not {ring!r}")
    sites = _sites(spec.get("sites", True), document)
    direction, tail = _vector(spec, "direction", 3), _vector(spec, "tail", 2)
    if direction is not None and not any(direction):
        raise ValueError("arrows direction= has no length; give the way the atoms move")
    if direction is not None and sites == "auto":
        raise ValueError("arrows direction= draws named sites; give sites=, since 'auto' picks the moving ones by their tangent")
    return {**spec, "sites": sites, "direction": direction, "tail": tail,
            "ring": None if ring is None else float(ring)}


def _vector(spec: Mapping[str, Any], key: str, size: int) -> list[float] | None:
    value = spec[key]
    if value is None:
        return None
    given = list(value) if _sequence(value) else []
    if len(given) != size or not all(_number(n) for n in given):
        raise ValueError(f"arrows {key}= is {size} finite numbers, or None; not {value!r}")
    return [float(n) for n in given]


def _sequence(value: Any) -> bool:
    """A list, tuple, range or one-dimensional array: what a caller gives as several numbers."""
    return isinstance(value, (list, tuple, range)) or (hasattr(value, "tolist") and getattr(value, "ndim", 0) == 1)


def _sites(value: Any, document: Mapping[str, Any]) -> list[int] | str:
    if value is True or (isinstance(value, str) and value == "auto"):
        return "auto"
    if isinstance(value, str):
        parts = {part["name"]: part["sites"] for part in document.get("parts") or ()}
        element = [index for index, site in enumerate(document["sites"]) if site["symbol"] == value]
        if value in parts and element:
            raise ValueError(f"arrows sites={value!r} names both a part and an element; give the sites as a list")
        if value in parts or element:
            return [int(site) for site in parts.get(value, element)]
        raise ValueError(
            f"arrows sites={value!r} is neither an element in this structure nor a part; "
            f"parts are {', '.join(sorted(parts)) or 'none'}"
        )
    if _sequence(value) and all(_index(site) for site in value):
        count = len(document["sites"])
        outside = [site for site in value if not 0 <= site < count]
        if outside:
            raise ValueError(f"arrows sites {outside} are not sites of this structure, which has {count}")
        if not len(value):
            raise ValueError("arrows sites= is empty; name the atoms, or pass True for the moving ones")
        return [int(site) for site in value]
    raise ValueError(f"arrows sites= is True, an element, a part name or a list of site indices; not {value!r}")


def arrow_legend(value: Any) -> dict[str, Any] | None:
    """The legend a document carries for ``value``, None when off, refused by name if it is not one."""
    if value is None or value is False:
        return None
    if value is not True and not isinstance(value, Mapping):
        raise ValueError(f"arrow_legend= is True, False, or a dict of {', '.join(LEGEND)}; not {value!r}")
    given = {} if value is True else dict(value)
    unknown = sorted(set(given) - set(LEGEND))
    if unknown:
        raise ValueError(f"arrow_legend takes {', '.join(LEGEND)}; not {', '.join(unknown)}")
    legend = {**LEGEND, **given}
    for key, choices in LEGEND_CHOICES.items():
        if legend[key] not in choices:
            raise ValueError(f"arrow_legend {key}= is one of {', '.join(map(repr, choices))}; not {legend[key]!r}")
    for key, zero in (("gap", True), ("size", False)):
        number = legend[key]
        if not _number(number) or number < 0 or (number == 0 and not zero):
            raise ValueError(f"arrow_legend {key}= is pixels{', 0 or more' if zero else ' above 0'}; not {number!r}")
        legend[key] = float(number)
    listed = legend["kinds"]
    if listed != "inked" and (isinstance(listed, str) or not isinstance(listed, (list, tuple)) or not listed
                              or set(listed) - set(LEGEND["labels"])):
        raise ValueError(f"arrow_legend kinds= is 'inked' or a list of {', '.join(LEGEND['labels'])}; not {listed!r}")
    legend["kinds"] = listed if listed == "inked" else list(listed)
    labels = legend["labels"]
    kinds = LEGEND["labels"]
    if not isinstance(labels, Mapping) or set(labels) - set(kinds) or not all(isinstance(text, str) for text in labels.values()):
        raise ValueError(f"arrow_legend labels= maps any of {', '.join(kinds)} to its words; not {labels!r}")
    return {**legend, "labels": {**kinds, **labels}}
