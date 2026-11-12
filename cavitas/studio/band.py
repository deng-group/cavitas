"""A band as one still: the whole recipe in one call, and each step on its own.

A spline-fitted band is sampled far finer than a still can show: thirty-one
poses of one molecule laid on a page is a smear. So the poses drawn are the
ones a reader can tell apart, judged by how far the molecule has moved since
the last pose drawn -- and moving is two things. Its centre sliding ``shift``
angstroms reads as a second molecule; so does it turning ``turn`` degrees on
the spot. Either alone is enough, and they are never added, because a degree is
not an angstrom.

::

    cavitas.trace_band(source, "band.png", shift=1.2, turn=35, remember="settings.json")

is these steps, each of which can be called, looked at and changed alone::

    frames = cavitas.read_band(source)                    # directory or list -> FrameSet
    body = cavitas.band_body(frames)                      # the molecule that travels
    poses = cavitas.band_poses(frames, body, shift=1.2, turn=35)
    angles = cavitas.snap_camera((86.4, 1.4, 91.4))       # -> (90.0, 0.0, 90.0)
    cavitas.save_trace(frames, "band.png", movers=body, keep=poses[1:], layers=len(poses) - 1)

Every figure keyword (``axes``, ``light``, ``theme``, ``size``, ``margin``) and
every viewer setting passes straight through :func:`trace_band` to the still.
"""

from __future__ import annotations

import itertools
import json
from pathlib import Path
from typing import Any, NamedTuple, Sequence

import numpy as np

from .trace import MAX_SILHOUETTES, travelled
from .trajectory import FrameSet, build_trajectory

#: The images of a band, as a NEB run writes them: 00.cif, 01.cif, ...
IMAGE_PATTERN = "[0-9][0-9].cif"

#: What the recipe draws unless told otherwise: every pose at full strength and
#: outlined in paint order, looked at head-on, inside its cell.
RECIPE = {
    "ghost": 0.0,
    "outline": "frame",
    "camera_projection": "orthographic",
    "show_unit_cell": True,
}


class Traced(NamedTuple):
    path: Path
    poses: tuple[int, ...]


def read_band(source: Any, pattern: str = IMAGE_PATTERN, guests: Sequence[int] = ()) -> FrameSet:
    """A band's images as one sequence: a directory of ``NN.cif``, or any list of paths or structures.

    Read as one run in one atom order (``indexed``), so a framework that moves
    further between images than the matching distance -- a hot MD run sampled
    sparsely -- is not taken for unrelated structures; and walked across every
    step (:meth:`FrameSet.walked`), because a band's poses and its travel read
    each site as one atom from image to image. ``guests`` names the guest's
    sites, which :func:`band_body` then takes as the body; a named guest's close
    pairs with the framework are contacts, not bonds.
    """
    if isinstance(source, FrameSet):
        if guests:
            raise ValueError("guests= names the guest while the frames are read; these were read already, so name it there")
        return source.walked()
    if isinstance(source, (str, Path)) and Path(source).is_dir():
        images = sorted(Path(source).glob(pattern))
        if not images:
            raise ValueError(f"no {pattern} images under {source}; pass pattern= or a list of files")
        source = images
    from pymatgen.core import Structure

    items = [Structure.from_file(item) if isinstance(item, (str, Path)) else item for item in source]
    if len(items) < 2:
        raise ValueError(f"a band needs two images or more; {len(items)} given")
    return build_trajectory(items, indexed=True, guest_indices=tuple(guests) or None).walked()


def band_body(frames: FrameSet, share: float = 0.5) -> tuple[int, ...]:
    """The molecule the poses are judged on and stacked from.

    The guest, where the frames name one; else the whole molecule holding the
    atom that travels furthest; else every atom travelling at least ``share`` of
    that furthest. Measuring everything that moves instead averages a guest with
    the framework hydrogens breathing behind it, and a 5.7 angstrom walk then
    reads as 1.9.
    """
    travel = travelled(frames)
    furthest = int(np.argmax(travel))
    units = [tuple(unit) for unit in frames.rigid_units]
    guests = set(frames.guest_indices)
    if guests:
        moving = [unit for unit in units if set(unit) <= guests]
        best = max(moving, key=lambda unit: travel[list(unit)].max(), default=tuple(sorted(guests)))
        return tuple(sorted(best))
    holding = next((unit for unit in units if furthest in unit), None)
    if holding is not None:
        return tuple(sorted(holding))
    return tuple(int(site) for site in np.flatnonzero(travel >= share * travel[furthest]))


def turned(here: np.ndarray, there: np.ndarray) -> float:
    """How far a body turned between two poses, in degrees, by Kabsch.

    The fit already removes the free spin of a linear molecule. Unlike the
    playback fit it keeps every answer: a 4 degree turn is 4 degrees here, not
    "too small to animate".
    """
    from .correspondence import _kabsch, _quaternion

    rotation = _kabsch(here - here.mean(axis=0), there - there.mean(axis=0))
    return float(np.degrees(2.0 * np.arccos(np.clip(_quaternion(rotation)[0], -1.0, 1.0))))


