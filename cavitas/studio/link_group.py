"""Separate pages that move together: a view's link group and the control page that drives one.

A :class:`Split` draws its panes in one page, whose shell holds their playhead and links their cameras. A link group
does the same for pages that stand apart (the cards of a board, or tabs): every open page of one group on one origin
shares what a split's panes share, said between the pages in the browser with no Python behind them, so it works in a
static export. ``spec/split/link-groups.md`` is the contract; the page half is ``web/src/link/group.ts``.
"""

from __future__ import annotations

from collections.abc import Iterable
from pathlib import Path
from typing import Any

#: What a camera link can carry, in the order the page draws them.
CAMERA_CHANNELS = ("rotation", "pan", "zoom")

#: What ``link=`` may name: the camera's channels and the playhead.
LINKS = (*CAMERA_CHANNELS, "playhead")


def group_document(name: Any, scope: Any = None, link: bool | str | Iterable[str] | None = True) -> dict[str, Any]:
    """The ``linkGroup`` a page carries: its group's name, its scope, and the channels it shares (all four by default)."""
    if not isinstance(name, str) or not name:
        raise ValueError("link_group= takes a non-empty name, the same on every page that moves together")
    if scope is not None and (not isinstance(scope, str) or not scope):
        raise ValueError("link_scope= takes a non-empty name that keeps this group apart from a group of the same name on another board")
    if link is True or link is None:
        names: tuple[str, ...] = LINKS
    elif link is False:
        names = ()
    else:
        names = (link,) if isinstance(link, str) else tuple(link)
        unknown = [entry for entry in names if entry not in LINKS]
        if unknown:
            raise ValueError(f"link names {', '.join(map(repr, unknown))}; a link carries {', '.join(LINKS)}, or pass link=False for none")
    return {"name": name, **({"scope": scope} if scope else {}), "channels": [channel for channel in LINKS if channel in names]}


class Controls:
    """A page with no structure that drives every page of a link group.

    It plays and pauses the group, moves its frame and rate, turns every page's camera home or down a, b or c of the
    page's own cell, and bonds or frees each channel (rotation, pan, zoom, playhead) for every page. It shows where the
    group stands: the frame, the frame count (the longest page's) and how many pages are open.
    """

    def __init__(self, link_group: str, *, link_scope: str | None = None, link: bool | str | Iterable[str] | None = True) -> None:
        self.group = group_document(link_group, link_scope, link)

    def export(self, path: str | Path, player: str | Path | None = None) -> Path:
        """Write the control page as a folder, or one file for a ``.html`` path; ``player`` as for ``View.export``."""
        from .static_export import export_page

        return export_page(self, path, player)

    def __repr__(self) -> str:
        scope = f", link_scope={self.group['scope']!r}" if "scope" in self.group else ""
        return f"Controls(link_group={self.group['name']!r}{scope}, link={tuple(self.group['channels'])!r})"
