"""Where the lattice box cuts, worked out in Python by the rule the page draws by.

The page places every atom once (``web/src/viewer/origin.ts``): in the image
that puts its fractional position in ``[corner, corner + 1)`` on every axis, a
position within ``ON_FACE`` of a face counting as on it, low face in, as
``ase.build.cut`` keeps it; and an atom within ``tolerance`` angstroms of a face
(measured square to it) instead one cell across, when that joins it to strictly
more of its drawn bonded partners, moves taken best first; a guest molecule is
never split, but drawn whole in the image its centroid is in. This module is that
rule again, so an agent can ask where a box cuts without drawing it:
:func:`box_cuts` for one box, :func:`quiet_box` for the box that cuts least.
``tests/test_viewer_cut_fixture.py`` records both sides on one structure and
the page's own test holds them equal.
"""

from __future__ import annotations

import base64
from collections.abc import Mapping, Sequence
from typing import Any

import numpy as np

from .cell_origin import resolved_window, window_from_box

#: How close to a face a fractional point counts as on it: float noise, not geometry.
ON_FACE = 1e-6
#: How close to a face a guest's centroid counts as on it, in angstroms: a guest lying in a face stands in one image.
GUEST_ON_FACE_A = 0.01
#: A guard on the tolerance search, which ends on its own: every move draws at least one more bond.
MOST_ROUNDS = 64
AXES = "abc"


def _drawable(document: Mapping[str, Any]):
    """The page's ``drawableBond``: a guest's bond to the rest is drawn only when a part names it."""
    guest = set(document.get("guestIndices", []))
    named = set()
    for part in document.get("parts") or []:
        for bond in part.get("bonds") or []:
            named.add(_bond_key(bond["start"], bond["end"], bond.get("image")))
    return lambda start, end, image: (start in guest) == (end in guest) or _bond_key(start, end, image) in named


def _bond_key(first: int, second: int, image: Sequence[int] | None) -> str:
    low, high = sorted((first, second))
    hop = f" {','.join(str(int(value)) for value in image)}" if image is not None and any(image) else ""
    return f"{low}-{high}{hop}"


def _bonds(document: Mapping[str, Any]) -> list[tuple[int, int, tuple[int, int, int]]]:
    """Every drawn bond once, as start, end and the image of the end."""
    drawable = _drawable(document)
    found = []
    for bond in [*(document.get("bonds") or []), *document.get("crossBonds", [])]:
        image = tuple(int(value) for value in bond.get("image", (0, 0, 0)))
        if bond["start"] != bond["end"] and drawable(bond["start"], bond["end"], image):
            found.append((int(bond["start"]), int(bond["end"]), image))
    return found


def _home(fractional: np.ndarray, corner: np.ndarray, on_face: Any = ON_FACE, side: str = "low") -> np.ndarray:
    along = fractional - corner
    nearest = np.round(along)
    lying = np.abs(along - nearest) < on_face
    return np.where(lying, (1 if side == "high" else 0) - nearest, -np.floor(along)).astype(int)


def _guest_rule(rules: list[Mapping[str, Any]], sites: list[int]) -> Mapping[str, Any]:
    """The last rule naming any of ``sites`` (a rule with no sites names every guest); the low face, unmoved, if none."""
    for rule in reversed(rules):
        if rule.get("sites") is None or set(rule["sites"]) & set(sites):
            return rule
    return {"side": "low", "image": (0, 0, 0)}


def _guest_molecules(document: Mapping[str, Any]) -> list[list[tuple[int, int]]]:
    """Each guest molecule as (site, the site it is reached from), joined by guest–guest bonds."""
    linked: dict[int, list[int]] = {int(site): [] for site in document.get("guestIndices", [])}
    for bond in [*(document.get("bonds") or []), *document.get("crossBonds", [])]:
        start, end = int(bond["start"]), int(bond["end"])
        if start != end and start in linked and end in linked:
            linked[start].append(end)
            linked[end].append(start)
    reached: set[int] = set()
    molecules = []
    for first in linked:
        if first in reached:
            continue
        reached.add(first)
        molecule = [(first, -1)]
        for site, _ in molecule:
            for other in linked[site]:
                if other not in reached:
                    reached.add(other)
                    molecule.append((other, site))
        molecules.append(molecule)
    return molecules


