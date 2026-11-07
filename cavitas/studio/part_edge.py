"""How a part's border is drawn: its keys, its defaults, and how they are read.

Split from :mod:`cavitas.studio.parts`, which says what a part holds; this says
how the line round it is drawn. :func:`edge_from` is the only reader of the
``edge*`` keys, so every border in a scene is spelled one way.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

#: The edge a part wears when it does not say. These are the guest edge's own
#: defaults, read from `web/src/state/defaults.ts`, because a part and a guest
#: wearing lines of different widths by default would be two vocabularies for
#: one mark.
DEFAULT_EDGE_COLOR = "#ffffff"
DEFAULT_EDGE_WIDTH = 0.06
DEFAULT_EDGE_THROUGH = True
DEFAULT_EDGE_OPACITY = 1.0

#: What a part's mapping may say about its border.
EDGE_KEYS = (
    "edge",
    "edge_color",
    "edge_width",
    "edge_through",
    "edge_opacity",
    "edge_group",
    "edge_copies",
)

#: Which drawn copies of a part its border goes round: every one, or one whole copy of each molecule.
EDGE_COPIES = ("all", "one")

#: What a border may be drawn through: every atom in front (``True``), none
#: (``False``), or every atom except the edged parts nearer the camera
#: (``"parts"``).
EDGE_THROUGH = (True, False, "parts")


def _through(given: Any, name: str) -> bool | str:
    """``edge_through`` checked: ``True``, ``False`` or ``"parts"``.

    A bool, or a 0 or 1 a caller computed, keeps the reading it always had.
    Any other value -- a misspelt ``"part"`` above all -- raises rather than
    being read as truthy and quietly drawn as ``True``.
    """
    if given == "parts":
        return "parts"
    if isinstance(given, bool) or given in (0, 1):
        return bool(given)
    raise ValueError(
        f"part {name!r} edge_through= is True (through every atom in front), False "
        f"(hidden by them) or 'parts' (hidden only by edged parts in front); not {given!r}"
    )


def edge_from(source: Mapping[str, Any], name: str) -> dict[str, Any] | None:
    """How this part is traced, or ``None`` when it asked not to be.

    Naming a part is asking for it to be marked, so the edge is on unless the
    part says otherwise: the only reason to name a set of atoms in this release
    is to find them again, and making every caller also say ``edge=True`` would
    be ceremony around the one thing the feature does.

    ``edge_through`` is ``True`` (the border shows through every atom in front
    of the part), ``False`` (it is hidden by them), or ``"parts"`` (it shows
    through every atom except those of the edged parts nearer the camera, so of
    two outlined molecules one behind the other the front one covers the back
    one's border while both still show through the framework).

    ``edge_group`` names a silhouette several parts share. An edge is normally
    cut from its own part's union, so two parts drawn over each other are traced
    separately; parts naming the same group are traced as one shape instead,
    while each keeps its own fill. That is the difference between a stack of
    outlined layers and one outline around the whole stack, and it is the only
    way to have the second without merging the layers themselves.

    ``edge_copies="one"`` outlines one whole drawn copy of each molecule of the
    part rather than every copy: a formate cut by a cell face and completed
    across it is outlined once, and the half of it periodic context draws at the
    opposite face is drawn but not outlined.
    """
    stated = source.get("edge")
    if stated is False or ("edge" in source and stated is None):
        return None
    nested = stated if isinstance(stated, Mapping) else {}
    drawn = {
        "color": str(source.get("edge_color", nested.get("color", DEFAULT_EDGE_COLOR))),
        "width": float(source.get("edge_width", nested.get("width", DEFAULT_EDGE_WIDTH))),
        "through": _through(source.get("edge_through", nested.get("through", DEFAULT_EDGE_THROUGH)), name),
        "opacity": float(source.get("edge_opacity", nested.get("opacity", DEFAULT_EDGE_OPACITY))),
    }
    group = source.get("edge_group", nested.get("group"))
    if group is not None:
        drawn["group"] = str(group)
    copies = source.get("edge_copies", nested.get("copies", "all"))
    if copies not in EDGE_COPIES:
        raise ValueError(
            f"part {name!r} edge_copies= is 'all' (every drawn copy outlined) or 'one' "
            f"(one whole copy of each molecule); not {copies!r}"
        )
    if copies == "one":
        drawn["copies"] = "one"
    return drawn
