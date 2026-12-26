"""The app's cavity commands: find a frame's cavities, and follow them through the run (``spec/engine/workers.md``).

The app draws scenes its own Rust reads and builds, with no Python behind its panes. The cavities are the one thing it
cannot find itself, so it runs this module in a Python of the machine's own (user, 2026-11-06: "I mean the search cavity
button u need to ahve", choosing the Mac's Python), as a feature's Python is run (:mod:`cavitas.feature_worker`), and hands it the
run's coordinates.

``search`` looks exactly as a notebook's Find cavities does (:func:`cavitas.studio.scene_search.search_cavities`), builds the
scene a notebook would draw (:func:`build_scene_document`), and answers only the fields the search decides, which the app
lays over the scene it already has. The process stays, with everything imported (user, 2026-11-06: "cavity feature should be
default imported in background in the app (thus alwaays hot loaded)").

``follow`` and ``link`` follow a run's cavities through its frames, as a notebook's session does (user, 2026-11-06: "in between md
playing frames, it uses spline to smoothly go through frames, with smart connection of different frame cavities"): the first
searches frames and keeps them, the second links them into the scene's ``cavityTrack``
(:func:`cavitas.studio.cavity_track.track_document`), or those kept so far for a preview. Each names the frame the cavities on
screen were found on, and the same settings, so the reference is that search and its cavities keep their names.
"""

from __future__ import annotations

import sys
import threading
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor, wait
from contextlib import contextmanager
from time import perf_counter
from typing import Any

from ..cavity.engine.stopping import stoppable
from ..feature import Cancelled, Job, Run, command

#: What a cavity search decides in a scene document; everything else the app's own reader already built.
FIELDS = ("cavities", "cavityRegions", "regionGrid", "search", "grouping")

#: Held while what this module keeps between requests is looked up and made, so two requests about one run make it once.
_keeping = threading.Lock()


@contextmanager
def _kept(job: Job) -> Iterator[None]:
    while not _keeping.acquire(timeout=0.1):
        job.check()
    try:
        yield
    finally:
        _keeping.release()


def _coordinates(run: Run) -> tuple[Any, ...]:
    return (run.id, run.snapshot, run.first, len(run.positions))


def _structure(run: Run, frame: int) -> Any:
    """Frame ``frame`` of the run. A crystal's file writes its sites in fractions of the cell, and a site on a symmetry
    element is there exactly; the last bit lost on the way through angstroms would move it off, so a structure on its own
    gets those fractions back."""
    import numpy as np
    from pymatgen.core import Lattice, Structure

    from ..site_arrays import ArrayStructure

    if frame not in run.frames:
        raise ValueError(f"frame {frame} is not among the frames given, {run.first} to {run.frames[-1]}")
    at = frame - run.first
    cell, positions = Lattice(run.cells[at]), np.array(run.positions[at])
    if len(run.frames) == 1:
        fractional = positions @ cell.inv_matrix
        written = np.round(fractional, 10)
        exact = np.abs(fractional - written) < 1e-13
        if exact.mean() > 0.5:
            return Structure(cell, run.symbols, np.where(exact, written, fractional))
    return ArrayStructure.of(cell, run.symbols, positions)


#: The last run's bond plan, by its coordinates: every pair of sites any of its frames bonds (`bond_plan`).
_plans: dict[tuple[Any, ...], tuple[tuple[int, int], ...] | None] = {}

#: How many site positions a bond plan reads; a longer run is read every few frames, as the app's context is.
PLAN_READS_AT_MOST = 20_000_000