def _whole_guests(document: Mapping[str, Any], fractional: np.ndarray, homes: np.ndarray, corner: np.ndarray,
                  rules: list[Mapping[str, Any]]) -> np.ndarray:
    """Every guest molecule joined by minimum image along its bonds, all in the image its centroid is in, or the one
    its ``window["guests"]`` rule picks."""
    molecules = _guest_molecules(document)
    if not molecules:
        return homes
    on_face = GUEST_ON_FACE_A * np.linalg.norm(np.asarray(document["lattice"]["inverse"], dtype=float), axis=0)
    placed = homes.copy()
    for molecule in molecules:
        steps: dict[int, np.ndarray] = {}
        for site, parent in molecule:
            steps[site] = np.zeros(3, dtype=int) if parent < 0 else \
                steps[parent] - np.round(fractional[site] - fractional[parent]).astype(int)
        sites = [site for site, _ in molecule]
        centroid = np.mean([fractional[site] + steps[site] for site in sites], axis=0)
        rule = _guest_rule(rules, sites)
        home = _home(centroid, corner, on_face, rule["side"]) + np.asarray(rule["image"], dtype=int)
        for site in sites:
            placed[site] = home + steps[site]
    return placed


def placement(document: Mapping[str, Any], window: Mapping[str, Any], cartesian: np.ndarray) -> np.ndarray:
    """Each site's lattice image in the box when the atoms stand at ``cartesian``, as the page places them."""
    if document.get("residues"):  # a chain is drawn where its file has it, never cut into the box
        return np.zeros((len(cartesian), 3), dtype=int)
    inverse = np.asarray(document["lattice"]["inverse"], dtype=float)
    corner = np.asarray(window["origin"], dtype=float) + np.asarray(window["offset"], dtype=float)
    tolerance = float(window.get("tolerance", 1.0))
    fractional = np.asarray(cartesian, dtype=float) @ inverse
    homes = _whole_guests(document, fractional, _home(fractional, corner), corner, list(window.get("guests") or []))
    if tolerance <= 0:
        return homes
    spacing = 1.0 / np.linalg.norm(inverse, axis=0)
    inside = fractional + homes - corner
    guests = {int(site) for site in document.get("guestIndices", [])}
    choices: dict[int, list[tuple[tuple[int, int, int], float, tuple[float, float, float]]]] = {}
    for site in np.flatnonzero(((inside * spacing < tolerance) | ((1 - inside) * spacing < tolerance)).any(axis=1)):
        if int(site) in guests:
            continue
        steps = [[0] + ([1] if inside[site, axis] * spacing[axis] < tolerance else [])
                 + ([-1] if (1 - inside[site, axis]) * spacing[axis] < tolerance else []) for axis in range(3)]
        options = []
        for x in steps[0]:
            for y in steps[1]:
                for z in steps[2]:
                    to = (homes[site, 0] + x, homes[site, 1] + y, homes[site, 2] + z)
                    at = fractional[site] + to
                    beyond = float(np.max(np.maximum(np.maximum(corner - at, at - corner - 1), 0) * spacing))
                    options.append((tuple(int(value) for value in to), beyond, tuple(float(value) for value in at)))
        choices[int(site)] = options
    if not choices:
        return homes
    partners: list[list[tuple[int, tuple[int, int, int]]]] = [[] for _ in range(len(fractional))]
    for start, end, image in _bonds(document):
        partners[start].append((end, image))
        partners[end].append((start, tuple(-value for value in image)))
    placed = {site: tuple(int(value) for value in homes[site]) for site in range(len(homes))}

    def held(site: int, at: tuple[int, int, int]) -> int:
        return sum(placed[other] == (at[0] + hop[0], at[1] + hop[1], at[2] + hop[2]) for other, hop in partners[site])

    def sooner(move: tuple) -> tuple:
        _, _, gain, beyond, at = move
        return (-gain, beyond, *at)

    for _ in range(MOST_ROUNDS):
        moves = []
        for site, options in choices.items():
            now = held(site, placed[site])
            best = None
            for to, beyond, at in options:
                if to == placed[site]:
                    continue
                move = (site, to, held(site, to) - now, beyond, at)
                if move[2] > 0 and (best is None or sooner(move) < sooner(best)):
                    best = move
            if best is not None:
                moves.append(best)
        taken = 0
        for site, to, _, _, _ in sorted(moves, key=sooner):
            if held(site, to) - held(site, placed[site]) > 0:
                placed[site] = to
                taken += 1
        if not taken:
            break
    return np.asarray([placed[site] for site in range(len(homes))], dtype=int)


def frame_coordinates(document: Mapping[str, Any]) -> list[np.ndarray]:
    """Every frame's cartesian coordinates: one for a single structure."""
    frames = document.get("frames")
    if not frames:
        return [np.asarray([site["cartesian"] for site in document["sites"]], dtype=float)]
    raw = np.frombuffer(base64.b64decode(frames["positions"]), dtype=np.float32)
    return list(raw.reshape(frames["count"], frames["sites"], 3))


