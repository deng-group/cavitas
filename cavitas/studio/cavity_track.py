"""A sequence's cavities followed through its frames, as the page draws them.

The cavities a scene opens with are one frame's: the reference frame, searched
once. When the framework moves, that is a fact about one image, and this is the
answer to asking for every image: each frame searched with the settings the
reference search ran at, the voids linked frame to frame by
:func:`cavitas.cavity.tracking.track`, and each guest placed in whichever
tracked cavity holds its centre of mass in each frame.

Every frame is searched independently. With the native frame API, Python threads pipeline the maps while
their f64 queries and walkers share bounded Rayon pools and frame collections. The resident app uses
two native cohorts on eight or more cores to keep Python graph/region work from serialising all frames.
Older or absent extensions retain the spawned process pool (hosted by a helper for plain scripts).
The answer is written into the scene document once it has been paid for.
"""

from __future__ import annotations

import multiprocessing
import os
import sys
import threading
import warnings
from collections import OrderedDict
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from functools import partial
from typing import Any, Callable, Mapping, Sequence

import numpy as np

from ..cavity.detection import Cavity
from ..cavity.engine.stopping import checkpoint
from .document_cavities import _search_document
from .document_regions import cavity_grouping, cavity_leads, region_grid
from ..cavity.tracking import CavityTrack, Sphere, TrackingPolicy, home, track
from .cavity_layer import boundary_images
from .structures import frame_coordinates
from ..site_arrays import site_symbols

_pool: Any = None
_starting = threading.Lock()

#: How many frames' spheres this process keeps. A frame is searched in a
#: worker, whose own table of finished searches the next track may never reach,
#: so the spheres that crossed back are kept here: a cell run again, a page
#: reloaded, or a band whose end images another band shares is searched once.
#: A frame's spheres are a few dozen floats and its region grid some 100 kB,
#: so 1024 frames is about 100 MB.
SPHERES_KEPT = 1024

_found: "OrderedDict[str, tuple[list[Sphere], Any, list[int | None], list[Sphere]]]" = OrderedDict()
_finding = threading.Lock()


def frame_searchers() -> Any:
    """The workers a track's frames are searched in, started once per session.

    The native frame API shares a bounded Rayon pool within each interpreter (two interpreters for the
    resident app on eight cores). Older extensions use one frame per spawned process. Spawning avoids
    copying a notebook kernel's thread locks mid-hold. A spawned
    worker imports the parent's ``__main__`` first, which in a kernel or under
    ``python -m`` is a guarded launcher and in a plain script is the whole
    script run again, so a script's processes live in a helper interpreter
    (:mod:`cavitas.studio.frame_pool`). Sized like the search queue, which is
    the process's one opinion about how many searches run at once.
    """
    global _pool
    with _starting:
        if _pool is None:
            from ..queries import searches
            from .frame_pool import FramePool, frame_worker

            from ..cavity.engine.native import FrameThreads, frame_threads_available

            main = sys.modules.get("__main__")
            script = getattr(getattr(main, "__spec__", None), "name", None) is None and hasattr(main, "__file__")
            if frame_threads_available():
                if not script and searches().limit >= 8:
                    from .frame_cohorts import FrameCohorts

                    _pool = FrameCohorts(searches().limit)
                else:
                    _pool = FrameThreads(searches().limit)
                return _pool
            _pool = (
                FramePool(searches().limit)
                if script
                else ProcessPoolExecutor(searches().limit, mp_context=multiprocessing.get_context("spawn"),
                                         initializer=frame_worker, initargs=(os.getpid(),))
            )
    return _pool


def search_frames(search: Callable[..., Any], structures: list[Any], guests: list[Any]) -> list[Any]:
    """``search`` over every frame in :func:`frame_searchers`, in frame order.

    A process pool whose workers could not start is replaced by threads for the
    rest of the session, with a warning saying so, and the frames are searched
    again on them.
    """
    global _pool
    pool = frame_searchers()
    try:
        return list(pool.map(search, structures, guests))
    except BrokenProcessPool as broken:
        warnings.warn(
            f"cavity tracking fell back to threads: its worker processes could not start ({broken})",
            RuntimeWarning,
            stacklevel=2,
        )
        with _starting:
            if _pool is pool:
                from ..queries import searches

                pool.shutdown(wait=False)
                _pool = ThreadPoolExecutor(searches().limit, thread_name_prefix="cavitas-frame")
        return search_frames(search, structures, guests)


