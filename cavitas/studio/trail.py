"""Where a molecule has been, drawn on a single frame: ``View(band, trail=...)``.

A trail is an option of the ordinary picture, never a mode of its own: copies of one moving molecule, taken at other
frames of the sequence, are appended after every frame's atoms, so every index the caller names still names the same
atom and every other keyword works as it would without a trail. Each copy is the molecule as the scene draws that
frame (the sequence unwrapped and rebased on the drawn structure, :meth:`FrameSet.rebased`), bonded only inside
itself, opaque, unfogged, thinly outlined, drawn once, and stacked with the molecule the frame shows in band order, a
later frame over an earlier one (``stack`` parts, :mod:`cavitas.studio.parts`). Each copy's frame number is printed on its leading atom as
``atom_text``. ``"auto"`` chooses the frames: a chain out from the shown frame, each next copy the furthest frame
still touching the one before in space, so the trail is continuous and overlaps as little as it can. ``spec/figure/trail.md`` holds the user's demands; ``docs/trail.md`` the guide.
"""

from __future__ import annotations

import warnings
from collections.abc import Mapping, Sequence
from typing import Any

import numpy as np

from ..radii import covalent_radius
from .trace import MAX_SILHOUETTES

#: Travel (angstrom, first to last frame) under which a molecule turns in place: its labels then stay on one atom.
IN_PLACE_A = 1.0
#: A copy's outline: thin, so overlapping copies do not merge into one dark mass (user 2026-10-09).
EDGE_WIDTH = 0.06
EDGE_COLOR = "#000000"
#: The width (angstrom) of a two-character label; a label whose box would overlap another's is dropped.
LABEL_CLEAR_A = 0.9
#: A label's character width, white border and line height in em (atom text: weight 600, a 0.16 em border).
LABEL_CHAR_EM, LABEL_HALO_EM, LABEL_LINE_EM = 0.6, 0.16, 1.0
#: A spline copy whose bond lengths move further than this from the nearest frame's is warned about.
SPLINE_BOND_TOLERANCE_A = 0.02
#: An atom moving less than this share of the molecule's furthest-moving atom is the one it turns about.
PIVOT_SHARE = 0.5
#: Atoms this close (angstrom) along the travel lead equally; the one further from the molecule's centre is labelled.
TIE_A = 0.1
#: A copy whose every atom stands within this of an atom of another copy is that copy again, and is left out.
SAME_PLACE_A = 0.25
#: The size atoms are drawn at when the caller says nothing (``atomScale`` in web/src/state/schema.ts).
ATOM_SCALE = 0.5
KEYS = ("frames", "path", "frame", "sites", "labels", "label_size", "label_clear")
LOOK = {"opacity": 1, "fog": 0, "edge_color": EDGE_COLOR, "edge_width": EDGE_WIDTH}
#: Each pose of the molecule is drawn once, whole: no periodic repeat of it.
ONE_PLACE = {"periodic_opacity": 0}


def trail_spec(given: Any) -> dict[str, Any]:
    """``trail=`` read into one mapping: frames (a list or "auto"), or path; frame, sites, labels and sizes."""
    if isinstance(given, str) or (isinstance(given, Sequence) and not isinstance(given, Mapping)):
        given = {"frames": given}
    if not isinstance(given, Mapping):
        raise TypeError(f"trail= is a list of frames, 'auto', or a mapping of {', '.join(KEYS)}; not {given!r}")
    unknown = sorted(set(given) - set(KEYS))
    if unknown:
        raise ValueError(f"trail= takes {', '.join(KEYS)}; not {', '.join(map(str, unknown))}")
    if given.get("frames") is not None and given.get("path") is not None:
        raise ValueError("trail= takes frames (stored frames) or path (points along the band), not both")
    frames = given.get("frames", None) if given.get("path") is not None else given.get("frames") or "auto"
    if isinstance(frames, str) and frames != "auto":
        raise ValueError(f"trail frames= is a list of frame numbers or 'auto'; not {frames!r}")
    sites = given.get("sites")
    return {"frames": frames, "path": given.get("path"), "frame": given.get("frame"),
            "sites": None if sites is None else [int(s) for s in np.atleast_1d(sites)],
            "labels": bool(given.get("labels", True)), "label_size": given.get("label_size"),
            "label_clear": float(given.get("label_clear", LABEL_CLEAR_A))}


