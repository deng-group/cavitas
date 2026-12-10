"""The keywords a view is called with, sorted into the settings, the opening camera and the box they set.

The settings themselves are declared once, in the `web/` build's schema; this
reads that registry and gives every setting its Python keyword.
"""

from __future__ import annotations

import json
import math
import re
from collections.abc import Mapping
from functools import lru_cache
from pathlib import Path
from typing import Any

from .. import settings as _settings


#: The settings registry, written by the `web/` build from `web/src/settings/`.
#:
#: It ships in the wheel beside the bundle and for the same reason: the package
#: cannot run vite at import time. It is read through the settings component
#: (:mod:`cavitas.settings`), which is what stops this side of the language
#: boundary keeping its own list of what a setting is -- which it did, and which
#: went out of step.
SETTINGS_SCHEMA_PATH = _settings.SCHEMA_PATH


def settings_schema() -> dict[str, Any]:
    """Every setting, with its type, the value the panel opens on, its scope, place and Python keyword."""
    return _settings.schema()


#: Every panel control's Python keyword, written by the `web/` build from the same registry as the schema.
PYTHON_PARAMETERS_PATH = Path(__file__).with_name("assets") / "python-parameters.json"


@lru_cache(maxsize=1)
def python_parameters() -> dict[str, Any]:
    """Each keyword a panel control is reached by, with its kind, type, default and help."""
    return json.loads(PYTHON_PARAMETERS_PATH.read_text(encoding="utf-8"))


#: Style settings the Python API exposes, and the client key each one sets.
#: A setting has exactly one name, declared beside it in the registry, so copied
#: snippets and hand-written calls cannot disagree about aliases.
#:
#: `repeat` is the one setting left out: it is a parameter of :class:`View` in
#: its own right, because it decides how much geometry the document carries
#: rather than how that geometry is painted.
STYLE_ARGUMENTS = {
    keyword["python"]: keyword["key"] for keyword in python_parameters()["keywords"] if keyword["kind"] == "setting"
}

#: The opening camera, named the way the scene panel's own fields name it.
#: These are kept apart from :data:`STYLE_ARGUMENTS` because they are not
#: settings: the panel reads a setting on every draw and reads the camera once,
#: when the scene is first framed, after which the mouse owns it.
CAMERA_ARGUMENTS = {
    "camera_angles": "angles",
    "camera_offset": "offset",
    "camera_zoom": "zoom",
    "length_scale": "scale",
    "camera_view": "view",
    "camera_fit": "fit",
}


def _split_named(options: dict[str, Any], names: Mapping[str, str]) -> dict[str, Any]:
    """Pull one named group of client-side settings out of a call's arguments."""
    taken = {}
    for name, key in names.items():
        if name in options:
            taken[key] = options.pop(name)
    return taken


def _box_as_window(options: dict[str, Any]) -> None:
    """``box=`` and its retired spellings ``window=`` and ``center_on=``, as the one ``window`` setting."""
    from .cell_origin import window_from_box, window_from_center_on

    given = [name for name in ("box", "window", "center_on") if name in options]
    if len(given) > 1:
        raise ValueError(f"{' and '.join(given)} are the same setting; give box only")
    if "box" in options:
        options["window"] = window_from_box(options.pop("box"))
    elif "center_on" in options:
        options["window"] = window_from_center_on(options.pop("center_on"))


def _split_style(options: dict[str, Any], structure: Any = None) -> dict[str, Any]:
    """Pull the client-side style settings out of a call's keyword arguments.

    The client keys are exposed under one readable Python keyword each. Unknown
    keywords remain in ``options`` and are rejected by scene construction rather
    than silently ignored. The figure keywords' short forms (``axes="top-right"``,
    ``theme="dark"``) are expanded first, in :func:`cavitas.studio.figure.expand_figure`.
    """
    from .cell_origin import resolved_window
    from .cut_plane import resolved_cut
    from .figure import expand_figure

    expand_figure(options)
    _box_as_window(options)
    if "window" in options:
        options["window"] = resolved_window(options["window"], structure)
    if "cut" in options:
        options["cut"] = resolved_cut(options["cut"])
    for key in {name: key for name, key in STYLE_ARGUMENTS.items()}.values():
        given = [name for name, target in STYLE_ARGUMENTS.items() if target == key and name in options]
        if len(given) > 1 and len({_comparable(options[name]) for name in given}) > 1:
            raise ValueError(
                f"{' and '.join(sorted(given))} are the same setting and disagree"
            )
    named = {key: name for name, key in STYLE_ARGUMENTS.items() if name in options}
    style = _split_named(options, STYLE_ARGUMENTS)
    rules = settings_schema()["properties"]
    for key, value in style.items():
        refusal = _refusal(named[key], value, rules[key])
        if refusal:
            raise ValueError(refusal)
    return style


def _refusal(name: str, value: Any, rule: Mapping[str, Any]) -> str | None:
    """Why ``value`` is not a value the schema allows for one setting, or ``None``.

    Read off the schema, so a choice or a pair added in ``web/src/settings/``
    is refused by name here without a line of its own.
    """
    choices = rule.get("enum") or next((option["enum"] for option in rule.get("anyOf", ()) if "enum" in option), None)
    pair = next((option for option in rule.get("anyOf", ()) if option.get("type") == "array"), None)
    pattern = next((option["pattern"] for option in rule.get("anyOf", ()) if "pattern" in option), rule.get("pattern"))
    if pattern is not None and value is not None and not (isinstance(value, str) and re.fullmatch(pattern, value)):
        return f"{name} must match {pattern} or be None, not {value!r}"
    if choices is not None and (pair is None or isinstance(value, str)):
        if value in choices:
            return None
        quoted = [repr(choice) for choice in choices]
        numbers = f", or {pair['minItems']} numbers" if pair is not None else ""
        return f"{name} must be {', '.join(quoted[:-1])} or {quoted[-1]}{numbers}"
    if pair is not None and value is not None and not (
        isinstance(value, (list, tuple))
        and len(value) == pair["minItems"]
        and all(isinstance(entry, (int, float)) and not isinstance(entry, bool) for entry in value)
    ):
        return f"{name} must be {pair['minItems']} numbers or None, not {value!r}"
    for entry, bound in zip(value if pair is not None and value is not None else (), pair["prefixItems"] if pair else ()):
        low, high = bound.get("minimum", -math.inf), bound.get("maximum", math.inf)
        if not low <= entry <= high:
            return f"{name} must lie between {low} and {high}, not {value!r}"
    return None


def _comparable(value: Any) -> Any:
    """One setting's value, in a form two spellings of it can be compared by.

    Booleans and the numbers people write for them are the same answer: an
    alias given ``1`` where its partner was given ``True`` is agreement, not a
    contradiction, and refusing it would be pedantry rather than safety.
    """
    if isinstance(value, bool):
        return bool(value)
    if isinstance(value, (int, float)):
        return bool(value) if value in (0, 1) else float(value)
    if isinstance(value, list):
        return tuple(value)
    return value


def _split_camera(options: dict[str, Any]) -> dict[str, Any]:
    """Pull the opening camera out of a call's keyword arguments."""
    return _split_named(options, CAMERA_ARGUMENTS)