def track_document(
    document: Mapping[str, Any],
    structure: Any,
    analysis: Any,
    search: Callable[..., Any],
    policy: TrackingPolicy = TrackingPolicy(),
    boundary_tolerance: float = 1.0,
    each: Callable[..., Any] = map,
    key: Callable[[Any, tuple[int, ...]], str | None] | None = None,
) -> dict[str, Any]:
    """The ``cavityTrack`` block for a scene whose frames carry a moving framework.

    ``analysis`` is the reference frame's own search, whose cavities keep their
    labels, and ``search`` is called as ``search(structure, guest_indices,
    guest=, min_radius=, min_separation=)`` for every other frame.
    ``boundary_tolerance`` is the one the scene repeats a marker across a face
    by, so a tracked marker is copied onto the faces its own cavity reaches.
    ``each`` maps ``search`` over the other frames; the viewer passes
    :func:`search_frames`, which needs ``search`` to pickle. ``key`` names a
    frame's search as ``key(structure, guest_indices)``, or ``None`` where it
    cannot; a named frame this process has already searched is not searched
    again.
    """
    frames = document.get("frames") or {}
    count = int(frames.get("count", 0))
    if count < 2:
        raise ValueError("a cavity track needs a sequence of at least two frames")
    reference = int(frames.get("reference", 0))
    lattice = np.asarray(document["lattice"]["matrix"], dtype=float)
    spheres = frame_spheres(document, structure, analysis, search, range(count), each, key)
    leads = [cavity for cavity, entry in zip(analysis, document.get("cavities", ())) if entry.get("lead", True)]
    own = document.get("cavityRegions") or {}
    lead_place = {cavity.label: index for index, cavity in enumerate(leads)}
    spheres[reference] = (_as_spheres(leads), own.get("grid"),
                          [lead_place.get(region["label"]) for region in own.get("regions", ())], _as_spheres(analysis))
    guests = tuple(int(site) for site in document.get("guestIndices", ()))
    cells = (document.get("frames") or {}).get("cells")
    followed = _followed(spheres, reference, count, own, leads, list(analysis), structure, guests, policy, cells)
    if followed is not None:
        result, regions = followed
        block = _as_block(result, document, structure.lattice, boundary_tolerance, site_symbols(structure))
        block["regions"] = regions
        return block
    result = track([spheres[index][0] for index in range(count)], lattice, reference,
                   [cavity.label for cavity in leads], policy, _region_shares(spheres))
    result = _born_by_symmetry(result, structure, leads, guests)
    block = _as_block(result, document, structure.lattice, boundary_tolerance, site_symbols(structure))
    block["regions"] = [_frame_regions(spheres[index], result.frames[index]) for index in range(count)]
    return block


def frame_spheres(
    document: Mapping[str, Any],
    structure: Any,
    analysis: Any,
    search: Callable[..., Any],
    indices: Any,
    each: Callable[..., Any] = map,
    key: Callable[[Any, tuple[int, ...]], str | None] | None = None,
) -> dict[int, tuple[list[Sphere], Any, list[int | None], list[Sphere]]]:
    """Each of ``indices``' frames (the reference frame left out) searched at the reference's settings: its cavities'
    largest spheres, its region grid and each region's sphere. A frame this process has searched is read back; every
    frame searched is kept, so a page can search a sequence a batch at a time and then link it in one go."""
    frames = document.get("frames") or {}
    reference = int(frames.get("reference", 0))
    guests = tuple(int(site) for site in document.get("guestIndices", ()))
    settings = analysis.settings
    others = [int(index) for index in indices if int(index) != reference and 0 <= int(index) < int(frames.get("count", 0))]
    probe = (_search_document(analysis) or {}).get("probeRadius", 0.3)
    # The reference frame's floor, stated: a frame searched with neither a guest nor a radius would have a guest
    # inferred from its molecules and a higher floor, and its cavities would not be the reference's.
    searched = partial(
        _spheres, search, probe=probe, guest=settings.guest,
        min_radius=settings.min_radius if settings.min_radius is not None or settings.guest else probe,
        min_separation=settings.min_separation,
    )
    structures = {index: _at_frame(structure, document, index) for index in others}
    names = {index: key(structures[index], guests) if key else None for index in others}
    with _finding:
        spheres = {index: _found[names[index]] for index in others if names[index] in _found}
    missing = [index for index in others if index not in spheres]
    spheres |= dict(zip(missing, each(searched, [structures[index] for index in missing], [guests] * len(missing))))
    with _finding:
        for index in others:
            if names[index] is not None:
                _found[names[index]] = spheres[index]
                _found.move_to_end(names[index])
        while len(_found) > SPHERES_KEPT:
            _found.popitem(last=False)
    return spheres


