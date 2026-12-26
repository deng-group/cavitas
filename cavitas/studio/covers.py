"""What stands in front of an object on the canvas, worked out in Python by the rules the page draws by.

The page answers the same question for the camera it holds (``web/src/viewer/covering.ts``, ``window.cavitas.covering``);
this module answers it with no browser, for a still of ``size`` CSS pixels with nothing beside the canvas, from the
camera numbers a frame card prints (``spec/figure/covering.md``). ``tests/test_covering.py`` holds the two equal.

Every object is found along the camera's ray through each pixel centre: an atom as its sphere, a bond as a capsule of
the stick radius, a shape as its own triangles. An object covers the target at a pixel of the target's footprint
(grown by the margin) when it stands nearer the camera there by more than :data:`NEARER`.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from typing import Any

import numpy as np

from .box import _bond_key, _drawable, _guest_molecules, placement
from .codec_blocks import _values

#: Where the camera sits, and the field of view in degrees (``web/src/viewer/gl/camera-math.ts``).
CAMERA_Z = 150.0
FIELD_OF_VIEW = 20.0
#: Air between the camera and the nearest drawn surface past the zoom limit, Å (``spec/rendering/zoom.md``).
CLEARANCE = 1.0
#: The opening framing's air and its smallest radius, Å (``web/src/viewer/gl/viewer-fit.ts``).
FIT_MARGIN = 1.08
MINIMUM_EXTENT = 2.5
#: How much nearer than the target, Å, an object must stand at a pixel to cover it there.
NEARER = 1e-3
#: The canvas `cavitas shot` draws, CSS pixels.
DEFAULT_SIZE = (1200, 900)

TARGET_KEYS = ("site", "image", "sites", "part", "shape", "shapes", "cavity")


# ------------------------------------------------------------------ the rays and the footprints ---


def _rays(camera: Mapping[str, Any], columns: np.ndarray, rows: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    x = 2 * (columns + 0.5) / camera["width"] - 1
    y = 1 - 2 * (rows + 0.5) / camera["height"]
    origin = np.zeros((len(x), 3))
    direction = np.zeros((len(x), 3))
    direction[:, 2] = -1
    if camera["ortho"]:
        origin[:, 0] = x * camera["half_width"]
        origin[:, 1] = y * camera["half_height"]
    else:
        direction[:, 0] = x * camera["half_width"]
        direction[:, 1] = y * camera["half_height"]
    return origin, direction


def _sphere_depth(o: np.ndarray, d: np.ndarray, at: np.ndarray, radius: float) -> np.ndarray:
    offset = o - at
    a = np.einsum("ij,ij->i", d, d)
    b = np.einsum("ij,ij->i", offset, d)
    c = np.einsum("ij,ij->i", offset, offset) - radius * radius
    h = b * b - a * c
    depth = np.full(len(o), np.inf)
    hit = h >= 0
    t = (-b[hit] - np.sqrt(h[hit])) / a[hit]
    ahead = t > 0
    rows = np.flatnonzero(hit)[ahead]
    depth[rows] = -(o[rows, 2] + t[ahead] * d[rows, 2])
    return depth


def _rod_depth(o: np.ndarray, d: np.ndarray, start: np.ndarray, end: np.ndarray, radius: float) -> np.ndarray:
    r = d / np.linalg.norm(d, axis=1)[:, None]
    ba = end - start
    oa = o - start
    baba = float(ba @ ba)
    bard = r @ ba
    baoa = oa @ ba
    rdoa = np.einsum("ij,ij->i", r, oa)
    oaoa = np.einsum("ij,ij->i", oa, oa)
    a = baba - bard * bard
    t = np.full(len(o), np.inf)
    missed = np.zeros(len(o), dtype=bool)
    side = a > 1e-12 * baba
    b = baba * rdoa - baoa * bard
    c = baba * oaoa - baoa * baoa - radius * radius * baba
    h = b * b - a * c
    missed[side & (h < 0)] = True
    body_rows = side & (h >= 0)
    body = np.full(len(o), np.inf)
    body[body_rows] = (-b[body_rows] - np.sqrt(h[body_rows])) / a[body_rows]
    along = baoa + body * bard
    on_body = body_rows & (along > 0) & (along < baba) & (body > 0)
    t[on_body] = body[on_body]
    for cap in (start, end):
        rows = ~missed & ~on_body
        offset = o - cap
        bc = np.einsum("ij,ij->i", r, offset)
        hc = bc * bc - (np.einsum("ij,ij->i", offset, offset) - radius * radius)
        rows &= hc >= 0
        at = np.full(len(o), np.inf)
        at[rows] = -bc[rows] - np.sqrt(hc[rows])
        better = rows & (at > 0) & (at < t)
        t[better] = at[better]
    depth = np.full(len(o), np.inf)
    hit = np.isfinite(t)
    depth[hit] = -(o[hit, 2] + t[hit] * r[hit, 2])
    return depth


def _triangle_depth(o: np.ndarray, d: np.ndarray, corners: np.ndarray) -> np.ndarray:
    v0, v1, v2 = corners
    e1 = v1 - v0
    e2 = v2 - v0
    p = np.cross(d, e2)
    det = p @ e1
    depth = np.full(len(o), np.inf)
    usable = np.abs(det) >= 1e-12
    inverse = np.zeros(len(o))
    inverse[usable] = 1 / det[usable]
    tv = o - v0
    u = np.einsum("ij,ij->i", tv, p) * inverse
    q = np.cross(tv, e1)
    v = np.einsum("ij,ij->i", d, q) * inverse
    t = (q @ e2) * inverse
    hit = usable & (u >= 0) & (u <= 1) & (v >= 0) & (u + v <= 1) & (t > 0)
    depth[hit] = -(o[hit, 2] + t[hit] * d[hit, 2])
    return depth


def _box_of(camera: Mapping[str, Any], low: np.ndarray, high: np.ndarray) -> tuple[int, int, int, int] | None:
    columns = []
    rows = []
    for corner in range(8):
        x = high[0] if corner & 1 else low[0]
        y = high[1] if corner & 2 else low[1]
        z = high[2] if corner & 4 else low[2]
        if camera["ortho"]:
            nx = x / camera["half_width"]
            ny = y / camera["half_height"]
        else:
            if z >= -1e-6:
                return None
            nx = x / (-z * camera["half_width"])
            ny = y / (-z * camera["half_height"])
        columns.append((nx + 1) / 2 * camera["width"])
        rows.append((1 - ny) / 2 * camera["height"])
    return math.floor(min(columns)) - 1, math.floor(min(rows)) - 1, math.ceil(max(columns)) + 1, math.ceil(max(rows)) + 1


def _pieces(solid: Mapping[str, Any]) -> list[tuple[np.ndarray, np.ndarray, Any]]:
    """Each piece of a solid with its camera-space box: a ball or rod is one piece, a mesh one a triangle."""
    if solid["form"] == "ball":
        reach = np.full(3, solid["radius"])
        return [(solid["at"] - reach, solid["at"] + reach, None)]
    if solid["form"] == "rod":
        low = np.minimum(solid["from"], solid["to"]) - solid["radius"]
        high = np.maximum(solid["from"], solid["to"]) + solid["radius"]
        return [(low, high, None)]
    pieces = []
    for triangle in solid["corners"].reshape(-1, 3, 3):
        pieces.append((triangle.min(axis=0), triangle.max(axis=0), triangle))
    return pieces


def _footprint(camera: Mapping[str, Any], solid: Mapping[str, Any], region: tuple[int, int, int, int]) -> dict[int, float]:
    left, top, right, bottom = region
    across = right - left
    found: dict[int, float] = {}
    for low, high, triangle in _pieces(solid):
        box = _box_of(camera, low, high)
        if box is None:
            continue
        x0, y0 = max(box[0], left), max(box[1], top)
        x1, y1 = min(box[2], right), min(box[3], bottom)
        if x1 <= x0 or y1 <= y0:
            continue
        rows, columns = np.mgrid[y0:y1, x0:x1]
        columns = columns.ravel()
        rows = rows.ravel()
        o, d = _rays(camera, columns, rows)
        if solid["form"] == "ball":
            depth = _sphere_depth(o, d, solid["at"], solid["radius"])
        elif solid["form"] == "rod":
            depth = _rod_depth(o, d, solid["from"], solid["to"], solid["radius"])
        else:
            depth = _triangle_depth(o, d, triangle)
        hit = np.flatnonzero(np.isfinite(depth))
        pixels = (rows[hit] - top) * across + (columns[hit] - left)
        for pixel, value in zip(pixels.tolist(), depth[hit].tolist()):
            held = found.get(pixel)
            if held is None or value < held:
                found[pixel] = value
    return found


def measure_covering(objects: Sequence[Mapping[str, Any]], camera: Mapping[str, Any], margin: float) -> dict[str, Any]:
    """The target's footprint pixels and, for every other object nearer than it there, how much (``covering.ts``)."""
    grow = max(0.0, float(margin))
    boxes = []
    for item in objects:
        if not item["target"]:
            continue
        for low, high, _ in _pieces(item["solid"]):
            box = _box_of(camera, low, high)
            if box is not None:
                boxes.append(box)
    if not boxes:
        return {"target_pixels": 0, "covered": []}
    step = math.ceil(grow) + 1
    left = max(0, min(box[0] for box in boxes) - step)
    top = max(0, min(box[1] for box in boxes) - step)
    right = min(camera["width"], max(box[2] for box in boxes) + step)
    bottom = min(camera["height"], max(box[3] for box in boxes) + step)
    if right <= left or bottom <= top:
        return {"target_pixels": 0, "covered": []}
    region = (left, top, right, bottom)
    across, down = right - left, bottom - top
    target = np.full(across * down, np.inf)
    # Where a target object stands, the nearest depth it reaches anywhere: what the margin's ring is measured against.
    fronts = np.full(across * down, np.inf)
    nearest = np.full(across * down, np.inf)
    prints = []
    for item in objects:
        found = _footprint(camera, item["solid"], region)
        pixels = np.fromiter(found.keys(), dtype=np.int64, count=len(found))
        depths = np.fromiter(found.values(), dtype=float, count=len(found))
        prints.append((pixels, depths))
        if item["target"] and len(depths):
            np.minimum.at(target, pixels, depths)
            np.minimum.at(fronts, pixels, np.full(len(depths), depths.min()))
        np.minimum.at(nearest, pixels, depths)
    grown = target.copy()
    if grow > 0:
        plane = fronts.reshape(down, across)
        least = np.full_like(plane, np.inf)
        whole = math.floor(grow)
        for dy in range(-whole, whole + 1):
            for dx in range(-whole, whole + 1):
                if dx * dx + dy * dy > grow * grow:
                    continue
                shifted = np.full_like(plane, np.inf)
                shifted[max(0, -dy):down - max(0, dy), max(0, -dx):across - max(0, dx)] = \
                    plane[max(0, dy):down - max(0, -dy), max(0, dx):across - max(0, -dx)]
                np.minimum(least, shifted, out=least)
        outside = ~np.isfinite(target)
        grown[outside] = least.ravel()[outside]
    footprint = int(np.isfinite(grown).sum())
    covered = []
    for index, (pixels, depths) in enumerate(prints):
        if objects[index]["target"] or not len(pixels):
            continue
        behind = grown[pixels]
        nearer = np.isfinite(behind) & (depths < behind - NEARER)
        if not nearer.any():
            continue
        front = depths[nearer] <= nearest[pixels[nearer]]
        covered.append({"index": index, "pixels": int(nearer.sum()), "front_pixels": int(front.sum()),
                        "in_front": float((behind[nearer] - depths[nearer]).max())})
    return {"target_pixels": footprint, "covered": covered}