def cuts_of(document: Mapping[str, Any], window: Mapping[str, Any], frame: int = 0) -> dict[str, Any]:
    """What one box draws and cuts in one frame of a document; see :func:`box_cuts`."""
    frames = frame_coordinates(document)
    if not 0 <= frame < len(frames):
        raise IndexError(f"frame {frame} is not one of this scene's {len(frames)} frames (0 to {len(frames) - 1})")
    cartesian = frames[frame]
    inverse = np.asarray(document["lattice"]["inverse"], dtype=float)
    spacing = 1.0 / np.linalg.norm(inverse, axis=0)
    corner = np.asarray(window["origin"], dtype=float) + np.asarray(window["offset"], dtype=float)
    fractional = cartesian @ inverse
    homes = _home(fractional, corner)
    placed = placement(document, window, cartesian)
    symbols = [site["symbol"] for site in document["sites"]]
    atoms = []
    for site, image in enumerate(placed):
        at = fractional[site] + image
        beyond = float(np.max(np.maximum(np.maximum(corner - at, at - corner - 1), 0) * spacing))
        atoms.append({"site": site, "symbol": symbols[site], "image": image.tolist(),
                      "fractional": [round(float(value), 6) for value in at],
                      "moved": bool((image != homes[site]).any()), "beyond_A": round(beyond, 4)})
    cut = []
    for start, end, image in _bonds(document):
        reaches = placed[start] + np.asarray(image)
        if (reaches == placed[end]).all():
            continue
        apart = reaches - placed[end]
        cut.append({"sites": [start, end], "symbols": [symbols[start], symbols[end]],
                    "images": [placed[start].tolist(), placed[end].tolist()],
                    "faces": [f"{AXES[axis]}{'+' if apart[axis] > 0 else '-'}" for axis in range(3) if apart[axis]]})
    return {
        "box": {**{key: window[key] for key in ("origin", "offset", "tolerance")}, "corner": corner.tolist()},
        "frame": frame,
        "frames": len(frames),
        "atoms": atoms,
        "cut": cut,
        "summary": {"atoms": len(atoms), "moved": sum(atom["moved"] for atom in atoms), "cut": len(cut)},
    }


def _document(source: Any) -> dict[str, Any]:
    from .web import View

    if isinstance(source, View):
        return source.document
    return View(source).document


def box_cuts(source: Any, box: Any = None, *, frame: int = 0) -> dict[str, Any]:
    """Where a lattice box cuts a structure, without drawing it.

    ``source`` is what :class:`cavitas.View` takes (a structure, a list of frames)
    or a view. ``box`` is what ``View(box=...)`` takes: ``None`` for the stored
    cell, ``{"corner": (u, v, w)}`` (fractional), ``{"sites": [i, j]}`` (atom
    indices from 0, standing on the low faces), with ``"offset"`` (fraction of a
    cell) and ``"tolerance"`` (angstroms, default 1). ``frame`` picks one frame of
    a sequence.

    Returns a dict: ``box`` (the resolved box and its ``corner``); ``atoms``, one
    row per site with the lattice ``image`` it is drawn in, its ``fractional``
    position there, whether it was ``moved`` across a face (by the tolerance,
    or to stand with the rest of its guest molecule) and how far past one it stands (``beyond_A``); ``cut``, every drawn bond the box
    cuts, with both sites, their ``images`` and the ``faces`` it leaves by as
    seen from its first site (``"a+"`` past the high face along a); and
    ``summary`` counts. Every atom is drawn once, so ``atoms`` lists every site.
    """
    from .web import _Sites

    document = _document(source)
    window = resolved_window(window_from_box(box), _Sites(document["sites"]))
    return cuts_of(document, window, frame)


def plane_cuts(
    document: Mapping[str, Any], step: float = 0.01, frames: list[np.ndarray] | None = None
) -> dict[str, list[list[float]]]:
    """For each axis, how many drawn bonds a plane at each fractional position cuts, at the worst frame.

    ``frames`` is :func:`frame_coordinates` of the same document, so a caller
    that already decoded the run can pass it in and not decode it a second time.
    """
    inverse = np.asarray(document["lattice"]["inverse"], dtype=float)
    bonds = _bonds(document)
    grid = np.round(np.arange(0.0, 1.0, step), 6)
    counts = {axis: np.zeros(len(grid), dtype=int) for axis in AXES}
    if not bonds:
        return {axis: [[float(u), 0] for u in grid] for axis in AXES}
    starts = np.asarray([bond[0] for bond in bonds])
    ends = np.asarray([bond[1] for bond in bonds])
    hops = np.asarray([bond[2] for bond in bonds], dtype=float)
    for cartesian in frame_coordinates(document) if frames is None else frames:
        fractional = cartesian @ inverse
        for index, axis in enumerate(AXES):
            first = fractional[starts, index]
            second = fractional[ends, index] + hops[:, index]
            low, high = np.minimum(first, second), np.maximum(first, second)
            crossed = np.zeros(len(grid), dtype=float)
            for position, u in enumerate(grid):
                crossed[position] = (np.floor(high - u) - np.floor(low - u)).sum()
            counts[axis] = np.maximum(counts[axis], crossed.astype(int))
    return {axis: [[float(u), int(n)] for u, n in zip(grid, counts[axis])] for axis in AXES}