def with_trail(target: Any, given: Any, parts: Mapping[str, Any] | None, options: dict[str, Any],
               cavities: Any = None) -> tuple[Any, dict[str, Any], dict[str, Any], Any, dict[str, Any]]:
    """(frames, parts, options, cavities, record): the View's inputs with the trail drawn in, and what it drew.

    The band comes back as one :class:`FrameSet`, so every frame is drawn from the sequence's one continuous
    coordinates, the same coordinates the copies are taken from. ``show_cavities=True`` with no cavities given
    searches the shown frame as the band's own file holds it, before any copy is added."""
    from .trajectory import build_trajectory

    spec = trail_spec(given)
    items = _sequence(target)
    frames = build_trajectory(items, bonding=options.get("bonding"), bonds=options.get("bonds"))
    count, shown = len(frames), spec["frame"]
    if shown is not None and not 0 <= int(shown) < count:
        raise ValueError(f"trail frame={shown}: the sequence has {count} frames, 0 to {count - 1}")
    drawn, bonds, molecule, internal = _drawn(frames, spec["sites"], options)
    rotation = _rotation(options.get("camera_angles"))
    parts = dict(parts or {})
    holder = _holder(parts, molecule)
    outlined = sum(_edged(part) for part in parts.values()) + (holder is None)
    room = MAX_SILHOUETTES - outlined
    if spec["path"] is not None:
        copies, notes, along = _path_copies(frames, drawn, molecule, internal, spec["path"], shown)
    else:
        chosen = (_auto(drawn[:, molecule], frames.symbols, molecule, shown, options, room)
                  if spec["frames"] == "auto" else _listed(spec["frames"], count, shown))
        copies, notes, along = [{"at": f, "label": str(f), "positions": drawn[f][molecule]} for f in chosen], [], None
    if len(copies) > room:
        raise ValueError(f"trail= draws {len(copies)} copies and the scene has room for {room} more outlined groups "
                         f"(cavitas cuts {MAX_SILHOUETTES}); give fewer frames, or fewer outlined parts")
    sites = len(frames.symbols)
    for k, copy in enumerate(copies):
        copy["sites"] = [sites + k * len(molecule) + i for i in range(len(molecule))]
    travel = drawn[-1][molecule].mean(axis=0) - drawn[0][molecule].mean(axis=0)
    showing = [] if shown is None else [{"at": int(shown), "label": str(shown), "positions": drawn[int(shown)][molecule],
                                         "sites": list(molecule)}]
    labels, dropped = _labels(showing + copies, travel, rotation, spec["label_clear"], internal)
    for label in dropped:
        warnings.warn(f"trail label {label!r} dropped: on the labelled atom it would overlap a label already placed",
                      stacklevel=3)
    for message in notes:
        warnings.warn(message, stacklevel=3)

    if cavities is None and options.get("show_cavities") is True:
        cavities = _shown_cavities(items[0 if shown is None else int(shown)], options)
    symbols = [frames.symbols[i] for i in molecule]
    items = [_appended(_placed(item, at), symbols * len(copies), [p for c in copies for p in c["positions"]])
             for item, at in zip(items, drawn)]
    bonds = list(bonds) + [(c["sites"][a], c["sites"][b], (0, 0, 0)) for c in copies for a, b in internal]
    shown_at = 0 if shown is None else int(shown) if along is None else float(along[int(shown)])
    later = sum(copy["at"] <= shown_at for copy in copies)  # the shown molecule in its place along the band
    for k, copy in enumerate(copies):
        parts[f"trail {copy['label']}"] = {"sites": copy["sites"], "stack": k + (k >= later), **ONE_PLACE, **LOOK}
    if holder is None:
        parts["trail shown"] = {"sites": list(molecule), "stack": later, **ONE_PLACE, **LOOK}
    else:
        parts[holder] = {**_as_part(parts[holder]), "stack": later}
    shown_pose = (list(molecule), drawn[0 if shown is None else int(shown)][molecule])
    options = _one_image({**options, "bonds": bonds}, frames.reference,
                         [shown_pose, *((c["sites"], c["positions"]) for c in copies)])
    record = {"frames": [c["at"] for c in copies], "path": spec["path"] is not None, "frame": shown,
              "sites": list(molecule), "copies": [{"at": c["at"], "label": c["label"], "sites": c["sites"]} for c in copies],
              "labels": labels, "dropped": dropped, "warnings": notes}
    if spec["labels"] and labels:
        text = {"sites": labels, **({} if spec["label_size"] is None else {"size": spec["label_size"]})}
        record["atomText"] = [text]
        options["atom_text"] = [*_atom_text_list(options.get("atom_text")), text]
    return build_trajectory(items, bonding=options.get("bonding"), bonds=bonds), parts, options, cavities, record


