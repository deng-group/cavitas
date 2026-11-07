"""Shapes placed by hand: a solid at a point of the scene, with a text label if given.

``shapes=`` is a keyword of :class:`cavitas.View`, and so of :func:`cavitas.save_frames` and
:func:`cavitas.stills`::

    shapes={"at": (4.1, 7.3, 2.0), "text": "I"}                                  # a sphere, 0.3 Å, labelled
    shapes=[{"at": peak, "text": f"{name}", "size": 0.25} for name, peak in peaks.items()]
    shapes={"at": (0, 0, 0), "shape": "cube", "size": 0.5, "color": "#d1495b", "opacity": 0.6}
    shapes={"at": (0, 0, 0), "shape": "mesh", "vertices": corners, "faces": triangles, "text": "site"}
    shapes={"at": (0, 0, 0), "shape": "mesh", "vertices": corners, "faces": triangles, "vertex_colors": rgb, "opacity": 0.6}
    shapes={"shape": "line", "from": guest_oxygen, "to": linker_hydrogen, "style": "dashed", "color": "#d1495b",
            "label": "C–H···O hydrogen bond"}

``at`` is cartesian Å, where the scene's atoms stand. ``shape`` is one of :data:`SOLIDS` or ``"mesh"``, whose
``vertices`` (Å, from ``at``) and ``faces`` (corner indices, three a triangle) the caller gives. ``size`` is the
solid's circumradius in Å. A mesh is drawn on both sides, smooth-shaded from normals averaged over the faces that share each vertex (``shading="flat"`` gives each face its own), in ``color`` or, with ``vertex_colors`` (an RGB in 0–1 or a ``#rrggbb`` a vertex), in colours blended across each triangle. Every shape takes ``text``: in a picture set beside it as ``text=`` sets a label beside its atoms (same
math, ``text_size``, ``text_color``, ``leader``; ``leader=False`` centres it on the shape), and in the live viewer centred on the shape, a line's on its middle; ``\n`` starts a new line, and ``text_halo`` / ``text_halo_width`` set the border round the glyphs. Each solid is lit as
the scene's surfaces are and drawn once, where it is put, whatever box or repeat the scene shows.

A ``line`` is a round rod from ``from`` to ``to``, cartesian Å drawn exactly as given (a contact across a periodic boundary is the caller's to unwrap), ``width`` Å across, ``"solid"`` or ``"dashed"`` (dashes ``dash`` Å long, ``gap`` Å apart, stretched alike so the line starts and ends on a dash). Any shape takes ``label``: the words ``legend={"shapes": ...}`` sets beside a swatch of its colour, one swatch for all the shapes that carry the same label.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import numpy as np

from .codec_blocks import _block
from .labels import DEFAULTS as LABEL_DEFAULTS, halo_fields, label_runs

SOLIDS = ("sphere", "cube", "octahedron", "tetrahedron")
DEFAULTS: dict[str, Any] = {"shape": "sphere", "size": 0.3, "color": "#3b3b3b", "opacity": 1.0, "text": None,
                            "text_size": LABEL_DEFAULTS["size"], "text_color": None, "leader": True, "label": None}
#: A line's own keys: the rod's diameter, its style, a dash's length and the gap after it, all Å.
LINE_DEFAULTS: dict[str, Any] = {"width": 0.1, "style": "solid", "dash": 0.2, "gap": 0.15}
LINE_STYLES = ("solid", "dashed")
#: A mesh's own keys: how its faces are shaded, and a colour a vertex in place of ``color``.
MESH_DEFAULTS: dict[str, Any] = {"shading": "smooth", "vertex_colors": None}
MESH_SHADINGS = ("smooth", "flat")
#: The border round a shape's text: a CSS colour or None for none, and its reach beyond the glyphs in CSS pixels; left out, the
#: picture's ground at 0.16 em.
TEXT_HALO = ("text_halo", "text_halo_width")
KEYS = {"at", "vertices", "faces", "from", "to", *DEFAULTS, *LINE_DEFAULTS, *MESH_DEFAULTS, *TEXT_HALO}
#: Sides of a line's rod: round at the widths a figure uses.
ROD_SIDES = 12
#: Times the icosahedron's faces are split in four for a sphere: 320 triangles, round at any size a figure uses.
SPHERE_SPLITS = 2


def shape_specs(value: Any) -> list[dict[str, Any]]:
    """The document's ``shapes`` for ``value``, refused by name if it is not one."""
    if value is None or value is False:
        return []
    entries = [value] if isinstance(value, Mapping) else list(value)
    return [_spec(entry, at) for at, entry in enumerate(entries)]