def _round(value: float) -> float:
    return round(float(value), 4) + 0.0


def _identity_key(identity: Mapping[str, Any]) -> str:
    """One object's name as text, which orders equal coverers the same way here and in ``covering.ts``."""

    def flat(value: Any) -> str:
        if isinstance(value, (list, tuple)):
            parts = []
            for item in value:
                parts.append(flat(item))
            return ",".join(parts)
        return str(value)

    if identity["kind"] == "atom":
        return f"atom {flat(identity['site'])} {flat(identity['image'])}"
    if identity["kind"] == "bond":
        return f"bond {flat(identity['sites'])} {flat(identity['images'])}"
    if identity["kind"] == "shape":
        return f"shape {flat(identity['shape'])}"
    return f"cavity {flat(identity['label'])}"


def covering_report(objects: Sequence[Mapping[str, Any]], camera: Mapping[str, Any], margin: float) -> dict[str, Any]:
    """The result every route gives (``spec/figure/covering.md``)."""
    measured = measure_covering(objects, camera, margin)
    total = measured["target_pixels"]
    ordered = sorted(measured["covered"], key=lambda found: (-found["pixels"], -found["front_pixels"],
                                                             _identity_key(objects[found["index"]]["identity"])))
    covering = []
    sites: list[int] = []
    for found in ordered:
        identity = objects[found["index"]]["identity"]
        covering.append({**identity, "pixels": found["pixels"], "fraction": _round(found["pixels"] / total) if total else 0,
                         "front_pixels": found["front_pixels"], "in_front": _round(found["in_front"])})
        if identity["kind"] == "atom" and identity["site"] not in sites:
            sites.append(identity["site"])
    target_objects = []
    for item in objects:
        if item["target"]:
            target_objects.append(item["identity"])
    target_objects.sort(key=_identity_key)
    return {"target": {"pixels": total, "objects": target_objects}, "covering": covering, "sites": sites,
            "size": [camera["width"], camera["height"]], "projection": "orthographic" if camera["ortho"] else "perspective",
            "margin_px": _round(margin)}


