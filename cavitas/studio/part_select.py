"""Which sites and bonds a part names: its selectors, resolved to indices.

Split from :mod:`cavitas.studio.parts` by job. That module decides what a part
is and how it is drawn; this one only turns a caller's selector -- a shortcut,
a list of indices, the neighbours along the scene's bonds, or bonds named
outright -- into the indices the document writes.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

#: The selectors that name a set without listing it. They are resolved on every
#: run rather than stored, so a structure re-analysed with a different bonding
#: rule gets the guests that rule found and not the ones the last one did.
SHORTCUTS = ("guest", "framework", "all")


def sites_from(
    selector: Any,
    *,
    name: str,
    count: int,
    guests: frozenset[int],
) -> list[int]:
    """One selector resolved to the site indices it names."""
    if isinstance(selector, str):
        if selector == "guest":
            return sorted(guests)
        if selector == "framework":
            return [index for index in range(count) if index not in guests]
        if selector == "all":
            return list(range(count))
        raise ValueError(
            f"part {name!r} asks for {selector!r}, which is not a selector this build "
            f"knows. The ones it knows are {', '.join(repr(word) for word in SHORTCUTS)}, "
            "or a list of site indices."
        )
    if isinstance(selector, Mapping):
        raise TypeError(f"part {name!r} nests a mapping inside 'sites'; give indices or a selector")
    try:
        indices = [int(index) for index in selector]
    except TypeError as error:
        raise TypeError(
            f"part {name!r} is a {type(selector).__name__}; give a selector "
            f"({', '.join(repr(word) for word in SHORTCUTS)}), a list of site indices, "
            "or a mapping carrying 'sites'."
        ) from error
    return list(dict.fromkeys(indices))


def bonded_sites(
    elements: Any, *, name: str, sites: Sequence[int], symbols: Sequence[str], bonds: Sequence[tuple[int, int]]
) -> list[int]:
    """The neighbours of ``sites`` along ``bonds`` that are one of ``elements`` (``True``: any)."""
    wanted = None if elements is True else {elements} if isinstance(elements, str) else set(elements)
    held = set(sites)
    found = sorted(
        {end for first, second in bonds for start, end in ((first, second), (second, first))
         if start in held and end not in held and (wanted is None or symbols[end] in wanted)}
    )
    if not found:
        which = "neighbour" if wanted is None else f"{' or '.join(sorted(wanted))} neighbour"
        raise ValueError(
            f"part {name!r} asks with_bonded={elements!r}, but no bond in this scene joins its sites "
            f"to a {which}. Name the sites outright, or check the bonding rule."
        )
    return found


def bonds_from(entries: Any, *, name: str, count: int) -> list[dict[str, Any]]:
    """The bonds a part names outright, as the document already writes one.

    A pair, and the hop to the neighbouring cell when the two ends do not stand
    in the same one -- which is how this document has always written a bond that
    crosses a face, and how OVITO writes one for the same reason.
    """
    bonds: list[dict[str, Any]] = []
    for entry in entries or ():
        if isinstance(entry, Mapping):
            start, end, image = entry.get("start"), entry.get("end"), entry.get("image")
        elif len(tuple(entry)) == 3:
            start, end, image = tuple(entry)
        else:
            (start, end), image = tuple(entry), None
        pair = {"start": int(start), "end": int(end)}
        for site in (pair["start"], pair["end"]):
            if site < 0 or site >= count:
                raise IndexError(f"part {name!r} names a bond at site {site}, which is not a site")
        if image is not None:
            pair["image"] = [int(value) for value in image]
        bonds.append(pair)
    return bonds
