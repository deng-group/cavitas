"""A sequence put on screen: the frame block of the scene document, and the viewer that plays it, embedded or streamed."""

from __future__ import annotations

import base64
from pathlib import Path
from typing import TYPE_CHECKING, Any, Iterable, Mapping

import numpy as np

from ..bonding import Bonding
from ..cavity.detection import Cavity
from ..topology import Bond
from .properties import Properties, scene_properties
from .array_frames import trajectory_frames
from .frame_set import FrameSet

if TYPE_CHECKING:
    from .trajectory import Trajectory


#: What playback does at the ends, and what a scene that says nothing gets.
#: Looping is the default because these frames are read rather than watched
#: through: a band is stepped back and forth between two images of it, and a
#: sequence that halted on its last frame read as one that had broken. There is
#: no control for it -- see ``web/src/panels/PlaybackControls.tsx`` -- so it is
#: named here or not at all.
PLAYBACK_MODES = ("once", "loop", "ping-pong")
DEFAULT_PLAYBACK_MODE = "loop"


def frames_document(
    frames: FrameSet,
    *,
    fps: float,
    autoplay: bool,
    playback_mode: str = DEFAULT_PLAYBACK_MODE,
    loop: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """The frame block of a scene document, as bytes rather than JSON numbers.

    ``loop`` is the loop played as passes, from :func:`cavitas.studio.pass_loop.loop_document`; ``None`` is the plain loop.

    A site costs about a hundred and twelve bytes written as JSON -- a symbol
    and six floats -- and twelve as ``Float32``. Worse, the notebook path passes
    the whole page through HTML escaping, so every JSON quote inflates sixfold
    inside ``srcdoc``; base64 survives that unchanged. A hundred-and-twenty-five
    atom cell therefore fits some four thousand frames in twenty mebibytes, and
    a three-atom pose sweep is free.

    The presence mask is sent only when some frame is missing a site, because
    the common case is a trajectory of constant length and an all-ones mask is
    a byte per atom per frame of nothing.

    **What the page actually pays for this, corrected.** The figure to hold in
    mind is not the payload but the peak, and the peak is larger than was once
    stated here. For ``N`` bytes of packed positions, three things are live in
    the browser at the same moment while the block is being decoded: the base64
    string the DOM owns, which is ``4N/3``; the byte-per-character string
    ``atob`` returns, which is ``N``; and the ``Uint8Array`` being filled, which
    is ``N``. **Peak is ``3.33N``**, so ten thousand atoms across six hundred
    frames -- 72 MB packed -- peaks at about **240 MB**, not the 168 MB
    previously claimed. The ``Float32Array`` built afterwards is a view on the
    same buffer and costs nothing extra, which is correct and should stay that
    way.

    In a notebook the page is an iframe ``srcdoc``, so the parent document holds
    the encoded bytes as well and the total is nearer **336 MB**. That total was
    right before; its composition was not.

    **The largest saving available is almost free and is not taken yet: a site
    whose position never changes across the sequence is stored once per frame
    today and could be stored once.** On the sequences this package actually
    ships -- a guest moving inside a rigid framework -- that alone is a ten- to
    thirty-fold reduction, and it is lossless. Decoding without the intermediate
    string removes another third of the peak for a change inside one function.
    Both are deliberately not done here: they are transport, this is a writer,
    and the renderer they feed was being replaced. See the browser's own decoder
    in ``web/src/state/playback.ts``.
    """
    if playback_mode not in PLAYBACK_MODES:
        raise ValueError(
            f"unknown playback_mode {playback_mode!r}; use one of: {', '.join(PLAYBACK_MODES)}"
        )
    positions = np.ascontiguousarray(frames.positions, dtype=np.float32)
    document: dict[str, Any] = {
        "count": len(frames),
        "sites": frames.site_count,
        "positions": base64.b64encode(positions.tobytes()).decode("ascii"),
        "labels": list(frames.labels),
        "fps": float(fps),
        "autoplay": bool(autoplay),
        "mode": playback_mode,
        "movingFramework": bool(frames.moving_framework),
        "reference": int(frames.reference_index),
    }
    if loop is not None:
        document["loop"] = loop
    if not frames.present.all():
        mask = np.ascontiguousarray(frames.present, dtype=np.uint8)
        document["present"] = base64.b64encode(mask.tobytes()).decode("ascii")
    if frames.steps:
        document["steps"] = [
            {
                "rung": step.rung,
                "matched": step.matched,
                "arrived": step.arrived,
                "departed": step.departed,
                "worst": round(step.worst, 4),
                "note": step.note,
                "describe": step.describe(),
            }
            for step in frames.steps
        ]
    if frames.rigid_units:
        document["rigidUnits"] = [list(unit) for unit in frames.rigid_units]
        document["rigidMoves"] = [
            [
                {
                    "sites": list(move.sites),
                    "quaternion": list(move.quaternion),
                    "start": list(move.start_center),
                    "end": list(move.end_center),
                }
                for move in gap
            ]
            for gap in frames.rigid_moves
        ]
    return document


def _drawn_sites(document: dict[str, Any]) -> np.ndarray:
    """The scene's drawn site coordinates as one ``float64`` array, read straight from a large document's columns.

    Reading the columns is the same values as ``[site["cartesian"] for site in document["sites"]]`` -- a record's
    ``cartesian`` is its column row turned back into floats, which round-trips exactly -- but without making a Python
    dict and three floats per site, which at ten million sites is several gigabytes of transient objects. A small
    document's sites are a plain list of dicts and are read as before.
    """
    from .records import SiteRecords

    sites = document["sites"]
    if isinstance(sites, SiteRecords):
        return sites.cartesian
    return np.asarray([site["cartesian"] for site in sites], dtype=float)


def build_streamed(trajectory: Trajectory, **options: Any) -> Any:
    """The viewer for a trajectory whose frames are served to the page as it plays.

    The scene is the first frame, built and solved as any scene is; the page
    carries it and the tiles and groups the rest arrive in, and nothing of the
    other frames until it asks. What the page cannot have that an embedded
    sequence has: a verdict for every step from the start (a block's are
    measured as it is served), molecules turned as bodies between frames, and
    poses edited in place. See :mod:`cavitas.studio.streams`.
    """
    from .periodic_context import travelled
    from .stream_serving import register, standalone_url
    from .stream_store import layout_digest, run_id, run_sources
    from .streams import FrameStream
    from .trajectory import Trajectory, _as_structure

    structure = _as_structure(trajectory.structure)
    coordinates = trajectory.coordinates
    given = options.pop("properties", None)
    if len(coordinates.shape) != 3 or coordinates.shape[2] != 3 or coordinates.shape[1] != len(structure):
        raise ValueError(
            f"coordinates must be shaped (frames, {len(structure)}, 3) -- cartesian angstroms for "
            f"every site of the structure, in its order -- and these are {tuple(coordinates.shape)}"
        )
    first = trajectory_frames(Trajectory(structure, np.asarray(coordinates[:1], dtype=float)))
    viewer = _build_trajectory(first, **options)
    reference = _drawn_sites(viewer.document)
    units = travelled(coordinates, np.asarray(structure.lattice.matrix, dtype=float), reference, first.rigid_units,
                      viewer.document["periodicContext"])
    stream = FrameStream(structure.lattice, coordinates, reference, units)
    served = stream.document(["frames", standalone_url()])
    # Named before `register` opens the kernel's own store, so the frames are hashed once.
    sources = run_sources(stream.given)
    if sources:
        title = viewer.document.get("title") or (Path(trajectory.source).name if trajectory.source else "")
        served["run"] = {
            "identity": run_id(sources),
            "layout": layout_digest(stream),
            "title": title or f"{stream.sites:,} sites × {stream.count:,} frames",
        }
    register(stream)
    block = viewer.document["frames"]
    for held in ("steps", "rigidUnits", "rigidMoves", "present"):
        block.pop(held, None)
    block.update(
        count=stream.count,
        labels=[str(label) for label in trajectory.labels] if trajectory.labels is not None else [],
        movingFramework=True,
        stream=served,
    )
    viewer.storage = "streamed"
    viewer.stream = stream
    _carry_properties(viewer, given, trajectory.properties, stream.count)
    return viewer


def _carry_properties(viewer: Any, given: Any, found: Properties | None, count: int) -> None:
    block = scene_properties(given, found, count, len(viewer.document["sites"]))
    if block is not None:
        viewer.document["properties"] = block


def _build_trajectory(
    items: Any,
    *,
    fps: float = 12.0,
    autoplay: bool = False,
    playback_mode: str = DEFAULT_PLAYBACK_MODE,
    loop_rest: float | tuple[float, float] | None = None,
    loop_fade: float | None = None,
    loop_ease: bool = False,
    loop_cycle: Iterable[Mapping[str, Any]] | None = None,
    guest_indices: Iterable[int] | None = None,
    labels: Iterable[str] | None = None,
    cavities: Iterable[Cavity] | None = None,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    width: int | str = "100%",
    height: int = 620,
    **options: Any,
) -> Any:
    """Build the panelled viewer with a playable sequence inside it.

    The scene is the reference frame and everything expensive about it is
    solved once. The frames ride in the page as ``Float32`` rather than being
    fetched one at a time, which is what makes this work with no server at all:
    inline in a notebook, in a saved notebook, and in an HTML file on a laptop.
    A hundred frames of a hundred-and-twenty-five-atom cell is about a third of
    a megabyte, against a page that already carries a 379 kB bundle.

    ``fps`` is the rate asked for. The renderer drops frames rather than
    stretching the wall clock when it cannot keep up, so a hundred frames at
    ten per second take ten seconds on any machine, and the frame-rate popover
    reports the rate it actually achieved beside the one requested.

    ``playback_mode`` is what happens at the ends -- ``"loop"``, ``"once"``, or
    ``"ping-pong"`` for a reverse loop -- and it is only here. The transport on
    screen is Play, the playhead and the rate; a figure that should stop on its
    last frame says so in the call, which is the part that is written down.

    ``loop_rest``, ``loop_fade``, ``loop_ease`` and ``loop_cycle`` play the loop as passes (:mod:`cavitas.studio.pass_loop`): seconds held on the first and last frame, seconds the guests and the cavity display fade out and in, one glide eased at both ends, and the settings applied one a pass.
    """
    from .pass_loop import loop_document
    from .trajectory import MIN_FPS, build_trajectory
    from .web import View, _build_web

    loop = loop_document(rest=loop_rest, fade=loop_fade, ease=loop_ease, cycle=loop_cycle, playback_mode=playback_mode)
    given = options.pop("properties", None)
    supplied_bonds = None if bonds is None else tuple(bonds)
    if isinstance(items, FrameSet):
        frames = items if labels is None else items.captioned(labels)
    else:
        frames = build_trajectory(
            items,
            guest_indices=guest_indices,
            labels=labels,
            bonding=bonding,
            bonds=supplied_bonds,
        )
    if not np.isfinite(fps) or fps < MIN_FPS:
        raise ValueError(f"fps must be at least {MIN_FPS:g}")

    viewer: View = _build_web(
        frames.reference,
        cavities=frames.cavities if cavities is None else cavities,
        guest_indices=frames.guest_indices,
        bonding=bonding,
        bonds=supplied_bonds,
        width=width,
        height=height,
        **options,
    )
    drawn = _drawn_sites(viewer.document)
    from .periodic_context import prepare_trajectory

    rebased = frames.rebased(drawn)
    viewer.document["frames"] = frames_document(
        rebased, fps=fps, autoplay=autoplay, playback_mode=playback_mode, loop=loop
    )
    prepare_trajectory(viewer.document, rebased)
    _carry_properties(viewer, given, frames.properties, len(frames))
    return viewer
