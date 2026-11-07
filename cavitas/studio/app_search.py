"""Find cavities for the Mac app: one structure file in, the scene's cavity fields out, as one line of JSON.

The app draws scenes its own Rust reads and builds, with no Python behind its panes. Find cavities is the one thing it
cannot do itself, so it runs this module in a Python of the Mac's own (user, 2026-11-06: "I mean the search cavity
button u need to ahve", choosing the Mac's Python)::

    python -m cavitas.studio.app_search PATH [--frame N] [--min-radius R] [--min-separation S] [--accuracy low]
    python -m cavitas.studio.app_search --serve

It searches exactly as a notebook's Find cavities does (:func:`cavitas.studio.scene_search.search_cavities`), builds
the scene a notebook would draw (:func:`build_scene_document`), and prints only the fields the search decides, which the
app lays over the scene it already has: ``{"ok": true, "fields": {...}, "ms": {...}}``, or ``{"ok": false, "error": ...}``.

``--serve`` is the app's resident search (user, 2026-11-06: "cavity feature should be default imported in background in
the app (thus alwaays hot loaded)"): it imports everything once, prints ``{"ready": true}``, then answers one line of
JSON for each request line it reads (``{"path": ..., "frame": 0, "min_radius": ..., "min_separation": ...,
"accuracy": "low"}``) until its input closes.

It also follows a run's cavities through its frames for the app, as a notebook's session does (user, 2026-11-06: "in
between md playing frames, it uses spline to smoothly go through frames, with smart connection of different frame
cavities"): a request with ``"follow": [start, end]`` searches those frames and keeps them, one with ``"cachedTrack":
end`` links the frames already kept for a preview, and one with ``"track": true`` links every frame into the scene's
``cavityTrack`` (:func:`cavitas.studio.cavity_track.track_document`). Each names the frame the cavities on screen were
found on as ``"frame"``, and the same settings, so the reference is that search and its cavities keep their names.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from time import perf_counter
from typing import Any

#: What a cavity search decides in a scene document; everything else the app's own reader already built.
FIELDS = ("cavities", "cavityRegions", "regionGrid", "search", "grouping")


def _structure(path: Path, frame: int) -> Any:
    """Frame ``frame`` of ``path`` as a pymatgen structure, read the way the viewer reads it."""
    if frame <= 0:
        from ..files import _read_structure

        return _read_structure(path, False)
    from ase.io import read
    from pymatgen.io.ase import AseAtomsAdaptor

    return AseAtomsAdaptor.get_structure(read(str(path), index=frame))


#: Each run's bond plan, by file and modification time: every pair of sites any of its frames bonds (`bond_plan`).
_plans: dict[tuple[str, int], tuple[tuple[int, int], ...] | None] = {}

#: How many site positions a bond plan reads; a longer run is read every few frames, as the app's context is.
PLAN_READS_AT_MOST = 20_000_000


def bond_plan(path: Path) -> tuple[tuple[int, int], ...] | None:
    """Every pair of sites any frame of the run at ``path`` bonds, or None for a single structure.

    A run's frames perceived one by one bond a pair near its cutoff in one frame and not the next. md_N10's Cu-F
    bonds did so between almost every two frames, so a ZrF6 unit came loose as a molecule in some frames, was kept
    out of the host as a guest, and its place read as one large cavity (user, 2026-11-06: "because bonds seems to be
    broken we see a large cavity"). The run is bonded by one plan instead, read from all its frames at once, as the
    app draws it (`rust/cavitas-desktop/src/run_context.rs`, `run_topology`).
    """
    key = (str(path), path.stat().st_mtime_ns)
    if key in _plans:
        return _plans[key]
    from ase.io import read
    from pymatgen.io.ase import AseAtomsAdaptor

    from ..topology import _bonded_images

    images = read(str(path), index=":")
    plan = None
    if len(images) > 1:
        stride = max(1, -(-len(images) * len(images[0]) // PLAN_READS_AT_MOST))
        pairs = set()
        for image in images[::stride]:
            for first, second, _image in _bonded_images(AseAtomsAdaptor.get_structure(image)):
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


def cavity_fields(
    path: str | Path,
    *,
    frame: int = 0,
    min_radius: float | None = None,
    min_separation: float | None = None,
    accuracy: str = "low",
) -> dict[str, Any]:
    """The cavity fields of frame ``frame`` of ``path``'s scene, and what each stage cost in milliseconds."""
    from .document import build_scene_document

    ms: dict[str, float] = {}
    began = perf_counter()
    structure = _structure(Path(path), int(frame))
    plan = bond_plan(Path(path))
    ms["read"] = (perf_counter() - began) * 1000
    began = perf_counter()
    analysis = search_planned(plan, structure, min_radius=min_radius, min_separation=min_separation,
                              accuracy=accuracy)
    ms["search"] = (perf_counter() - began) * 1000
    _searched.clear()
    _searched[_search_name(Path(path), int(frame), min_radius, min_separation, accuracy)] = (structure, analysis)
    began = perf_counter()
    document = build_scene_document(structure, cavities=analysis,
                                    bonds=None if plan is None else planned_bonds(structure, plan))
    ms["scene"] = (perf_counter() - began) * 1000
    fields = {key: document[key] for key in FIELDS if key in document}
    return {"fields": fields, "ms": ms}


#: The last Find cavities: its structure and analysis, by file, modification time, frame and settings, so the run that
#: follows it starts from that search instead of running it again.
_searched: dict[tuple[Any, ...], tuple[Any, Any]] = {}


def _search_name(path: Path, frame: int, min_radius: Any, min_separation: Any, accuracy: Any) -> tuple[Any, ...]:
    return (str(path), path.stat().st_mtime_ns, int(frame), min_radius, min_separation, accuracy or "low")


class Run:
    """One run's frames, as a scene with its frames, searched on the frame its cavities on screen were found on.

    Every other frame is searched in the background as soon as the run is made, all of them at once in the session's
    frame workers (concurrent pipelines sharing native pools, or one-frame processes for older extensions),
    in frame order (user, 2026-11-06:
    "for a list of frames the search is always parallel in background and it must be fast"). A step of following only
    waits for the frames it names.
    """

    def __init__(self, path: Path, frame: int, min_radius: float | None, min_separation: float | None,
                 accuracy: str) -> None:
        import base64

        import numpy as np
        from ase.io import read

        from .document import build_scene_document

        images = read(str(path), index=":")
        if len(images) < 2:
            raise ValueError(f"{path.name} has one frame, so there is nothing to follow")
        cells = []
        for image in images:
            cells.append(image.cell.array.tolist())
        changing = not np.allclose(np.asarray(cells), np.asarray(cells[frame]), atol=1e-6)
        held = _searched.get(_search_name(path, frame, min_radius, min_separation, accuracy))
        self.structure = held[0] if held else _structure(path, frame)
        numbers = []
        for site in self.structure:
            numbers.append(site.specie.Z)
        if numbers != list(images[frame].numbers):
            raise ValueError(f"{path.name}: frame {frame + 1} is read with its atoms in another order than the run's")
        self.settings = {
            "min_radius": min_radius,
            "min_separation": min_separation,
            "accuracy": accuracy,
        }
        self.plan = bond_plan(path)
        self.analysis = held[1] if held else search_planned(self.plan, self.structure, **self.settings)
        positions = np.stack([image.get_positions() for image in images]).astype(np.float32)
        bonds = None if self.plan is None else planned_bonds(self.structure, self.plan)
        self.document = build_scene_document(self.structure, cavities=self.analysis, bonds=bonds)
        self.document["frames"] = {
            "count": len(images),
            "sites": len(images[0]),
            "reference": frame,
            "positions": base64.b64encode(positions.tobytes()).decode("ascii"),
        }
        if changing:
            self.document["frames"]["cells"] = cells
        self.pending: dict[int, Any] = {}
        self.start()

    def start(self) -> None:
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
            structure, guests, name, searched = frame_task(self.document, self.structure, self.analysis, self.search(),
                                                           index, self.key)
            with _finding:
                if name is not None and name in _found:
                    continue
            tasks.append((index, name, searched, structure, guests))
        futures = (pool.submit_many((searched, (structure, guests)) for _, _, searched, structure, guests in tasks)
                   if hasattr(pool, "submit_many") else
                   [pool.submit(searched, structure, guests) for _, _, searched, structure, guests in tasks])
        for (index, name, *_), future in zip(tasks, futures):
            self.pending[index] = (name, future)

    def collect(self, indices: Any) -> None:
        """Wait for these frames' searches and keep them where :func:`frame_spheres` reads them back; a worker that
        failed leaves its frame to be searched again when it is asked for."""
        from .cavity_track import SPHERES_KEPT, _found, _finding

        for index in indices:
            name, future = self.pending.pop(int(index), (None, None))
            if future is None:
                continue
            try:
                spheres = future.result()
            except Exception:  # noqa: BLE001 - searched again by frame_spheres, which falls back to threads
                continue
            if name is None:
                continue
            with _finding:
                _found[name] = spheres
                _found.move_to_end(name)
                while len(_found) > SPHERES_KEPT:
                    _found.popitem(last=False)

    def stop(self) -> None:
        for _name, future in self.pending.values():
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


#: The runs being followed, by file, its modification time, the reference frame and the search's settings.
_runs: dict[tuple[Any, ...], Run] = {}


def _run(request: dict[str, Any]) -> Run:
    path = Path(str(request["path"]))
    frame = int(request.get("frame") or 0)
    named = (request.get("min_radius"), request.get("min_separation"), request.get("accuracy") or "low")
    key = (str(path), path.stat().st_mtime_ns, frame, *named)
    if key not in _runs:
        for old in _runs.values():
            old.stop()
        _runs.clear()
        _runs[key] = Run(path, frame, *named)
    return _runs[key]


def follow(request: dict[str, Any]) -> dict[str, Any]:
    """One step of following a run's cavities: search a batch of frames, link those kept, or link them all."""
    from .cavity_track import frame_spheres, search_frames, track_document

    run = _run(request)
    count = int(run.document["frames"]["count"])
    if request.get("follow") is not None:
        start, end = (int(value) for value in request["follow"])
        run.collect(range(max(0, start), min(count, end)))
        kept = frame_spheres(run.document, run.structure, run.analysis, run.search(),
                             range(max(0, start), min(count, end)), each=search_frames, key=run.key)
        return {"ok": True, "kept": len(kept), "count": count}
    if request.get("cachedTrack") is not None:
        from .cavity_partial import partial_track

        block = partial_track(run.document, run.structure, run.analysis, run.search(),
                              min(count, int(request["cachedTrack"])), key=run.key)
        return {"ok": True, "cavityTrack": block}
    run.collect(range(count))
    block = track_document(run.document, run.structure, run.analysis, run.search(), each=search_frames, key=run.key)
    return {"ok": True, "cavityTrack": block}


def _start_following(path: str, options: dict[str, Any]) -> None:
    """After Find cavities on a run, start searching its other frames in the background (`Run.start`)."""
    try:
        _run({"path": path, **options})
    except ValueError:
        return  # one frame: nothing to follow
    except Exception:  # noqa: BLE001 - following is asked for again, and says why, when the page wants it
        import traceback

        traceback.print_exc(file=sys.stderr)


def _answer(path: str, **options: Any) -> dict[str, Any]:
    """One search's line: the fields, or the error as a sentence (its traceback to stderr for whoever reads it)."""
    try:
        return {"ok": True, **cavity_fields(path, **options)}
    except Exception as error:  # noqa: BLE001 - every failure is the app's to show in a sentence
        import traceback

        traceback.print_exc(file=sys.stderr)
        return {"ok": False, "error": f"{type(error).__name__}: {error}"}


def _followed(request: dict[str, Any]) -> dict[str, Any]:
    """One following step's line, or its error as a sentence."""
    try:
        return follow(request)
    except Exception as error:  # noqa: BLE001 - every failure is the app's to show in a sentence
        import traceback

        traceback.print_exc(file=sys.stderr)
        return {"ok": False, "error": f"{type(error).__name__}: {error}"}


#: Where answers go: standard output, or under ``--serve`` a copy of it no worker inherits (``serve``).
_answers: Any = None


def _write(answer: dict[str, Any]) -> None:
    out = _answers or sys.stdout
    out.write(json.dumps(answer, separators=(",", ":"), default=float) + "\n")
    out.flush()


def _warm_workers() -> None:
    """Start the frame workers now, each importing the search, so the first run followed does not wait for them."""
    from .cavity_track import frame_searchers, warm_worker

    pool = frame_searchers()
    if hasattr(pool, "submit"):
        from ..queries import searches

        for _ in range(searches().limit):
            pool.submit(warm_worker)


def serve() -> int:
    """Answer requests from stdin, one JSON line each, with everything a search needs already imported.

    The answers go on a copy of standard output that no child process inherits, and standard output itself becomes
    standard error: a frame worker started from here would otherwise hold the app's end of the pipe open, so the app
    would wait for ever on a search that had stopped, and anything a worker printed would land in the answers.
    """
    import os

    global _answers
    _answers = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)
    import ase.io  # noqa: F401 - imported now so no request pays for it
    import scipy.ndimage  # noqa: F401
    import spglib  # noqa: F401

    from .. import files  # noqa: F401
    from . import document, scene_search  # noqa: F401
    from ..cavity.engine.native import kernels

    kernels(1)
    _write({"ready": True})
    _warm_workers()
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            request = json.loads(line)
            if any(request.get(key) is not None for key in ("follow", "cachedTrack", "track")):
                answer = _followed(request)
            else:
                options = {key: request[key] for key in ("frame", "min_radius", "min_separation", "accuracy")
                           if request.get(key) is not None}
                answer = _answer(str(request["path"]), **options)
                if answer.get("ok"):
                    _write(answer)
                    _start_following(str(request["path"]), options)
                    continue
        except (ValueError, KeyError, TypeError) as error:
            answer = {"ok": False, "error": f"the request was not understood: {error}"}
        _write(answer)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m cavitas.studio.app_search", description=__doc__.splitlines()[0])
    parser.add_argument("path", nargs="?")
    parser.add_argument("--serve", action="store_true", help="stay running and answer one JSON request a line")
    parser.add_argument("--frame", type=int, default=0)
    parser.add_argument("--min-radius", type=float)
    parser.add_argument("--min-separation", type=float)
    parser.add_argument("--accuracy", choices=("low", "medium", "exact"), default="low")
    args = parser.parse_args(argv)
    if args.serve:
        return serve()
    if args.path is None:
        parser.error("a structure path, or --serve")
    out = _answer(args.path, frame=args.frame, min_radius=args.min_radius, min_separation=args.min_separation,
                  accuracy=args.accuracy)
    _write(out)
    return 0 if out["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