def frame_task(
    document: Mapping[str, Any],
    structure: Any,
    analysis: Any,
    search: Callable[..., Any],
    index: int,
    key: Callable[[Any, tuple[int, ...]], str | None] | None = None,
) -> tuple[Any, tuple[int, ...], str | None, Callable[..., Any]]:
    """One frame's search as :func:`frame_spheres` runs it: the frame's structure, the guests, the name its answer is
    kept by, and the callable a worker runs as ``searched(structure, guests)``."""
    guests = tuple(int(site) for site in document.get("guestIndices", ()))
    settings = analysis.settings
    probe = (_search_document(analysis) or {}).get("probeRadius", 0.3)
    searched = partial(
        _spheres, search, probe=probe, guest=settings.guest,
        min_radius=settings.min_radius if settings.min_radius is not None or settings.guest else probe,
        min_separation=settings.min_separation,
    )
    moved = _at_frame(structure, document, index)
    return moved, guests, key(moved, guests) if key else None, searched


def warm_worker() -> None:
    """Import what a frame's search needs, in a worker that has not searched yet."""
    from . import scene_search  # noqa: F401
    from ..cavity.engine.native import kernels

    kernels(1)


#: How far, in angstroms, a symmetry image of a cavity that opened may stand from a reference cavity to be named as
#: that cavity's kind.
SYMMETRY_REACH = 1.5