def _spec(entry: Any, index: int) -> dict[str, Any]:
    where = f"shapes[{index}]"
    if not isinstance(entry, Mapping):
        raise ValueError(f"{where} is a dict with at= (cartesian Å), not {entry!r}")
    unknown = set(entry) - KEYS
    if unknown:
        raise ValueError(f"{where} takes {', '.join(sorted(KEYS))}; not {', '.join(sorted(unknown))}")
    if entry.get("shape") == "line":
        return _line(entry, where)
    stray = sorted(set(entry) & {"from", "to", *LINE_DEFAULTS})
    if stray:
        raise ValueError(f"{where} {', '.join(stray)} belong to shape='line', not {entry.get('shape', 'sphere')!r}")
    stray = sorted(set(entry) & set(MESH_DEFAULTS)) if entry.get("shape") != "mesh" else []
    if stray:
        raise ValueError(f"{where} {', '.join(stray)} belong to shape='mesh', not {entry.get('shape', 'sphere')!r}")
    if "at" not in entry:
        raise ValueError(f"{where} needs at=: the shape's centre, cartesian Å, as the atoms stand")
    spec = {**DEFAULTS, **entry}
    centre = np.asarray(spec["at"], dtype=float)
    if centre.shape != (3,) or not np.isfinite(centre).all():
        raise ValueError(f"{where} at= is three numbers, cartesian Å; not {spec['at']!r}")
    size = float(spec["size"])
    if not size > 0:
        raise ValueError(f"{where} size= is the circumradius in Å, above 0; not {spec['size']!r}")
    if spec["shape"] == "mesh":
        if "vertices" not in entry or "faces" not in entry:
            raise ValueError(f"{where} shape='mesh' needs vertices= (Å from at) and faces= (three corner indices a triangle)")
        return _mesh({**MESH_DEFAULTS, **spec}, entry, where, centre)
    elif spec["shape"] in SOLIDS:
        if "vertices" in entry or "faces" in entry:
            raise ValueError(f"{where} vertices= and faces= belong to shape='mesh', not {spec['shape']!r}")
        corners, normals = _solid(spec["shape"], size)
    else:
        raise ValueError(f"{where} shape= is one of {', '.join(SOLIDS)}, 'mesh' or 'line'; not {spec['shape']!r}")
    radius = float(np.linalg.norm(corners, axis=1).max())
    return _drawn(spec, where, centre, radius, corners + centre, normals)


def _line(entry: Mapping[str, Any], where: str) -> dict[str, Any]:
    stray = sorted(set(entry) & {"at", "size", "vertices", "faces", *MESH_DEFAULTS})
    if stray:
        raise ValueError(f"{where} shape='line' runs from= to= and is width= across; it takes no {', '.join(stray)}")
    missing = []
    for key in ("from", "to"):
        if key not in entry:
            missing.append(f"{key}=")
    if missing:
        raise ValueError(f"{where} shape='line' needs {' and '.join(missing)}: its ends, cartesian Å, as the atoms stand")
    spec = {**DEFAULTS, **LINE_DEFAULTS, **entry}
    start = np.asarray(spec["from"], dtype=float)
    stop = np.asarray(spec["to"], dtype=float)
    for key, end in (("from", start), ("to", stop)):
        if end.shape != (3,) or not np.isfinite(end).all():
            raise ValueError(f"{where} {key}= is three numbers, cartesian Å; not {spec[key]!r}")
    length = float(np.linalg.norm(stop - start))
    if not length > 0:
        raise ValueError(f"{where} from= and to= are one point; a line needs two ends apart")
    for key in ("width", "dash", "gap"):
        if not _positive(spec[key]):
            raise ValueError(f"{where} {key}= is Å above 0; not {spec[key]!r}")
    if spec["style"] not in LINE_STYLES:
        raise ValueError(f"{where} style= is one of {', '.join(LINE_STYLES)}; not {spec['style']!r}")
    width = float(spec["width"])
    pieces = [(0.0, 1.0)] if spec["style"] == "solid" else _dashes(length, float(spec["dash"]), float(spec["gap"]))
    corners, normals = _rod(start, stop, width / 2, pieces)
    drawn = _drawn(spec, where, (start + stop) / 2, length / 2 + width / 2, corners, normals)
    drawn["line"] = {"from": start.tolist(), "to": stop.tolist(), "width": width, "style": spec["style"], "pieces": len(pieces)}
    return drawn


