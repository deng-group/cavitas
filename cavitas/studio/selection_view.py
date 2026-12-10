"""The viewer a set opens in: packed as frames where its members correspond, member documents where they do not."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from typing import Any, Iterable

from ..cavity.detection import Cavity
from .selection_members import Selection, build_selection


def _build_selection(
    items: Any,
    *,
    query: str,
    of: int | None = None,
    value: str | None = None,
    sort: str | None = None,
    structures: str | Path | None = None,
    cavities: bool | Iterable[Cavity] = False,
    guest: str | None = None,
    fps: float | None = None,
    autoplay: bool = False,
    embed: bool | None = None,
    width: int | str = "100%",
    height: int = 620,
    **options: Any,
) -> Any:
    """Build the panelled viewer with a set of structures to step through.

    One member is not a gallery: a set of one renders exactly the single view
    cavitas draws today, with no strip, no counter and no arrows, so handing
    this a one-element list is never worse than handing it the element.
    """
    from .selection import pack_selection, selection_document
    from .web import View

    chosen = items if isinstance(items, Selection) else build_selection(
        items, query=query, of=of, value=value, sort=sort, structures=structures
    )
    # Whether the members correspond decides how their coordinates are carried,
    # and that is all it decides: the page below and the page above are the same
    # set with the same strip. `None` is "they do not", and everything after
    # this line is what a set that does not correspond has always done.
    packed = pack_selection(
        chosen,
        cavities=cavities,
        guest=guest,
        fps=fps,
        autoplay=autoplay,
        embed=embed,
        width=width,
        height=height,
        **options,
    )
    if packed is not None:
        return packed
    if options.pop("properties", None) is not None:
        raise ValueError(
            f"properties= describes the frames of one sequence, and these {len(chosen)} structures do not "
            "correspond, so each is shown as a document of its own; each member's energy, forces and stress "
            "are read from the member itself (its calculator, info or arrays)"
        )
    manifest, documents = selection_document(
        chosen,
        cavities=cavities,
        guest=guest,
        fps=fps,
        autoplay=autoplay,
        embed=embed,
        **options,
    )
    viewer = View._from_document(
        documents[0],
        height=height,
        width=width,
        selection=manifest if len(documents) > 1 else None,
        structure=None,
    )
    # What it takes to build a member the page did not get. Kept on the viewer
    # rather than resolved now, because the whole point of not embedding a
    # document is not having built it.
    viewer.bind_members(
        chosen, cavities=cavities, guest=guest, options={**options, "fps": fps, "autoplay": autoplay}
    )
    return viewer


def _build_frames(
    target: Any,
    *,
    query: str | None = None,
    of: int | None = None,
    value: str | None = None,
    sort: str | None = None,
    labels: Iterable[str] | None = None,
    structures: str | Path | None = None,
    cavities: bool | Iterable[Cavity] = False,
    guest: str | None = None,
    fps: float | None = None,
    autoplay: bool = False,
    embed: bool | None = None,
    width: int | str = "100%",
    height: int = 620,
    **options: Any,
) -> Any:
    """The viewer for more than one structure, however they turn out to be kept.

    **One builder, because there is one thing to build.** A list of structures
    is a list of frames with a playhead in it, and whether the coordinates ride
    packed into one document or as a scene per member is read off whether the
    members correspond -- in :func:`pack_selection`, on the loaded structures,
    where that can actually be tested. It is never an argument. The page is the
    same page either way: the same strip, the same transport, the same rows.

    The caller hands one target to :class:`cavitas.View`; this builder keeps the
    selection/trajectory storage decision internal. Use the public constructor
    when a scene has to be built rather than shown -- writing one from a batch
    job, most of all.

    ``labels`` is one caption per frame in the caller's own words; they arrive
    as the rows' titles, because a row's title is its caption. A set of one is
    a detail view and renders as the plain single scene, with no strip and no
    playhead, which is why handing this one structure is never worse than
    handing it the structure.
    """
    from .frame_card import trajectory_source
    from .selection import _budget
    from .trajectory import FrameSet, Trajectory, _build_trajectory, build_streamed, trajectory_frames
    from .web import _build_web

    playback: dict[str, Any] = {} if fps is None else {"fps": float(fps)}
    given = {} if isinstance(cavities, bool) else {"cavities": cavities}
    if isinstance(target, Trajectory):
        frames, sites = int(target.coordinates.shape[0]), int(target.coordinates.shape[1])
        # Three floats an atom a frame, and base64 is four bytes for three.
        large = frames * sites * 12 * 4 / 3 > _budget(embed)
        source = None if target.source is None else trajectory_source(target.source, target.coordinates)
        if target.stream or (target.stream is None and large):
            viewer = build_streamed(
                target, fps=12.0 if fps is None else float(fps), autoplay=autoplay,
                width=width, height=height, **given, **options,
            )
        else:
            viewer = _build_trajectory(
                trajectory_frames(target), autoplay=autoplay, labels=labels, width=width, height=height,
                **given, **playback, **options,
            )
        if source is not None:
            viewer.document["source"] = source
        return viewer
    if hasattr(target, "ionic_steps"):
        # A pymatgen Vasprun: one run's ionic steps, with what each step computed.
        return _build_trajectory(
            target, autoplay=autoplay, labels=labels, width=width, height=height,
            **playback, **options,
        )
    if isinstance(target, FrameSet):
        # Frames that arrived already built. There is no set around them to
        # describe and nothing to decide about how they are stored.
        return _build_trajectory(
            target, autoplay=autoplay, labels=labels, width=width, height=height,
            **given, **playback, **options,
        )

    # A set that was filtered says what it was filtered by, because the first
    # two questions anyone asks of one are "how many out of what?" and "by what
    # test?". A list that arrived as a list has no such answer and is not asked
    # for one: it says what it is, which is these structures in this order.
    if query is None and not isinstance(target, Selection):
        query = f"{len(list(target))} structures"
    chosen = (
        target
        if isinstance(target, Selection)
        else build_selection(
            target, query=query or "", of=of, value=value, sort=sort, structures=structures
        )
    )
    if labels is not None:
        captions = [str(caption) for caption in labels]
        if len(captions) != len(chosen.items):
            raise ValueError(
                f"{len(captions)} labels for {len(chosen.items)} frames; "
                "give one per frame or none"
            )
        chosen = replace(chosen, items=tuple(
            replace(item, title=caption) for item, caption in zip(chosen.items, captions)
        ))

    if len(chosen) == 1:
        # No strip, no counter, no arrows: a set of one is a detail view, and
        # every part of the strip appears only when it has more than one thing
        # to say. Which detail view it is, is the member's own answer: a set of
        # one sequence collapses to that sequence and keeps its playhead.
        only = chosen.items[0].target
        if isinstance(only, FrameSet):
            return _build_trajectory(
                only, autoplay=autoplay, labels=labels, width=width, height=height,
                **playback, **options,
            )
        if hasattr(only, "structure") and not hasattr(only, "lattice"):
            only = only.structure
        return _build_web(only, width=width, height=height, **options)

    return _build_selection(
        chosen,
        query=chosen.query,
        cavities=cavities,
        guest=guest,
        fps=fps,
        autoplay=autoplay,
        embed=embed,
        width=width,
        height=height,
        **options,
    )