def _followed(
    spheres: Mapping[int, tuple[list[Sphere], Any, list[int | None], list[Sphere]]],
    reference: int,
    count: int,
    own: Mapping[str, Any],
    leads: Sequence[Any],
    every: Sequence[Any],
    structure: Any,
    guests: tuple[int, ...],
    policy: TrackingPolicy,
    cells: Sequence[Any] | None = None,
) -> tuple[CavityTrack, list[dict[str, Any] | None]] | None:
    """Every frame's cavities named, or None where a frame has no region grid; a frame's grid of another size is read
    at the reference grid's points.

    A cavity's name, colour and symmetry family are one property, kept while the cavity lasts; only a split, a merge,
    an opening or a closing that lasts ``policy.event_frames`` frames ends a cavity. In time order:

    1. Regions continue regions of the frame before one to one, paired so the shared volume is the most in total
       among pairs sharing at least ``policy.link_overlap`` of the smaller; a region left unpaired continues a cavity
       that ended within ``event_frames`` frames and shares that much with it, else one of the frame before's regions
       left unpaired whose centre is within ``policy.link_reach`` of its own across cell faces (the nearest of them),
       else it starts anew.
    2. A piece split off a cavity that does not last ``event_frames`` frames is still that cavity.
    3. A piece split off that lasts, or a cavity ending into another for good, is an event: from that frame the
       cavities on both sides of it are new.
    4. A cavity standing in the reference frame is named as the reference names it; every other is named in the
       family a symmetry operation of the reference maps it into (:func:`cavitas.cavity.families.symmetry_of`), next
       number up, else its parent's family, else a new family.

    A cavity's mark (and label) stays where it stood on the frame before, walking out from the reference, while that
    point is still in its region, sized as the frame's nearest sphere; when the region leaves it, it moves to the
    region's point nearest to where it stood, so it moves only as far as the region did. Where the run's cell changes (``cells``, one matrix a frame), where it
    stood is the same point of the cell, carried with it.
    """
    from scipy.optimize import linear_sum_assignment

    from ..cavity.families import symmetry_of
    from ..cavity.tracking import TrackedCavity
    from .codec_blocks import _values

    def numbers(frame: int) -> Any:
        grid = spheres[frame][1]
        return None if grid is None else _values(grid, tuple(grid["shape"])).reshape(grid["grid"]).astype(np.int64)

    def resampled(grid: Any, shape: tuple[int, ...]) -> Any:
        """``grid`` read at the points of a grid of ``shape`` over the same cell, nearest point first: a run whose cell
        changes draws each frame's regions on a grid of its own size, and regions are compared in the cell's own
        coordinates."""
        if grid is None or grid.shape == shape:
            return grid
        axes = []
        for size, length in zip(shape, grid.shape):
            axes.append(np.minimum(((np.arange(size) + 0.5) * length / size).astype(int), length - 1))
        return grid[np.ix_(*axes)]

    grids = {index: numbers(index) for index in range(count)}
    regions_drawn = {index: 0 if grid is None else int(grid.max()) for index, grid in grids.items()}
    first = grids[reference]
    names = [region["label"] for region in own.get("regions", ())]
    if first is None or not names or any(grid is None for grid in grids.values()):
        return None
    for index in grids:
        grids[index] = resampled(grids[index], first.shape)
    window = max(1, int(policy.event_frames))
    matrix = np.asarray(structure.lattice.matrix, dtype=float)
    inverse = np.linalg.inv(matrix)
    shape = np.array(first.shape)

    def centres(grid: Any) -> dict[int, Any]:
        """Each region's centre, in fractional coordinates, as the circular mean of its points along each axis."""
        points = np.nonzero(grid)
        values = grid[points]
        angles = np.stack(points, axis=1) / shape * 2 * np.pi
        found = {}
        for value in np.unique(values):
            mine = angles[values == value]
            found[int(value)] = (np.arctan2(np.sin(mine).mean(axis=0), np.cos(mine).mean(axis=0)) / (2 * np.pi)) % 1.0
        return found

    def apart(first: Any, second: Any) -> float:
        offset = (second - first + 0.5) % 1.0 - 0.5
        return float(np.linalg.norm(offset @ matrix))

    def shares(earlier: Any, later: Any) -> Any:
        """Per region of ``later`` (rows) and of ``earlier`` (columns), the share of the smaller they have in common."""
        theirs, ours = int(earlier.max()), int(later.max())
        joint = np.bincount((later * (theirs + 1) + earlier).ravel(),
                            minlength=(ours + 1) * (theirs + 1)).reshape(ours + 1, theirs + 1).astype(float)
        smaller = np.minimum(joint.sum(axis=1)[:, None], joint.sum(axis=0)[None, :])
        share = joint / np.maximum(1.0, smaller)
        share[0, :] = share[:, 0] = 0.0
        return share

    # 1. Tracks: per frame, per region, its track; each track's frames and how it began.
    track_of: list[dict[int, int]] = []
    frames_of: dict[int, list[int]] = {}
    began: dict[int, tuple[str, list[int]]] = {}
    last_region: dict[int, tuple[int, int]] = {}

    def start(frame: int, how: str, parents: list[int]) -> int:
        number = len(began)
        began[number] = (how, parents)
        frames_of[number] = []
        return number

    centred: list[Any] = []
    for frame in range(count):
        checkpoint()
        grid = grids[frame]
        present = [int(value) for value in np.unique(grid) if value]
        here: dict[int, int] = {}
        if frame == 0:
            for value in present:
                here[value] = start(frame, "first", [])
        else:
            share = shares(grids[frame - 1], grid)
            before = track_of[frame - 1]
            # One continuation each way, chosen together: the pairing of this frame's regions with the last's that
            # shares the most in total, among pairs sharing at least the link overlap.
            rows, columns = linear_sum_assignment(-share)
            continued = {int(j): int(i) for j, i in zip(rows, columns)
                         if j and i and share[j, i] >= policy.link_overlap and int(i) in before}
            for value in present:
                if value in continued:
                    here[value] = before[continued[value]]
                    continue
                parents = sorted({before[i] for i in np.flatnonzero(share[value] >= policy.link_overlap) if i in before})
                revived = None
                for ended, (last, region) in sorted(last_region.items(), key=lambda item: -item[1][0]):
                    if frame - window <= last < frame - 1 and ended not in here.values():
                        if shares(grids[last], grid)[value, region] >= policy.link_overlap:
                            revived = ended
                            break
                if revived is None and not parents:
                    left = [int(i) for i in before if int(i) not in continued.values() and before[int(i)] not in here.values()]
                    if left:
                        if not centred or centred[0] != frame:
                            centred[:] = [frame, centres(grids[frame - 1]), centres(grid)]
                        near = []
                        for region in left:
                            distance = apart(centred[1][region], centred[2][value])
                            if distance <= policy.link_reach:
                                near.append((distance, region))
                        if near:
                            revived = before[min(near)[1]]
                here[value] = revived if revived is not None else start(
                    frame, "merged" if len(parents) > 1 else "split" if parents else "born", parents)
        for value, number in here.items():
            frames_of[number].append(frame)
            last_region[number] = (frame, value)
        track_of.append(here)

    # 2. A split-off piece that does not last is the cavity it was split from.
    owner = {number: number for number in began}

    def root(number: int) -> int:
        while owner[number] != number:
            number = owner[number]
        return number

    for number, (how, parents) in began.items():
        if how == "split" and len(frames_of[number]) < window and reference not in frames_of[number] and parents:
            owner[number] = parents[0]

    # 3. Events that last cut the cavities they touch: per track, the frames a new cavity begins at.
    cuts: dict[int, set[int]] = {}
    merged_in: dict[tuple[int, int], list[int]] = {}
    for number, (how, parents) in began.items():
        if root(number) != number or how not in ("split", "merged"):
            continue
        at = frames_of[number][0]
        for parent in parents:
            cuts.setdefault(root(parent), set()).add(at)
    for number, frames in frames_of.items():
        end = frames[-1]
        # A track whose last frame is not the sequence's has ended for good: one that came back within the window
        # was continued (step 1) and is still running.
        if root(number) != number or end + 1 >= count:
            continue
        share = shares(grids[end], grids[end + 1])
        region = last_region_at(track_of, end, number)
        if region is None:
            continue
        for value in np.flatnonzero(share[:, region] >= policy.link_overlap):
            into = track_of[end + 1].get(int(value))
            if into is not None and root(into) != number:
                cuts.setdefault(root(into), set()).add(end + 1)
                merged_in.setdefault((root(into), end + 1), []).append(number)

    def identity(frame: int, number: int) -> tuple[int, int]:
        top = root(number)
        return top, sum(1 for at in cuts.get(top, ()) if at <= frame)

    # 4. Names.
    taken = {cavity.label for cavity in every}
    symmetry: list[Any] = []

    def family(label: str) -> str:
        return label.rstrip("0123456789")

    def kind(center: Sequence[float]) -> str | None:
        if not symmetry:
            symmetry.append(symmetry_of(structure, guests)[0])
        rotations = np.asarray([rotation for rotation, _ in symmetry[0]], dtype=float)
        translations = np.asarray([translation for _, translation in symmetry[0]], dtype=float)
        images = np.einsum("oij,j->oi", rotations, np.asarray(center) @ inverse) + translations
        positions = np.asarray([cavity.fractional_coords for cavity in every], dtype=float)
        offset = images[:, None, :] - positions[None, :, :]
        offset -= np.round(offset)
        distance = np.linalg.norm(offset @ matrix, axis=2).min(axis=0)
        nearest = int(np.argmin(distance))
        return every[nearest].label if distance[nearest] <= SYMMETRY_REACH else None

    def cell_of(frame: int) -> Any:
        return matrix if cells is None else np.asarray(cells[frame], dtype=float)

    def voxel(center: Sequence[float], frame: int) -> tuple[int, ...]:
        fractional = np.asarray(center) @ np.linalg.inv(cell_of(frame))
        return tuple((np.floor(np.mod(fractional, 1.0) * shape).astype(int) % shape).tolist())

    def standing_in(grid: Any, values: Sequence[int], near: Sequence[float], frame: int) -> tuple[float, float, float]:
        cell = cell_of(frame)
        points = (np.argwhere(np.isin(grid, values)) + 0.5) / shape
        offset = points - np.asarray(near) @ np.linalg.inv(cell)
        offset -= np.round(offset)
        return tuple(map(float, points[int(np.argmin(np.linalg.norm(offset @ cell, axis=1)))] @ cell))

    regions_of: list[dict[tuple[int, int], list[int]]] = []
    for frame in range(count):
        grouped: dict[tuple[int, int], list[int]] = {}
        for value, number in track_of[frame].items():
            grouped.setdefault(identity(frame, number), []).append(value)
        regions_of.append(grouped)
    label_of: dict[tuple[int, int], str] = {}
    sizes_at = np.bincount(first.ravel())
    for key, values in regions_of[reference].items():
        largest = max(values, key=lambda value: sizes_at[value])
        if largest - 1 < len(names):
            label_of[key] = names[largest - 1]
    parent_of: dict[tuple[int, int], list[tuple[int, int]]] = {}
    like_of: dict[tuple[int, int], str | None] = {}
    order = sorted(range(count), key=lambda frame: (abs(frame - reference), frame))
    marker_of = {cavity.label: Sphere(tuple(map(float, cavity.cartesian_coords)), float(cavity.free_radius))
                 for cavity in leads}
    for frame in order:
        for key, values in regions_of[frame].items():
            if key in label_of:
                continue
            top, part = key
            if part:
                at = min(frame for frame in cuts[top] if identity(frame, top) == key)
                parents = [(top, part - 1)] + [identity(frames_of[p][-1], p) for p in merged_in.get((top, at), ())]
            else:
                parents = [identity(frames_of[p][0] - 1, p) for p in began[top][1] if frames_of[p]]
            parent_of[key] = parents
            inside = [s for s in spheres[frame][3] if int(grids[frame][voxel(s.center, frame)]) in values]
            center = (max(inside, key=lambda s: s.radius).center if inside
                      else standing_in(grids[frame], values, (0.0, 0.0, 0.0), frame))
            like = kind(center)
            parent_names = [label_of[p] for p in parents if p in label_of]
            letters = (family(like) if like else family(parent_names[0]) if parent_names
                       else _next_family({family(label) for label in taken}))
            used = [int(label[len(letters):]) for label in taken
                    if family(label) == letters and label[len(letters):].isdigit()]
            label_of[key] = f"{letters}{max(used, default=0) + 1}"
            taken.add(label_of[key])
            like_of[key] = like

    # 5. Marks, walking out from the reference so a mark stays where it stood.
    frames: list[Any] = [None] * count
    regions: list[Any] = [None] * count
    for direction in (range(reference, count), range(reference, -1, -1)):
        standing: dict[str, Sphere] = dict(marker_of)
        last = reference
        for frame in direction:
            grid = grids[frame]
            cell = cell_of(frame)
            if cells is not None and frame != last:
                carried = np.linalg.inv(cell_of(last)) @ cell
                for label, held in list(standing.items()):
                    standing[label] = Sphere(tuple(map(float, np.asarray(held.center) @ carried)), held.radius)
            last = frame
            tracked = []
            for key, values in regions_of[frame].items():
                label = label_of[key]
                inside = [s for s in spheres[frame][3] if int(grid[voxel(s.center, frame)]) in values]
                held = standing.get(label)
                if frame == reference and label in marker_of:
                    sphere = marker_of[label]
                elif held is not None and int(grid[voxel(held.center, frame)]) in values:
                    nearest = min(inside, key=lambda s: _apart(s.center, held.center, cell), default=held)
                    sphere = Sphere(held.center, nearest.radius)
                elif held is not None:
                    # The region moved off the mark: the mark moves only as far as the region did, to its nearest
                    # point still in the region, and not to a sphere elsewhere in it. In a channel the nearest sphere
                    # could be a pocket further along, and the mark hopped 4 to 10 A in one frame (user, 2026-11-06:
                    # "cavity jumps instead of smooth").
                    nearest = min(inside, key=lambda s: _apart(s.center, held.center, cell), default=held)
                    sphere = Sphere(standing_in(grid, values, held.center, frame), nearest.radius)
                elif inside:
                    sphere = max(inside, key=lambda s: s.radius)
                else:
                    sphere = Sphere(standing_in(grid, values, held.center if held is not None else (0.0, 0.0, 0.0), frame),
                                    held.radius if held is not None else 0.5)
                top, part = key
                opening = frame == frames_of[top][0] if part == 0 else frame == min(at for at in cuts[top]
                                                                                     if identity(at, top) == key)
                how = began[top][0] if part == 0 else "split"
                if opening and how in ("split", "merged", "born") and key not in regions_of[reference]:
                    event = how if part == 0 else "merged" if len(parent_of.get(key, ())) > 1 else "split"
                    source = tuple(label_of[p] for p in parent_of.get(key, ()) if p in label_of) or (
                        (like_of[key],) if like_of.get(key) else ())
                else:
                    event, source = "carried", ()
                tracked.append(TrackedCavity(label, tuple(map(float, sphere.center)), float(sphere.radius), event,
                                             source))
                standing[label] = Sphere(tuple(map(float, sphere.center)), float(sphere.radius))
            frames[frame] = tuple(tracked)
            names_here = {value: label_of[key] for key, values in regions_of[frame].items() for value in values}
            regions[frame] = {"grid": spheres[frame][1] if frame != reference else own["grid"],
                              "labels": [names_here.get(value) for value in range(1, regions_drawn[frame] + 1)]}
    return CavityTrack(tuple(frames), reference, policy), regions