def _mesh(spec: Mapping[str, Any], entry: Mapping[str, Any], where: str, centre: np.ndarray) -> dict[str, Any]:
    """The caller's triangles in the caller's winding, drawn on both sides: normals smooth or flat, and a colour a corner when given."""
    points = np.asarray(spec["vertices"], dtype=float)
    faces = np.asarray(spec["faces"], dtype=int)
    if points.ndim != 2 or points.shape[1] != 3 or faces.ndim != 2 or faces.shape[1] != 3 or not len(faces):
        raise ValueError(f"{where}: vertices= is N × 3 and faces= M × 3, M at least 1")
    if faces.min() < 0 or faces.max() >= len(points):
        raise ValueError(f"{where}: faces= names corners 0 to {len(points) - 1}; it names {faces.min()} to {faces.max()}")
    if spec["shading"] not in MESH_SHADINGS:
        raise ValueError(f"{where} shading= is one of {', '.join(MESH_SHADINGS)}; not {spec['shading']!r}")
    triangles = points[faces]
    crossed = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
    areas = np.linalg.norm(crossed, axis=1)
    if not (areas > 0).all():
        raise ValueError(f"{where}: a face has no area (three corners on a line)")
    corner_vertex = faces.reshape(-1)
    normals = np.repeat(crossed / areas[:, None], 3, axis=0)
    if spec["shading"] == "smooth":
        summed = np.zeros_like(points)
        for corner in range(3):
            np.add.at(summed, faces[:, corner], crossed)
        lengths = np.linalg.norm(summed[corner_vertex], axis=1)
        shared = lengths > 0
        normals[shared] = summed[corner_vertex][shared] / lengths[shared, None]
    colors = None
    if spec["vertex_colors"] is not None:
        if spec["label"] is not None and "color" not in entry:
            raise ValueError(f"{where} a mesh with vertex_colors= and label= needs color=: the colour of its legend swatch")
        colors = _vertex_colors(spec["vertex_colors"], len(points), where)[corner_vertex]
    corners = triangles.reshape(-1, 3)
    radius = float(np.linalg.norm(corners, axis=1).max())
    drawn = _drawn(spec, where, centre, radius, corners + centre, normals)
    drawn["sides"] = "both"
    if colors is not None:
        drawn["colors"] = _block(np.asarray(colors, dtype=np.float32), "f32", colors.shape)
    return drawn


def _vertex_colors(given: Any, count: int, where: str) -> np.ndarray:
    """One RGB in 0–1 a vertex, from N × 3 numbers or N ``#rgb`` / ``#rrggbb`` strings."""
    values = given if isinstance(given, np.ndarray) else list(given)
    if len(values) != count:
        raise ValueError(f"{where} vertex_colors= is one colour a vertex: {count} of them, not {len(values)}")
    if count and isinstance(values[0], str):
        rows = []
        for value in values:
            text = str(value).strip().lower()
            digits = text[1:] if text.startswith("#") else ""
            if len(digits) == 3:
                digits = "".join(digit * 2 for digit in digits)
            if len(digits) != 6 or any(digit not in "0123456789abcdef" for digit in digits):
                raise ValueError(f"{where} vertex_colors= strings are '#rgb' or '#rrggbb'; not {value!r}")
            rows.append([int(digits[at:at + 2], 16) / 255 for at in (0, 2, 4)])
        return np.array(rows, dtype=float)
    try:
        rgb = np.asarray(values, dtype=float)
    except (TypeError, ValueError):
        raise ValueError(f"{where} vertex_colors= is N × 3 RGB in 0–1, or N '#rrggbb' strings") from None
    if rgb.ndim != 2 or rgb.shape[1] != 3:
        hint = "; drop the alpha column, e.g. cmap(norm(values))[:, :3]" if rgb.ndim == 2 and rgb.shape[1] == 4 else ""
        raise ValueError(f"{where} vertex_colors= is N × 3 RGB in 0–1, not shape {rgb.shape}{hint}")
    if not np.isfinite(rgb).all() or rgb.min() < 0 or rgb.max() > 1:
        raise ValueError(f"{where} vertex_colors= RGB values are in 0–1; these run {rgb.min()} to {rgb.max()}")
    return rgb