def bond_plan(run: Run, job: Job) -> tuple[tuple[int, int], ...] | None:
    """Every pair of sites any frame of the run bonds, or None for a single structure.

    A run's frames perceived one by one bond a pair near its cutoff in one frame and not the next. md_N10's Cu-F
    bonds did so between almost every two frames, so a ZrF6 unit came loose as a molecule in some frames, was kept
    out of the host as a guest, and its place read as one large cavity (user, 2026-11-06: "because bonds seems to be
    broken we see a large cavity"). The run is bonded by one plan instead, read from all its frames at once, as the
    app draws it (`rust/cavitas-scene/src/run_context.rs`, `run_topology`).
    """
    key = _coordinates(run)
    if key in _plans:
        return _plans[key]
    from ..topology import _bonded_images

    plan = None
    if len(run.frames) > 1:
        stride = max(1, -(-len(run.frames) * len(run.symbols) // PLAN_READS_AT_MOST))
        pairs = set()
        for frame in run.frames[::stride]:
            job.check()
            for first, second, _image in _bonded_images(_structure(run, frame)):
                if first != second:
                    pairs.add((min(first, second), max(first, second)))
        plan = tuple(sorted(pairs))
    _plans.clear()
    _plans[key] = plan
    return plan


def planned_bonds(structure: Any, plan: tuple[tuple[int, int], ...]) -> list[tuple[int, int, tuple[int, int, int]]]:
    """The plan's pairs in this frame, each across the image nearest in the frame's own cell."""
    import numpy as np

    fractional = structure.frac_coords
    return [(first, second, tuple(int(value) for value in np.round(fractional[first] - fractional[second])))
            for first, second in plan]


def search_planned(plan: tuple[tuple[int, int], ...] | None, structure: Any, guest_indices: Any = (),
                   **options: Any) -> Any:
    """:func:`cavitas.studio.scene_search.search_cavities` with the run's bond plan, in a frame worker as here."""
    from .scene_search import search_cavities

    bonds = None if plan is None else planned_bonds(structure, plan)
    return search_cavities(structure, guest_indices, bonds=bonds, **options)


def _settings(min_radius: float | None, min_separation: float | None, accuracy: str | None) -> dict[str, Any]:
    return {
        "min_radius": min_radius,
        "min_separation": min_separation,
        "accuracy": accuracy if accuracy in ("low", "medium", "exact") else "low",
    }


#: The last Find cavities: its structure and analysis, by the run's coordinates, frame and settings, so the run that
#: follows it starts from that search instead of running it again.
_searched: dict[tuple[Any, ...], tuple[Any, Any]] = {}


def _search_name(run: Run, frame: int, settings: dict[str, Any]) -> tuple[Any, ...]:
    return (*_coordinates(run), int(frame), *settings.values())


@command
def search(run: Run, job: Job, frame: int = 0, member: int | None = None, min_radius: float | None = None,
           min_separation: float | None = None, accuracy: str | None = "low", opening: bool = False) -> dict[str, Any]:
    """The cavity fields of frame ``frame``'s scene, and what each stage cost in milliseconds; the run's other frames are
    then searched in the background."""
    from .document import build_scene_document

    settings = _settings(min_radius, min_separation, accuracy)
    ms: dict[str, float] = {}
    began = perf_counter()
    structure = _structure(run, frame)
    with _kept(job):
        plan = bond_plan(run, job)
    ms["read"] = (perf_counter() - began) * 1000
    job.progress(1, 3)
    began = perf_counter()
    with stoppable(job.check):
        analysis = search_planned(plan, structure, **settings)
    ms["search"] = (perf_counter() - began) * 1000
    job.progress(2, 3)
    with _kept(job):
        _searched.clear()
        _searched[_search_name(run, frame, settings)] = (structure, analysis)
    began = perf_counter()
    with stoppable(job.check):
        document = build_scene_document(structure, cavities=analysis,
                                        bonds=None if plan is None else planned_bonds(structure, plan))
    ms["scene"] = (perf_counter() - began) * 1000
    job.progress(3, 3)
    fields = {key: document[key] for key in FIELDS if key in document}
    if len(run.frames) > 1:
        threading.Thread(target=_start_following, args=(run, frame, settings), name="cavitas-follow", daemon=True).start()
    return {
        "values": {
            "fields": fields,
            "ms": ms,
        },
    }


class Followed:
    """One run's frames, as a scene with its frames, searched on the frame its cavities on screen were found on.

    Every other frame is searched in the background as soon as the run is made, all of them at once in the session's
    frame workers (concurrent pipelines sharing native pools, or one-frame processes for older extensions),
    in frame order (user, 2026-11-06:
    "for a list of frames the search is always parallel in background and it must be fast"). A step of following only
    waits for the frames it names.
    """

    def __init__(self, run: Run, frame: int, settings: dict[str, Any], job: Job) -> None:
        import base64

        import numpy as np

        from .document import build_scene_document

        held = _searched.get(_search_name(run, frame, settings))
        self.structure = held[0] if held else _structure(run, frame)
        self.plan = bond_plan(run, job)
        self.analysis = held[1] if held else search_planned(self.plan, self.structure, **settings)
        reference = frame - run.first
        changing = not np.allclose(run.cells, run.cells[reference], atol=1e-6)
        positions = np.asarray(run.positions, dtype=np.float32)
        bonds = None if self.plan is None else planned_bonds(self.structure, self.plan)
        self.document = build_scene_document(self.structure, cavities=self.analysis, bonds=bonds)
        self.document["frames"] = {
            "count": len(run.positions),
            "sites": len(run.symbols),
            "reference": reference,
            "positions": base64.b64encode(positions.tobytes()).decode("ascii"),
        }
        if changing:
            self.document["frames"]["cells"] = run.cells.tolist()
        self.pending: dict[int, Any] = {}
        self.stopped = Job()
        self.start(job)

    def _unless_stopped(self, searched: Any, structure: Any, guests: Any) -> Any:
        with stoppable(self.stopped.check):
            return searched(structure, guests)

    def start(self, job: Job) -> None:
        """Start concurrent frame pipelines and return; native frames share bounded pools via frame_searchers."""
        from .cavity_track import _found, _finding, frame_searchers, frame_task

        pool = frame_searchers()
        if not hasattr(pool, "submit"):
            return  # a script's helper pool answers whole maps only: the frames are searched when asked for
        count = int(self.document["frames"]["count"])
        reference = int(self.document["frames"]["reference"])
        tasks = []
        # In frame order, the order the page asks for them in, so its progress moves as the workers finish.
        for index in (index for index in range(count) if index != reference):
            job.check()
            structure, guests, name, searched = frame_task(self.document, self.structure, self.analysis, self.search(),
                                                           index, self.key)
            with _finding:
                if name is not None and name in _found:
                    continue
            tasks.append((index, name, searched, structure, guests))
        futures = (pool.submit_many((searched, (structure, guests)) for _, _, searched, structure, guests in tasks)
                   if hasattr(pool, "submit_many") else
                   [pool.submit(self._unless_stopped, searched, structure, guests) if isinstance(pool, ThreadPoolExecutor)
                    else pool.submit(searched, structure, guests) for _, _, searched, structure, guests in tasks])
        for (index, name, *_), future in zip(tasks, futures):
            self.pending[index] = (name, future)

    def collect(self, indices: Any, job: Job) -> None:
        """Wait for these frames' searches and keep them where :func:`frame_spheres` reads them back; a worker that
        failed leaves its frame to be searched again when it is asked for."""
        from .cavity_track import SPHERES_KEPT, _found, _finding

        for done, index in enumerate(indices, 1):
            job.progress(done - 1, len(indices))
            name, future = self.pending.get(int(index), (None, None))
            if future is None:
                continue
            while not wait([future], timeout=0.1).done:
                job.check()
            self.pending.pop(int(index), None)
            try:
                spheres = future.result()
            except (Exception, Cancelled):  # noqa: BLE001 - searched again by frame_spheres, which falls back to threads
                continue
            if name is None:
                continue
            with _finding:
                _found[name] = spheres
                _found.move_to_end(name)
                while len(_found) > SPHERES_KEPT:
                    _found.popitem(last=False)

    def stop(self) -> None:
        self.stopped.cancel()
        for _name, future in list(self.pending.values()):
            future.cancel()
        self.pending.clear()

    def search(self) -> Any:
        from functools import partial

        settings = self.analysis.settings
        return partial(search_planned, self.plan, pressed=False, accuracy=settings.accuracy, narrowing=settings.narrowing,
                       region_probe=settings.region_probe, radii=settings.radii)

    def key(self, structure: Any, guests: tuple[int, ...]) -> str | None:
        from .scene_search import _search_key

        settings = self.analysis.settings
        return _search_key(structure, guests, settings.guest, None, self.plan, settings.min_radius, settings.min_separation,
                           settings.accuracy, (settings.narrowing, settings.region_probe, settings.radii))


#: The run being followed, by its coordinates, the reference frame and the search's settings.
_followed: dict[tuple[Any, ...], Followed] = {}


def _stop_following() -> None:
    for old in _followed.values():
        old.stop()
    _followed.clear()


@contextmanager
def _following(run: Run, frame: int, settings: dict[str, Any], job: Job) -> Iterator[Followed]:
    """The run as it is followed, its other frames being searched; cancelling stops them."""
    if len(run.frames) < 2:
        raise ValueError("this run has one frame, so there is nothing to follow")
    name = _search_name(run, frame, settings)
    with _kept(job):
        if name not in _followed:
            _stop_following()
            with stoppable(job.check):
                _followed[name] = Followed(run, frame, settings, job)
        followed = _followed[name]
    try:
        with stoppable(job.check):
            yield followed
    finally:
        if job.cancelled:
            with _keeping:
                if _followed.get(name) is followed:
                    _stop_following()


@command
def follow(run: Run, job: Job, start: int, end: int, frame: int = 0, member: int | None = None,
           min_radius: float | None = None, min_separation: float | None = None, accuracy: str | None = "low",
           opening: bool = True) -> dict[str, Any]:
    """Search frames ``start`` to ``end``, the end not included, and keep them for ``link``."""
    from .cavity_track import frame_spheres, search_frames

    with _following(run, frame, _settings(min_radius, min_separation, accuracy), job) as followed:
        count = len(run.frames)
        frames = range(max(0, start), min(count, end))
        followed.collect(frames, job)
        kept = frame_spheres(followed.document, followed.structure, followed.analysis, followed.search(), frames,
                             each=search_frames, key=followed.key)
        job.progress(len(frames), len(frames))
    return {
        "values": {
            "kept": len(kept),
            "count": count,
        },
    }


@command
def link(run: Run, job: Job, end: int | None = None, frame: int = 0, member: int | None = None,
         min_radius: float | None = None, min_separation: float | None = None, accuracy: str | None = "low",
         opening: bool = True) -> dict[str, Any]:
    """Link every frame's cavities into a track; with ``end``, only the first ``end`` frames and only those kept."""
    from .cavity_partial import partial_track
    from .cavity_track import search_frames, track_document

    with _following(run, frame, _settings(min_radius, min_separation, accuracy), job) as followed:
        given = (followed.document, followed.structure, followed.analysis, followed.search())
        if end is None:
            followed.collect(range(len(run.frames)), job)
            block = track_document(*given, each=search_frames, key=followed.key)
        else:
            block = partial_track(*given, min(len(run.frames), end), key=followed.key)
    return {
        "values": {
            "cavityTrack": block,
        },
    }


def _start_following(run: Run, frame: int, settings: dict[str, Any]) -> None:
    """After Find cavities on a run, start searching its other frames in the background (`Followed.start`)."""
    try:
        with _following(run, frame, settings, Job()):
            pass
    except Exception:  # noqa: BLE001 - following is asked for again, and says why, when the page wants it
        import traceback

        traceback.print_exc(file=sys.stderr)


def warm() -> None:
    """Import what a search needs and start the frame workers, so the first search and the first run followed wait for
    neither."""
    import scipy.ndimage  # noqa: F401
    import spglib  # noqa: F401

    from ..cavity.engine.native import kernels
    from ..queries import searches
    from . import document, scene_search  # noqa: F401
    from .cavity_track import frame_searchers, warm_worker

    kernels(1)
    pool = frame_searchers()
    if hasattr(pool, "submit"):
        for _ in range(searches().limit):
            pool.submit(warm_worker)
