"""Where the settings of features stand as a view opens: ``feature_settings=`` and the keywords (``spec/engine/extensions.md``)."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from typing import Any

#: The features every viewer has, which are not installed.
BUILT_IN = ("cavitas.bio", "cavitas.cavity")


def namespace_of(id: str) -> str:
    """What a feature's settings stand under: its id, as a Python name is written (``namespaceOf`` in ``web/src/lib/feature-id.ts``)."""
    return re.sub(r"(^|\.)(\d)", r"\1n\2", id.lower().replace("-", "_"))


def feature_settings(given: Mapping[str, Mapping[str, Any]], listed: Iterable[Mapping[str, Any]]) -> dict[str, dict[str, Any]]:
    """``given`` by namespace, for features named by their id as it is written; one this page does not run is refused by name.

    A setting's name is checked by the page, where the feature declares it.
    """
    settings: dict[str, dict[str, Any]] = {}
    features = [*({"id": id, "on": True} for id in BUILT_IN), *listed]
    for feature, values in given.items():
        if not isinstance(values, Mapping) or not all(isinstance(value, (bool, int, float, str)) for value in values.values()):
            raise ValueError(f"feature_settings[{feature!r}] must be a mapping of a setting's name to a number, a text or True or False, not {values!r}")
        named = [each for each in features if namespace_of(each["id"]) == namespace_of(feature)]
        if not named:
            raise ValueError(f"feature_settings[{feature!r}]: this view runs no such feature; it runs {', '.join(each['id'] for each in features if each['on'])}")
        if not named[0]["on"]:
            raise ValueError(f"feature_settings[{feature!r}]: {named[0]['id']} is turned off; turn it on with cavitas feature on {named[0]['id']}, or name it in features=")
        settings.setdefault(namespace_of(feature), {}).update(values)
    return settings


def settings_by_keyword(options: Mapping[str, Any], listed: Iterable[Mapping[str, Any]]) -> dict[str, dict[str, Any]]:
    """The ``options`` that name a setting of a feature, such as ``org_example_drift_radius``, by the feature's id."""
    found: dict[str, dict[str, Any]] = {}
    prefixes = sorted(((namespace_of(id).replace(".", "_") + "_", id) for id in (*BUILT_IN, *(each["id"] for each in listed))), key=lambda each: -len(each[0]))
    for keyword, value in options.items():
        for prefix, id in prefixes:
            if keyword.startswith(prefix) and len(keyword) > len(prefix):
                found.setdefault(id, {})[keyword[len(prefix):]] = value
                break
    return found
