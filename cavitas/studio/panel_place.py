"""``panel_place=``: the page of the settings panel a view opens on, written into the scene as ``panelPlace``.

The places are the panel's own (``PANEL_PLACES`` in ``web/src/state/store.ts``): its home screen, a tile on it, or a
page under Settings. The Cloud page is left out because it belongs to a window that links servers, and a page built in
Python has none. A place named here outranks the one the browser remembers, and opens the panel.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

#: Every place ``panel_place=`` takes, in the order the panel shows them.
PANEL_PLACES = ("home", "cavities", "structure", "selection", "summary", "properties", "scene", "export", "settings",
                "preferences", "interaction", "cache", "features", "widgets")


def open_on_place(place: Any, options: dict[str, Any]) -> str:
    """Refuse a place the panel does not have, or a call that also closes the panel; otherwise open the panel."""
    if place == "cloud":
        raise ValueError(
            "panel_place='cloud' names the page of a window that links servers, and a page built in Python has none; "
            f"use one of {', '.join(PANEL_PLACES)}"
        )
    if place not in PANEL_PLACES:
        raise ValueError(f"panel_place is {place!r}; the panel opens on one of {', '.join(PANEL_PLACES)}")
    if options.get("panel_open", True) is False:
        raise ValueError(
            f"panel_place={place!r} opens the panel on that page and panel_open=False closes it; leave one of them out"
        )
    options["panel_open"] = True
    return place


def place_in_scene(document: dict[str, Any], place: str) -> None:
    """Write the place into the scene, refusing Properties on a scene with nothing for it to show."""
    if place == "properties" and not document.get("properties") and not _charted(document.get("layers")):
        raise ValueError(
            "panel_place='properties' opens on the energies, forces and stresses of each frame, and this view carries "
            "none: give frames that carry them (an extended XYZ with energies, a pymatgen Vasprun) or properties=, or open "
            "on another page"
        )
    document["panelPlace"] = place


def _charted(layers: Mapping[str, Any] | None) -> bool:
    for layer in (layers or {}).values():
        if isinstance(layer, Mapping) and layer.get("charts"):
            return True
    return False
