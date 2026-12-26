"""Per-view layer operations, shared by notebooks and the agent channel."""
from __future__ import annotations

from collections.abc import MutableMapping
import re
import time
from typing import Any

import numpy as np

from ..agent.channel import COMMAND_LIFE
from .codec_blocks import ScenePieces
from .layer_arrays import copied, refuse, served
from .layer_binding import bind, setting_keyword, structural


class LiveLayers:
    """The arrays of the layers set on pages already open, served as the arrays of an opening page are."""

    def __init__(self) -> None:
        self.pieces = ScenePieces()
        self._replaced: dict[str, list[tuple[float, set[int]]]] = {}
        self._used: dict[str, set[int]] = {}

    def message(self, id: str, description: dict[str, Any], life: float) -> dict[str, Any]:
        """What a page is told to draw ``description`` as layer ``id``. The arrays it takes the place of stay served for ``life`` seconds, for a page that has yet to read the message before this one."""
        from .stream_serving import register_scene, standalone_url

        used: set[int] = set()

        def serve(array: np.ndarray, dtype: str) -> str:
            number = self.pieces.serve(array, dtype)
            used.add(number)
            return f"{self.pieces.token}:{number}"

        sent = {"operation": "set", "id": id, "description": served(description, serve)}
        if used:
            register_scene(self.pieces)
            sent["source"] = {"token": self.pieces.token, "urls": ["frames", standalone_url()]}
        self.replace(id, used, life)
        return sent

    def replace(self, id: str, used: set[int], life: float) -> None:
        now = time.monotonic()
        self._replaced.setdefault(id, []).append((now, self._used.pop(id, set())))
        if used:
            self._used[id] = used
        self._replaced = {key: kept for key, sets in self._replaced.items() if (kept := [(at, held) for at, held in sets if held and now - at < life])}
        wanted = set().union(*self._used.values(), *(held for sets in self._replaced.values() for _, held in sets))
        self.pieces.arrays = [held if number in wanted else None for number, held in enumerate(self.pieces.arrays)]


class LayerMethods:
    @property
    def layers(self):
        return Layers(self)


class Layers(MutableMapping):
    def __init__(self, view):
        self.view = view

    def __getitem__(self, key):
        return copied(self.view.document.get("layers", {})[key])

    def __iter__(self):
        return iter(self.view.document.get("layers", {}))

    def __len__(self):
        return len(self.view.document.get("layers", {}))

    def __setitem__(self, key, value):
        self.set(key, value)

    def __delitem__(self, key):
        self.remove(key)

    def set(self, id: str, description: dict[str, Any], *, notify=True):
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}", id):
            refuse("id", "a nonempty layer identifier")
        doc = self.view.document
        sites = doc["sites"]["count"] if isinstance(doc["sites"], dict) else len(doc["sites"])
        description = bind(description, sites, max(doc.get("frames", {}).get("count", 1), len((self.view.selection or {}).get("items", []))))
        values = {**doc.get("layers", {}), id: description}
        self._conflicts(values, sites)
        agent = self.view.agent if notify else None
        if agent is not None and agent._live_pages():
            agent.send("view.layers", self._live().message(id, description, COMMAND_LIFE))
        self.view.document = {**doc, "layers": values}

    def update(self, id: str, patch: dict[str, Any]):
        if id not in self:
            refuse(id, "an existing layer for update")
        patch = structural(patch, "layers-patch.schema.json")
        value = self[id]
        for key, field in patch.items():
            if field is None:
                value.pop(key, None)
            else:
                value[key] = field
        self.set(id, value)

    def remove(self, id: str):
        if id not in self:
            return
        agent = self.view.agent
        if agent._live_pages():
            agent.send("view.layers", {"operation": "remove", "id": id})
            self._live().replace(id, set(), COMMAND_LIFE)
        values = {key: layer for key, layer in self.view.document["layers"].items() if key != id}
        self.view.document = {**self.view.document, "layers": values}

    def _live(self) -> LiveLayers:
        return self.view.__dict__.setdefault("_live_layers", LiveLayers())

    @staticmethod
    def _conflicts(values, sites):
        namespaces, keywords, owners = {}, {}, {}
        for id, layer in values.items():
            namespace = layer.get("settings", {}).get("namespace")
            before = namespaces.get(namespace)
            # Layers of one feature share its settings: the same namespace, declaring the same properties.
            shared = before is not None and values[before]["settings"]["schema"] == layer["settings"]["schema"]
            if before is not None and not shared:
                refuse(f"{id}.settings.namespace", f"a namespace distinct from layer {before}, or the same settings schema")
            if namespace and not shared:
                namespaces[namespace] = id
                for name in layer["settings"]["schema"].get("properties", {}):
                    key = setting_keyword(namespace, name)
                    if key in keywords:
                        refuse(f"{id}.settings.{name}", f"a keyword distinct from layer {keywords[key]}")
                    keywords[key] = id
            time = layer["time"]
            for frame in [time["data"]] if "data" in time else time["frames"]:
                for channel in (frame or {}).get("atomChannels", []):
                    selected = _sites(layer, channel.get("sites"), sites)
                    held = owners.setdefault(channel["target"], {})
                    for owner, taken in held.items():
                        if owner != id and np.any(taken[selected]):
                            refuse(f"{id}.atomChannels.{channel['target']}", f"exclusive site {int(selected[np.argmax(taken[selected])])}; already owned by layer {owner}")
                    held.setdefault(id, np.zeros(sites, dtype=bool))[selected] = True


def _sites(layer, selected, sites):
    """The sites a channel names, as indices; every site where it names none."""
    if selected is None:
        return np.arange(sites)
    if isinstance(selected, dict) and "frames" in selected:
        selected = selected["frames"] if isinstance(selected["frames"], np.ndarray) else _named(layer, selected["frames"])
        return np.unique(selected)
    return np.asarray(_named(layer, selected) if isinstance(selected, dict) else selected, dtype=np.int64)


def _named(layer, reference):
    from .layer_binding import _resources

    name = reference["resource"]
    return _resources({name: layer["resources"][name]})[name].astype(np.int64)
