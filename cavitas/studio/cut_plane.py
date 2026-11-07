"""The cut plane: a plane through the lattice box, past which no atom is drawn.

``cut`` is ``{"hkl": (h, k, l), "distance": d}`` or ``None``. The plane is the
lattice plane (h k l), its normal ``h a* + k b* + l c*`` made unit, standing
``d`` angstroms along that normal from the centre of the drawn box, so it moves
with the box. An atom whose centre is past it, on the side the normal points
to, is not drawn, and no bond reaches it. ``distance`` left out is 0. The page
applies the rule (``web/src/viewer/cut-plane.ts``); this only checks the value.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from typing import Any

CUT_KEYS = ("hkl", "distance")


def _number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


def resolved_cut(cut: Any) -> dict[str, Any] | None:
    """``cut`` as the page takes it, or a refusal naming what is wrong."""
    if cut is None:
        return None
    if not isinstance(cut, Mapping):
        raise ValueError(f'cut must be {{"hkl": (h, k, l), "distance": d}} or None, not {cut!r}')
    unknown = sorted(set(cut) - set(CUT_KEYS))
    if unknown:
        raise ValueError(f"cut does not take {', '.join(map(repr, unknown))}; it takes 'hkl' and 'distance'")
    if "hkl" not in cut:
        raise ValueError('cut needs "hkl": the lattice plane (h, k, l), as (1, 1, 0)')
    hkl = cut["hkl"]
    try:
        indices = [float(index) for index in hkl] if all(_number(index) for index in hkl) else None
    except TypeError:
        indices = None
    if indices is None or len(indices) != 3:
        raise ValueError(f"cut hkl must be 3 finite numbers, not {hkl!r}")
    if not any(indices):
        raise ValueError("cut hkl (0, 0, 0) names no plane; give at least one index that is not 0")
    distance = cut.get("distance", 0.0)
    if not _number(distance):
        raise ValueError(f"cut distance must be a finite number of angstroms, not {distance!r}")
    return {"hkl": indices, "distance": float(distance)}
