"""The version of the feature interface, and the ranges a feature may ask of it (``web/src/feature/version.ts``)."""

from __future__ import annotations

import re

#: The version of the feature interface and of the layer descriptions, as ``web/src/engine/layers/migrate.ts`` has it.
ENGINE_API = "0.2.0"

_PART = re.compile(r"(\^|~|>=|<=|>|<|=)?v?(\d+|[x*])(?:\.(\d+|[x*]))?(?:\.(\d+|[x*]))?", re.ASCII)

Version = tuple[int, int, int]


def _span(text: str) -> tuple[Version | None, Version | None] | None:
    """The versions one comparator takes in, as the least and the first past them; None for text that is no comparator."""
    found = _PART.fullmatch(text)
    if found is None:
        return None
    given = [int(part) for part in found.groups()[1:] if part is not None and part.isdigit()]
    least = (*given, 0, 0, 0)[:3]

    def past(place: int) -> Version | None:
        return None if place < 0 else (*least[:place], least[place] + 1, 0, 0)[:3]

    whole = past(len(given) - 1)
    match found.group(1):
        case ">=":
            return least, None
        case ">":
            return whole, None
        case "<":
            return None, least
        case "<=":
            return None, whole
        case "~":
            return least, past(min(1, len(given) - 1))
        case "^":
            first = next((place for place, part in enumerate(given) if part > 0), len(given) - 1)
            return least, past(first)
    return least, whole


def satisfies(range_: str, version: str = ENGINE_API) -> bool | None:
    """Whether ``version`` lies in a semver range such as ``>=0.2 <0.3``, ``^0.2`` or ``0.2.x || 0.3``; None for a range that cannot be read."""
    at = tuple(int(part) for part in version.split("."))
    fits = False
    for choice in range_.split("||"):
        every = True
        for word in re.sub(r"([<>=~^])\s+", r"\1", choice).split() or [""]:
            allowed = _span(word)
            if allowed is None:
                return None
            least, past = allowed
            if (least is not None and at < least) or (past is not None and at >= past):
                every = False
        fits = fits or every
    return fits