def last_region_at(track_of: Sequence[Mapping[int, int]], frame: int, number: int) -> int | None:
    """The region track ``number`` holds on ``frame``."""
    return next((value for value, held in track_of[frame].items() if held == number), None)


def _apart(first: Sequence[float], second: Sequence[float], matrix: np.ndarray) -> float:
    """The minimum-image distance between two Cartesian points."""
    offset = (np.asarray(first) - np.asarray(second)) @ np.linalg.inv(matrix)
    offset -= np.round(offset)
    return float(np.linalg.norm(offset @ matrix))


def _next_family(families: set[str]) -> str:
    """The first family letter after every one in use: A ... Z, AA, AB ..."""
    from ..cavity.families import _family_name

    place = 0
    while _family_name(place) in families:
        place += 1
    return _family_name(place)


def _born_by_symmetry(result: CavityTrack, structure: Any, leads: Sequence[Any], guests: tuple[int, ...]) -> CavityTrack:
    """The track with every cavity that opened on a frame given, as where it came from, the reference cavity one of
    the framework's (approximate) symmetry operations puts it on, so it is drawn as that cavity's kind."""
    from dataclasses import replace

    from ..cavity.families import symmetry_of

    if not leads or not any(cavity.event == "born" for frame in result.frames for cavity in frame):
        return result
    matrix = np.asarray(structure.lattice.matrix, dtype=float)
    inverse = np.linalg.inv(matrix)
    operations = symmetry_of(structure, guests)
    rotations = np.asarray([rotation for rotation, _ in operations], dtype=float)
    translations = np.asarray([translation for _, translation in operations], dtype=float)
    reference = np.asarray([cavity.fractional_coords for cavity in leads], dtype=float)

    def kind(cavity: Any) -> Any:
        if cavity.event != "born" or cavity.source:
            return cavity
        images = np.einsum("oij,j->oi", rotations, np.asarray(cavity.center) @ inverse) + translations
        offset = images[:, None, :] - reference[None, :, :]
        offset -= np.round(offset)
        distance = np.linalg.norm(offset @ matrix, axis=2).min(axis=0)
        nearest = int(np.argmin(distance))
        return replace(cavity, source=(leads[nearest].label,)) if distance[nearest] <= SYMMETRY_REACH else cavity

    return replace(result, frames=tuple(tuple(kind(cavity) for cavity in frame) for frame in result.frames))


