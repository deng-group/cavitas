"""The public viewing entry point and target dispatch."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

MODES = ("auto", "notebook", "popup", "serve")
DEFAULT_FPS = 12.0


def show(
    target: Any,
    *,
    query: str | None = None,
    of: int | None = None,
    value: str | None = None,
    sort: str | None = None,
    fps: float | None = None,
    autoplay: bool = False,
    labels: Iterable[str] | None = None,
    kind: str | None = None,
    structures: str | Path | None = None,
    cavities: Any = None,
    guest: str | None = None,
    embed: bool | None = None,
    mode: str = "auto",
    host: str = "127.0.0.1",
    port: int = 0,
    block: bool = False,
    link: str = "",
    **options: Any,
) -> Any:
    """Prepare and present one structure, a set, or a sequence of frames."""
    if mode not in MODES:
        raise ValueError(f"unknown mode {mode!r}; use one of: {', '.join(MODES)}")
    view = _prepare(
        target,
        query=query,
        of=of,
        value=value,
        sort=sort,
        fps=fps,
        autoplay=autoplay,
        labels=labels,
        kind=kind,
        structures=structures,
        cavities=cavities,
        guest=guest,
        embed=embed,
        options=options,
    )
    view.show(mode=mode, host=host, port=port, block=block, link=link)
    return view


def _prepare(
    target: Any,
    *,
    query: str | None,
    of: int | None,
    value: str | None,
    sort: str | None,
    fps: float | None,
    autoplay: bool,
    labels: Iterable[str] | None,
    kind: str | None,
    structures: str | Path | None,
    cavities: Any,
    guest: str | None,
    embed: bool | None,
    guest_indices: Iterable[int] = (),
    parts: Mapping[str, Any] | None = None,
    title: str | None = None,
    width: int | str = "100%",
    height: int = 620,
    repeat: Mapping[str, Any] | None = None,
    options: Mapping[str, Any] | None = None,
) -> Any:
    from .studio.frame_card import is_card, launch_document, read_card
    from .studio.web import View

    card = read_card(target) if is_card(target) else None
    if card is not None:
        target = card.target()
        options = {**card.view, **dict(options or {})}
        title = card.title if title is None else title

    if isinstance(target, View):
        if any(
            value is not None
            for value in (
                query,
                of,
                value,
                sort,
                fps,
                labels,
                kind,
                structures,
                cavities,
                guest,
                embed,
                parts,
                title,
                repeat,
            )
        ) or width != "100%" or height != 620 or guest_indices or options:
            raise TypeError("construction options cannot be passed when the target is already a View")
        return target

    if kind is not None and kind not in {"structure", "frames"}:
        raise ValueError(
            f"unknown kind {kind!r}; pass 'structure' or 'frames', or leave it out and cavitas "
            "will infer it from the target"
        )

    scene_options = dict(options or {})
    if cavities is False:
        scene_options.setdefault("find_cavities_on_open", False)
    if parts is not None:
        scene_options["parts"] = parts
    if title is not None:
        scene_options["title"] = title
    if repeat is not None:
        scene_options["repeat"] = repeat
    if width != "100%":
        scene_options["width"] = width
    if height != 620:
        scene_options["height"] = height
    if guest_indices:
        scene_options["guest_indices"] = tuple(guest_indices)

    if kind != "structure" and isinstance(target, (str, Path)):
        from .studio.run_files import run_in

        run = run_in(target)
        if run is not None:
            scene_options.setdefault("title", Path(target).name)
            target = run

    decided = kind or _dispatch(target, query)
    if decided == "frames":
        viewer, summary = _frames(
            target,
            query=query,
            of=of,
            value=value,
            sort=sort,
            fps=fps,
            autoplay=autoplay,
            labels=labels,
            structures=structures,
            cavities=cavities,
            guest=guest,
            embed=embed,
            options=scene_options,
        )
    else:
        viewer, summary = _structure(target, cavities=cavities, guest=guest, options=scene_options)

    viewer.document["launch"] = launch_document()
    if card is not None:
        card.mark(viewer.document)
    viewer.kind = decided
    viewer.storage = _storage(viewer)
    viewer.summary = summary
    viewer.page_bytes = None
    return viewer


def _dispatch(target: Any, query: str | None) -> str:
    from .studio.selection import Selection
    from .studio.trajectory import FrameSet, Trajectory

    if isinstance(target, (FrameSet, Selection, Trajectory)) or hasattr(target, "ionic_steps"):
        return "frames"
    if not _is_sequence(target) and not _is_dataframe(target):
        return "structure"
    if _is_dataframe(target):
        return "frames"
    listed = list(target)
    if len(listed) == 1 and query is None:
        return "structure"
    return "frames"


def _frames(
    target: Any,
    *,
    query: str | None,
    of: int | None,
    value: str | None,
    sort: str | None,
    fps: float | None,
    autoplay: bool,
    labels: Iterable[str] | None,
    structures: str | Path | None,
    cavities: Any,
    guest: str | None,
    embed: bool | None,
    options: dict[str, Any],
) -> tuple[Any, str]:
    from .studio.selection import _build_frames

    viewer = _build_frames(
        target,
        query=query,
        of=of,
        value=value,
        sort=sort,
        labels=labels,
        structures=structures,
        cavities=cavities or False,
        guest=guest,
        fps=fps,
        autoplay=autoplay,
        embed=embed,
        **options,
    )
    return viewer, _frames_summary(viewer, fps)


def _frames_summary(viewer: Any, fps: float | None) -> str:
    parts: list[str] = []
    manifest = getattr(viewer, "selection", None)
    if manifest:
        rows = manifest["items"]
        of = manifest.get("of")
        parts.append(f"{len(rows)} structures" if of is None else f"{len(rows)} of {of:,} structures")
        if manifest.get("sort"):
            parts.append(f"sorted by {manifest['sort']}")
        key = manifest.get("value")
        numbers = [row["values"].get(key) for row in rows if isinstance(row["values"].get(key), (int, float))]
        if key and numbers:
            parts.append(f"worst {key} {min(numbers):.3g}")

    block = (viewer.document or {}).get("frames")
    if block:
        rate = float(block.get("fps") or (DEFAULT_FPS if fps is None else fps))
        parts.append(f"{block['count']} frames of {block['sites']} sites at {rate:g} fps")
        steps = block.get("steps") or []
        cuts = [at for at, step in enumerate(steps) if step.get("rung") == "none"]
        if cuts:
            note = steps[cuts[0]].get("note") or "nothing matched"
            parts.append(f"{len(cuts)} steps cut ({cuts[0]} to {cuts[0] + 1}: {note})")
    return ", ".join(parts) or f"{len(viewer.document['sites'])} sites"


def _structure(target: Any, *, cavities: Any, guest: str | None, options: dict[str, Any]) -> tuple[Any, str]:
    from .files import LoadedStructure, load_structure
    from .studio.frame_card import source_document
    from .studio.web import SCENE_SUFFIX, _build_web, _read_view

    guest_indices = tuple(options.pop("guest_indices", ()))
    if _is_sequence(target):
        listed = list(target)
        if len(listed) != 1:
            raise TypeError(f"kind='structure' draws one structure; this is a sequence of {len(listed)}")
        target = listed[0]
    if isinstance(target, (str, Path)) and str(target).endswith(SCENE_SUFFIX):
        viewer = _read_view(target)
        return viewer, _written_summary(viewer)

    source = None
    if isinstance(target, LoadedStructure):
        source = target.path
        options.setdefault("title", target.path.name)
        guest_indices = target.guest_indices
        if cavities is None:
            cavities = target.analysis if target.analysis is not None else ()
        target = target.structure
    elif isinstance(target, (str, Path)):
        source = target
        # Searched only when the call leaves the cavities to it: handed a list (`cavities=()` included), the search's
        # answer was thrown away, after a search that at a million sites ran for minutes.
        loaded = load_structure(target, guest=guest, cavities=cavities if cavities is None else cavities is True)
        options.setdefault("title", Path(target).name)
        guest_indices = loaded.guest_indices
        if cavities is None or cavities is True:
            cavities = loaded.analysis
        target = loaded.structure

    if cavities is None and getattr(target, "residues", None) is not None:
        cavities = ()
    if cavities is True:
        cavities = None
    if cavities is False:
        cavities = ()
    options.pop("guest", None)
    viewer = _build_web(
        target,
        cavities=cavities,
        guest=guest,
        guest_indices=guest_indices,
        **options,
    )
    if source is not None:
        viewer.document["source"] = source_document(source)
    return viewer, f"{len(viewer.document['sites'])} sites"


def _written_summary(viewer: Any) -> str:
    frames = viewer.document.get("frames")
    if viewer.selection:
        return _selection_summary_of(viewer.selection)
    if frames:
        return f"{frames['count']} frames of {frames['sites']} sites at {frames['fps']:g} fps"
    return f"{len(viewer.document['sites'])} sites"


def _selection_summary_of(manifest: Mapping[str, Any]) -> str:
    count = len(manifest["items"])
    of = manifest.get("of")
    parts = [f"{count} structures" if not of else f"{count} of {of:,} structures"]
    if manifest.get("sort"):
        parts.append(f"sorted by {manifest['sort']}")
    return ", ".join(parts)


def _is_dataframe(target: Any) -> bool:
    return hasattr(target, "columns") and hasattr(target, "iterrows")


def _is_sequence(target: Any) -> bool:
    if isinstance(target, (str, bytes, Path, Mapping)):
        return False
    if hasattr(target, "lattice") or hasattr(target, "get_positions"):
        return False
    return isinstance(target, Iterable)


def _storage(viewer: Any) -> str:
    manifest = getattr(viewer, "selection", None)
    if manifest and not manifest.get("packed"):
        return "documents"
    frames = (viewer.document or {}).get("frames")
    if frames and frames.get("stream"):
        return "streamed"
    return "packed" if frames else "one"
