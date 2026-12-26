"""The built application, and one scene document put inside it as a page."""

from __future__ import annotations

import json
from collections.abc import Mapping
from hashlib import blake2s
from itertools import count
from pathlib import Path
from time import time_ns
from typing import Any

from ..devices import boot_script
from .document_codec import packed, packed_selection


BUNDLE_PATH = Path(__file__).parent / "assets" / "cavitas-ui.html"


_SCENE_MARKER = "<head>"
_INSTANCE_SEQUENCE = count()


def _new_instance_id() -> str:
    """Return a compact, time-based identity for one notebook viewer."""
    seed = f"{time_ns()}:{next(_INSTANCE_SEQUENCE)}".encode("ascii")
    return f"cavitas-{blake2s(seed, digest_size=8).hexdigest()}"


def bundle_html() -> str:
    """Read the built application, or say how to build it."""
    try:
        return BUNDLE_PATH.read_text(encoding="utf-8")
    except FileNotFoundError as exc:
        raise FileNotFoundError(
            f"the Cavitas viewer bundle is missing from {BUNDLE_PATH}. Build it with "
            "'pnpm install && pnpm run build' in the repository's web/ directory."
        ) from exc


def scene_data(
    document: Mapping[str, Any],
    *,
    pieces: Any = None,
    urls: list[str] | None = None,
    defer_polyhedra: bool = False,
) -> dict[str, Any]:
    """The scene document as a page carries it: packed for display, its large blocks left to be fetched at ``urls``
    when ``pieces`` takes them out. :func:`scene_page` writes it into the application; a linked session's ``data``
    route hands it to the cavitas app, which draws it with its own (``spec/desktop/app.md``)."""
    shown = packed(document, display=True, pieces=pieces, defer_polyhedra=defer_polyhedra)
    if pieces is not None:
        pieces.urls = list(urls or [])
    if pieces is not None and pieces.blocks:
        shown = {**shown, "pieces": pieces.record(list(urls or []))}
    if pieces is not None and pieces.arrays:
        shown = {**shown, "layerSource": {"token": pieces.token, "urls": list(urls or [])}}
    return shown


def scene_page(
    document: Mapping[str, Any],
    *,
    return_url: str | None = None,
    selection: Mapping[str, Any] | None = None,
    pieces: Any = None,
    urls: list[str] | None = None,
    defer_polyhedra: bool = False,
    features: str = "",
) -> str:
    """Put one scene document inside the built application.

    The document is written as JSON into a script tag ahead of the application's
    own, so it is already on the page when the application looks for it.
    ``</`` is escaped because a closing tag inside a script's text ends that
    script wherever it appears, including inside a string.

    ``return_url`` is where the panel posts what it currently has (``.`` where it posts nothing and only asks), relative to
    wherever the page was fetched from. A page with none — one shown inline, or
    one written to disk — reports to whatever window is holding it instead, and
    a page with neither simply never speaks.

    ``pieces`` (a :class:`~cavitas.studio.codec_blocks.ScenePieces`) takes the
    document's large blocks out of the page, for a page that fetches them from
    this kernel at ``urls``; without it the page carries everything.
    ``defer_polyhedra`` (with ``pieces``) sends polyhedra not solved yet as
    none, for a live page that asks for them when it shows them
    (`document_codec.packed`).

    ``selection`` is a set of independent structures the page can step through,
    and it is written as its own global rather than inside the scene because it
    is not part of one: it holds a document per member, one of which is the
    scene already written here. A client that does not know about it still
    draws that scene.

    ``features`` is the data block of the features the page runs (`cavitas/features/page.py`).
    """
    page = bundle_html()
    shown = scene_data(document, pieces=pieces, urls=urls, defer_polyhedra=defer_polyhedra)
    encoded = json.dumps(shown, separators=(",", ":")).replace("</", "<\\/")
    # A data block, not a script that assigns it: an executed script's text stays held by the page's engine after it
    # runs, a hundred megabytes at a million sites, where a data block read and removed goes.
    script = f'<script type="application/json" id="cavitas-scene">{encoded}</script>' + features + boot_script()
    if return_url is not None:
        script += f"<script>window.__CAVITAS_RETURN__={json.dumps(return_url)};</script>"
    if selection is not None:
        block = json.dumps(packed_selection(selection, display=True), separators=(",", ":")).replace("</", "<\\/")
        script += f"<script>window.__CAVITAS_SELECTION__={block};</script>"
    index = page.find(_SCENE_MARKER)
    if index < 0:
        raise ValueError("the Cavitas viewer bundle has no <head> to attach the scene to")
    cut = index + len(_SCENE_MARKER)
    return page[:cut] + script + page[cut:]