def _region_shares(spheres: Mapping[int, tuple[list[Sphere], Any, list[int | None], list[Sphere]]]) -> Callable[[int, int], Any]:
    """How much two frames' cavities share, read off their region grids: the share of the smaller region the two
    have in common, by the cavities' order in each frame; NaN for a cavity with no region. A sphere at a low accuracy
    stands anywhere along a flat channel, so it can miss the next frame's sphere of the same cavity; the region cannot."""
    from .codec_blocks import _values

    decoded: dict[int, Any] = {}

    def numbers(frame: int) -> Any:
        if frame not in decoded:
            grid = spheres[frame][1]
            decoded[frame] = None if grid is None else _values(grid, tuple(grid["shape"])).reshape(grid["grid"])
        return decoded[frame]

    def shares(before: int, after: int) -> Any:
        first, second = numbers(before), numbers(after)
        if first is None or second is None or first.shape != second.shape:
            return None
        leads_first, leads_second = spheres[before][2], spheres[after][2]
        top_first, top_second = int(first.max()), int(second.max())
        joint = np.bincount(first.ravel().astype(np.int64) * (top_second + 1) + second.ravel(),
                            minlength=(top_first + 1) * (top_second + 1)).reshape(top_first + 1, top_second + 1)
        sizes_first, sizes_second = joint.sum(axis=1), joint.sum(axis=0)
        measured = np.full((len(spheres[before][0]), len(spheres[after][0])), np.nan)
        for r, i in enumerate(leads_first[:top_first], start=1):
            for s, j in enumerate(leads_second[:top_second], start=1):
                if i is not None and j is not None:
                    measured[i, j] = joint[r, s] / max(1, min(sizes_first[r], sizes_second[s]))
        return measured

    return shares


