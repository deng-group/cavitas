"""Prepare a portable document and enumerate the kernel's unchanged resources."""

from __future__ import annotations

import base64
import json
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from itertools import chain
from pathlib import Path
from typing import Any, Callable, Iterator

import numpy as np

from .codec_blocks import ScenePieces
from .document import DOCUMENT_VERSION, validate_camera, validate_repeat
from .document_codec import packed, unpacked
from .layer_arrays import written_layers


@dataclass
class ResourceFile:
    path: str
    read: Callable[[], bytes]
    cached: Path | None = None


def encoded(value: Any) -> bytes:
    return json.dumps(value, separators=(",", ":"), allow_nan=False).encode("utf-8")


def scene_resources(pieces: ScenePieces, prefix: str) -> Iterator[ResourceFile]:
    for piece in range(len(pieces.blocks)):
        for at in range(pieces.pages(piece)):
            yield ResourceFile(
                prefix + f"scene/{piece}/{at}",
                lambda piece=piece, at=at: pieces.page(piece, at),
            )


def validate(document: Any) -> None:
    """Use the scene builder/column reader's validation before staging any output."""
    try:
        if not isinstance(document, Mapping):
            raise ValueError("scene document is missing; load every selection member first")
        if not isinstance(document.get("version"), int) or not 1 <= document["version"] <= DOCUMENT_VERSION:
            raise ValueError(f"scene version {document.get('version')} is not supported")
        validate_repeat(document.get("repeat", {}))
        validate_camera(document.get("camera", {}))
        matrix = np.asarray(document["lattice"]["matrix"], dtype=float)
        if matrix.shape != (3, 3) or not np.isfinite(matrix).all() or np.linalg.det(matrix) == 0:
            raise ValueError("lattice.matrix must be a finite, invertible 3 × 3 matrix")
        # Packed columns are checked by the same reader that saved scene files use.
        scene = unpacked(document)
        sites = scene["sites"]
        for name in ("cartesian", "fractional"):
            points = np.asarray([site[name] for site in sites], dtype=float).reshape(-1, 3)
            if len(points) != len(sites) or not np.isfinite(points).all():
                raise ValueError(f"sites.{name} must hold three finite numbers per site")
        for collection in ("bonds", "crossBonds"):
            for bond in scene.get(collection, []):
                if any(not isinstance(bond[key], (int, np.integer)) or not 0 <= bond[key] < len(sites) for key in ("start", "end")):
                    raise ValueError(f"{collection} names a site outside this scene")
        frames = scene.get("frames")
        if frames:
            count = frames.get("count")
            if not isinstance(count, int) or count < 1 or frames.get("sites") != len(sites):
                raise ValueError("frames.count must be positive and frames.sites must match the scene")
            raw = base64.b64decode(frames["positions"], validate=True)
            expected = (1 if frames.get("stream") else count) * len(sites) * 3 * 4
            if len(raw) != expected:
                raise ValueError(f"frames.positions holds {len(raw)} bytes, expected {expected}")
    except (KeyError, TypeError, ValueError) as error:
        raise ValueError(f"Cannot export scene: {error}. Rebuild the View from its structure or trajectory to fix it.") from error


