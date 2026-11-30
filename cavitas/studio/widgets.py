"""The ``widgets=`` keyword: the settings that stand on the scene as controls of their own.

``widgets=["cavity_mode", "fog"]`` is one set, named ``"This view"``, put in use; ``widgets={"Cavities": [...],
"Light": [...]}`` is several named sets, the first in use. Each entry names a setting by its Python keyword
(``"cavity_mode"``), the snake-case spelling of its key, or the key itself (``"cavityMode"``); the page stores the key,
lays the widgets along the scene's foot, and keeps the sets beside the ones this device already holds. A name that is
no setting is refused with the nearest ones.
"""
from __future__ import annotations

import difflib
import re
from collections.abc import Mapping, Sequence
from typing import Any

from cavitas import settings

#: The most widgets one set holds, as ``WIDGETS_PER_SET`` in ``web/src/settings/widget-sets.ts``.
LIMIT = 12

#: The settings that cannot stand on the scene, as ``NOT_WIDGETS`` in ``web/src/settings/widget-names.ts``: each would
#: hide or rearrange the controls it stands among.
NOT_WIDGETS = frozenset({"showChrome", "chromeOnHover", "showPanelToggle", "panelOpen", "panelWidth", "widgets"})


def widgets_setting(given: Any) -> dict[str, Any]:
    """The ``widgets`` setting a list of names, or a mapping of set names to lists, stands for.

    The setting's own form, ``{"active": ..., "sets": [...]}`` as ``view.state`` reports it, is taken as it is and
    checked against the schema with every other setting.
    """
    if isinstance(given, Mapping) and set(given) == {"active", "sets"}:
        return dict(given)
    if isinstance(given, Mapping):
        named = list(given.items())
    elif isinstance(given, (str, Sequence)):
        named = [("This view", [given] if isinstance(given, str) else given)]
    else:
        raise ValueError(f"widgets= is a list of setting names such as ['cavity_mode', 'fog'], or sets of them by name; not {given!r}")
    if not named:
        raise ValueError("widgets= names at least one set")
    sets = []
    for name, names in named:
        if not isinstance(name, str) or not name.strip():
            raise ValueError(f"widgets= names each set with some text; not {name!r}")
        stem = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "set"
        identity = stem
        number = 2
        while any(entry["id"] == identity for entry in sets):
            identity = f"{stem}-{number}"
            number += 1
        widgets = []
        for key in _keys(names):
            widgets.append({"key": key})
        sets.append({"id": identity, "name": name.strip()[:40], "widgets": widgets})
    return {"active": sets[0]["id"], "sets": sets}


def _keys(given: Any) -> list[str]:
    if isinstance(given, str) or not isinstance(given, Sequence):
        raise ValueError(f"widgets= takes a list of setting names for each set; not {given!r}")
    keys = settings.keys()
    names = settings.by_python_name()
    snake = {}
    for key in keys:
        snake["".join("_" + letter.lower() if letter.isupper() else letter for letter in key)] = key
    chosen: list[str] = []
    for name in given:
        key = name if name in keys else names.get(name) or snake.get(name)
        if key in NOT_WIDGETS:
            raise ValueError(f"widgets= cannot hold {name!r}: it hides or moves the controls the widgets stand among")
        if key is None:
            close = difflib.get_close_matches(str(name), sorted(names), n=3)
            hint = f"; the nearest are {', '.join(close)}" if close else ""
            raise ValueError(f"widgets= names settings by their keyword; {name!r} is not one{hint}")
        if key not in chosen:
            chosen.append(key)
    if len(chosen) > LIMIT:
        raise ValueError(f"widgets= takes at most {LIMIT} settings a set; {len(chosen)} were named")
    return chosen