def _frame_regions(found: tuple[list[Sphere], Any, list[int | None], list[Sphere]], tracked: Sequence[Any]) -> dict[str, Any] | None:
    """One frame's region grid, with each region named by the label the track gave its largest sphere."""
    _spheres_found, grid, leads, _every = found
    if grid is None:
        return None
    return {"grid": grid, "labels": [tracked[lead].label if lead is not None and lead < len(tracked) else None
                                     for lead in leads]}


def _spheres(search: Callable[..., Any], structure: Any, guests: tuple[int, ...], probe: float = 0.3,
             **settings: Any) -> tuple[list[Sphere], Any, list[int | None], list[Sphere]]:
    """One frame's search, reduced in the worker to what crosses back: the largest sphere of each of its cavities, its
    region grid, for each region the index of its largest sphere among those, and every sphere it found."""
    found = search(structure, guests, **settings)
    cavities = list(found)
    groups, regions, reason = cavity_grouping(structure, found, guests, probe, getattr(found, "settings", None))
    _groups, leading = cavity_leads(cavities, groups)
    leads = [cavity for cavity, lead in zip(cavities, leading) if lead]
    grid, records, _reason = region_grid(cavities, regions, reason)
    place = {cavity.label: index for index, cavity in enumerate(leads)}
    return _as_spheres(leads), grid, [place.get(record["label"]) for record in records], _as_spheres(cavities)


