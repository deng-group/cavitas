"""The settings the layers of a view declare, named as keywords of :class:`cavitas.View` (``spec/panel/python-parameters.md``)."""
from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from .layer_binding import setting_keyword


def with_layer_settings(layers: Mapping[str, Any], options: dict[str, Any]) -> dict[str, Any]:
    """``layers`` with every setting that ``options`` names by its keyword at the value given, those keywords taken out of ``options``.

    Layers of one feature share a namespace, so one keyword sets the setting in each of them.
    """
    given = {}
    changed = dict(layers)
    for layer_id, description in layers.items():
        settings = description.get("settings") if isinstance(description, Mapping) else None
        if not settings:
            continue
        values = dict(settings.get("values", {}))
        for name in settings.get("schema", {}).get("properties", {}):
            keyword = setting_keyword(settings.get("namespace", ""), name)
            if keyword in options:
                given[keyword] = options.pop(keyword)
            if keyword in given:
                values[name] = given[keyword]
        changed[layer_id] = {**description, "settings": {**settings, "values": values}}
    return changed
