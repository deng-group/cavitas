"""Text printed on cavity markers: a cavity's own label, or words, a number or math the caller gives it.

``cavity_text=`` is a figure keyword of :func:`cavitas.save_frames` and of
:class:`cavitas.View`, beside ``atom_text=``::

    cavity_text=True                              # every cavity drawn, its own label
    cavity_text="A"                               # a family: every A cavity, its label; or one label, "A1"
    cavity_text={"A1": "LC", "B3": "SC"}          # those cavities, that text
    cavity_text={"A": "large", "B": "small"}      # a family gives every member the same text
    cavity_text={"cavities": {"A1": "2.35 $\\AA$"}, "size": 10, "color": "#1F1E1C", "periodic": False}
    cavity_text=[{"cavities": "A"}, {"cavities": {"B1": "SC"}, "size": 9}]
    cavity_text={"cavities": True, "leader": True}  # a text a nearer cavity's hides moves out on a leader

A family is a label with its number dropped, as ``A`` for A1 and A2. A label
named beside its own family keeps its own text. ``web/src/viewer/cavity-text.ts``
prints each one at its marker's centre, near-black in a white border as on
atoms. A cavity behind another, whose centre the nearer one's text holds, is
left out with a warning, or with ``leader=True`` has its text moved out on a
line to its own marker. ``docs/cavity-text.md`` is the guide.
"""

from __future__ import annotations

from typing import Any, Mapping

from .arrows import _number
from .atom_text import _written
from .labels import HALO, halo_fields, label_runs

#: What one spec is when the call leaves a key out.
DEFAULTS: dict[str, Any] = {"size": None, "color": None, "periodic": False, "leader": False}
OPTIONS = {"cavities", *DEFAULTS, *HALO}


def cavity_text_specs(value: Any, document: Mapping[str, Any]) -> list[dict[str, Any]]:
    """The ``cavityText`` a document carries for ``value``, refused by name if it is not one."""
    if value is None or value is False or (isinstance(value, (list, tuple, Mapping)) and not len(value)):
        return []
    entries = value if isinstance(value, (list, tuple)) and all(isinstance(entry, Mapping) for entry in value) else [value]
    return [_spec(entry, document) for entry in entries]


def _spec(entry: Any, document: Mapping[str, Any]) -> dict[str, Any]:
    options = entry if isinstance(entry, Mapping) and set(entry) <= OPTIONS else {"cavities": entry}
    halo = halo_fields(options, "cavity_text")
    spec = {**DEFAULTS, "cavities": True, **options}
    size = spec["size"]
    if size is not None and (not _number(size) or size <= 0):
        raise ValueError(f"cavity_text size= is pixels above 0, or None to fit the markers; not {size!r}")
    if spec["color"] is not None and not isinstance(spec["color"], str):
        raise ValueError(f"cavity_text color= is a CSS colour such as '#ffffff', or None for near-black; not {spec['color']!r}")
    for key in ("periodic", "leader"):
        if not isinstance(spec[key], bool):
            raise ValueError(f"cavity_text {key}= is True or False; not {spec[key]!r}")
    written = _chosen(spec["cavities"], document)
    return {
        "labels": list(written),
        "texts": list(written.values()),
        "runs": [label_runs(text) for text in written.values()],
        "size": None if size is None else float(size),
        "color": spec["color"],
        "periodic": spec["periodic"],
        "leader": spec["leader"],
        **halo,
    }


def _chosen(given: Any, document: Mapping[str, Any]) -> dict[str, str]:
    """Each chosen cavity's label and its text, in the document's order."""
    cavities = document.get("cavities") or []
    if not cavities:
        raise ValueError(
            "cavity_text needs cavity markers, and this scene carries none; draw a structure whose cavities "
            "cavitas finds, or pass cavities=find_cavities(...)"
        )
    labels = [cavity["label"] for cavity in cavities]
    if not all(labels):
        raise ValueError("cavity_text names cavities by label, and some here have none; pass the list find_cavities returned")
    family = {cavity["label"]: cavity.get("group") or cavity["label"] for cavity in cavities}
    if given is True:
        return {label: label for label in labels}
    if isinstance(given, Mapping):
        named = {str(key): _written(text, "a cavity") for key, text in given.items()}
    elif isinstance(given, str):
        named = {given: None}
    elif isinstance(given, (list, tuple)) and all(isinstance(name, str) for name in given):
        named = dict.fromkeys(given)
    else:
        raise ValueError(f"cavity_text cavities= is True, a label, a family, a list of them, or {{label or family: text}}; not {given!r}")
    unknown = [name for name in named if name not in family and name not in family.values()]
    if unknown:
        raise ValueError(f"cavity_text names {', '.join(map(repr, unknown))}; the cavities are {', '.join(labels)}")
    chosen = {}
    for label in labels:
        name = label if label in named else family[label] if family[label] in named else None
        if name is not None:
            chosen[label] = label if named[name] is None else named[name]
    return chosen