def _one_image(options: dict[str, Any], structure: Any, poses: list[tuple[list[int], np.ndarray]]) -> dict[str, Any]:
    """``options`` with every pose of the trail drawn in the one image the shown pose takes (``box={"guests": ...}``
    included): each pose is a guest the page would otherwise place by its own centroid, and a trail through a face
    fell apart."""
    from .box import GUEST_ON_FACE_A, _guest_rule, _home
    from .cell_origin import resolved_window
    from .style_arguments import _box_as_window

    options = dict(options)
    _box_as_window(options)
    window = resolved_window(options.get("window", {"origin": (0.0, 0.0, 0.0)}), structure)
    inverse = np.asarray(structure.lattice.inv_matrix, dtype=float)
    corner = np.asarray(window["origin"]) + np.asarray(window["offset"])
    on_face = GUEST_ON_FACE_A * np.linalg.norm(inverse, axis=0)
    given = list(window.get("guests", []))
    rules = list(given)
    shown_sites, shown_points = poses[0]
    rule = _guest_rule(rules, shown_sites)
    target = _home(np.mean(shown_points @ inverse, axis=0), corner, on_face, rule["side"]) + np.asarray(rule["image"])
    for sites, points in poses:
        step = target - _home(np.mean(np.asarray(points) @ inverse, axis=0), corner, on_face)
        if given or step.any():
            rules.append({"sites": [int(sites[0])], "side": "low", "image": [int(value) for value in step]})
    if len(rules) > len(given):
        options["window"] = {**window, "guests": rules}
    return options


def _shown_cavities(item: Any, options: Mapping[str, Any]) -> Any:
    from .scene_search import search_cavities
    from .trajectory import _as_structure

    return search_cavities(_as_structure(item), bonding=options.get("bonding"), bonds=options.get("bonds"))


def _sequence(target: Any) -> list[Any]:
    from ase import Atoms
    from pymatgen.core import Structure

    if isinstance(target, (list, tuple)) and len(target) > 1 and all(isinstance(i, (Atoms, Structure)) for i in target):
        return list(target)
    raise ValueError("trail= draws other frames of a sequence; give the sequence as a list of ase Atoms or "
                     "pymatgen Structures (ase.io.read(path, index=':'))")


