"""Text printed on atoms: a site's index, or a letter, symbol or value the caller gives it.

``atom_text=`` is a figure keyword of :func:`cavitas.save_frames` and of
:class:`cavitas.View`::

    atom_text=True                         # every atom drawn, its site index (0-based)
    atom_text="H"                          # an element, or a part name; or a list of indices
    atom_text={20: 1, 21: 2, 22: "$a$"}    # those atoms, those values
    atom_text={"sites": "O", "start": 1, "size": 9, "color": "#ffffff"}
    atom_text=[{"sites": "H"}, {"sites": {40: "Zn1"}}]

``web/src/viewer/atom-text.ts`` prints each one on its atom, near-black in a
white border so it reads whatever stands behind it; ``docs/atom-text.md`` is
the guide.
"""

from __future__ import annotations

import numbers as _real
from typing import Any, Mapping

from .arrows import _number, _sites
from .labels import HALO, halo_fields, label_runs

#: What one spec is when the call leaves a key out.
DEFAULTS: dict[str, Any] = {"start": 0, "size": None, "color": None}


def atom_text_specs(value: Any, document: Mapping[str, Any]) -> list[dict[str, Any]]:
    """The ``atom_text`` a document carries for ``value``, refused by name if it is not one."""
    if value is None or value is False or (isinstance(value, (list, tuple)) and not len(value)):
        return []
    if isinstance(value, (list, tuple)) and all(isinstance(entry, Mapping) for entry in value):
        return [_spec(entry, document) for entry in value]
    if isinstance(value, Mapping) and value and all(isinstance(key, str) for key in value):
        return [_spec(value, document)]
    return [_spec({"sites": value}, document)]


def _spec(entry: Mapping[str, Any], document: Mapping[str, Any]) -> dict[str, Any]:
    unknown = sorted(set(entry) - {"sites", *DEFAULTS, *HALO}, key=str)
    if unknown:
        raise ValueError(f"atom_text takes sites, {', '.join(DEFAULTS)}, {', '.join(HALO)}; not {', '.join(map(str, unknown))}")
    halo = halo_fields(entry, "atom_text")
    spec = {**DEFAULTS, "sites": True, **entry}
    start = spec["start"]
    if not isinstance(start, _real.Integral) or isinstance(start, bool):
        raise ValueError(f"atom_text start= is a whole number added to each site index, as 1 for 1-based; not {start!r}")
    size = spec["size"]
    if size is not None and (not _number(size) or size <= 0):
        raise ValueError(f"atom_text size= is pixels above 0, or None to fit the atoms; not {size!r}")
    if spec["color"] is not None and not isinstance(spec["color"], str):
        raise ValueError(f"atom_text color= is a CSS colour such as '#ffffff', or None for near-black; not {spec['color']!r}")
    given = spec["sites"]
    if isinstance(given, Mapping):
        count = len(document["sites"])
        if not given or not all(isinstance(site, _real.Integral) and not isinstance(site, bool) and 0 <= site < count for site in given):
            raise ValueError(f"atom_text {{site: text}} takes site indices of this structure, which has {count}, as keys; not {list(given)!r}")
        written = {int(site): _written(text) for site, text in given.items()}
    else:
        sites = _sites(given, document)
        chosen = range(len(document["sites"])) if sites == "auto" else sites
        written = {int(site): str(int(site) + int(start)) for site in chosen}
    return {
        "sites": list(written),
        "texts": list(written.values()),
        "runs": [label_runs(text) for text in written.values()],
        "size": None if size is None else float(size),
        "color": spec["color"],
        **halo,
    }


def _written(value: Any, what: str = "an atom") -> str:
    if isinstance(value, str) and value:
        return value
    if isinstance(value, _real.Integral) and not isinstance(value, bool):
        return str(int(value))
    if _number(value):
        return f"{float(value):g}"
    raise ValueError(f"text on {what} is a string, an integer or a finite float; not {value!r}")