def _positive(value: Any) -> bool:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return False
    return bool(np.isfinite(number) and number > 0)


def _dashes(length: float, dash: float, gap: float) -> list[tuple[float, float]]:
    """Where each dash starts and stops, as fractions of the line: a dash at either end, dashes and gaps stretched alike to fit."""
    count = max(1, round((length + gap) / (dash + gap)))
    stretch = length / (count * dash + (count - 1) * gap)
    pieces = []
    for place in range(count):
        first = place * (dash + gap) * stretch
        pieces.append((first / length, min(1.0, (first + dash * stretch) / length)))
    return pieces


def _rod(start: np.ndarray, stop: np.ndarray, radius: float, pieces: list[tuple[float, float]]) -> tuple[np.ndarray, np.ndarray]:
    """A closed round rod over each piece of the line from ``start`` to ``stop``: side and both ends, wound anticlockwise seen from outside, normals radial on the side."""
    axis = (stop - start) / np.linalg.norm(stop - start)
    helper = np.eye(3)[int(np.argmin(np.abs(axis)))]
    across = np.cross(axis, helper)
    across /= np.linalg.norm(across)
    up = np.cross(axis, across)
    angles = 2 * np.pi * np.arange(ROD_SIDES + 1) / ROD_SIDES
    rim = np.outer(np.cos(angles), across) + np.outer(np.sin(angles), up)
    corners = []
    normals = []
    for first, last in pieces:
        low = start + (stop - start) * first
        high = start + (stop - start) * last
        for side in range(ROD_SIDES):
            here = rim[side]
            after = rim[side + 1]
            corners += [low + radius * here, low + radius * after, high + radius * after,
                        low + radius * here, high + radius * after, high + radius * here]
            normals += [here, after, after, here, after, here]
            corners += [high, high + radius * here, high + radius * after, low, low + radius * after, low + radius * here]
            normals += [axis, axis, axis, -axis, -axis, -axis]
    return np.array(corners), np.array(normals)


def _drawn(spec: Mapping[str, Any], where: str, centre: np.ndarray, radius: float, corners: np.ndarray,
           normals: np.ndarray) -> dict[str, Any]:
    """The document's record of a shape whose triangles stand at ``corners``: colour, text beside it, and its legend label."""
    opacity = float(spec["opacity"])
    if not 0 < opacity <= 1:
        raise ValueError(f"{where} opacity= is above 0 and at most 1; not {spec['opacity']!r}")
    if not isinstance(spec["color"], str):
        raise ValueError(f"{where} color= is a CSS colour such as '#d1495b'; not {spec['color']!r}")
    label = spec["label"]
    if label is not None and (not isinstance(label, str) or not label.strip()):
        raise ValueError(f"{where} label= is the words legend={{'shapes': ...}} sets beside its colour, $...$ math as in text=; not {label!r}")
    if label is not None:
        try:
            label_runs(label)
        except ValueError as error:
            raise ValueError(f"{where} label=: {error}") from None
    text = spec["text"]
    if text is not None and not isinstance(text, (str, int, float)):
        raise ValueError(f"{where} text= is words, a number or $math$; not {text!r}")
    if not float(spec["text_size"]) > 0:
        raise ValueError(f"{where} text_size= is CSS pixels above 0; not {spec['text_size']!r}")
    if spec["text_color"] is not None and not isinstance(spec["text_color"], str):
        raise ValueError(f"{where} text_color= is a CSS colour, or None for the picture's ink; not {spec['text_color']!r}")
    if not isinstance(spec["leader"], bool):
        raise ValueError(f"{where} leader= is True or False; not {spec['leader']!r}")
    halo = {f"text{key[0].upper()}{key[1:]}": value for key, value in halo_fields(spec, where, *TEXT_HALO).items()}
    return {
        "center": np.asarray(centre, dtype=float).tolist(),
        "radius": radius,
        "color": spec["color"],
        "opacity": opacity,
        **({} if label is None else {"label": label}),
        "positions": _block(np.asarray(corners, dtype=np.float32), "f32", corners.shape),
        "normals": _block(np.asarray(normals, dtype=np.float32), "f32", normals.shape),
        **({} if text is None else {"text": str(text), "runs": label_runs(str(text)), "textSize": float(spec["text_size"]),
                                    "textColor": spec["text_color"], "textMargin": LABEL_DEFAULTS["margin"],
                                    "leader": spec["leader"], **halo}),
    }