def band_poses(frames: FrameSet, body: Sequence[int], shift: float = 1.2, turn: float = 35.0) -> tuple[int, ...]:
    """The frames whose body stands clear of the last one drawn, both ends included.

    A pose is drawn once its centre has moved ``shift`` angstroms or it has
    turned ``turn`` degrees since the last pose drawn. The last frame is always
    drawn; if it stands too close to the pose before it, it replaces that pose.
    """
    sites = list(body)
    points = frames.positions[:, sites, :]
    centres = points.mean(axis=1)

    def clear(here: int, there: int) -> bool:
        slid = float(np.linalg.norm(centres[there] - centres[here]))
        return slid >= shift or turned(points[here], points[there]) >= turn

    chosen = [0]
    for index in range(1, len(points)):
        if clear(chosen[-1], index):
            chosen.append(index)
    last = len(points) - 1
    if chosen[-1] != last:
        if len(chosen) > 1 and not clear(chosen[-1], last):
            chosen.pop()
        chosen.append(last)
    return tuple(chosen)


def _cube_rotations() -> list[np.ndarray]:
    rotations = []
    for order in itertools.permutations(range(3)):
        for signs in itertools.product((1, -1), repeat=3):
            matrix = np.zeros((3, 3))
            for row, (column, sign) in enumerate(zip(order, signs)):
                matrix[row, column] = sign
            if np.linalg.det(matrix) > 0:
                rotations.append(matrix)
    return rotations


def snap_camera(angles: Sequence[float]) -> tuple[float, float, float]:
    """The camera angles of the nearest look straight down an axis.

    A view dragged by hand comes out as ``(86.4, 1.4, 91.4)``, a crooked
    ``(90, 0, 90)``, and every band of a set would then be crooked by a
    different degree. The whole rotation is snapped to the nearest of the 24
    that look down an axis, rather than each angle rounded on its own, which
    goes wrong near a quarter turn about y.
    """
    from ..guest.geometry import euler_angles, rotation_from_angles

    rotation = rotation_from_angles(angles)
    nearest = max(_cube_rotations(), key=lambda cube: float(np.trace(rotation.T @ cube)))
    return tuple(float(round(value / 90.0) * 90.0) + 0.0 for value in euler_angles(nearest))


def remembered(store: str | Path, key: str, given: dict[str, Any]) -> dict[str, Any]:
    """One figure's settings from ``store``, with this call's on top, written back.

    The file's ``default`` entry applies to every figure it holds, the entry
    named ``key`` to this one, and what this call gives wins; the result is
    stored under ``key``, so the same call with nothing given draws the same
    picture again.
    """
    path = Path(store)
    stored = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    settings = {**stored.get("default", {}), **stored.get(key, {}), **given}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({**stored, key: settings}, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return settings


def trace_band(
    source: Any,
    path: str | Path,
    *,
    shift: float | None = None,
    turn: float | None = None,
    snap: bool = True,
    remember: str | Path | None = None,
    **figure: Any,
) -> Traced:
    """Draw a band as one still, at the poses a reader can tell apart.

    ``shift`` (angstroms, 1.2 by default) and ``turn`` (degrees, 35) are how far
    the molecule must slide or turn to be drawn again. ``snap`` squares the
    camera onto the nearest axis. ``remember`` is a JSON file that keeps each
    picture's settings under its file name, so a rerun with nothing given draws
    the same picture. Everything else is a figure keyword or a viewer setting,
    passed to :func:`cavitas.save_trace`.
    """
    from .trace import save_trace

    destination = Path(path)
    given = {name: value for name, value in {"shift": shift, "turn": turn, **figure}.items() if value is not None}
    settings = remembered(remember, destination.stem, given) if remember is not None else given
    options = {**RECIPE, **{name: value for name, value in settings.items() if name not in ("shift", "turn")}}
    if snap and "camera_angles" in options:
        options["camera_angles"] = snap_camera(options["camera_angles"])
        if remember is not None:
            remembered(remember, destination.stem, {**settings, "camera_angles": list(options["camera_angles"])})

    frames = read_band(source)
    body = band_body(frames)
    poses = band_poses(frames, body, settings.get("shift", 1.2), settings.get("turn", 35.0))
    layers = tuple(index for index in poses if index != frames.reference_index)
    if options["outline"] == "frame" and len(layers) + 1 > MAX_SILHOUETTES:
        raise ValueError(
            f"{len(poses)} poses stand clear of each other, and outline='frame' outlines at most "
            f"{MAX_SILHOUETTES}. Raise shift= or turn= to draw fewer, or pass outline='merged'"
        )
    print(f"{destination.name}: {len(poses)} of {len(frames)} frames drawn -- {', '.join(map(str, poses))}")
    written = save_trace(frames, destination, movers=body, keep=layers, layers=max(len(layers), 1), **options)
    return Traced(written, poses)