def _drawn(frames: Any, sites: list[int] | None, options: Mapping[str, Any]):
    """(positions as drawn (frames, sites, 3), the structure's bonds, the molecule's sites, its bonds as index pairs)."""
    from pymatgen.core import Structure

    from ..topology import periodic_topology
    from .document import build_scene_document

    bonding, given = options.get("bonding"), options.get("bonds")
    base = build_scene_document(frames.reference, guest_indices=frames.guest_indices, bonding=bonding,
                                bonds=None if given is None else tuple(given))
    drawn = frames.rebased(np.asarray([site["cartesian"] for site in base["sites"]], dtype=float)).positions
    reference = frames.positions[frames.reference_index]
    topology = periodic_topology(Structure(frames.reference.lattice, list(frames.symbols), reference,
                                           coords_are_cartesian=True), bonding=bonding,
                                 bonds=None if given is None else tuple(given))
    free = [list(c) for c, extended in zip(topology.components, topology.extended) if not extended]
    if sites is not None:
        molecule = next((c for c in free if sites[0] in c), None)
        if molecule is None:
            raise ValueError(f"trail sites={sites}: atom {sites[0]} is part of the framework, not of a free molecule")
    else:
        moving = [c for c in free if len(c) < len(frames.symbols)]
        if not moving:
            raise ValueError("trail=: this sequence has no free molecule to trail; name one with sites=")
        molecule = max(moving, key=lambda c: float(np.linalg.norm(drawn[:, c].mean(axis=1) - drawn[0, c].mean(axis=0), axis=1).max()))
    molecule = sorted(int(i) for i in molecule)
    place = {site: i for i, site in enumerate(molecule)}
    internal = [(place[a], place[b]) for a, b, _ in topology.bonds if a in place and b in place]
    return drawn, topology.bonds if given is None else tuple(given), molecule, internal


def _rotation(angles: Any) -> np.ndarray | None:
    if angles is None:
        return None
    from ..guest.geometry import rotation_from_angles

    return np.asarray(rotation_from_angles(angles), dtype=float)


def _flat(points: np.ndarray, rotation: np.ndarray | None) -> np.ndarray:
    """Points as the picture places them: on screen with a camera, in space without one."""
    return points if rotation is None else (points @ rotation.T)[..., :2]


def _listed(frames: Any, count: int, shown: Any) -> list[int]:
    outside = [f for f in frames if not 0 <= int(f) < count]
    if outside:
        raise ValueError(f"trail frame {outside[0]}: the sequence has {count} frames, 0 to {count - 1}")
    return sorted({int(f) for f in frames} - ({int(shown)} if shown is not None else set()))


def _auto(track: np.ndarray, symbols: Sequence[str], molecule: list[int], shown: Any, options: Mapping[str, Any],
          room: int) -> list[int]:
    """The frames ``"auto"`` draws: a chain from the shown frame (else the first) out to each end, each next copy the
    furthest frame that still touches the one before in space, so the copies meet without piling up; the end frame
    replaces the last pick it would touch, and a copy standing where another already stands is left out. A chain
    longer than the scene's outlines is thinned evenly, its ends kept."""
    scale = float(options.get("atom_scale", ATOM_SCALE))
    elements = [symbols[i] for i in molecule]
    radii = np.array([covalent_radius(element) * scale + EDGE_WIDTH for element in elements])
    reach = radii[:, None] + radii[None, :]
    same_element = np.array([[a == b for b in elements] for a in elements])

    def apart(a: int, b: int) -> np.ndarray:
        return np.linalg.norm(track[a][:, None] - track[b][None, :], axis=-1)

    def touching(a: int, b: int) -> bool:
        distances = apart(a, b)
        moved = np.diag(distances)
        pivot = moved < PIVOT_SHARE * moved.max()  # an atom the molecule turns about touches nothing
        overlap = distances < reach
        overlap[pivot, :] = overlap[:, pivot] = False
        return bool(overlap.any())

    def chain(start: int, stop: int) -> list[int]:
        step, kept = (1 if stop > start else -1), [start]
        while kept[-1] != stop:
            here = kept[-1]
            ahead = next((f for f in range(here + step, stop + step, step) if not touching(here, f)), None)
            if ahead is None:  # everything left touches: the end is the last copy
                kept[-1:] = [stop] if len(kept) > 1 else [start, stop]
                break
            kept.append(ahead - step if ahead - step != here else ahead)
        return kept[1:]

    def coincide(a: int, b: int) -> bool:  # every atom on its own atom of the same element (a 180 degree flip too)
        from scipy.optimize import linear_sum_assignment

        cost = np.where(same_element, apart(a, b), np.inf)
        rows, columns = linear_sum_assignment(np.where(np.isfinite(cost), cost, 1e9))
        return bool((cost[rows, columns] < SAME_PLACE_A).all())

    origin = 0 if shown is None else int(shown)
    picked = []
    for frame in sorted({*chain(origin, 0), *chain(origin, len(track) - 1)} - {origin}):
        if not any(coincide(frame, other) for other in [origin, *picked]):
            picked.append(frame)
    picked = sorted(picked + ([] if shown is not None else [origin]))
    if len(picked) > room > 0:
        picked = [picked[round(k)] for k in np.linspace(0, len(picked) - 1, room)]
    return picked if room > 0 else []