def _solid(shape: str, size: float) -> tuple[np.ndarray, np.ndarray]:
    """A solid's triangle corners about its centre and the normal at each, three a triangle."""
    if shape == "sphere":
        points, faces = _icosahedron()
        for _ in range(SPHERE_SPLITS):
            points, faces = _split(points, faces)
        unit = points[faces.reshape(-1)]
        return unit * size, unit
    if shape == "cube":
        points = np.array([[x, y, z] for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)], float) / np.sqrt(3)
        faces = np.array([[0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1],
                          [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]])
    elif shape == "octahedron":
        points = np.array([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], float)
        faces = np.array([[x, y, z] for x in (0, 1) for y in (2, 3) for z in (4, 5)])
    else:
        points = np.array([[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]], float) / np.sqrt(3)
        faces = np.array([[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]])
    return _flat(points * size, faces, shape)


def _flat(points: np.ndarray, faces: np.ndarray, where: str) -> tuple[np.ndarray, np.ndarray]:
    """Each triangle's corners, wound anticlockwise seen from outside, and its own normal, turned away from the shape's middle."""
    if points.ndim != 2 or points.shape[1] != 3 or faces.ndim != 2 or faces.shape[1] != 3 or not len(faces):
        raise ValueError(f"{where}: vertices= is N × 3 and faces= M × 3, M at least 1")
    if faces.min() < 0 or faces.max() >= len(points):
        raise ValueError(f"{where}: faces= names corners 0 to {len(points) - 1}; it names {faces.min()} to {faces.max()}")
    corners = points[faces]
    normals = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    lengths = np.linalg.norm(normals, axis=1, keepdims=True)
    if not (lengths > 0).all():
        raise ValueError(f"{where}: a face has no area (three corners on a line)")
    normals /= lengths
    inward = np.einsum("ij,ij->i", normals, corners.mean(1) - points.mean(0)) < 0
    normals[inward] *= -1
    corners[inward] = corners[inward][:, ::-1]
    return corners.reshape(-1, 3), np.repeat(normals, 3, axis=0)


def _icosahedron() -> tuple[np.ndarray, np.ndarray]:
    golden = (1 + np.sqrt(5)) / 2
    points = np.array([[-1, golden, 0], [1, golden, 0], [-1, -golden, 0], [1, -golden, 0], [0, -1, golden], [0, 1, golden],
                       [0, -1, -golden], [0, 1, -golden], [golden, 0, -1], [golden, 0, 1], [-golden, 0, -1], [-golden, 0, 1]], float)
    faces = np.array([[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6],
                      [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10],
                      [8, 6, 7], [9, 8, 1]])
    return points / np.linalg.norm(points, axis=1, keepdims=True), faces


def _split(points: np.ndarray, faces: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Each triangle in four, the new corners pushed out onto the unit sphere."""
    middles: dict[tuple[int, int], int] = {}
    grown = list(points)

    def middle(a: int, b: int) -> int:
        key = (min(a, b), max(a, b))
        if key not in middles:
            point = points[a] + points[b]
            grown.append(point / np.linalg.norm(point))
            middles[key] = len(grown) - 1
        return middles[key]

    split = []
    for a, b, c in faces:
        ab, bc, ca = middle(a, b), middle(b, c), middle(c, a)
        split += [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]
    return np.array(grown), np.array(split)