def _quiet_positions(curve: list[list[float]], keep: int = 4) -> list[float]:
    """The middles of the runs of positions that cut fewest bonds, fewest first: a face far from atoms."""
    counts = np.asarray([n for _, n in curve])
    positions = np.asarray([u for u, _ in curve])
    picked: list[tuple[int, float]] = []
    for level in sorted(set(counts.tolist())):
        mask = counts == level
        runs, start = [], None
        for index in range(len(mask) + 1):
            on = index < len(mask) and mask[index]
            if on and start is None:
                start = index
            if not on and start is not None:
                runs.append((start, index - 1))
                start = None
        # A run that wraps past 1 joins the one at 0.
        if len(runs) > 1 and runs[0][0] == 0 and runs[-1][1] == len(mask) - 1:
            first, last = runs.pop(0), runs.pop()
            runs.append((last[0], first[1] + len(mask)))
        for start, stop in sorted(runs, key=lambda run: run[0] - run[1]):
            middle = (start + stop) / 2 % len(mask)
            picked.append((level, float(np.interp(middle, np.arange(len(mask)), positions))))
            if len(picked) >= keep:
                return [position for _, position in picked]
    return [position for _, position in picked]


def quiet_box(source: Any, *, keep: Sequence[int] | None = None, clearance: float = 1.0,
              tolerance: float = 1.0, step: float = 0.01) -> dict[str, Any]:
    """The box that cuts fewest bonds, and the numbers it was chosen from.

    Each pair of opposite faces is one plane on its axis: ``planes`` counts, for
    every fractional position ``step`` apart, the drawn bonds a plane there
    cuts (the worst frame of a sequence). The quietest positions on each axis
    are combined into candidate corners, and each candidate is scored by the
    page's own rule, tolerance included (:func:`box_cuts`), at every frame; the
    box returned cuts fewest bonds, then keeps its atoms furthest from the
    faces. ``keep`` names atoms (indices from 0) that must stand at least
    ``clearance`` angstroms inside every face at every frame; when no candidate
    does that, ``ValueError`` says how close the best came.

    Returns ``box`` (``{"corner": ..., "tolerance": ...}``, ready for
    ``View(box=...)``), ``cut`` (bonds it cuts at its worst frame), ``frames``
    and ``planes``.
    """
    document = _document(source)
    frames = frame_coordinates(document)
    planes = plane_cuts(document, step, frames)
    candidates = [(a, b, c) for a in _quiet_positions(planes["a"]) for b in _quiet_positions(planes["b"])
                  for c in _quiet_positions(planes["c"])]
    inverse = np.asarray(document["lattice"]["inverse"], dtype=float)
    spacing = 1.0 / np.linalg.norm(inverse, axis=0)
    bonds = _bonds(document)
    best, best_score, closest = None, None, -np.inf
    for corner in candidates:
        window = {"origin": list(corner), "offset": [0.0, 0.0, 0.0], "tolerance": tolerance}
        worst_cut, margin = 0, np.inf
        for cartesian in frames:
            placed = placement(document, window, cartesian)
            worst_cut = max(worst_cut, sum(not (placed[s] + np.asarray(k) == placed[e]).all() for s, e, k in bonds))
            at = cartesian @ inverse + placed
            inner = np.minimum(at - np.asarray(corner), np.asarray(corner) + 1 - at) * spacing
            margin = min(margin, float(inner[list(keep)].min()) if keep else float(inner.min()))
        if keep:
            closest = max(closest, margin)
            if margin < clearance:
                continue
        score = (worst_cut, -margin, corner)
        if best_score is None or score < best_score:
            best, best_score = corner, score
    if best is None:
        raise ValueError(f"no candidate box keeps atoms {list(keep or [])} {clearance} A inside every face at every frame; "
                         f"the closest reached {closest:.2f} A. Lower clearance= or keep fewer atoms")
    return {"box": {"corner": [round(value, 6) for value in best], "tolerance": tolerance},
            "cut": int(best_score[0]), "frames": len(frames), "planes": planes}