def _path_copies(frames: Any, drawn: np.ndarray, molecule: list[int], internal: list[tuple[int, int]],
                 path: Sequence[float], shown: Any) -> tuple[list[dict[str, Any]], list[str], np.ndarray]:
    """Copies at s/s_end along the band, each atom on a cubic spline of its drawn coordinates through every frame."""
    from scipy.interpolate import CubicSpline

    outside = [v for v in path if not 0 <= float(v) <= 1]
    if outside:
        raise ValueError(f"trail path {outside[0]}: a path value is s/s_end, from 0 to 1")
    length = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(frames.positions, axis=0), axis=(1, 2)))])
    if np.any(np.diff(length) <= 0):
        raise ValueError("trail path=: two neighbouring frames are identical, so s/s_end does not order them")
    s = length / length[-1]
    spline = CubicSpline(s, drawn[:, molecule], axis=0)
    skip = None if shown is None else s[int(shown)]
    copies, notes = [], []
    for value in sorted({float(v) for v in path}):
        if skip is not None and np.isclose(value, skip, atol=1e-6):
            continue
        positions = spline(value)
        nearest = drawn[int(np.argmin(abs(s - value)))][molecule]
        off = max((abs(np.linalg.norm(positions[a] - positions[b]) - np.linalg.norm(nearest[a] - nearest[b]))
                   for a, b in internal), default=0.0)
        if off > SPLINE_BOND_TOLERANCE_A:
            notes.append(f"trail path {value:g}: a bond of the spline copy is {off:.3f} A off the nearest frame's")
        copies.append({"at": value, "label": f"{value:g}", "positions": positions})
    return copies, notes, s


def _labels(copies: list[dict[str, Any]], travel: np.ndarray, rotation: np.ndarray | None, clear: float,
            internal: list[tuple[int, int]]) -> tuple[dict[int, str], list[str]]:
    """({site: label}, [dropped]): every copy's label on the same atom of the molecule, the end atom (one bond inside
    it, any atom for a molecule of one) leading the travel over all the copies; for a turn in place, the end atom
    furthest from the centre. A label whose box would overlap one already placed (copies in the order given) is
    dropped, never moved to another atom. ``clear`` is the width of a two-character label, angstrom."""
    if not copies:
        return {}, []
    count = len(copies[0]["positions"])
    ends = [i for i in range(count) if sum(i in pair for pair in internal) <= 1] or list(range(count))
    offsets = np.array([c["positions"] - c["positions"].mean(axis=0) for c in copies])
    if np.linalg.norm(travel) < IN_PLACE_A:
        score = np.linalg.norm(offsets[0], axis=1)
    else:
        score = (offsets @ (travel / np.linalg.norm(travel))).mean(axis=0)
    atom = max(ends, key=lambda i: (round(score[i] / TIE_A), -i))
    placed, labels, dropped = [], {}, []
    for copy in copies:
        here, half = _flat(copy["positions"], rotation)[atom], _label_half(copy["label"], clear)
        if all(_apart(here, half, other, other_half, rotation is None) for other, other_half in placed):
            placed.append((here, half))
            labels[copy["sites"][atom]] = copy["label"]
        else:
            dropped.append(copy["label"])
    return labels, dropped


