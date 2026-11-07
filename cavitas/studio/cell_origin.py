"""Where the lattice box stands: a window over the endless crystal.

``window`` is ``{"origin": [u, v, w], "offset": [da, db, dc], "tolerance": 1.0}``:
the drawn cell spans ``origin + offset`` to that point + 1 on each lattice axis,
and every atom is drawn exactly once, in the image that puts its own position
inside it, as ``ase.build.cut`` keeps it, or, within ``tolerance`` angstroms of a
face, just past the opposite face when more of its bonded partners are drawn
there. Nothing is added and nothing is hidden. The browser only
ever sees that form. Python names the origin by an anchor, as ASE's ``origo``
does: ``{"origo": 44}`` puts atom 44 at the corner; ``{"origo": [44, 20]}`` the
set's lowest coordinate on each axis, the set made whole by minimum image from
its first atom, so every anchor atom stands on or just inside the low faces;
``{"origo": (u, v, w)}`` a fractional point. The anchor is resolved here,
against the structure whose sites it names.

``guests`` picks which equivalent image a guest molecule is drawn in. By default a
guest stands in the image that puts its centroid in the box, a centroid lying in a
face on the low face. ``"high"`` puts such a guest on the high face; ``(i, j, k)``
steps it that many whole cells further; ``{"sites": [32], "side": "high", "image":
(1, 0, 0)}`` does either for the guests holding those sites only; a list of these
holds for each guest the last one naming it.

``center_on`` is the retired spelling: ``"cell"``, ``"corner"`` and a point
``(u, v, w)`` drawn at the middle of the cell become the origin 0, −½ and the
point − ½. Its site form is refused, naming the anchor that replaces it.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

import numpy as np

WINDOW_KEYS = ("origo", "origin", "offset", "tolerance", "guests")
GUEST_KEYS = ("sites", "side", "image")
GUEST_SIDES = ("low", "high")
TOLERANCE_RANGE = (0.0, 3.0)


def _point(name: str, value: Any) -> list[float]:
    if (
        not isinstance(value, (list, tuple, np.ndarray))
        or len(value) != 3
        or not all(isinstance(entry, (int, float, np.integer, np.floating)) and not isinstance(entry, bool) for entry in value)
        or not all(np.isfinite(float(entry)) for entry in value)
    ):
        raise ValueError(f"window {name} must be 3 finite numbers, not {value!r}")
    return [float(entry) for entry in value]


def anchor_sites(window: Any) -> list[int] | None:
    """The atom indices a window is anchored on, or None for a point or no anchor.

    As ASE's ``origo``: an int is an atom, a tuple is a fractional point; a list
    is a set of atoms.
    """
    if not isinstance(window, Mapping):
        return None
    origo = window.get("origo")
    if isinstance(origo, (int, np.integer)) and not isinstance(origo, bool):
        return [int(origo)]
    if isinstance(origo, list):
        if not origo or not all(isinstance(site, (int, np.integer)) and not isinstance(site, bool) for site in origo):
            raise ValueError(f"window origo as a list names atoms by index, e.g. [44, 20]; a point is a tuple (u, v, w), not {origo!r}")
        return [int(site) for site in origo]
    return None


def _anchor_corner(sites: Sequence[int], structure: Any) -> list[float]:
    """The corner that stands these sites on or just inside the low faces."""
    if structure is None:
        raise ValueError("window anchored on atoms needs the one structure those atoms belong to; give origo=(u, v, w) here")
    outside = [site for site in sites if not 0 <= site < len(structure)]
    if outside:
        raise IndexError(f"window names atoms {outside}, which this structure ({len(structure)} sites) does not have")
    points = np.asarray(structure.frac_coords, dtype=float)[list(sites)]
    whole = points[0] + (points - points[0]) - np.round(points - points[0])
    return [round(float(value), 9) for value in whole.min(axis=0)]


def resolved_window(value: Any, structure: Any) -> dict[str, Any]:
    """``window`` as the browser takes it, its anchor resolved to an origin."""
    if not isinstance(value, Mapping):
        raise ValueError("window is a mapping, e.g. window={'origo': 44} or window={'origo': (0, 0.25, 0), 'offset': (0.1, 0, 0)}")
    if "extend" in value:
        raise ValueError("window 'extend' is retired: the box draws each atom once and nothing outside it; slide it with 'offset'")
    unknown = sorted(set(value) - set(WINDOW_KEYS))
    if unknown:
        raise ValueError(f"window takes {', '.join(repr(key) for key in WINDOW_KEYS)}, not {', '.join(repr(key) for key in unknown)}")
    if "origo" in value and "origin" in value:
        raise ValueError("window takes 'origo' (an anchor) or 'origin' (a point), not both")
    sites = anchor_sites(value)
    if sites is not None:
        origin = _anchor_corner(sites, structure)
    elif "origo" in value:
        origin = _point("origo", value["origo"])
    else:
        origin = _point("origin", value.get("origin", (0, 0, 0)))
    offset = _point("offset", value.get("offset", (0, 0, 0)))
    tolerance = value.get("tolerance", 1.0)
    if (not isinstance(tolerance, (int, float, np.integer, np.floating)) or isinstance(tolerance, bool)
            or not np.isfinite(float(tolerance)) or not TOLERANCE_RANGE[0] <= tolerance <= TOLERANCE_RANGE[1]):
        raise ValueError(f"window tolerance is in angstroms between {TOLERANCE_RANGE[0]} and {TOLERANCE_RANGE[1]}, not {tolerance!r}")
    guests = guest_rules(value.get("guests"))
    return {"origin": origin, "offset": offset, "tolerance": float(tolerance), **({"guests": guests} if guests else {})}


def _whole_numbers(value: Any) -> bool:
    return (isinstance(value, (list, tuple, np.ndarray)) and len(value) == 3
            and all(isinstance(entry, (int, np.integer)) and not isinstance(entry, bool) for entry in value))


def guest_rules(value: Any) -> list[dict[str, Any]]:
    """``guests`` as the browser takes it: a list of ``{"sites", "side", "image"}``, the last rule naming a guest holding."""
    if value is None:
        return []
    if isinstance(value, str) or _whole_numbers(value) or isinstance(value, Mapping):
        value = [value]
    if not isinstance(value, (list, tuple)):
        raise ValueError(f"guests is 'low' or 'high', a whole-cell step (i, j, k), {{'sites', 'side', 'image'}}, or a list of these; not {value!r}")
    return [_guest_rule(rule) for rule in value]


def _guest_rule(rule: Any) -> dict[str, Any]:
    if isinstance(rule, str):
        rule = {"side": rule}
    elif _whole_numbers(rule):
        rule = {"image": rule}
    if not isinstance(rule, Mapping):
        raise ValueError(f"a guests rule is 'low' or 'high', a whole-cell step (i, j, k), or {{'sites', 'side', 'image'}}; not {rule!r}")
    unknown = sorted(set(rule) - set(GUEST_KEYS))
    if unknown:
        raise ValueError(f"a guests rule takes {', '.join(repr(key) for key in GUEST_KEYS)}, not {', '.join(repr(key) for key in unknown)}")
    side, image, sites = rule.get("side", "low"), rule.get("image", (0, 0, 0)), rule.get("sites")
    if side not in GUEST_SIDES:
        raise ValueError(f"guests side is 'low' or 'high' (the face a guest lying in a face is drawn on), not {side!r}")
    if not _whole_numbers(image):
        raise ValueError(f"guests image is a whole-cell step of 3 integers, e.g. (1, 0, 0); not {image!r}")
    if sites is not None:
        sites = [sites] if isinstance(sites, (int, np.integer)) and not isinstance(sites, bool) else sites
        if (not isinstance(sites, (list, tuple, np.ndarray)) or not len(sites) or not all(
                isinstance(site, (int, np.integer)) and not isinstance(site, bool) and site >= 0 for site in sites)):
            raise ValueError(f"guests sites are atom indices from 0 of the guests to move, e.g. [32]; not {sites!r}")
        sites = [int(site) for site in sites]
    return {"sites": sites, "side": side, "image": [int(entry) for entry in image]}


def window_from_center_on(value: Any) -> dict[str, Any]:
    """The window ``center_on`` (retired) names: its point drawn at the middle of the cell."""
    if isinstance(value, Mapping):
        raise ValueError(
            "center_on by sites and a face is retired: anchor the box on the atoms instead, "
            "e.g. window={'origo': [44, 20]}, and slide it with 'offset'"
        )
    if value == "cell":
        middle = [0.5, 0.5, 0.5]
    elif value == "corner":
        middle = [0.0, 0.0, 0.0]
    else:
        middle = _point("center_on", value)
    return {"origin": [entry - 0.5 for entry in middle], "offset": [0.0, 0.0, 0.0], "tolerance": 1.0}


BOX_KEYS = ("corner", "sites", "offset", "tolerance", "guests")


def window_from_box(box: Any) -> dict[str, Any]:
    """``box=`` in the ``window`` form :func:`resolved_window` takes.

    ``None`` is the stored cell. ``{"corner": (u, v, w)}`` puts the box's corner
    at a fractional point; ``{"sites": [44, 20]}`` stands those atoms (indices
    from 0) on or just inside the low faces; either may carry ``"offset"``, a
    fraction of a cell along a, b, c, ``"tolerance"``, in angstroms, and
    ``"guests"``, which image a guest is drawn in (module docstring); with
    neither corner nor sites the box is the stored cell. In
    Python a tuple of three numbers is short for a corner and a list of ints for
    sites; a list of floats is refused, since the two would read alike as JSON.
    """
    if box is None:
        return {"origin": (0.0, 0.0, 0.0)}
    if isinstance(box, Mapping):
        unknown = sorted(set(box) - set(BOX_KEYS))
        if unknown:
            raise ValueError(f"box takes {', '.join(repr(key) for key in BOX_KEYS)}, not {', '.join(repr(key) for key in unknown)}")
        if "corner" in box and "sites" in box:
            raise ValueError("box names one of 'corner' (a fractional point, e.g. {'corner': (0.25, 0, 0)}) "
                             "or 'sites' (atom indices from 0, e.g. {'sites': [44, 20]})")
        window: dict[str, Any] = ({"origo": [int(site) for site in _sites(box["sites"])]} if "sites" in box
                                  else {"origin": box.get("corner", (0.0, 0.0, 0.0))})
        window.update({key: box[key] for key in ("offset", "tolerance", "guests") if key in box})
        return window
    if isinstance(box, tuple):
        return {"origin": box}
    if isinstance(box, (list, np.ndarray)) and len(box) and all(
            isinstance(entry, (int, np.integer)) and not isinstance(entry, bool) for entry in box):
        return {"origo": [int(site) for site in box]}
    raise ValueError(f"box is a corner, a tuple (u, v, w) or {{'corner': ...}}, or atoms, a list of indices or "
                     f"{{'sites': [...]}}; not {box!r}")


def _sites(value: Any) -> list[int]:
    if (not isinstance(value, (list, tuple, np.ndarray)) or not len(value)
            or not all(isinstance(site, (int, np.integer)) and not isinstance(site, bool) for site in value)):
        raise ValueError(f"box sites are atom indices from 0, e.g. [44, 20]; not {value!r}")
    return list(value)