def margin_pixels(objects: Sequence[Mapping[str, Any]], camera: Mapping[str, Any], margin: float = 0,
                  margin_angstrom: float = 0) -> float:
    """``margin`` CSS px plus ``margin_angstrom`` Å turned into CSS px at the middle of the target's objects."""
    if not margin_angstrom > 0:
        return max(0.0, float(margin))
    depths = []
    for item in objects:
        if not item["target"]:
            continue
        solid = item["solid"]
        if solid["form"] == "ball":
            depths.append(-solid["at"][2])
        elif solid["form"] == "rod":
            depths.append(-(solid["from"][2] + solid["to"][2]) / 2)
        else:
            depths.append(-float(solid["corners"].reshape(-1, 3)[:, 2].mean()))
    if camera["ortho"]:
        per_pixel = 2 * camera["half_height"] / camera["height"]
    else:
        per_pixel = float(np.mean(depths)) * 2 * camera["half_height"] / camera["height"]
    return max(0.0, float(margin)) + float(margin_angstrom) / per_pixel


# ------------------------------------------------------------------------------ the scene as drawn ---


def resolved_settings(document: Mapping[str, Any]) -> dict[str, Any]:
    """The panel as a page with no remembered settings opens it: the defaults, then what the call named
    (``web/src/state/defaults.ts`` ``namedInPython``), the repeat off the document."""
    from .style_arguments import settings_schema

    settings = {}
    for key, rule in settings_schema()["properties"].items():
        settings[key] = rule.get("default")
    style = dict(document.get("style") or {})
    if "window" in style:
        style["window"] = {**settings["window"], **style["window"]}
    settings.update(style)
    if "atomRadii" not in style and "atomScale" in style:
        settings["atomRadii"] = "vdw"
    if "guestAtomRadii" not in style and "guestAtomScale" in style:
        settings["guestAtomRadii"] = "vdw"
    for flag, sizes in (("guestStyleOverride", ("guestAtomRadii", "guestAtomScale", "guestStickRadius")),
                        ("frameworkStyleOverride", ("frameworkAtomRadii", "frameworkAtomScale", "frameworkStickRadius"))):
        if flag not in style and any(key in style for key in sizes):
            settings[flag] = True
    if document.get("repeat"):
        settings["repeat"] = document["repeat"]
    return settings


