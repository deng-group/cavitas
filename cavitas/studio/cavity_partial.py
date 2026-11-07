"""Draw cached cavity geometry while the rest of an inline sequence is searched.

The completed prefix uses the same tracker as the final answer. Its identities
are provisional until future frames establish persistent splits and merges, so
the page draws its geometry without names until the complete track arrives.
"""
from __future__ import annotations

import base64
from typing import Any


class _MissingPrefix(Exception):
    """An earlier cache entry was evicted; continue searching without a preview."""


def _cached_only(search: Any, structures: Any, guests: Any) -> list[Any]:
    if structures:
        raise _MissingPrefix
    return []


def partial_track(document: Any, structure: Any, analysis: Any, search: Any, end: int, **options: Any) -> Any:
    from .cavity_track import SPHERES_KEPT, track_document

    frames = document["frames"]
    if end < 2 or end <= int(frames.get("reference", 0)) or end >= int(frames["count"]):
        return None
    if end > SPHERES_KEPT + 1:
        return None  # Do not decode a long run for a preview larger than the cache can retain.
    # Only already-cached frames are linked. Their coordinate bytes are the
    # original bytes, trimmed to the prefix; the scientific search is unchanged.
    positions = base64.b64decode(frames["positions"])[:end * int(frames["sites"]) * 12]
    prefix = {**document, "frames": {**frames, "count": end, "positions": base64.b64encode(positions).decode("ascii")}}
    # Never re-search an evicted prefix just to display progress. The final
    # track retains its normal cache policy; previews are strictly cache reads.
    options["each"] = _cached_only
    try:
        block = track_document(prefix, structure, analysis, search, **options)
    except _MissingPrefix:
        return None
    block["pending"] = True
    return block
