"""What the agent channel needs from the component that draws views, supplied by that component.

The agent never imports the studio (``spec/library/components.md``): the studio hands these over when it is
imported, and the channel asks for them by name. A name nobody supplied is refused with the import that would.
"""

from __future__ import annotations

from typing import Any

from ..identity import Refused

#: Every name the channel asks for, and what it is.
NEEDS = {
    "View": "the view class, opened on a path",
    "settings_schema": "the settings a view accepts, as JSON Schema",
    "mark_fields": "arrows, text and atom text resolved against a view's document",
    "stills": "pictures of a document, drawn exactly at a size",
    "link_hub": "the interpreter's link hub, which the channel's session mounts on",
    "session_token": "the token every session of this interpreter carries",
    "read_body": "a capped HTTP request body",
    "send_json": "a small JSON answer",
    "send_empty": "an empty answer with a status",
    "layer_structure": "a layer payload checked against its published JSON Schema",
}

_supplied: dict[str, Any] = {}


def supply(**parts: Any) -> None:
    """Hand the channel what it needs; called by the studio as it is imported."""
    unknown = sorted(set(parts) - set(NEEDS))
    if unknown:
        raise TypeError(f"the agent channel needs no {', '.join(unknown)}; it needs {', '.join(NEEDS)}")
    _supplied.update(parts)


#: The component that supplies these when nothing has yet: loaded by name the first time a part is needed, as a
#: plugin is, so the agent stays importable (and quick to import) on its own and still never names the studio's code.
PROVIDER = "cavitas.studio"


def need(name: str) -> Any:
    """One part the studio supplied, loading the provider the first time anything is needed."""
    if name not in _supplied:
        import importlib

        importlib.import_module(PROVIDER)
    if name not in _supplied:
        raise Refused(f"no view component has supplied {NEEDS[name]} ({name})", f"import {PROVIDER}")
    return _supplied[name]