def _repeat_range(axis: Mapping[str, Any]) -> list[int]:
    length = max(1, round(axis["count"]))
    if axis["mode"] == "positive":
        return list(range(length))
    if axis["mode"] == "negative":
        return list(range(-length + 1, 1))
    low = -((length - 1) // 2)
    return list(range(low, low + length))


def _cells(repeat: Mapping[str, Any]) -> list[tuple[tuple[int, int, int], bool]]:
    cells = []
    for first in _repeat_range(repeat["a"]):
        for second in _repeat_range(repeat["b"]):
            for third in _repeat_range(repeat["c"]):
                cells.append(((first, second, third), (first, second, third) == (0, 0, 0)))
    cells.sort(key=lambda cell: not cell[1])
    return cells


def _all_bonds(document: Mapping[str, Any]) -> list[tuple[int, int, tuple[int, int, int]]]:
    """Every bond as the page's ``bondsOf`` reads it: in-cell first, then across faces, the end's image."""
    found = []
    for bond in [*(document.get("bonds") or []), *(document.get("crossBonds") or [])]:
        image = bond.get("image") or (0, 0, 0)
        found.append((int(bond["start"]), int(bond["end"]), (int(image[0]), int(image[1]), int(image[2]))))
    return found


def drawn_entries(document: Mapping[str, Any], settings: Mapping[str, Any]) -> list[dict[str, Any]]:
    """Every atom the page draws for a single structure (``web/src/viewer/periodic-context.ts`` ``boxEntries``):
    each site once in each cell, in its image in the lattice box, then what periodic context adds."""
    lattice = document["lattice"]
    inverse = np.asarray(lattice["inverse"], dtype=float)
    cartesian = []
    for site in document["sites"]:
        cartesian.append(site["cartesian"])
    cartesian = np.asarray(cartesian, dtype=float)
    count = len(cartesian)
    window = settings["window"]
    homes = placement(document, window, cartesian)
    cells = _cells(settings["repeat"])
    entries: list[dict[str, Any]] = []
    placed: set[tuple[int, tuple[int, int, int]]] = set()

    def add(site: int, image: Sequence[int], central: bool | None = None) -> None:
        key = (site, (int(image[0]), int(image[1]), int(image[2])))
        if key in placed:
            return
        placed.add(key)
        entries.append({"site": site, "image": key[1], "central": bool(central), "completion": central is None})

    for index, central in cells:
        for site in range(count):
            add(site, np.asarray(index) + homes[site], central)
    if not settings["showPeriodicContext"]:
        return entries
    guests = {int(site) for site in document.get("guestIndices") or []}
    excluded = set() if settings["showGuestPeriodicContext"] else guests
    padding = settings["boundaryPadding"] if settings["periodicContext"] == "manual" else 0
    if padding > 0:
        origin = np.asarray(window["origin"], dtype=float) + np.asarray(window["offset"], dtype=float)
        indices = np.asarray([index for index, _ in cells])
        lower = indices.min(axis=0) + origin
        upper = indices.max(axis=0) + 1 + origin
        reach = padding * np.linalg.norm(inverse, axis=0)
        fractional = cartesian @ inverse
        low = fractional.copy()
        high = fractional.copy()
        for guest in document.get("guests") or []:
            unit = list(guest.get("sites") or [])
            if unit:
                low[unit] = fractional[unit].min(axis=0)
                high[unit] = fractional[unit].max(axis=0)
        for site in range(count):
            if site in excluded:
                continue
            first = np.ceil(lower - reach - high[site] - 1e-7).astype(int)
            last = np.floor(upper + reach - low[site] + 1e-7).astype(int)
            for x in range(first[0], last[0] + 1):
                for y in range(first[1], last[1] + 1):
                    for z in range(first[2], last[2] + 1):
                        add(site, (x, y, z))
    if settings["completeBondsAcrossFaces"]:
        drawable = _drawable(document)
        touching: list[list[tuple[int, tuple[int, int, int], tuple[int, int, tuple[int, int, int]]]]] = [[] for _ in range(count)]
        for start, end, hop in _all_bonds(document):
            touching[start].append((end, hop, (start, end, hop)))
            touching[end].append((start, (-hop[0], -hop[1], -hop[2]), (start, end, hop)))
        for entry in list(entries):
            for site, hop, bond in touching[entry["site"]]:
                far = (entry["image"][0] + hop[0], entry["image"][1] + hop[1], entry["image"][2] + hop[2])
                if (site, far) in placed or site in excluded or not drawable(*bond):
                    continue
                add(site, far)
    molecules = {}
    for molecule in _guest_molecules(document):
        if len(molecule) > 1:
            members = []
            for site, _ in molecule:
                members.append(site)
            for site in members:
                molecules[site] = members
    for entry in list(entries):
        members = molecules.get(entry["site"])
        if not members:
            continue
        start = homes[entry["site"]]
        for site in members:
            add(site, np.asarray(entry["image"]) + homes[site] - start)
    return entries


def _draw_style(settings: Mapping[str, Any], part_style: Mapping[str, Any] | None, guest: bool) -> dict[str, Any]:
    """``web/src/lib/draw-style.ts`` ``drawStyleFor``."""
    if settings["guestStyleOverride" if guest else "frameworkStyleOverride"]:
        prefix = "guest" if guest else "framework"
        style = {"radii": settings[f"{prefix}AtomRadii"], "scale": settings[f"{prefix}AtomScale"],
                 "stick": settings[f"{prefix}StickRadius"]}
    else:
        style = {"radii": settings["atomRadii"], "scale": settings["atomScale"], "stick": settings["stickRadius"]}
    style["opacity"] = settings["guestOpacity" if guest else "frameworkOpacity"]
    style["periodicOpacity"] = settings["periodicGuestOpacity" if guest else "periodicOpacity"]
    own = part_style or {}
    for key, field in (("radii", "atomRadii"), ("scale", "atomScale"), ("stick", "stickRadius"), ("opacity", "opacity"),
                       ("periodicOpacity", "periodicOpacity")):
        if own.get(field) is not None:
            style[key] = own[field]
    return style


def _atom_radius(symbol: str, style: Mapping[str, Any]) -> float:
    """``web/src/viewer/drawn.ts`` ``atomRadius``: never thinner than the stick."""
    from ..radii import covalent_radius, element_radius

    table = covalent_radius if style["radii"] == "covalent" else element_radius
    return max(table(symbol) * style["scale"], style["stick"])


def _opacity(settings: Mapping[str, Any], style: Mapping[str, Any], part_style: Mapping[str, Any] | None,
             central: bool, context: bool) -> float:
    """``drawOpacity``: the group's own opacity times its copy layer's."""
    if central:
        layer = 1.0
    elif not context:
        layer = style["periodicOpacity"]
    else:
        layer = settings["periodicContextOpacity"] * ((part_style or {}).get("periodicOpacity") or 1)
    return style["opacity"] * layer


def scene_objects(document: Mapping[str, Any], settings: Mapping[str, Any]) -> list[dict[str, Any]]:
    """Every atom, stick and shape the page draws, in world coordinates, with what each one is."""
    entries = drawn_entries(document, settings)
    guests = {int(site) for site in document.get("guestIndices") or []}
    part_of: dict[int, Mapping[str, Any]] = {}
    for part in document.get("parts") or []:
        for site in part["sites"]:
            part_of[int(site)] = part
    named = set()
    for part in document.get("parts") or []:
        for bond in part.get("bonds") or []:
            named.add(_bond_key(bond["start"], bond["end"], bond.get("image")))
    matrix = np.asarray(document["lattice"]["matrix"], dtype=float)
    symbols = []
    points = []
    for site in document["sites"]:
        symbols.append(site["symbol"])
        points.append(site["cartesian"])
    points = np.asarray(points, dtype=float)
    objects: list[dict[str, Any]] = []
    looks = {}
    where = {}
    for entry in entries:
        site = entry["site"]
        part = part_of.get(site)
        style = _draw_style(settings, (part or {}).get("style"), site in guests)
        opacity = _opacity(settings, style, (part or {}).get("style"), entry["central"], entry["completion"])
        looks[(site, entry["image"])] = {"style": style, "opacity": opacity, "guest": site in guests,
                                         "part": part["name"] if part else None}
        at = points[site] + np.asarray(entry["image"], dtype=float) @ matrix
        where[(site, entry["image"])] = at
        radius = _atom_radius(symbols[site], style)
        if radius <= 0:
            continue
        objects.append({"solid": {"form": "ball", "at": at, "radius": radius},
                        "identity": {"kind": "atom", "site": site, "image": list(entry["image"]), "element": symbols[site],
                                     "part": part["name"] if part else None,
                                     "copy": "box" if entry["central"] else "context" if entry["completion"] else "repeat",
                                     "opacity": _round(opacity)}})
    outgoing: list[list[tuple[int, tuple[int, int, int]]]] = [[] for _ in range(len(points))]
    for start, end, hop in _all_bonds(document):
        outgoing[start].append((end, hop))
    for entry in entries:
        site, image = entry["site"], entry["image"]
        mine = looks[(site, image)]
        for end, hop in outgoing[site]:
            far = (image[0] + hop[0], image[1] + hop[1], image[2] + hop[2])
            theirs = looks.get((end, far))
            if theirs is None:
                continue
            is_named = _bond_key(site, end, hop) in named
            if mine["guest"] != theirs["guest"] and not is_named:
                continue
            flipped = not is_named and mine["part"] and not theirs["part"]
            owner = theirs if flipped else mine
            stick = owner["style"]["stick"]
            if not stick > 0:
                continue
            pair = sorted([(site, image), (end, far)])
            objects.append({"solid": {"form": "rod", "from": where[(site, image)], "to": where[(end, far)], "radius": stick},
                            "identity": {"kind": "bond", "sites": [pair[0][0], pair[1][0]],
                                         "images": [list(pair[0][1]), list(pair[1][1])],
                                         "elements": [symbols[pair[0][0]], symbols[pair[1][0]]], "attached": False,
                                         "opacity": _round(owner["opacity"])}})
    for index, shape in enumerate(document.get("shapes") or []):
        block = shape["positions"]
        corners = _values(block, tuple(block["shape"])).astype(float).reshape(-1, 3)
        objects.append({"solid": {"form": "mesh", "corners": corners},
                        "identity": {"kind": "shape", "shape": index, "label": shape.get("label"), "text": shape.get("text"),
                                     "opacity": _round(shape.get("opacity", 1.0))}})
    return objects


def _home_copies(objects: Sequence[Mapping[str, Any]]) -> dict[int, tuple[int, ...]]:
    """The copy a bare site names: its copy in the lattice box, else the first drawn copy by image."""
    ranks = {"box": 0, "repeat": 1, "context": 2}
    best: dict[int, tuple[int, tuple[int, ...]]] = {}
    for item in objects:
        identity = item["identity"]
        if identity["kind"] != "atom":
            continue
        rank = (ranks[identity["copy"]], tuple(identity["image"]))
        held = best.get(identity["site"])
        if held is None or rank[0] < held[0] or (rank[0] == held[0] and ",".join(map(str, rank[1])) < ",".join(map(str, held[1]))):
            best[identity["site"]] = rank
    homes = {}
    for site, (_, image) in best.items():
        homes[site] = image
    return homes


def mark_target(objects: list[dict[str, Any]], document: Mapping[str, Any], target: Any) -> list[dict[str, Any]]:
    """Mark the target's objects (``covering.ts`` ``coverObjects``); refused by name where it names nothing drawn."""
    sites = len(document["sites"])
    shapes = document.get("shapes") or []
    drawn = set()
    for item in objects:
        if item["identity"]["kind"] == "atom":
            drawn.add((item["identity"]["site"], tuple(item["identity"]["image"])))
    homes = _home_copies(objects)
    atoms: set[tuple[int, tuple[int, ...]]] = set()
    chosen_shapes: set[int] = set()
    items = list(target) if isinstance(target, (list, tuple)) else [target]
    if not items:
        raise ValueError("a covering target names something: a site, {part}, {shape} or {cavity}")

    def add_site(site: Any, image: Any = None) -> None:
        if isinstance(site, bool) or not isinstance(site, (int, np.integer)) or not 0 <= site < sites:
            raise ValueError(f"site {site} is not one of this scene's {sites} sites (0 to {sites - 1})")
        if image is not None:
            if not isinstance(image, (list, tuple)) or len(image) != 3:
                raise ValueError(f"site {site}'s image is three integers, such as [0, 0, 1]")
            key = (int(site), tuple(int(value) for value in image))
            if key not in drawn:
                raise ValueError(f"site {site} is not drawn in image [{', '.join(str(value) for value in image)}]")
            atoms.add(key)
            return
        if int(site) not in homes:
            raise ValueError(f"site {site} is not drawn in this view")
        atoms.add((int(site), homes[int(site)]))

    def add_shape(name: Any) -> None:
        if name == "all":
            chosen_shapes.update(range(len(shapes)))
            return
        if isinstance(name, (int, np.integer)) and not isinstance(name, bool):
            if not 0 <= name < len(shapes):
                raise ValueError(f"shape {name} is not one of this scene's {len(shapes)} shapes")
            chosen_shapes.add(int(name))
            return
        labelled = [index for index, shape in enumerate(shapes) if shape.get("label") == name]
        if not labelled:
            raise ValueError(f"no shape carries the label {name!r}")
        chosen_shapes.update(labelled)

    for item in items:
        if isinstance(item, (int, np.integer)) and not isinstance(item, bool):
            add_site(int(item))
            continue
        if not isinstance(item, Mapping):
            raise ValueError(f"a covering target is a site, {{site}}, {{sites}}, {{part}}, {{shape}}, {{shapes}} or {{cavity}}; not {item!r}")
        stray = sorted(set(item) - set(TARGET_KEYS))
        if stray:
            raise ValueError(f"a covering target takes {', '.join(TARGET_KEYS)}; not {', '.join(stray)}")
        if item.get("site") is not None:
            add_site(item["site"], item.get("image"))
        elif item.get("image") is not None:
            raise ValueError("image names the copy of one site: give it with site")
        for site in item.get("sites") or []:
            add_site(site)
        if item.get("part") is not None:
            parts = [part for part in document.get("parts") or [] if part["name"] == item["part"]]
            if not parts:
                raise ValueError(f"no part is called {item['part']!r}")
            for site in parts[0]["sites"]:
                add_site(int(site))
        if item.get("shape") is not None:
            names = item["shape"] if isinstance(item["shape"], (list, tuple)) else [item["shape"]]
            for name in names:
                add_shape(name)
        for name in item.get("shapes") or []:
            add_shape(name)
        if item.get("cavity") is not None:
            raise ValueError("cavitas.covering does not draw cavity markers; ask the page: view.covering, "
                             "cavitas covering or page.covering on cavitas.stills")
    for item in objects:
        identity = item["identity"]
        if identity["kind"] == "atom":
            item["target"] = (identity["site"], tuple(identity["image"])) in atoms
        elif identity["kind"] == "bond":
            ends = [(identity["sites"][0], tuple(identity["images"][0])) in atoms,
                    (identity["sites"][1], tuple(identity["images"][1])) in atoms]
            item["target"] = ends[0] and ends[1]
            identity["attached"] = ends[0] or ends[1]
        else:
            item["target"] = identity["shape"] in chosen_shapes
    if not any(item["target"] for item in objects):
        raise ValueError("the covering target names nothing drawn in this view")
    return objects


# -------------------------------------------------------------------------------------- the camera ---


def _quaternion(angles: Sequence[float]) -> np.ndarray:
    """``anglesToQuaternion``: extrinsic x-y-z degrees as ``[x, y, z, w]``."""
    x, y, z = (math.radians(value) / 2 for value in angles)
    qx = np.array([math.sin(x), 0, 0, math.cos(x)])
    qy = np.array([0, math.sin(y), 0, math.cos(y)])
    qz = np.array([0, 0, math.sin(z), math.cos(z)])
    return _multiply(qz, _multiply(qy, qx))


def _multiply(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return np.array([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
                     aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz])


def _rotation(q: np.ndarray) -> np.ndarray:
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
                     [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
                     [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]])


def framed_sphere(document: Mapping[str, Any], settings: Mapping[str, Any],
                  central_only: bool = False) -> tuple[np.ndarray, float]:
    """The sphere ``Fit All`` frames (``fit-scene.ts`` ``cellFit``): centred on the drawn cells' corners, through the farthest,
    or, of a scene with residues, round its atoms in each cell."""
    matrix = np.asarray(document["lattice"]["matrix"], dtype=float)
    if document.get("residues"):
        atoms = np.asarray([site["cartesian"] for site in document["sites"]], dtype=float)
        middle = (atoms.min(axis=0) + atoms.max(axis=0)) / 2
        reach = max(float(np.sqrt(((atoms - middle) ** 2).sum(axis=1)).max()), MINIMUM_EXTENT)
        middles = np.asarray([middle + np.asarray(index, dtype=float) @ matrix for index, central in _cells(settings["repeat"]) if central or not central_only])
        centre = (middles.min(axis=0) + middles.max(axis=0)) / 2
        return centre, max(float(np.linalg.norm(middles - centre, axis=1).max()) + reach, MINIMUM_EXTENT)
    window = settings["window"]
    origin = np.asarray(window["origin"], dtype=float) + np.asarray(window["offset"], dtype=float)
    corners = []
    for index, central in _cells(settings["repeat"]):
        if central_only and not central:
            continue
        for bits in range(8):
            corner = origin + np.asarray(index, dtype=float) + np.array([bits & 1, (bits >> 1) & 1, (bits >> 2) & 1])
            corners.append(corner @ matrix)
    corners = np.asarray(corners)
    centre = (corners.min(axis=0) + corners.max(axis=0)) / 2
    return centre, max(float(np.sqrt(((corners - centre) ** 2).sum(axis=1)).max()), MINIMUM_EXTENT)


def home_view(document: Mapping[str, Any], settings: Mapping[str, Any], size: tuple[int, int],
              central_only: bool = False) -> tuple[np.ndarray, float]:
    """``Fit All`` as a still opens on it (``fit-scene.ts`` ``cellFit``): the drawn cells alone, never what stands in them,
    as the translation and the depth every camera number is measured from."""
    centre, radius = framed_sphere(document, settings, central_only)
    vertical = math.tan(math.radians(FIELD_OF_VIEW) / 2)
    horizontal = vertical * max(size[0] / max(size[1], 1), 1e-6)
    depth = radius * FIT_MARGIN / max(min(vertical, horizontal), 1e-6)
    distance = CAMERA_Z - depth
    return -centre, max(1.0, CAMERA_Z - distance)


def distance_for_scale(per_angstrom: float, height: float) -> float:
    """The pull-back that draws the rotation centre at ``per_angstrom`` CSS pixels to the ångström on a canvas ``height``
    CSS pixels tall (``camera-math.ts`` ``distanceForScale``), what ``length_scale`` sets in place of a zoom."""
    depth = max(1.0, height) / (per_angstrom * 2 * math.tan(math.radians(FIELD_OF_VIEW) / 2))
    return CAMERA_Z - max(1.0, depth)


def camera_of(objects: Sequence[Mapping[str, Any]], document: Mapping[str, Any], settings: Mapping[str, Any],
              frame: Mapping[str, Any], size: tuple[int, int]) -> tuple[dict[str, Any], Any]:
    """The rays' camera and the world-to-camera map for a camera frame (``frame.ts`` ``viewFrom``, ``camera-math.ts``)."""
    fit = (document.get("camera") or {}).get("fit") == "central"
    translation, home_depth = home_view(document, settings, size, central_only=fit)
    zoom = frame["zoom"] if frame["zoom"] and frame["zoom"] > 0 else 1
    shift = translation - np.asarray(frame["offset"], dtype=float)
    distance = CAMERA_Z - max(1.0, home_depth / zoom)
    if frame.get("scale"):
        distance = distance_for_scale(frame["scale"], size[1])
    rotation = _rotation(_quaternion(frame["angles"]))
    asked = max(CAMERA_Z - distance, 1.0)
    width, height = size
    ortho = settings["projection"] == "orthographic"
    standing = CAMERA_Z
    tangent = math.tan(math.radians(FIELD_OF_VIEW) / 2)
    reach = []
    for item in objects:
        if item["identity"]["kind"] == "atom":
            reach.append(item["solid"]["at"])
    for shape in document.get("shapes") or []:
        reach.append(shape["center"])
    front = float(max((np.asarray(reach) + shift) @ rotation[2])) + _largest_radius(objects, document, settings)
    floor = front + CLEARANCE
    if floor > asked:
        # Past the zoom limit the camera stands back at the structure's front (`spec/rendering/zoom.md`): a parallel
        # projection is unchanged by it, a perspective one narrows its field of view.
        standing = distance + floor
        if not ortho:
            tangent = tangent * asked / floor

    def in_camera(point: np.ndarray) -> np.ndarray:
        turned = (np.asarray(point, dtype=float) + shift) @ rotation.T
        turned[..., 2] += distance - standing
        return turned

    if ortho:
        half = math.tan(math.radians(FIELD_OF_VIEW) / 2) * asked
        camera = {"ortho": True, "width": width, "height": height, "half_width": half * width / height, "half_height": half}
    else:
        camera = {"ortho": False, "width": width, "height": height, "half_width": tangent * width / height, "half_height": tangent}
    return camera, in_camera


def _largest_radius(objects: Sequence[Mapping[str, Any]], document: Mapping[str, Any], settings: Mapping[str, Any]) -> float:
    """``reach.ts`` ``largestRadius``: every element of the scene under every drawn group's style."""
    symbols = set()
    for site in document["sites"]:
        symbols.add(site["symbol"])
    guests = {int(site) for site in document.get("guestIndices") or []}
    kinds = set()
    for item in objects:
        if item["identity"]["kind"] == "atom":
            kinds.add((item["identity"]["part"], item["identity"]["site"] in guests))
    largest = 0.0
    parts = {None: None}
    for part in document.get("parts") or []:
        parts[part["name"]] = part
    for name, guest in kinds:
        style = _draw_style(settings, (parts.get(name) or {}).get("style"), guest)
        for symbol in symbols:
            largest = max(largest, _atom_radius(symbol, style))
    return largest


# ----------------------------------------------------------------------------------- the public call ---


def draws_a_ribbon(document: Mapping[str, Any]) -> bool:
    """Whether the page draws this scene's chains as ribbons, which it works out itself (``spec/figure/bio.md``)."""
    own = (document.get("featureSettings") or {}).get("cavitas.bio") or {}
    return bool(document.get("residues")) and own.get("ribbon", True) is not False


def changes_the_drawing(layer: Mapping[str, Any]) -> bool:
    """Whether a layer draws shapes, or draws atoms at another size or not at all; one that only colours them covers nothing."""
    time = layer["time"]
    for frame in time.get("frames") or [time.get("data")]:
        if frame is None:
            continue
        if frame.get("primitives"):
            return True
        for channel in frame.get("atomChannels") or []:
            if channel["target"] != "color":
                return True
    return False


def covering(
    source: Any,
    target: Any,
    *,
    camera_angles: Sequence[float] | None = None,
    camera_offset: Sequence[float] | None = None,
    camera_zoom: float | None = None,
    size: tuple[int, int] = DEFAULT_SIZE,
    margin: float = 0,
    margin_angstrom: float = 0,
    **view_keywords: Any,
) -> dict[str, Any]:
    """What stands in front of ``target`` in a still of ``source``, worked out without a browser.

    ``source`` is a :class:`cavitas.View` or anything it takes, with its keywords (``cavities=[]``, ``shapes=``,
    ``box=``, ``parts=``, ``projection=``...). The camera is the frame card's: ``camera_angles``, ``camera_offset`` and
    ``camera_zoom``, each defaulting to the view's own, measured from the framing a still of ``size`` CSS pixels opens
    at with nothing beside the canvas; a view built with ``length_scale`` is drawn at that scale unless
    ``camera_zoom`` is given. ``target`` is a site index, ``{"site": i, "image": [a, b, c]}``,
    ``{"sites": [...]}``, ``{"part": name}``, ``{"shape": index | label | "all"}``, or a list of these; its footprint is
    grown by ``margin`` CSS px and ``margin_angstrom`` Å.

    Returns ``covering``, one record a covering object (``kind`` and what it is: ``site``, ``image``, ``element``,
    ``part``, ``copy`` for an atom; ``sites``, ``images``, ``attached`` for a bond; ``shape``, ``label``, ``text``
    for a shape) with ``pixels`` and ``fraction`` of the target's footprint it covers, ``front_pixels`` where it is
    the nearest surface, and ``in_front`` (Å); ``sites``, the covering atoms' sites once each; ``target``, ``camera``,
    ``size``, ``projection`` and ``margin_px``. ``spec/figure/covering.md`` says the rest.
    """
    from .web import View

    if hasattr(source, "document"):
        if view_keywords:
            raise TypeError(f"{', '.join(sorted(view_keywords))} cannot change a built View; build it with them")
        view = source
    else:
        view = View(source, **view_keywords)
    document = view.document
    settings = resolved_settings(document)
    asked = dict(document.get("camera") or {})
    if (document.get("frames") or {}).get("count", 1) > 1 or view.selection:
        raise ValueError("cavitas.covering works out a single structure; for a sequence or a set ask the page: "
                         "view.covering, cavitas covering, or page.covering on cavitas.stills")
    if settings.get("cut"):
        raise ValueError("cavitas.covering does not cut the scene; ask the page (view.covering) or leave cut= out")
    if settings.get("showCavities") and document.get("cavities"):
        raise ValueError("cavitas.covering does not draw cavity markers: give "
                         "cavities=[] or show_cavities=False, or ask the page (view.covering)")
    if draws_a_ribbon(document):
        raise ValueError("cavitas.covering does not draw a chain's ribbon: ask the page (view.covering, cavitas covering, page.covering on "
                         'cavitas.stills), or draw its atoms with feature_settings={"cavitas.bio": {"ribbon": False}}')
    shaped = [name for name, layer in (document.get("layers") or {}).items() if changes_the_drawing(layer)]
    if shaped:
        raise ValueError(f"cavitas.covering does not draw layers ({', '.join(shaped)}); ask the page: view.covering, cavitas covering, "
                         "or page.covering on cavitas.stills")
    if asked.get("view") and camera_angles is None and "angles" not in asked:
        raise ValueError("cavitas.covering takes the camera as camera_angles, not camera_view")
    frame = {"angles": list(camera_angles if camera_angles is not None else asked.get("angles", (0, 0, 0))),
             "offset": list(camera_offset if camera_offset is not None else asked.get("offset", (0, 0, 0))),
             "zoom": float(camera_zoom if camera_zoom is not None else asked.get("zoom", 1))}
    if camera_zoom is None and asked.get("scale"):
        frame["scale"] = float(asked["scale"])
    width, height = (int(side) for side in size)
    objects = scene_objects(document, settings)
    camera, in_camera = camera_of(objects, document, settings, frame, (width, height))
    for item in objects:
        solid = item["solid"]
        if solid["form"] == "ball":
            solid["at"] = in_camera(solid["at"])
        elif solid["form"] == "rod":
            solid["from"] = in_camera(solid["from"])
            solid["to"] = in_camera(solid["to"])
        else:
            solid["corners"] = in_camera(solid["corners"])
    mark_target(objects, document, target)
    pixels = margin_pixels(objects, camera, margin, margin_angstrom)
    return {**covering_report(objects, camera, pixels), "camera": frame}
