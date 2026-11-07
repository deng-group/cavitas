"""What scenes shown together hold between them, written into each as ``shownWith``.

Members of one list and panes of one page are read against each other, so a
scale drawn in one of them has to be read the same in all: a cavity coloured by
its free radius is one colour for one radius only if every scene's scale has
the same ends. Each shared fact is one entry in ``FACTS``, a function of every
scene's document; the page reads it off ``SceneDocument.shownWith``
(``web/src/types.ts``), and nothing else here knows what a fact is for.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from typing import Any

Document = Mapping[str, Any]


def _cavity_radii(documents: list[Document]) -> list[float] | None:
    """Every distinct free radius over every scene, on any of its frames, in order.

    All of them rather than the two ends, because a scale spaced by rank puts
    each radius at its place among the others, and that place is set by every
    framework shown together.
    """
    radii = [
        cavity["radius"]
        for document in documents
        for cavity in [
            *document.get("cavities", ()),
            *(
                tracked
                for frame in ((document.get("frames") or {}).get("cavityTrack") or {}).get("frames", ())
                for tracked in frame
            ),
        ]
    ]
    return sorted(set(radii)) or None


FACTS: dict[str, Callable[[list[Document]], Any]] = {
    "cavityRadii": _cavity_radii,
}


def shown_with(documents: Iterable[Document | None]) -> dict[str, Any] | None:
    """Every fact the scenes hold between them, or ``None`` for fewer than two scenes."""
    held = [document for document in documents if document is not None]
    if len(held) < 2:
        return None
    facts = {name: fact(held) for name, fact in FACTS.items()}
    return {name: value for name, value in facts.items() if value is not None} or None


def link(documents: list[dict[str, Any] | None]) -> None:
    """Write what a list of scenes holds between them into every one of them."""
    facts = shown_with(documents)
    for document in documents:
        if document is not None and facts is not None:
            document["shownWith"] = facts


def joined(document: dict[str, Any] | None, facts: dict[str, Any] | None) -> dict[str, Any] | None:
    """A copy of one scene carrying ``facts``, leaving the scene it was made from as it was."""
    return document if document is None or facts is None else {**document, "shownWith": facts}
