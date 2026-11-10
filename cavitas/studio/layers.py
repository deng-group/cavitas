"""Per-view layer operations, shared by notebooks and the agent channel."""
from __future__ import annotations

from collections.abc import MutableMapping
from copy import deepcopy
import re
from typing import Any

from .layer_binding import bind, structural, refuse, setting_keyword


class LayerMethods:
    @property
    def layers(self):
        return Layers(self)


class Layers(MutableMapping):
    def __init__(self, view):
        self.view = view

    def __getitem__(self, key):
        return deepcopy(self.view.document.get("layers", {})[key])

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
        sites = len(doc["sites"]) if isinstance(doc["sites"], list) else doc["sites"]["count"]
        description = bind(description, sites, max(doc.get("frames", {}).get("count", 1), len((self.view.selection or {}).get("items", []))))
        values = deepcopy(doc.get("layers", {}))
        values[id] = description
        self._conflicts(values, sites)
        agent = self.view.agent if notify else None
        if agent is not None and agent._live_pages():
            agent.send("view.layers", {"operation": "set", "id": id, "description": description})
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
        values = deepcopy(self.view.document["layers"])
        values.pop(id)
        self.view.document = {**self.view.document, "layers": values}

    @staticmethod
    def _conflicts(values, sites):
        owners, namespaces, keywords = {}, {}, {}
        for id, layer in values.items():
            namespace = layer.get("settings", {}).get("namespace")
            if namespace:
                if namespace in namespaces:
                    refuse(f"{id}.settings.namespace", f"a namespace distinct from layer {namespaces[namespace]}")
                namespaces[namespace] = id
                for name in layer["settings"]["schema"].get("properties", {}):
                    key = setting_keyword(namespace, name)
                    if key in keywords:
                        refuse(f"{id}.settings.{name}", f"a keyword distinct from layer {keywords[key]}")
                    keywords[key] = id
            time = layer["time"]
            for frame in [time["data"]] if time["mode"] == "static" else time["frames"]:
                for channel in (frame or {}).get("atomChannels", []):
                    selected = channel.get("sites", range(sites))
                    if isinstance(selected, dict):
                        import base64
                        import numpy as np
                        resource = layer["resources"][selected["resource"]]
                        selected = np.frombuffer(base64.b64decode(resource["data"]), dtype="<u4")
                    for site in selected:
                        key = (channel["target"], int(site))
                        if key in owners and owners[key] != id:
                            refuse(f"{id}.atomChannels.{key[0]}", f"exclusive site {site}; already owned by layer {owners[key]}")
                        owners[key] = id