def _label_half(text: str, clear: float) -> np.ndarray:
    """Half the width and height of a label of ``text``, angstrom, from ``clear`` (the width of two characters): each
    character LABEL_CHAR_EM, the white border LABEL_HALO_EM either side, the line LABEL_LINE_EM tall."""
    em = clear / (2 * LABEL_CHAR_EM + 2 * LABEL_HALO_EM)
    return np.array([(len(text) * LABEL_CHAR_EM + 2 * LABEL_HALO_EM) * em, (LABEL_LINE_EM + 2 * LABEL_HALO_EM) * em]) / 2


def _apart(here: np.ndarray, half: np.ndarray, there: np.ndarray, other: np.ndarray, in_space: bool) -> bool:
    """Whether two labels' boxes keep clear: on screen box by box, in space (no camera) by the wider of the two."""
    if in_space:
        return float(np.linalg.norm(here - there)) >= float(max(half[0], other[0]) * 2)
    return bool(np.any(np.abs(here[:2] - there[:2]) >= half + other))


def _placed(item: Any, positions: np.ndarray) -> Any:
    """``item`` at the band's continuous coordinates as drawn, so the reference frame's bonds join whole molecules in
    every frame, a molecule its file stores split across a cell face included."""
    from ase import Atoms

    placed = item.copy()
    if isinstance(item, Atoms):
        placed.positions = positions
        return placed
    for index, position in enumerate(positions):
        placed.replace(index, placed[index].species, position, coords_are_cartesian=True)
    return placed


def _appended(item: Any, symbols: list[str], positions: list[np.ndarray]) -> Any:
    """``item`` with the copies' atoms after its own, its energy kept."""
    from ase import Atoms

    if not symbols:
        return item
    if isinstance(item, Atoms):
        grown = item.copy()
        grown.extend(Atoms(symbols, positions=np.asarray(positions), cell=item.cell, pbc=item.pbc))
        energy = _energy(item)
        if energy is not None:
            from ase.calculators.singlepoint import SinglePointCalculator

            grown.calc = SinglePointCalculator(grown, energy=energy)
        return grown
    grown = item.copy()
    for symbol, position in zip(symbols, positions):
        grown.append(symbol, position, coords_are_cartesian=True)
    return grown


def _energy(atoms: Any) -> float | None:
    try:
        return float(atoms.get_potential_energy()) if atoms.calc is not None else None
    except Exception:  # a calculator that holds no energy has none to keep
        return None


def _holder(parts: Mapping[str, Any], molecule: list[int]) -> str | None:
    """The caller's part naming an atom of the molecule outright, which then keeps its own look."""
    for name, part in parts.items():
        sites = part.get("sites") if isinstance(part, Mapping) else part
        if isinstance(sites, (list, tuple)) and set(int(s) for s in sites) & set(molecule):
            return name
    return None


def _as_part(part: Any) -> dict[str, Any]:
    return dict(part) if isinstance(part, Mapping) else {"sites": part}


def _edged(part: Any) -> bool:
    return not (isinstance(part, Mapping) and ("edge" in part and part["edge"] in (False, None)))


def _atom_text_list(given: Any) -> list[Any]:
    if given is None or given is False:
        return []
    if isinstance(given, (list, tuple)) and all(isinstance(entry, Mapping) for entry in given):
        return list(given)
    if isinstance(given, Mapping) and all(isinstance(key, str) for key in given):
        return [given]
    return [{"sites": given}]