def _as_spheres(cavities: Any) -> list[Sphere]:
    return [Sphere(tuple(map(float, cavity.cartesian_coords)), float(cavity.free_radius)) for cavity in cavities]


def _cell_at(document: Mapping[str, Any], index: int) -> Any:
    """Frame ``index``'s lattice matrix where the run's cell changes (``frames.cells``), else None."""
    cells = (document.get("frames") or {}).get("cells")
    return None if not cells else np.asarray(cells[index], dtype=float)


def _at_frame(structure: Any, document: Mapping[str, Any], index: int) -> Any:
    """The scene's structure with one frame's coordinates, every site kept, in that frame's own cell."""
    moved = structure.copy()
    cell = _cell_at(document, index)
    if cell is not None:
        from pymatgen.core import Lattice

        moved.lattice = Lattice(cell)
    for site, position in enumerate(frame_coordinates(document, index)):
        moved.translate_sites([site], position - moved[site].coords, frac_coords=False, to_unit_cell=True)
    return moved


def _marker(cavity: Any, lattice: Any, tolerance: float) -> dict[str, Any]:
    fractional = lattice.get_fractional_coords(np.asarray(cavity.center, dtype=float)) % 1.0
    solved = Cavity(tuple(fractional), tuple(lattice.get_cartesian_coords(fractional)), cavity.radius, 0, cavity.label)
    return {
        "label": cavity.label,
        "cartesian": [round(float(value), 4) for value in solved.cartesian_coords],
        "fractional": [round(float(value), 6) for value in fractional],
        "radius": round(cavity.radius, 4),
        "boundaryImages": [list(map(int, image)) for image, _ in boundary_images(lattice, solved, tolerance)],
        "event": cavity.event,
        "source": list(cavity.source),
    }


def _as_block(result: CavityTrack, document: Mapping[str, Any], cell: Any, tolerance: float,
              symbols: Sequence[str] = ()) -> dict[str, Any]:
    lattice = np.asarray(cell.matrix, dtype=float)
    homes: dict[str, list[str | None]] = {}
    for guest in document.get("guests", ()):
        sites = list(guest["sites"])
        weights = guest.get("masses") or None
        homes[guest["label"]] = [
            home(np.average(frame_coordinates(document, index)[sites], axis=0, weights=weights), cavities, lattice)
            for index, cavities in enumerate(result.frames)
        ]
    colors = _family_colors(document, result, symbols)
    return {
        "reference": result.reference,
        "policy": {"linkOverlap": result.policy.link_overlap, "version": result.policy.version, "digest": result.policy.digest()},
        "labels": list(result.labels()),
        "frames": [[_marker(cavity, _frame_lattice(document, index, cell), tolerance) | {"color": colors[_family(cavity.label)]}
                    for cavity in cavities]
                   for index, cavities in enumerate(result.frames)],
        "homes": homes,
    }


def _frame_lattice(document: Mapping[str, Any], index: int, cell: Any) -> Any:
    """The lattice a frame's cavities are written in: its own where the run's cell changes, else the scene's."""
    own = _cell_at(document, index)
    if own is None:
        return cell
    from pymatgen.core import Lattice

    return Lattice(own)


def _family(label: str) -> str:
    return label.rstrip("0123456789").rstrip("abcdefghijklmnopqrstuvwxyz") or label


def _family_colors(document: Mapping[str, Any], result: CavityTrack, symbols: Sequence[str]) -> dict[str, str]:
    """Each family's colour: the reference cavities' own, and the palette's next ones for families that opened later."""
    from .palette import palette_for

    colors: dict[str, str] = {}
    for cavity in document.get("cavities", ()):
        colors.setdefault(_family(cavity["label"]), cavity["color"])
    palette = palette_for(symbols)
    for cavities in result.frames:
        for cavity in cavities:
            if _family(cavity.label) not in colors:
                colors[_family(cavity.label)] = palette[len(colors) % len(palette)]
    return colors