def stream_resources(stream: Any, prefix: str) -> Iterator[ResourceFile]:
    """All routes, including the single-frame seek route, from the existing store/builders."""
    from .streams import BLOCK
    from .stream_whole import BOXES_KIND, WHOLE_FROM_SITES, WHOLE_KIND

    def keys():
        levels = (max(1, -(-stream.count // BLOCK)) - 1).bit_length()
        for level in range(levels, -1, -1):
            for block in range(-(-stream.count // (BLOCK * 2**level))):
                yield "shifts", level, block
        for block in range(-(-stream.count // BLOCK)):
            yield "gaps", block, 0
            if stream.sites >= WHOLE_FROM_SITES:
                yield BOXES_KIND, block, 0
        for index in range(-(-stream.count // stream.chunk_frames)):
            for group in range(len(stream.group_sites)):
                yield "chunk", index, group
        for frame in range(stream.count):
            for group in range(len(stream.group_sites)):
                yield "frame", frame, group
            if stream.sites >= WHOLE_FROM_SITES:
                yield WHOLE_KIND, frame, 0

    for key in keys():
        stored = "/".join(map(str, key))
        route = {BOXES_KIND: "boxes", WHOLE_KIND: "whole"}.get(key[0], key[0])
        relative = f"{route}/{key[1]}/{key[2]}"
        cached = stream.store.folder / stored if stream.store is not None else None
        yield ResourceFile(prefix + relative, lambda key=key: stream.piece(key), cached)


def prepare(page: Any) -> tuple[dict[str, Any], Iterator[ResourceFile], str, int]:
    """Validate everything first, then prepare the packed documents without opening a server."""
    from .link_group import Controls
    from .split import Split, _frames
    from .together import joined, shown_with

    if isinstance(page, Controls):
        return {"controls": page.group}, iter(()), "controls", 1

    split = isinstance(page, Split)
    views = page.views if split else [page]
    for view in views:
        selection = view.selection or {}
        documents = selection.get("documents") or []
        incomplete = not documents or len(documents) < len(selection.get("items") or [])
        if view._members is not None and (incomplete or any(scene is None for scene in documents)):
            raise ValueError("Cannot export a set whose members are not loaded. Build a View carrying all its members first.")
        for scene in [view.document, *((view.selection or {}).get("documents") or [])]:
            validate(scene)
            frame = scene.get("frames") or {}
            if frame.get("stream"):
                stream = getattr(view, "stream", None)
                if stream is None or stream.token != frame["stream"].get("token") or stream.count != frame["count"]:
                    raise ValueError(
                        "Cannot export streamed frames without their live trajectory. "
                        "Export the original streamed View before its kernel exits."
                    )
    all_scenes = (scene for view in views for scene in [view.document, *((view.selection or {}).get("documents") or [])])
    facts = shown_with(all_scenes) if split and len(views) > 1 else None
    resources: list[Iterable[ResourceFile]] = []
    panes = []
    for index, view in enumerate(views):
        prefix = f"panes/{index}/" if split else ""
        pieces = ScenePieces()

        def pack(scene: Any) -> Any:
            result = dict(packed(written_layers(joined(scene, facts)), display=True, pieces=pieces))
            if pieces.blocks:
                result["pieces"] = pieces.record([])
            if (result.get("frames") or {}).get("stream"):
                result["frames"] = {**result["frames"], "stream": {**result["frames"]["stream"], "urls": []}}
            return result

        pane: dict[str, Any] = {"scene": pack(view.document)}
        if view.selection is not None:
            pane["selection"] = {**view.selection, "documents": [pack(scene) for scene in view.selection.get("documents", [])]}
        if view.title:
            pane["title"] = view.title
        if split and index in page.at:
            pane["at"] = page.at[index]
        panes.append(pane)
        resources.append(scene_resources(pieces, prefix))
        if getattr(view, "stream", None) is not None:
            resources.append(stream_resources(view.stream, prefix))
    if split:
        payload = {"split": {"version": 1, "layout": page.layout(), "show": list(page.shown),
                             "link": {"camera": list(page.link)}, "panes": panes,
                             **({"grid": list(page.grid)} if page.grid else {})}}
        count = max((page.at[index][-1] + 1 if index in page.at else _frames(view)) for index, view in enumerate(views))
        kind = "split"
    else:
        payload = {key: value for key, value in panes[0].items() if key in ("scene", "selection")}
        count = _frames(page)
        kind = "streamed-run" if getattr(page, "stream", None) is not None else "scene"
    # Refuse non-JSON numbers before staging, too.
    encoded(payload)
    return payload, chain.from_iterable(resources), kind, count
